"""Uygulamadaki gerçek arama akışını ölçer: Claude soruyu arama sorgusuna çevirir, sonra kelime araması yapılır.

Yalnızca sorgu çevirme adımı Claude'a sorulur (cevap üretilmez); sonuçlar data/index/test_sorgu.json dosyasında
saklanır, tekrar çalıştırınca ücret ödenmez.

    .venv/Scripts/python scripts/test_arama_claude.py
"""
from __future__ import annotations

import json
import sys
import ask
import paket
from rag import INDEX, Retriever
from test_arama import CASES, hit

CACHE = INDEX / "test_sorgu.json"


def first_rank(chunks, options) -> int:
    for n, c in enumerate(chunks, 1):
        if hit([c], options):
            return n
    return 99


def report(name: str, runs: list[list[dict]], pc: list[list[dict]]) -> None:
    ranks = [first_rank(x, opt) for x, (_, opt) in zip(runs, CASES)]
    over = sum(len({c["id"] for c in p[:3]} & {c["id"] for c in x}) for p, x in zip(pc, runs)) / len(CASES)
    n = len(CASES)
    print(f"{name:34s} bulundu {sum(r < 99 for r in ranks)}/{n}  ilk 3'te {sum(r <= 3 for r in ranks)}/{n}  "
          f"en üstte {sum(r == 1 for r in ranks)}/{n}  bilgisayarın ilk 3'ünden {over:.2f}")


def expansions() -> dict[str, str]:
    data = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    todo = [q for q, _ in CASES if q not in data]
    if todo:
        import anthropic
        ask.load_env()
        client = anthropic.Anthropic()
        tin = tout = 0
        for q in todo:
            m = client.messages.create(model=ask.MODEL, max_tokens=200, system=paket.SEARCH_QUERY,
                                       thinking={"type": "disabled"}, output_config={"effort": "low"},
                                       messages=[{"role": "user", "content": "Kullanıcı (son soru): " + q}])
            data[q] = "".join(b.text for b in m.content if b.type == "text").strip()
            tin += m.usage.input_tokens
            tout += m.usage.output_tokens
        CACHE.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"({len(todo)} sorgu Claude'a soruldu: {tin} girdi / {tout} çıktı token, "
              f"yaklaşık {tin * 0.10 / 1e6 + tout * 0.50 / 1e6:.4f} dolar)")
    return data


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    exp = expansions()
    r = Retriever()
    pc = [r.search(q, k=8) for q, _ in CASES]
    report("bilgisayar (bge-m3)", pc, pc)
    r.model = None
    report("tablet: yalnız kelime", [r.search(q, k=10) for q, _ in CASES], pc)
    app = [r.search(f"{q} {exp[q]}", k=10) for q, _ in CASES]
    report("tablet: kelime + Claude sorgusu", app, pc)

    for (q, opt), x in zip(CASES, app):
        if not hit(x, opt):
            print("  kaçan:", q, "| sorgu:", exp[q][:110])


if __name__ == "__main__":
    main()
