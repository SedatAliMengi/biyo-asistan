"""chunks.jsonl -> data/index/ (bge-m3 vektörleri). BM25 yüklenirken anında kurulur.

Kullanım:  .venv/Scripts/python scripts/build_index.py
"""
from __future__ import annotations

import json
import sys
import time

import numpy as np

from rag import EMBED_MODEL, INDEX, MODELS, PROCESSED, read_jsonl  # önce: HF_HUB_OFFLINE ayarlar
from sentence_transformers import SentenceTransformer


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    chunks = read_jsonl(PROCESSED / "chunks.jsonl")
    print(f"{len(chunks)} parça, model {EMBED_MODEL}")

    import torch
    device = "cuda" if torch.cuda.is_available() else "cpu"  # işlemcide ~75 dk, ekran kartında birkaç dk
    print(f"cihaz: {device}")
    model = SentenceTransformer(str(MODELS / EMBED_MODEL), device=device)
    if device == "cuda":
        model.half()
    model.max_seq_length = 512
    # kaynak adı da vektöre girsin: "Campbell'da ..." gibi sorulara yardım eder
    texts = [f'{c["source_name"]}\n{c["text"]}' for c in chunks]

    t0 = time.time()
    emb = model.encode(texts, batch_size=16, normalize_embeddings=True, show_progress_bar=True)
    print(f"vektörleme {time.time() - t0:.0f} sn")

    INDEX.mkdir(parents=True, exist_ok=True)
    np.save(INDEX / "embeddings.npy", emb.astype(np.float16))
    (INDEX / "meta.json").write_text(json.dumps(
        {"model": EMBED_MODEL, "dim": int(emb.shape[1]), "chunk_ids": [c["id"] for c in chunks]},
        ensure_ascii=False), encoding="utf-8")
    print(f"kaydedildi -> {INDEX}")


if __name__ == "__main__":
    main()
