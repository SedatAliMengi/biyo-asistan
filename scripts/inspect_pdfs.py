"""Quick check of source PDFs: page count, text layer, images, edition year hints."""
import re, sys, glob, os
import fitz

YEAR_RE = re.compile(r"(?:bask[ıi]|bas[ıi]m|ISBN|20[12]\d)", re.I)

for path in sorted(glob.glob(os.path.join(sys.argv[1], "**", "*.pdf"), recursive=True)):
    doc = fitz.open(path)
    n = doc.page_count
    sample = [p for p in (5, n // 3, n // 2, 2 * n // 3) if p < n]
    chars = [len(doc[p].get_text().strip()) for p in sample]
    imgs = sum(len(doc[p].get_images()) for p in sample)
    print(f"\n=== {os.path.basename(path)}  pages={n}  text_chars@{sample}={chars}  images_in_sample={imgs}")
    # look for imprint/edition info in first 6 and last 3 pages
    for p in list(range(min(6, n))) + list(range(max(0, n - 3), n)):
        lines = [l.strip() for l in doc[p].get_text().splitlines() if YEAR_RE.search(l)]
        lines = [l for l in lines if len(l) < 160][:8]
        if lines:
            print(f"  p{p+1}: " + " | ".join(lines))
