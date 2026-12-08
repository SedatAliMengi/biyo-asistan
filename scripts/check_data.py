"""Veri ve dizin bütünlük kontrolü. extract.py / build_index.py sonrası çalıştır.

Kullanım:  .venv/Scripts/python scripts/check_data.py
"""
from __future__ import annotations

import collections
import json
import random
import sys

import fitz
import numpy as np

from rag import INDEX, PROCESSED, read_jsonl

RAW = {"meb-09": "raw/ogm/biyoloji-09.pdf", "meb-10": "raw/ogm/biyoloji-10.pdf",
       "meb-11": "raw/ogm/biyoloji-11.pdf", "meb-12": "raw/ogm/biyoloji-12.pdf",
       "campbell": "raw/sabit/campbell-biyoloji.pdf"}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ch = read_jsonl(PROCESSED / "chunks.jsonl")
    pg = read_jsonl(PROCESSED / "pages.jsonl")
    fg = read_jsonl(PROCESSED / "figures.jsonl")
    emb = np.load(INDEX / "embeddings.npy").astype(np.float32)
    meta = json.loads((INDEX / "meta.json").read_text(encoding="utf-8"))

    print("parça/vektör eşleşmesi:", meta["chunk_ids"] == [c["id"] for c in ch] and len(ch) == emb.shape[0], emb.shape)
    norms = np.linalg.norm(emb, axis=1)
    print("NaN vektör:", bool(np.isnan(emb).any()), "| norm min/max:", round(float(norms.min()), 3), round(float(norms.max()), 3))
    print("yinelenen id:", len(ch) - len({c["id"] for c in ch}))
    wc = [len(c["text"].split()) for c in ch]
    print("kelime min/ort/max:", min(wc), round(sum(wc) / len(wc)), max(wc), "| <30 kelime:", sum(w < 30 for w in wc))
    print("sayfa etiketi olmayan parça:", sum(not any(c["pages"]) for c in ch))
    print("'.....' kalan parça:", sum("....." in c["text"] for c in ch))
    miss = [x["image"] for x in fg + pg if not (PROCESSED / x["image"]).exists()]
    print("eksik görsel dosyası:", len(miss), miss[:3])
    print("neredeyse boş sayfa:", dict(collections.Counter(p["source"] for p in pg if len(p["text"]) < 50)))
    covered = {(c["source"], p) for c in ch for p in c["pdf_pages"]}
    unc = [(p["source"], p["pdf_page"]) for p in pg if len(p["text"]) >= 50 and (p["source"], p["pdf_page"]) not in covered]
    print("parçaya girmemiş dolu sayfa:", len(unc), unc[:5])
    print("şekil:", len(fg), "| açıklamalı:", sum(bool(f["caption"]) for f in fg), dict(collections.Counter(f["source"] for f in fg)))
    random.seed(1)
    print("campbell şekil örnekleri:", *random.sample([f["caption"][:70] for f in fg if f["source"] == "campbell"], 6), sep="\n   ")

    # basılı sayfa numarası: sayfanın üst/alt kenarındaki sayı, verdiğimiz etiketle aynı mı
    # (çift sayfalarda "a" = sol yarı, "b" = sağ yarı)
    for sid, f in RAW.items():
        doc = fitz.open(PROCESSED.parent / f)
        ok = tot = 0
        bad = []
        for p in pg:
            if p["source"] != sid or not (p["page_label"] or "").isdigit():
                continue
            page = doc[p["pdf_page"] - 1]
            r = page.rect
            mid = (r.x0 + r.x1) / 2
            half = p["image"][-5]
            x_lo, x_hi = (r.x0, mid) if half == "a" else (mid, r.x1) if half == "b" else (r.x0, r.x1)
            nums = [w for x0, y0, x1, y1, w, *_ in page.get_text("words")
                    if w.isdigit() and len(w) <= 4 and x_lo <= x0 and x1 <= x_hi
                    and (y0 > 0.92 * r.height or y1 < 0.07 * r.height)]
            if nums:
                tot += 1
                if p["page_label"] in nums:
                    ok += 1
                else:
                    bad.append((p["pdf_page"], p["page_label"], nums))
        print(f"sayfa no doğrulama {sid}: {ok}/{tot}", "| uyuşmayan örnek:" if bad else "", bad[:6] if bad else "")


if __name__ == "__main__":
    main()
