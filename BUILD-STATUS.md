# Navi AI — Build Status

Active specification: `BUILD-WEBSITE.md` (with product name **Navi AI** per user request).
Repository remote: `https://github.com/A-P-S-Bhaidav/Navi-AI.git`

## Milestones

- [x] **M0. Workspace & Kit Inspection**
  - Read `ANTIGRAVITY-PROMPT.md`, `BUILD-WEBSITE.md`, `START-HERE.md`.
  - Inspected `data/delhi-demo.json`, `data/expected-files.json`, `design/reference.html`, `design/1440.png`, `design/390.png`, `tests/*`.
  - Verified baseline reference script: `node tests/check.mjs` (36 structured residence cases + 32 passages passed).
- [x] **M1. Project Initialization & Service Pack Module**
  - Next.js App Router + TypeScript strict + Vitest + Playwright + local fonts + `.env.example` + `docker-compose.yml`.
  - Typed service pack loader, validator, checksum verifier, and strict `demo` vs `approved` mode isolation.
- [x] **M2. Domain Rule Engine & Capabilities C01–C06, C10**
  - Pure typed state transitions & projections, PII screening/masking, bilingual Hindi/Hinglish/English normalization & deterministic/LLM extractor.
  - C01 minimum document intelligence & bundle planner, C02 consequence-aware speech verification, C03 optional teach-back, C04 interruption state, C05 source conflict detection, C06 revision invalidation, C10 redacted reasoning history.
  - Verified 99/99 unit tests (`pack.test.ts`, `domain.test.ts` 36 rule cases + capability tests, `spoken-scenarios.test.ts` 48 utterances).
- [x] **M3. Backend API, Session Security, Rate Limits & Exports (including C07)**
  - Versioned `/api/v1/*` routes, `/healthz`, `/readyz`.
  - Redis + isolated bounded memory store, CAS revisions, fencing lock, idempotency keys, atomic token-bucket rate limits & cost caps.
  - Real Sarvam Saaras v4 STT / Bulbul v4 Flash TTS + Gemini/OpenAI structured extraction adapters + deterministic fixture mode + WAV synthesizer + Chromium A4 PDF generator + C07 neutral audio export.
  - Verified 114/114 unit & integration tests passing (`npm test`, `npm run typecheck`, `npm run lint`).
- [x] **M4. Editorial Bilingual UI (`/`, `/case`) & C04, C07, C08, C10**
  - Strict `#101010` / `#F8F7F2` / `#FFDA20` 60/30/10 design system, locally hosted Inter Variable & Noto Sans Devanagari.
  - Real Web Audio waveform & MediaRecorder + live barge-in interruption, simulated speech fixture mode in demo, source reader `<dialog>` with 2-passage conflict view, optional spoken check, "What changed?" `<details>`, downloadable audio sheet (C07), low-data mode (C08), privacy & start-over dialogs.
  - Production build compiled cleanly with Next.js 16.5.3.
- [ ] **M5. C09 Adversarial Testing, Offline Evaluation CLI & Full Test Matrix**
  - 36 reference rule cases, 48 spoken scenario tests, 40-item acceptance suite, 200-case C09 adversarial runner, dry-run paired baseline-vs-candidate evaluator.
- [ ] **M6. Multi-Viewport Browser Verification, Refinements & Final Handoff**
  - Production build check, multi-viewport screenshots (`320x640`, `390x844`, `768x1024`, `1024x768`, `1440x900`, `1920x1080`, `844x390`), live browser inspection, sample PDFs, final git commits.

## Verified Commands

- `node ../tests/check.mjs` — PASS (36 residence cases, 32 demo passages)

## Pending External Dependencies / Blockers

- Live provider API keys (`SARVAM_API_KEY`, `GEMINI_API_KEY` / `OPENAI_API_KEY`) are not present in the local environment; live vendor calls remain unverified while deterministic contract tests and `PROVIDER_MODE=fixture` run locally.
- Official EY organizer-approved service pack is not supplied yet; `PACK_MODE=approved` is tested with synthetic approved fixtures and fails closed without an approved manifest.
