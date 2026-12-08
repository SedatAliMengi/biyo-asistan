"""Kaynak PDF'lerden metin, sayfa görselleri, şekiller ve arama parçaları (chunk) çıkarır.

Kullanım:
    python scripts/extract.py                 # tüm kaynaklar
    python scripts/extract.py --only meb-11   # tek kaynak
    python scripts/extract.py --max-pages 20  # hızlı deneme

Çıktı (data/processed/):
    <kaynak>/pages/0001.jpg   her PDF sayfasının görüntüsü
    <kaynak>/figures/*.jpg    sayfadan kesilmiş şekiller
    pages.jsonl               sayfa başına temiz metin + basılı sayfa no
    chunks.jsonl              aramada kullanılacak metin parçaları
    figures.jsonl             şekiller + yakınındaki açıklama (caption)
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

import fitz  # PyMuPDF
import yaml

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "processed"

PAGE_DPI = 110          # sayfa görüntüsü: tablette okunur, dosya küçük
FIGURE_DPI = 150        # şekiller biraz daha net
JPG_QUALITY = 70
MIN_FIGURE_AREA = 0.03  # sayfa alanının %3'ünden küçük görseller (ikon, logo) atlanır
CHUNK_WORDS = 350       # bir parçadaki hedef kelime sayısı
OVERLAP_WORDS = 50      # parçalar arası örtüşme (cümle ortasında kopmayı telafi eder)

CAPTION_RE = re.compile(r"^\s*(Şekil|ŞEKİL|Görsel|GÖRSEL|Fotoğraf|Tablo|TABLO|Grafik)\b")
# OCR'da "ŞEKİL1 .4" / "ŞEKİL 1 3.1 0" gibi gelebilir. Numaradan sonra büyük harfle başlık
# gelmeli; "ŞEKİL 13.8, ..." ya da "ŞEKİL 13.7'de" metin içi göndermedir, açıklama değil.
SCAN_CAPTION_RE = re.compile(r"^\s*(ŞEK[İI]L|TABLO)\s*\d[\d\s.]*\s+[A-ZÇĞİÖŞÜ]")


# ---------------------------------------------------------------- yardımcılar

def load_sources() -> tuple[int, list[dict]]:
    cfg = yaml.safe_load((DATA / "sources.yaml").read_text(encoding="utf-8"))
    min_year = int(cfg["min_basim_yili"])
    usable = []
    for src in cfg["kaynaklar"]:
        if not src.get("sabit") and int(src.get("basim_yili", 0)) < min_year:
            print(f"ATLANDI {src['id']}: basım yılı {src.get('basim_yili')} < {min_year}")
            continue
        usable.append(src)
    return min_year, usable


def norm_line(line: str) -> str:
    return re.sub(r"\s+", " ", line).strip()


def find_repeated_lines(doc: fitz.Document, n_pages: int) -> set[str]:
    """Çok sayfada tekrar eden kısa satırlar = üst/alt bilgi (bölüm başlığı, kitap adı)."""
    counts: Counter[str] = Counter()
    for i in range(n_pages):
        lines = {norm_line(l) for l in doc[i].get_text().splitlines()}
        counts.update(l for l in lines if l and len(l) < 80)
    threshold = max(6, n_pages // 40)
    return {l for l, c in counts.items() if c >= threshold and not l.isdigit()}


def detect_page_offset(doc: fitz.Document, n_pages: int) -> int:
    """Basılı sayfa no = PDF sayfa no + offset. Sayfa kenarındaki sayılardan tahmin edilir."""
    votes: Counter[int] = Counter()
    for i in range(n_pages):
        lines = [norm_line(l) for l in doc[i].get_text().splitlines() if l.strip()]
        for l in lines[:2] + lines[-3:]:
            if l.isdigit() and 1 <= len(l) <= 4:
                votes[int(l) - (i + 1)] += 1
    if not votes:
        return 0
    offset, count = votes.most_common(1)[0]
    return offset if count >= 5 else 0


def clean_text(text: str, repeated: set[str]) -> str:
    text = text.replace("­", "")  # yumuşak tire
    text = re.sub(r"[.…]{4,}", " ", text)  # etkinlik sayfalarındaki "......" boşlukları
    text = re.sub(r"(\w)[¬-]\s*\n\s*(\w)", r"\1\2", text)   # satır sonu heceleme: "tak¬\ndirde"
    out = []
    for line in text.splitlines():
        l = norm_line(line)
        if not l or l in repeated or (l.isdigit() and len(l) <= 4):
            continue
        out.append(l)
    text = "\n".join(out)
    # paragraf içi satır kırılmalarını birleştir, gerçek paragraf sonlarını koru
    text = re.sub(r"(?<![.!?:;])\n(?=[a-zçğıöşü(])", " ", text)
    return text.strip()


def merge_rects(rects: list[fitz.Rect]) -> list[fitz.Rect]:
    """Üst üste binen / bitişik görsel parçalarını tek şekilde birleştirir."""
    merged: list[fitz.Rect] = []
    for r in sorted(rects, key=lambda r: (r.y0, r.x0)):
        grown = fitz.Rect(r.x0 - 4, r.y0 - 4, r.x1 + 4, r.y1 + 4)
        for m in merged:
            if m.intersects(grown):
                m |= r
                break
        else:
            merged.append(fitz.Rect(r))
    # birleştirme yeni çakışmalar doğurabilir; sabitlenene kadar tekrarla
    if len(merged) < len(rects):
        return merge_rects(merged)
    return merged


def find_caption(page: fitz.Page, rect: fitz.Rect) -> str:
    best, best_dist = "", 1e9
    for x0, y0, x1, y1, text, *_ in page.get_text("blocks"):
        t = norm_line(text)
        if not CAPTION_RE.match(t):
            continue
        dist = min(abs(y0 - rect.y1), abs(rect.y0 - y1))
        overlaps_x = x0 < rect.x1 and x1 > rect.x0
        if overlaps_x and dist < 80 and dist < best_dist:
            best, best_dist = t, dist
    return best[:300]


def chunk_pages(pages: list[dict]) -> list[dict]:
    """Sayfaları kelime bazlı parçalara böler; parça en fazla iki sayfaya yayılır."""
    chunks = []
    words: list[tuple[str, int]] = []  # (kelime, mantıksal sayfa sırası)
    for idx, p in enumerate(pages):
        words.extend((w, idx) for w in p["text"].split())

    start = 0
    while start < len(words):
        end = min(start + CHUNK_WORDS, len(words))
        piece = words[start:end]
        first_page = piece[0][1]
        # ikinci sayfadan sonrasına taşmasın
        piece = [w for w in piece if w[1] <= first_page + 1]
        page_ids = sorted({w[1] for w in piece})
        chunks.append({
            "text": " ".join(w[0] for w in piece),
            "pdf_pages": sorted({pages[i]["pdf_page"] for i in page_ids}),
            "pages": [pages[i]["page_label"] for i in page_ids],
            "page_images": [pages[i]["image"] for i in page_ids],
            "baslik": next((pages[i]["baslik"] for i in page_ids if pages[i].get("baslik")), None),
        })
        if start + len(piece) >= len(words):
            break
        # kısa parçada (sayfa sınırında kesilmiş) örtüşme yapma, yoksa minik parçalar çoğalır
        start += len(piece) - OVERLAP_WORDS if len(piece) > 2 * OVERLAP_WORDS else len(piece)
    return chunks


# ---------------------------------------------------------------- bölüm başlıkları

# Sayfa kenarındaki koşan başlıklar: Campbell altta "BÖLÜM 6 METABOLİZMAYA GİRİŞ 101",
# MEB üstte "2. Tema / Homeostazi" (9. sınıfta tek sayfada "1. Tema", çift sayfada yalnızca adı).
BOLUM_RE = re.compile(r"B[ÖO]L[ÜU]M\s*(\d{1,2})\s+(\D{4,90}?)\s*\d{0,4}$")
TEMA_RE = re.compile(r"^(\d{1,2})\.\s*Tema(?:\s*/\s*(.+))?$")
_KUCUK = {"ve", "ile", "için", "veya", "ya", "da", "de"}


def tr_title(s: str) -> str:
    out = []
    for i, w in enumerate(s.replace("I", "ı").replace("İ", "i").lower().split()):
        if i and w in _KUCUK:
            out.append(w)
        else:
            out.append({"i": "İ", "ı": "I"}.get(w[0], w[0].upper()) + w[1:])
    return " ".join(out)


def heading_candidate(page: fitz.Page, area: fitz.Rect) -> tuple | None:
    """(tür, numara | None, ad | None): bu sayfanın kenarında yazan bölüm/tema bilgisi."""
    top, bottom = area.y0 + 0.08 * area.height, area.y0 + 0.93 * area.height
    name_only = None
    for x0, y0, x1, y1, text, _, kind in page.get_text("blocks", clip=area):
        if kind != 0:
            continue
        t = norm_line(text.replace("﻿", ""))
        if y1 > bottom and (m := BOLUM_RE.search(t)):
            return ("Bölüm", int(m.group(1)), m.group(2).strip(" -:."))
        if y0 < top and (m := TEMA_RE.match(t)):
            return ("Tema", int(m.group(1)), (m.group(2) or "").strip() or None)
        if y0 < area.y0 + 0.05 * area.height and 3 <= len(t) <= 30 and not any(ch.isdigit() for ch in t):
            name_only = name_only or ("Tema", None, t)
    return name_only


def resolve_headings(pages: list[dict]) -> None:
    """Sayfalara 'baslik' yazar. Numarası kenarında yazmayan sayfa, ancak önceki ve sonraki
    numaralı sayfalar aynı bölümü gösteriyorsa o bölüme atanır; emin olunamayan sayfa boş kalır."""
    cands = [p.pop("_h", None) for p in pages]
    nums: list[int | None] = [c[1] if c else None for c in cands]
    kind = next((c[0] for c in cands if c and c[1] is not None), None)
    if kind is None:
        for p in pages:
            p["baslik"] = None
        return

    # OCR bir rakamı yanlış okuyabilir ("53" -> "55"): yakınında aynı numarayı gösteren
    # başka sayfa olmayan tekil okumayı at
    seen = [(i, n) for i, n in enumerate(nums) if n is not None]
    for i, n in seen:
        if not any(m == n and j != i and abs(j - i) <= 8 for j, m in seen):
            nums[i] = None
            cands[i] = None

    def near(i: int, step: int) -> int | None:
        for j in range(i + step, i + 4 * step, step):
            if 0 <= j < len(pages) and nums[j] is not None:
                return nums[j]
        return None

    filled = list(nums)
    for i, n in enumerate(nums):
        if n is None:
            a, b = near(i, -1), near(i, 1)
            if a is not None and a == b:
                filled[i] = a

    votes: dict[int, Counter] = {}
    for c, n in zip(cands, filled):
        if c and c[2] and n is not None:
            votes.setdefault(n, Counter())[tr_title(c[2])] += 1
    names = {n: v.most_common(1)[0][0] for n, v in votes.items()}

    for p, n in zip(pages, filled):
        if n is None:
            p["baslik"] = None
        elif kind == "Bölüm":
            p["baslik"] = f"Bölüm {n}: {names[n]}" if n in names else f"Bölüm {n}"
        else:
            p["baslik"] = f"{n}. Tema: {names[n]}" if n in names else f"{n}. Tema"


# ---------------------------------------------------------------- ana işlem

def process_source(src: dict, max_pages: int | None, skip_images: bool, force_images: bool = False) -> tuple[list, list, list]:
    pdf_path = DATA / src["dosya"]
    doc = fitz.open(pdf_path)
    n = min(doc.page_count, max_pages or doc.page_count)
    out_dir = OUT / src["id"]
    (out_dir / "pages").mkdir(parents=True, exist_ok=True)
    (out_dir / "figures").mkdir(parents=True, exist_ok=True)

    repeated = find_repeated_lines(doc, doc.page_count)
    offset = detect_page_offset(doc, doc.page_count)
    print(f"[{src['id']}] {n} sayfa, sayfa offset={offset}, tekrar eden satır={len(repeated)}")

    spreads = src.get("cift_sayfa", [])
    skip = set(src.get("atla", []))
    for a, b in src.get("atla_aralik", []):
        skip.update(range(a, b + 1))

    def parts(page: fitz.Page, pdf_page: int) -> list[tuple]:
        """PDF sayfasını kitap sayfalarına ayırır: [(kırpma alanı, basılı sayfa etiketi, dosya eki)]."""
        for s in spreads:
            a, b = s["pdf"]
            if a <= pdf_page <= b:  # iki kitap sayfası yan yana: sol ve sağ yarı ayrı sayfa sayılır
                r = page.rect
                mid = (r.x0 + r.x1) / 2
                if "etiket" in s:
                    labels = [s["etiket"], s["etiket"]]
                else:
                    left = s["sol_ilk"] + 2 * (pdf_page - a)
                    labels = [str(left), str(left + 1)]
                return [(fitz.Rect(r.x0, r.y0, mid, r.y1), labels[0], "a"),
                        (fitz.Rect(mid, r.y0, r.x1, r.y1), labels[1], "b")]
        label = pdf_page + offset
        return [(page.rect, str(label) if label >= 1 else None, "")]  # kapak/ön sayfalar numarasız

    pages, figures = [], []
    for i in range(n):
        page = doc[i]
        pdf_page = i + 1
        if pdf_page in skip:
            continue
        for area, page_label, suffix in parts(page, pdf_page):
            img_rel = f"{src['id']}/pages/{pdf_page:04d}{suffix}.jpg"
            if not skip_images and (force_images or not (OUT / img_rel).exists()):
                page.get_pixmap(dpi=PAGE_DPI, clip=area).save(OUT / img_rel, jpg_quality=JPG_QUALITY)

            text = clean_text(page.get_text(clip=area), repeated)
            pages.append({
                "source": src["id"], "pdf_page": pdf_page, "page_label": page_label,
                "image": img_rel, "text": text, "_h": heading_candidate(page, area),
            })

            # şekiller: sayfadaki görsel kutularını birleştir, yeterince büyükleri kes
            page_area = area.width * area.height
            rects = [fitz.Rect(info["bbox"]) & area for info in page.get_image_info()]
            rects = [r for r in rects if not r.is_empty]
            is_scan = any(r.width * r.height > 0.95 * page_area for r in rects)
            if is_scan:
                # taranmış sayfa (Campbell): şekiller kesilemez, "ŞEKİL x.y" açıklamalarını
                # sayfa görüntüsüne bağlı şekil kaydı olarak ekle
                for line in (l for l in text.splitlines() if SCAN_CAPTION_RE.match(l)):
                    figures.append({
                        "source": src["id"], "pdf_page": pdf_page, "page_label": page_label,
                        "page_image": img_rel, "image": img_rel, "bbox": None, "caption": line[:300],
                    })
                rects = []
            for k, r in enumerate(merge_rects(rects)):
                if r.width * r.height < MIN_FIGURE_AREA * page_area:
                    continue
                if r.width * r.height > 0.95 * page_area:
                    continue  # tam sayfa arka plan görseli
                fig_rel = f"{src['id']}/figures/{pdf_page:04d}{suffix}_{k}.jpg"
                if not skip_images and (force_images or not (OUT / fig_rel).exists()):
                    page.get_pixmap(dpi=FIGURE_DPI, clip=r).save(OUT / fig_rel, jpg_quality=JPG_QUALITY)
                figures.append({
                    "source": src["id"], "pdf_page": pdf_page, "page_label": page_label,
                    "page_image": img_rel, "image": fig_rel, "bbox": [round(v, 1) for v in r],
                    "caption": find_caption(page, r),
                })

        if pdf_page % 100 == 0:
            print(f"  ...{pdf_page}/{n}")

    resolve_headings(pages)
    chunks = chunk_pages(pages)
    for j, c in enumerate(chunks):
        c.update({"id": f"{src['id']}-{j:05d}", "source": src["id"], "source_name": src["ad"],
                  "basim_yili": src.get("basim_yili"),
                  "yayin": src.get("yayin"), "baski": src.get("baski")})
    print(f"[{src['id']}] {len(pages)} sayfa, {len(chunks)} parça, {len(figures)} şekil")
    return pages, chunks, figures


def write_jsonl(path: Path, rows: list[dict], append: bool) -> None:
    with path.open("a" if append else "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="sadece bu kaynak id'si")
    ap.add_argument("--max-pages", type=int, help="deneme için sayfa sınırı")
    ap.add_argument("--skip-images", action="store_true", help="görselleri kaydetme (hızlı metin denemesi)")
    ap.add_argument("--force-images", action="store_true", help="var olan görselleri de yeniden üret")
    args = ap.parse_args()

    _, sources = load_sources()
    if args.only:
        sources = [s for s in sources if s["id"] == args.only]
    OUT.mkdir(parents=True, exist_ok=True)

    all_pages, all_chunks, all_figs = [], [], []
    for src in sources:
        p, c, f = process_source(src, args.max_pages, args.skip_images, args.force_images)
        all_pages += p; all_chunks += c; all_figs += f

    suffix = f".{args.only}" if args.only else ""
    write_jsonl(OUT / f"pages{suffix}.jsonl", all_pages, append=False)
    write_jsonl(OUT / f"chunks{suffix}.jsonl", all_chunks, append=False)
    write_jsonl(OUT / f"figures{suffix}.jsonl", all_figs, append=False)
    print(f"\nTOPLAM: {len(all_pages)} sayfa, {len(all_chunks)} parça, {len(all_figs)} şekil -> {OUT}")


if __name__ == "__main__":
    main()
