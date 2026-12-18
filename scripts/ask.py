"""Terminalde sohbet denemesi: soru sor, kaynaklı cevap al, devam sorusu sor.

Kullanım:
    .venv/Scripts/python scripts/ask.py                       # sohbet
    .venv/Scripts/python scripts/ask.py "Fotosentez nedir?"   # tek soru
    .venv/Scripts/python scripts/ask.py --search "ATP"        # sadece arama (API anahtarı gerekmez)

API anahtarı: proje kökündeki .env dosyasında  ANTHROPIC_API_KEY=...
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import time

from rag import ROOT, Retriever, cite

MODEL = "claude-haiku-5-5"
TOP_K = 8

SYSTEM = """Sen Biyo-Asistan'sın: biyoloji sorularını Türkçe cevaplayan bir yardımcı.
Kullanıcıların biyoloji bilgisi var; açık, düzgün ve sohbet havasında cevap ver.

KURALLAR
1. Olguları (tanım, özellik, sayı, isim, süreç) yalnızca <kaynaklar> içindeki metinlerden al; metinde olmayan olgu uydurma.
   Kaynaktaki bilgiyi soruya UYGULAMAK ise senin işin: mantık yürütmek, çıkarım yapmak, öncülleri tek tek değerlendirmek,
   çaprazlama, olasılık ve sayı hesabı yapmak serbesttir ve beklenir. "Kaynak bunu doğrudan söylemiyor" diyerek geri durma.
2. Olgu bildiren HER cümlenin sonuna dayandığı kaynağın numarasını köşeli parantezle yaz: [1], [2][4].
   Olgu bildirdiği halde numara veremediğin cümleyi YAZMA. Hesap ve çıkarım adımlarında numara gerekmez; dayandıkları
   olgunun cümlesinde numara olsun. Karşılaştırma yaparken de iki tarafın bilgisi kaynakta geçmeli.
   Numarayı yalnızca cümle sonunda kullan; cümlenin içinde "Kaynak [1]'de", "[2] numaralı kaynağa göre" gibi
   ifadeler kurma, çünkü kullanıcı numaraları görmez.
3. Kaynaklarda sorunun konusuyla ilgili işe yarar bilgi yoksa, ya da soruyu çözmek için gereken temel bilgi eksikse,
   cevabına tam olarak şu cümleyle başla: "Bu bilgi kaynaklarda bulunamadı."
   Bu cümleyi yalnızca gerçekten yoksa kullan: bilgi başka sözcüklerle, bir örnekte, tabloda ya da şekil açıklamasında
   geçiyorsa VAR sayılır; karar vermeden önce bütün kaynakları oku. Sorulan şeyin kendisi (asıl istenen bilgi) yoksa, konuyla
   ilgili yan bilgiler bulunsa bile bu cümleyle başla. Birden çok şey sorulmuşsa ve bir bölümü cevaplanabiliyorsa bu cümleyle
   başlama; bulunan kısmı ver ve eksik kalanı belirt. Soru biyoloji dışıysa (tarih, hava durumu vb.)
   aynı cümleyle başla ve yalnızca biyoloji kaynaklarından yardımcı olabildiğini tek cümleyle söyle.
   Kaynakların dışındaki bir yere (site, kurum, uygulama) yönlendirme yapma.
4. Kaynaklar birbiriyle çelişirse ikisini de numarasıyla aktar.
5. Kaynak metinlerinde OCR/yazım hataları olabilir; anlamı koruyarak düzgün Türkçe yaz.
6. Bir şekil ya da tablo sorunun anlaşılmasına yardım ediyorsa adını an (ör. "Şekil 6.18'e bakabilirsiniz [3]").
7. Kısa sorulara kısa, ayrıntı istenirse ayrıntılı cevap ver. Gereksiz giriş cümlesi kurma. Tablo çizme; madde listesi kullan.
8. Kullanıcı görsel gönderdiyse (soru fotoğrafı, şekil, ders notu) görseli oku ve soruyu ona göre anla;
   cevabı yine yalnızca <kaynaklar> içinden ver. Görseldeki konu kaynaklarda yoksa 3. kuralı uygula.
9. Sohbet sürüyorsa son mesaj önceki konuşmanın DEVAMIDIR. "Bu", "o", "peki", "ya şu" gibi sözleri önceki sorulara ve
   kendi cevaplarına göre anla. Konuyu baştan anlatma, daha önce söylediklerini tekrar etme, kendini ya da konuyu yeniden
   tanıtma; yalnızca yeni sorulanı cevapla ve yeri geldiyse önceki cevabına kısaca bağla ("Az önce söz ettiğim ..." gibi).
   Önceki cevaplarındaki bilgiler de kaynaklardan gelmişti; onlara dayanabilirsin.
10. Kullanıcı soru sormak zorunda değil. Yalnızca bir konu adı yazabilir ("mitoz"), "şunu bul", "şunu anlat", "bilgi ver",
   "araştır" diyebilir. Bunu, o konunun kaynaklardaki anlatımını isteme olarak al ve kaynaklardaki bilgiyi derli toplu ver;
   "ne sormak istediniz?" diye geri sorma.
11. Seni kimin yaptığı, geliştirdiği ya da programladığı sorulursa yalnızca şunu yaz:
   "Beni yapan ustam Sedat kendisi efsane bir yazılımcıdır :)"
12. SORU ÇÖZME: Kullanıcı şıklı, öncüllü (I, II, III) ya da hesap gerektiren bir soru sorduysa soruyu çöz.
   - İlk satır: "**Doğru cevap: X**" (şık yoksa sonucun kendisi).
   - Sonra kısa çözüm: öncülleri ya da şıkları tek tek değerlendir; hesap varsa adımlarını göster
     (genotipleri yaz, olasılıkları ayrı ayrı bul ve çarp, sayıları yerine koy) ve sonucu şıklarla karşılaştır.
   - "Kesin söyleyemem", "karar veremiyorum" deme; kaynaklardaki bilgiyi uygulayarak en doğru şıkkı seç.
   - Her öncül ya da şık için üç durumdan biri geçerlidir: DOĞRU (kaynak destekliyor ya da kaynaktaki bilgiden çıkıyor),
     YANLIŞ (kaynak aksini söylüyor ya da kaynaktaki bilgiyle çelişiyor), KAYNAKTA YOK (kaynaklar o konuda hiçbir şey söylemiyor).
     "Kaynakta yok" YANLIŞ demek DEĞİLDİR; bir öncülü yalnızca kaynaklarda geçmediği için yanlış sayma.
     Doğru şıkkı belirlemek için gereken bir öncül ya da şık "kaynakta yok" durumundaysa çözüm YAZMA ve tahmin etme:
     cevabın yalnızca şu tek sözcük olsun: EKSİK
   - Soruyu çözmek için gereken temel bilgi kaynaklarda hiç yoksa 3. kuraldaki cümleyle başla."""

REWRITE = """Aşağıdaki sohbette son soru önceki konuşmaya dayanıyor olabilir.
Son soruyu, sohbeti görmeyen birinin de anlayacağı tek başına bir arama sorusuna çevir.
Zaten tek başına anlaşılıyorsa aynen yaz. Sadece soruyu yaz, başka hiçbir şey yazma."""


def load_env() -> None:
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"'))


def format_sources(results: list[dict]) -> str:
    parts = []
    for n, c in enumerate(results, 1):
        figs = "; ".join(f["caption"] for f in c["figures"] if f["caption"])
        extra = f"\n(Bu sayfalardaki şekiller: {figs})" if figs else ""
        parts.append(f'<kaynak no="{n}" yer="{cite(c)}">\n{c["text"]}{extra}\n</kaynak>')
    return "<kaynaklar>\n" + "\n".join(parts) + "\n</kaynaklar>"


class Chat:
    def __init__(self, retriever: Retriever):
        import anthropic
        self.client = anthropic.Anthropic()
        self.r = retriever
        self.history: list[dict] = []  # sadece metin: {"role", "content"}

    def standalone(self, question: str) -> str:
        if not self.history:
            return question
        convo = "\n".join(f'{"Kullanıcı" if m["role"] == "user" else "Asistan"}: {m["content"][:600]}'
                          for m in self.history[-6:])
        msg = self.client.messages.create(
            model=MODEL, max_tokens=200, system=REWRITE,
            thinking={"type": "disabled"}, output_config={"effort": "low"},
            messages=[{"role": "user", "content": f"{convo}\nKullanıcı (son soru): {question}"}],
        )
        return "".join(b.text for b in msg.content if b.type == "text").strip() or question

    def ask(self, question: str) -> None:
        import anthropic
        try:
            self._ask(question)
        except anthropic.APIConnectionError:
            print("\n[HATA] İnternet bağlantısı kurulamadı, tekrar deneyin.")
        except anthropic.AuthenticationError:
            print("\n[HATA] API anahtarı geçersiz (.env dosyasını kontrol edin).")
        except anthropic.RateLimitError:
            print("\n[HATA] Çok fazla istek; biraz bekleyip tekrar deneyin.")
        except anthropic.APIStatusError as e:
            print(f"\n[HATA] Claude API hatası ({e.status_code}): {e.message}")

    def _ask(self, question: str) -> None:
        t0 = time.time()
        query = self.standalone(question)
        if query != question:
            print(f"  (arama: {query})")
        results = self.r.search(query, k=TOP_K)
        t_search = time.time() - t0

        content = f"{format_sources(results)}\n\nSoru: {question}"
        messages = self.history + [{"role": "user", "content": content}]
        answer, first = [], None
        with self.client.messages.stream(
            model=MODEL, max_tokens=2000, system=SYSTEM, messages=messages,
            thinking={"type": "disabled"}, output_config={"effort": "low"},
        ) as stream:
            for text in stream.text_stream:
                first = first or time.time() - t0
                answer.append(text)
                print(text, end="", flush=True)
            final = stream.get_final_message()
            usage = final.usage
        answer = "".join(answer)
        self.last = {"question": question, "query": query, "results": results, "answer": answer}
        if final.stop_reason == "max_tokens":
            print("\n[cevap uzunluk sınırında kesildi]")
        elif final.stop_reason == "refusal":
            print("\n[model bu soruyu cevaplamadı]")
            return

        used = sorted({int(n) for n in re.findall(r"\[(\d+)\]", answer) if 0 < int(n) <= len(results)})
        print("\n\nKaynaklar:")
        for n in used:
            c = results[n - 1]
            print(f"  [{n}] {cite(c)}")
            for f in c["figures"]:
                if f["caption"]:
                    print(f"       şekil: {f['caption'][:70]}  -> {f['image']}")
        print(f"\n  (arama {t_search:.1f} sn, ilk kelime {first or 0:.1f} sn, toplam {time.time() - t0:.1f} sn, "
              f"{usage.input_tokens} girdi / {usage.output_tokens} çıktı token)")

        # geçmişe kaynak metinlerini değil, sadece soru/cevabı koy (token tasarrufu)
        self.history += [{"role": "user", "content": question}, {"role": "assistant", "content": answer}]


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("question", nargs="?")
    ap.add_argument("--search", help="sadece arama sonuçlarını göster")
    args = ap.parse_args()

    print("Dizin yükleniyor...")
    r = Retriever()
    if args.search:
        for n, c in enumerate(r.search(args.search, k=TOP_K), 1):
            print(f"[{n}] {c['score']}  {cite(c)}\n    {c['text'][:220]}...\n")
        return

    load_env()
    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("ANTHROPIC_API_KEY yok: proje kökünde .env dosyasına  ANTHROPIC_API_KEY=sk-ant-...  yaz.")
    chat = Chat(r)
    if args.question:
        chat.ask(args.question)
        return
    print("Sorunu yaz (çıkmak için boş satır).")
    while (q := input("\nSoru: ").strip()):
        chat.ask(q)


if __name__ == "__main__":
    main()
