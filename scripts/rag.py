"""Arama (retrieval) çekirdeği: Türkçe normalizasyon, BM25 + vektör araması, sonuç birleştirme.

build_index.py dizini üretir, ask.py ve ileride sunucu bu modülü kullanır.
"""
from __future__ import annotations

import json
import os
import re
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
PROCESSED = ROOT / "data" / "processed"
INDEX = ROOT / "data" / "index"

MODELS = ROOT / "data" / "models"
EMBED_MODEL = "bge-m3"  # BAAI/bge-m3, data/models/bge-m3 altına indirilir (README)
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # model yerelde; kütüphane internete çıkıp takılmasın
STEM_LEN = 5      # Türkçe için "ilk 5 harf" kökleme: mitokondrinin -> mitok
RRF_K = 60        # Reciprocal Rank Fusion sabiti

_FOLD = str.maketrans({"ç": "c", "ğ": "g", "ı": "i", "ö": "o", "ş": "s", "ü": "u", "â": "a", "î": "i", "û": "u"})
_STOP = set("""ve veya ile de da ki bu şu o bir için gibi daha en çok ise ya hem ne mi mı mu mü
olan olarak olur olup her kadar sonra önce göre ancak fakat ama the of and""".split())


def tr_lower(text: str) -> str:
    return text.replace("I", "ı").replace("İ", "i").lower()


def tokenize(text: str) -> list[str]:
    """Küçük harf + aksan katlama (ı/i, ş/s ...) + ilk 5 harf. PDF'te İ'nin I çıkması da böylece etkisiz."""
    words = re.findall(r"\w+", tr_lower(text))
    out = []
    for w in words:
        if w in _STOP or len(w) < 2 or w.isdigit():
            continue
        out.append(w.translate(_FOLD)[:STEM_LEN])
    return out


def read_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


class Retriever:
    def __init__(self, load_model: bool = True):
        from rank_bm25 import BM25Okapi

        self.chunks = read_jsonl(PROCESSED / "chunks.jsonl")
        meta = json.loads((INDEX / "meta.json").read_text(encoding="utf-8"))
        if meta["chunk_ids"] != [c["id"] for c in self.chunks]:
            raise RuntimeError("Dizin eski: önce scripts/build_index.py çalıştır.")
        self.emb = np.load(INDEX / "embeddings.npy").astype(np.float32)
        self.bm25 = BM25Okapi([tokenize(c["text"]) for c in self.chunks])

        self.figures = defaultdict(list)  # sayfa görüntüsü -> o sayfadaki şekiller
        for f in read_jsonl(PROCESSED / "figures.jsonl"):
            self.figures[f["page_image"]].append(f)

        self.model = None
        if load_model:
            from sentence_transformers import SentenceTransformer
            self.model = SentenceTransformer(str(MODELS / meta["model"]), device="cpu")

    def search(self, query: str, k: int = 8, pool: int = 40) -> list[dict]:
        bm = self.bm25.get_scores(tokenize(query))
        bm_rank = np.argsort(-bm)[:pool]

        scores: dict[int, float] = defaultdict(float)
        for r, i in enumerate(bm_rank):
            if bm[i] > 0:
                scores[int(i)] += 1 / (RRF_K + r)
        if self.model is not None:
            q = self.model.encode([query], normalize_embeddings=True)[0]
            sim = self.emb @ q
            for r, i in enumerate(np.argsort(-sim)[:pool]):
                scores[int(i)] += 1 / (RRF_K + r)

        results = []
        for i, s in sorted(scores.items(), key=lambda x: -x[1])[:k]:
            c = dict(self.chunks[i])
            c["score"] = round(s, 4)
            c["figures"] = [f for img in c["page_images"] for f in self.figures.get(img, [])]
            results.append(c)
        return results


def cite(c: dict) -> str:
    pages = [p for p in c["pages"] if p]
    if not pages:
        return c["source_name"]
    if not pages[0].isdigit():  # "Sözlük" gibi numarasız bölüm
        return f'{c["source_name"]}, {pages[0]}'
    return f'{c["source_name"]}, s. {"-".join(dict.fromkeys([pages[0], pages[-1]]))}'
