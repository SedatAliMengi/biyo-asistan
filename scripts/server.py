"""Biyo-Asistan sunucusu: web arayüzünü sunar, soruları kaynaklı ve akan cevaba çevirir.

Çalıştırma:
    .venv/Scripts/python -m uvicorn server:app --app-dir scripts --host 0.0.0.0 --port 8010

Ortam değişkenleri (.env):
    ANTHROPIC_API_KEY   Claude anahtarı
    BIYO_DEMO=1         Claude'a gitmeden örnek cevap üretir (arayüz denemesi, kredi harcamaz)

İstek (POST /api/chat): {"question": "...", "image": "data:image/jpeg;base64,...", "history": [...]}
    Soru ya da görselden en az biri olmalı.

Akış (Server-Sent Events):
    metin   -> {"t": "..."}                cevap parça parça
    bitti   -> {"kaynakca": [{kitap, yayin, baski, sayfa, baslik, gorsel}]}
    hata    -> {"mesaj": "..."}
"""
from __future__ import annotations

import base64
import binascii
import json
import os
import re
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import ask
from rag import PROCESSED, ROOT, Retriever, read_jsonl

WEB = ROOT / "web"
STATE: dict = {}

# kaynak cümlesinde görünen kitap adları
BOOKS = {
    "campbell": "Campbell Biyoloji",
    "meb-09": "Biyoloji 9. Sınıf Ders Kitabı",
    "meb-10": "Biyoloji 10. Sınıf Ders Kitabı",
    "meb-11": "Biyoloji 11. Sınıf Ders Kitabı",
    "meb-12": "Biyoloji 12. Sınıf Ders Kitabı",
}

IMAGE_RE = re.compile(r"^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$")
MAX_IMAGE_BYTES = 4 * 1024 * 1024

IMAGE_QUERY = """Kullanıcı bir biyoloji asistanına görsel gönderdi (soru fotoğrafı, şekil, ders notu olabilir).
Görselde ne sorulduğunu ya da hangi biyoloji konusunun gösterildiğini oku; kullanıcının yazdığı metin varsa onu da kat.
Bunu ders kitaplarında aranacak tek bir Türkçe arama sorusuna çevir. Sadece soruyu yaz, başka hiçbir şey yazma.
Görsel biyolojiyle ilgili değilse sadece şunu yaz: KONU DIŞI"""


@asynccontextmanager
async def lifespan(app: FastAPI):
    ask.load_env()
    STATE["r"] = Retriever()
    pages = read_jsonl(PROCESSED / "pages.jsonl")
    STATE["pages"] = pages                                   # kitap sırasıyla
    STATE["page_index"] = {p["image"]: i for i, p in enumerate(pages)}
    STATE["demo"] = os.environ.get("BIYO_DEMO") == "1"
    if not STATE["demo"]:
        import anthropic
        STATE["client"] = anthropic.Anthropic() if os.environ.get("ANTHROPIC_API_KEY") else None
    yield


app = FastAPI(title="Biyo-Asistan", lifespan=lifespan)


class Turn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=8000)


class ChatIn(BaseModel):
    question: str = Field(default="", max_length=2000)
    image: str | None = Field(default=None, max_length=6_000_000)
    history: list[Turn] = Field(default_factory=list, max_length=20)


def sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def image_block(data_url: str) -> dict:
    """data URL -> Claude görsel bloğu. Tür ve boyut burada denetlenir."""
    m = IMAGE_RE.match(data_url)
    if not m:
        raise HTTPException(422, "Görsel okunamadı. JPEG ya da PNG bir fotoğraf gönderin.")
    try:
        raw = base64.b64decode(m.group(2), validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "Görsel okunamadı. Fotoğrafı yeniden seçin.")
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "Görsel çok büyük. Daha küçük bir fotoğraf gönderin.")
    return {"type": "image", "source": {"type": "base64", "media_type": m.group(1), "data": m.group(2)}}


def page_ranges(labels: list[str]) -> str:
    """["293", "294", "301"] -> "293–294, 301" """
    nums = sorted({int(x) for x in labels})
    runs: list[list[int]] = []
    for n in nums:
        if runs and n == runs[-1][1] + 1:
            runs[-1][1] = n
        else:
            runs.append([n, n])
    return ", ".join(str(a) if a == b else f"{a}–{b}" for a, b in runs)


def bibliography(results: list[dict], used: list[int]) -> list[dict]:
    """Cevapta kullanılan parçaları kitap + başlığa göre toplar; her biri tek bir kaynak cümlesi olur."""
    groups: dict[tuple, dict] = {}
    for n in used:
        c = results[n - 1]
        g = groups.setdefault((c["source"], c.get("baslik") or ""), {
            "kitap": BOOKS.get(c["source"], c["source_name"]),
            "yayin": c.get("yayin") or "", "baski": c.get("baski") or "",
            "baslik": c.get("baslik") or "", "_num": [], "_other": [], "_img": {},
        })
        for label, img in zip(c["pages"], c["page_images"]):
            if label.isdigit():
                g["_num"].append(label)
                g["_img"].setdefault(int(label), img)
            elif label and label not in g["_other"]:
                g["_other"].append(label)
                g["_img"].setdefault(label, img)
            g.setdefault("gorsel", img)
    # başlığı bulunamayan sayfalar: aynı kitaptan tek bir başlıklı grup varsa ona katılır
    for (src, title), g in list(groups.items()):
        headed = [k for k in groups if k[0] == src and k[1]]
        if not title and len(headed) == 1:
            t = groups[headed[0]]
            t["_num"] += g["_num"]
            t["_other"] += [x for x in g["_other"] if x not in t["_other"]]
            t["_img"] = {**g["_img"], **t["_img"]}
            del groups[(src, title)]
    out = []
    for g in groups.values():
        parts = []
        if g["_num"]:
            parts.append("sayfa " + page_ranges(g["_num"]))
            g["gorsel"] = g["_img"][min(int(x) for x in g["_num"])]
        parts += g["_other"]
        g["sayfa"] = ", ".join(parts)
        out.append({k: v for k, v in g.items() if not k.startswith("_")})
    return out


def page_info(image: str) -> dict:
    p = STATE["pages"][STATE["page_index"][image]]
    return {"gorsel": image, "sayfa": p["page_label"], "kitap": BOOKS.get(p["source"], p["source"])}


def friendly_error(e: Exception) -> str:
    import anthropic
    text = str(e)
    if isinstance(e, anthropic.APIConnectionError):
        return "İnternet bağlantısı kurulamadı. Bağlantıyı kontrol edip tekrar deneyin."
    if isinstance(e, anthropic.AuthenticationError):
        return "Asistanın anahtarı geçersiz. Sedat'a haber verin."
    if isinstance(e, anthropic.RateLimitError):
        return "Şu an çok fazla soru geldi. Bir dakika sonra tekrar deneyin."
    if "credit balance" in text:
        return "Asistanın kullanım kredisi bitmiş. Sedat'a haber verin."
    if isinstance(e, anthropic.APIStatusError) and e.status_code >= 500:
        return "Cevap servisi şu an yanıt vermiyor. Biraz sonra tekrar deneyin."
    return "Cevap alınamadı. Tekrar deneyin; sürerse Sedat'a haber verin."


def slow(text: str):
    for chunk in re.findall(r"\S+\s*", text):
        time.sleep(0.02)
        yield chunk


def demo_answer(results: list[dict], has_image: bool):
    """Claude olmadan arayüzü denemek için: ilk üç kaynağın ilk cümlelerinden örnek cevap."""
    parts = ["**Deneme modu:** bu cevap Claude'dan değil, bulunan parçaların ilk cümlelerinden derlendi.\n\n"]
    if has_image:
        parts.append("Görsel alındı; deneme modunda okunmuyor, yalnızca yazdığınız metne göre arandı.\n\n")
    for n, c in enumerate(results[:3], 1):
        sentences = re.split(r"(?<=[.!?])\s+", c["text"])
        parts.append(f"- {' '.join(sentences[1:3])[:280]} [{n}]\n")
    yield from slow("".join(parts))


def search_query(client, question: str, history: list[dict], image: dict | None) -> str:
    """Devam sorusunu ya da görseli, kitaplarda aranacak tek başına bir soruya çevirir."""
    if image:
        content = [image, {"type": "text", "text": f"Kullanıcının yazdığı: {question or '(yazı yok)'}"}]
        system = IMAGE_QUERY
    elif history:
        convo = "\n".join(f'{"Kullanıcı" if m["role"] == "user" else "Asistan"}: {m["content"][:600]}'
                          for m in history[-6:])
        content = f"{convo}\nKullanıcı (son soru): {question}"
        system = ask.REWRITE
    else:
        return question
    msg = client.messages.create(
        model=ask.MODEL, max_tokens=200, system=system,
        thinking={"type": "disabled"}, output_config={"effort": "low"},
        messages=[{"role": "user", "content": content}],
    )
    return "".join(b.text for b in msg.content if b.type == "text").strip() or question


def run_chat(body: ChatIn, image: dict | None):
    r: Retriever = STATE["r"]
    history = [{"role": t.role, "content": t.content} for t in body.history]
    question = body.question.strip()
    try:
        client = STATE.get("client")
        if not STATE["demo"] and client is None:
            yield sse("hata", {"mesaj": "Asistanın anahtarı tanımlı değil. Sedat'a haber verin."})
            return

        if STATE["demo"]:
            if not question:
                yield from (sse("metin", {"t": t}) for t in slow(
                    "**Deneme modu:** görsel alındı, ama Claude kapalı olduğu için okunamıyor. "
                    "Görselin yanına bir soru yazarsanız kitaplarda ararım."))
                yield sse("bitti", {"kaynakca": []})
                return
            query = question
        else:
            query = search_query(client, question, history, image)

        results = [] if "KONU DIŞI" in query else r.search(query, k=ask.TOP_K)

        answer: list[str] = []
        if STATE["demo"]:
            for t in demo_answer(results, image is not None):
                answer.append(t)
                yield sse("metin", {"t": t})
        else:
            text = f"{ask.format_sources(results)}\n\nSoru: {question or 'Görseldeki soruyu ya da konuyu açıkla.'}"
            content = [image, {"type": "text", "text": text}] if image else text
            with client.messages.stream(
                model=ask.MODEL, max_tokens=2000, system=ask.SYSTEM,
                messages=history + [{"role": "user", "content": content}],
                thinking={"type": "disabled"}, output_config={"effort": "low"},
            ) as stream:
                for t in stream.text_stream:
                    answer.append(t)
                    yield sse("metin", {"t": t})
                final = stream.get_final_message()
            if final.stop_reason == "refusal":
                yield sse("hata", {"mesaj": "Bu soru cevaplanamadı. Soruyu başka biçimde sormayı deneyin."})
                return

        used = sorted({int(n) for n in re.findall(r"\[(\d+)\]", "".join(answer)) if 0 < int(n) <= len(results)})
        yield sse("bitti", {"kaynakca": bibliography(results, used)})
    except Exception as e:  # akış başladıktan sonra HTTP hatası dönülemez; olayı akışa yaz
        yield sse("hata", {"mesaj": friendly_error(e)})


@app.post("/api/chat")
def chat(body: ChatIn):
    if not body.question.strip() and not body.image:
        raise HTTPException(422, "Bir soru yazın ya da görsel ekleyin.")
    image = image_block(body.image) if body.image else None
    return StreamingResponse(run_chat(body, image), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/api/sayfa")
def neighbour(gorsel: str, yon: int = 0):
    """Bir sayfa görüntüsünün kendisi (yon=0) ya da aynı kitaptaki önceki/sonraki sayfası (yon=-1/+1)."""
    idx = STATE["page_index"].get(gorsel)
    if idx is None or yon not in (-1, 0, 1):
        raise HTTPException(404, "sayfa yok")
    j = idx + yon
    pages = STATE["pages"]
    if not (0 <= j < len(pages)) or pages[j]["source"] != pages[idx]["source"]:
        raise HTTPException(404, "kitabın sonu")
    return page_info(pages[j]["image"])


@app.get("/api/durum")
def status():
    return {"hazir": True, "deneme": STATE["demo"], "parca": len(STATE["r"].chunks)}


app.mount("/media", StaticFiles(directory=PROCESSED), name="media")
app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
