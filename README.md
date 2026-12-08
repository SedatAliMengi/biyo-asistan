# Biyo-Asistan

A Turkish biology Q&A assistant for Android tablets and phones. It answers **only** from a fixed set of
textbooks, names the book and page under every answer, and lets the reader open that page inside the app.

I built it for my parents, so the interface, the prompts and most identifiers in the code are in Turkish.

## What it does

- Answers biology questions in Turkish from the indexed books only (Campbell Biology, Turkish edition, and the
  Turkish Ministry of Education biology textbooks for grades 9–12). If the books do not cover a question, it says so.
- Shows the source under each answer (book, publisher, edition, page range, chapter title) with a button that
  opens the scanned page; previous and next pages can be browsed from there.
- Accepts a photo of a question or a figure, taken with the camera or picked from the gallery.
- Accepts voice input through Android's speech recognition.
- Understands follow-up questions.
- Recognises past university-entrance exam questions (2015 and later) from the exam label printed next to
  them, and starts the answer with the official answer from the exam board's published key.

The Android app is self-contained: the interface, the book text, the search index and the page images are
inside the APK. The device only needs the internet to reach the Claude API for the answer.

## How it works

```
question ──► Claude rewrites it as a keyword search query
         ──► BM25 search over ~3,100 text chunks (on the device, in JavaScript)
         ──► top chunks + question ──► Claude Haiku writes the answer with [n] citations
         ──► citations become the source line and the "show page" buttons
```

1. **Extraction** (`scripts/extract.py`): text, printed page numbers, chapter titles, page images and figures
   are extracted from the PDFs; the text is split into chunks of about 350 words.
2. **Index** (`scripts/build_index.py`, `scripts/rag.py`): on the PC, search is hybrid: BM25 plus bge-m3
   embeddings, fused with Reciprocal Rank Fusion. The tokenizer folds Turkish diacritics and stems words to
   their first five letters.
3. **On the device** (`android/motor/motor.js`): no embedding model. Claude first turns the question into a
   keyword query (fixing typos, adding synonyms), then BM25 runs locally. If the answer would be
   "not found in the sources", the search is repeated once with twice as many chunks.
4. **Past exam questions**: the query step also reports an exam label when it sees one ("2019 AYT").
   The engine then looks the question up in a bundled set of official questions and answer keys and passes
   the closest candidates to Claude, which uses the official answer only if the question really is the same.
5. **Interface** (`web/`): plain HTML, CSS and JavaScript, shown in an Android `WebView`. The same files work
   in a browser against the development server (`scripts/server.py`, FastAPI with server-sent events).
6. **Android shell** (`android/src`): one `Activity`, no Gradle and no AndroidX. It serves the bundled files
   from a virtual HTTPS origin, opens the camera or gallery for the image button and Android speech
   recognition for the microphone button.

## Evaluation

- **Retrieval, 40 colloquial questions:** the on-device flow (Claude query + BM25) found the right page for
  40 of 40, the same as the PC's hybrid search.
- **End to end, 100 multiple-choice questions** from public Ministry of Education question banks: 72 correct.
  The errors led to a fix: questions with "I, II, III" statements were pulling the textbooks' own quiz pages
  instead of the explanatory pages. Those pages are now excluded from the index and option boilerplate is
  dropped from the query. The 72% figure predates the fix and has not been re-measured.

`android/motor/soru-testi.mjs` runs the question-bank test through the same engine the app uses (it calls the
Claude API, about 0.2 cents per question); `soru-puan.mjs` scores the saved answers for free.

## Repository layout

| Path | Contents |
|---|---|
| `scripts/` | PDF extraction, index building, PC search, development server, package builder, logo generator |
| `web/` | The interface |
| `android/` | Manifest, Java source, resources, the on-device engine (`motor/`) and the build script |
| `data/sources.yaml` | The list of books and the rules for including them |

Not in the repository: the textbook PDFs and everything derived from them (`data/raw`, `data/processed`,
`data/index`), the exam questions (`data/osym`), the API key (`.env`), the signing key and the built APK.

## Setup

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv\Scripts\python -m pip install sentence-transformers anthropic rank_bm25 pymupdf pyyaml numpy fastapi uvicorn pillow
```

Put the PDFs listed in `data/sources.yaml` under `data/raw/`, and the key in `.env`:
`ANTHROPIC_API_KEY=sk-ant-...`

```powershell
.venv\Scripts\python scripts/extract.py        # extract text, pages and figures
.venv\Scripts\python scripts/build_index.py    # build the search index
.venv\Scripts\python scripts/ask.py            # chat in the terminal
.venv\Scripts\python -m uvicorn server:app --app-dir scripts --port 8010   # development server
```

## Building the APK

```bash
bash android/derle.sh            # real app; the key from .env is written into the APK
bash android/derle.sh --deneme   # demo build that never calls Claude
HAFIF=1 bash android/derle.sh --deneme   # small build without page images, for UI checks on an emulator
```

Needs the Android SDK (build-tools 35, platform 35), a JDK (the one bundled with Android Studio is enough)
and Node. The script runs `aapt2`, `javac`, `d8`, `zipalign` and `apksigner` directly.

The API key is embedded in the APK, so the APK must not be shared outside the family; set a spending limit
for the key in the Anthropic console. `android/imza.keystore` is the signing key: without it a new build
cannot be installed over the old one.

## Limitations

- The model is Claude Haiku at low effort; it can make arithmetic mistakes, for example in inheritance
  probability questions.
- Answers depend on the OCR quality of the scanned books.
- When the sources do not contain the answer, the model sometimes answers from general knowledge and says so;
  such answers carry no source line.

## License

Biyo-Asistan is source-available under the **PolyForm Noncommercial License 1.0.0** (see [LICENSE](LICENSE)).
You are free to read, learn from, and use the code for personal and other noncommercial purposes.
**Commercial use, including selling Biyo-Asistan or any version of it, is not allowed without my permission.**

The textbooks and exam questions the app works with belong to their publishers and are not part of this
repository or covered by this license.

For commercial licensing, contact me through GitHub.

Copyright (c) 2026 Sedat Ali Mengi
