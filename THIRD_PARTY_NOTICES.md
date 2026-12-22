# Third-party notices

Studiolo intends to ship under the MIT license (see `docs/adr/0009-mit-license.md`). This repository vendors the third-party material below. Each item keeps its own license.

| Component | Path | License | Source |
|---|---|---|---|
| impeccable design skill, agents and launcher (v0.1.51), incl. `scripts/data/font-index.json` | `.claude/skills/impeccable/`, `.claude/agents/impeccable-*.md` | Apache-2.0 (full text: `.claude/skills/impeccable/LICENSE`) | https://github.com/pbakaus/impeccable |
| modern-screenshot (UMD build bundled by impeccable) | `.claude/skills/impeccable/scripts/modern-screenshot.umd.js` | MIT | https://github.com/qq15725/modern-screenshot |

The impeccable engine binary is not vendored. It downloads to the user's home folder on first run.

When you add a dependency that is copied into the repo (not installed by a package manager), add a row here in the same PR.

## Installed runtime dependencies (not vendored)

Listed for transparency; licenses are read from each package's installed metadata and are compatible with distributing Studiolo under MIT.

| Package | Version | License | Used for |
|---|---|---|---|
| pydantic-ai-slim (with the openai and anthropic extras) | 2.77.0 | MIT | Agent runtime (Distiller) |
| trafilatura | 2.4.0 | Apache-2.0 | Readable-text extraction in capture |
| keyring | 25.7.0 | MIT | API keys in the OS keychain |
| httpx | 0.29.0 | BSD-3-Clause | Safe page fetching |
| fastembed (optional `embeddings` extra) | 0.9.1 | Apache-2.0 | Local embeddings for hybrid search |
| onnxruntime | 1.32.0 | MIT | Runs the local model that finds tools |
| tokenizers | 0.23.3 | Apache-2.0 | Text preparation for the local model |
| numpy | 2.5.5 | BSD-3-Clause | Vector maths for the tool index |
| pypdf (with the crypto extra) | 7.4.0 | BSD-3-Clause | Text of attached PDF files |
| python-docx | 1.2.0 | MIT | Text of attached Word files |
| lxml | 6.2.1 | BSD-3-Clause; its wheels bundle libxml2 and libxslt (MIT), zlib (Zlib) and iconv (LGPL-2.1) | XML parsing under python-docx and trafilatura |

## Downloaded by the app (not in the repo or the installer)

| Model | Revision | License | Source |
|---|---|---|---|
| paraphrase-multilingual-MiniLM-L12-v2 (8-bit ONNX) | `e8f8c211226b894fcb81acc59f3b34ba3efd5f42` | Apache-2.0 | https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2 |
