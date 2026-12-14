"""Tablet/telefon uygulamasının içine girecek veri paketini hazırlar (android/assets/www).

Uygulama kendi başına çalışır: kitap metinleri, arama ve sayfa görüntüleri APK'nın içindedir;
yalnızca cevap için internetten Claude'a bağlanır.

Kullanım:
    .venv/Scripts/python scripts/paket.py            # gerçek mod (.env içindeki anahtar APK'ya girer)
    .venv/Scripts/python scripts/paket.py --deneme   # Claude'a gitmeyen deneme modu
"""
from __future__ import annotations

import re

import json
import os
import shutil
import sys
from collections import defaultdict

import ask
import server
from rag import PROCESSED, ROOT, read_jsonl

OUT = ROOT / "android" / "assets" / "www"
WEB = ROOT / "web"

# Tablette vektör araması yok; bu yüzden her soru önce anahtar kelime aramasına uygun hale getirilir.
SEARCH_QUERY = """Kullanıcının biyoloji sorusunu, ders kitaplarında anahtar kelimeyle aranacak Türkçe bir arama sorgusuna çevir.
- Yazım hatalarını düzelt; soru başka dildeyse Türkçeye çevir.
- Soru önceki konuşmaya dayanıyorsa (bu, o, peki...) konuyu açıkça yazarak tek başına anlaşılır yap.
- Kullanıcı soru yerine yalnızca bir konu adı ya da "bul", "anlat", "bilgi ver" gibi bir istek yazmış olabilir;
  o zaman o konunun arama sorgusunu yaz.
- Sonuna konunun ders kitabında geçebilecek 2-4 eş anlamlı ya da yakın terimini ekle.
Sadece sorguyu tek satır olarak yaz, başka hiçbir şey yazma. Soru biyolojiyle ilgili değilse soruyu aynen yaz."""


# ÖSYM çıkmış soruları: görselde ya da soruda sınav etiketi varsa sorgunun yanında o da istenir.
EXAM_TAG = """

Ayrıca: soruda ya da görselde bir ÖSYM sınav etiketi görüyorsan (ör. "2019 AYT", "LYS 2016", "2021-TYT/Fen Bilimleri", "(2017 YGS)"),
sorgudan sonra şu iki satırı da yaz:
SINAV: <yıl> <YGS, LYS, TYT ya da AYT; belli değilse boş bırak>
METIN: <sorunun kökü, yazıldığı gibi, en çok 60 kelime>
Etiket yoksa bu satırları yazma."""

# data/osym/sorular.json varsa cevap istemine eklenen kural
EXAM_RULE = """
12. <resmi_cevaplar> verilmişse bunlar ÖSYM'nin kendi yayımladığı çıkmış sorular ve resmi cevap anahtarlarıdır.
   Kullanıcının sorusu adaylardan biriyle AYNI soruysa (kökü ve şıkları örtüşüyorsa) cevabına tam olarak şu cümleyle başla:
   "ÖSYM'nin resmi cevap anahtarına göre doğru cevap: X. [R1]" (X o adayın resmi_cevap değeri, R'den sonraki sayı adayın numarası).
   Sonra o şıkkın neden doğru olduğunu yine yalnızca <kaynaklar> ile açıkla; kaynaklar yetmiyorsa bunu söyle, ama resmi cevabı
   değiştirme ve tartışma. resmi_cevap "İPTAL" ise ÖSYM'nin bu soruyu iptal ettiğini söyle. Bu durumda 3. kuraldaki cümleyle başlama.
   Adayların hiçbiri kullanıcının sorusuyla aynı değilse resmi cevaplardan hiç söz etme ve [R..] yazma."""


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    demo = "--deneme" in sys.argv
    ask.load_env()
    key = os.environ.get("ANTHROPIC_API_KEY", "")
    if not demo and not key:
        sys.exit("ANTHROPIC_API_KEY yok (.env). Deneme paketi için: --deneme")

    figures = defaultdict(list)
    for f in read_jsonl(PROCESSED / "figures.jsonl"):
        if f["caption"]:
            figures[f["page_image"]].append(f["caption"])

    chunks, books, testler = [], {}, 0
    for c in read_jsonl(PROCESSED / "chunks.jsonl"):
        # Kitapların kendi test sayfaları (şıklı sorular, açıklama yok) aramaya girmez: şıklı bir soru
        # sorulduğunda konu anlatımı yerine bunlar geliyordu.
        siklar = len(re.findall(r"(?:^|\s)[A-E]\)\s", c["text"]))
        if siklar >= 8 or (siklar >= 4 and siklar * 1000 / len(c["text"]) >= 3):
            testler += 1
            continue
        books.setdefault(c["source"], {
            "ad": server.BOOKS.get(c["source"], c["source_name"]), "tam": c["source_name"],
            "yayin": c.get("yayin") or "", "baski": c.get("baski") or "",
        })
        chunks.append({
            "s": c["source"], "p": c["pages"], "g": c["page_images"], "b": c.get("baslik") or "",
            "t": c["text"], "f": "; ".join(x for img in c["page_images"] for x in figures.get(img, [])),
        })
    print(f"  {testler} test sayfası parçası aramadan çıkarıldı")
    pages = [[p["image"], p["page_label"], p["source"]] for p in read_jsonl(PROCESSED / "pages.jsonl")]

    (OUT / "veri").mkdir(parents=True, exist_ok=True)
    osym_dosya = ROOT / "data" / "osym" / "sorular.json"
    osym = json.loads(osym_dosya.read_text(encoding="utf-8")) if osym_dosya.exists() else []
    osym = [{k: q[k] for k in ("sinav", "yil", "no", "soru", "siklar", "dogru")} for q in osym if q["yil"] >= 2015]
    print(f"  {len(osym)} ÖSYM çıkmış sorusu (resmi cevap anahtarıyla)")
    paket = {
        "parcalar": chunks, "kitaplar": books, "sayfalar": pages, "osym": osym,
        "model": ask.MODEL, "top_k": ask.TOP_K + 2,
        "istem": {"cevap": ask.SYSTEM + (EXAM_RULE if osym else ""),
                  "arama": SEARCH_QUERY + (EXAM_TAG if osym else ""),
                  "gorsel": server.IMAGE_QUERY + (EXAM_TAG if osym else "")},
    }
    (OUT / "veri" / "paket.json").write_text(json.dumps(paket, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "veri" / "ayar.json").write_text(json.dumps({"anahtar": "" if demo else key, "deneme": demo}), encoding="utf-8")

    for name in ("style.css", "app.js", "icon.svg", "icon-192.png"):
        shutil.copyfile(WEB / name, OUT / name)
    html = (WEB / "index.html").read_text(encoding="utf-8")
    html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', "")
    html = html.replace('<script src="app.js"></script>', '<script src="motor.js"></script>\n  <script src="app.js"></script>')
    assert "motor.js" in html
    (OUT / "index.html").write_text(html, encoding="utf-8", newline="\n")

    copied = total = 0
    for image, _, _ in pages:
        src, dst = PROCESSED / image, OUT / "media" / image
        total += src.stat().st_size
        if not dst.exists() or dst.stat().st_size != src.stat().st_size:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
            copied += 1
    print(f"paket: {len(chunks)} parça, {len(pages)} sayfa görüntüsü ({total / 1e6:.0f} MB, {copied} yeni kopya), "
          f"mod: {'DENEME' if demo else 'gerçek'}")


if __name__ == "__main__":
    main()
