# Manhwa Context Extractor

Local-first application that extracts text from reviewed image boxes using
Tesseract and visual context using Ollama + `gemma4:31b-cloud`, for human review and downstream chapter-level
summarization.

This repository is being built incrementally, phase by phase. See
`docs/PRD.md`, `docs/ARCHITECTURE.md`, and `AGENTS.md` for the full plan.

**Current status: Phases 0–10 complete; Script Studio integration is implemented.**
The app includes a review-first OpenCV/Tesseract text workflow, visual context
extraction, chapter context and export, plus an optional Gemini-powered Script Studio for
analyzing user-written final scripts and generating segment audio.

## Requirements

- Python 3.11+
- Node.js 20.19+ (required by the current Vite version)
- [Ollama](https://ollama.com) configured for visual context extraction.
- Tesseract OCR with English and Indonesian language data (`eng`, `ind`).
- Optional Gemini API key for Script Studio analysis and TTS.

## Backend (FastAPI)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env           # adjust if needed
uvicorn app.main:app --reload --port 8000
```

Install the Tesseract system binary and language packs separately. On macOS:
`brew install tesseract tesseract-lang`; on Debian/Ubuntu:
`sudo apt install tesseract-ocr tesseract-ocr-eng tesseract-ocr-ind`.
OpenCV proposes boxes first; Tesseract does not read them until the user has
reviewed the boxes and started chapter OCR.
The OCR review screen also provides a persistent per-chapter prose summary,
`@` character-name autocomplete, an optional whole-chapter draft from the
configured Ollama summary model (default `gemma4:e2b`), and a TXT export with
`[Speaker]` / `[Speaker-inner]` dialogue tags. Export requires a summary for
each selected chapter.

Health check: http://localhost:8000/health

Run tests:

```bash
cd backend
pytest
```

## Frontend (React + TypeScript + Vite)

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:5173 — Vite proxies API requests through `/api` to
the backend on port 8000, avoiding browser CORS and localhost isolation
issues. Restart the Vite dev server after changing `vite.config.ts`.

### Run both services from the repository root

After installing frontend dependencies and preparing the backend environment,
start both development servers with:

```bash
npm run dev
```

The root launcher uses `backend/.venv` when present, starts FastAPI on
`http://127.0.0.1:8000`, and starts Vite on `http://127.0.0.1:5173`. Press
Ctrl+C to stop both. To run only one service, use `npm run dev:backend` or
`npm run dev:frontend`.

### Optional Gemini Script Studio

Set `GEMINI_API_KEY` in `backend/.env`, then open a chapter and choose
**Script / TTS** on a project folder, then upload one `.txt` file with
the completed narration for the entire manhwa title. Gemini only analyzes
its scenes and delivery and generates audio from its segments. The final script is saved locally as JSON. Analysis and TTS send script
text and delivery instructions to Google's Gemini API. TTS jobs recover
from backend restarts. Export is a ZIP containing WAV files,
`segments.json`, and `subtitles.srt`.

## Project layout

```text
manhwa-context/
├── backend/    FastAPI app, services, tests
├── frontend/   React + TypeScript UI
├── data/       chapters / results / exports (filesystem persistence, no DB)
├── prompts/    LLM prompt templates
├── docs/       PRD, architecture, development notes
└── AGENTS.md   rules for AI coding agents working on this repo
```

## Principles (see AGENTS.md for the full list)

- Local-first: filesystem persistence; no database, Docker, or auth.
- Tesseract reads text only from human-reviewed regions; Ollama is used for visual context.
- Gemini is an optional provider for Script Studio analysis and TTS only.
- AI output is never ground truth — every field is human-editable, and raw
  model output is never overwritten by corrections.
- Implement phases strictly in order; do not skip ahead.
