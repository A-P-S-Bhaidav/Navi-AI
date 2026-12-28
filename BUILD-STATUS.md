# Navi AI — Build Status

Active specification: `BUILD-WEBSITE.md` (with product name **Navi AI** per user request; `ROUND_1_IDEA_ONLY` lifted).
Repository remote: `https://github.com/A-P-S-Bhaidav/Navi-AI.git`

## Milestones

- [x] **M0. Workspace & Kit Inspection**
  - Read `ANTIGRAVITY-PROMPT.md`, `BUILD-WEBSITE.md`, `START-HERE.md` completely.
  - Inspected `data/delhi-demo.json`, `data/expected-files.json`, `design/reference.html`, `design/1440.png`, `design/390.png`, `tests/*`.
  - Verified baseline reference script: `node ../tests/check.mjs` (36 structured residence cases + 32 demo passages passed).
- [x] **M1. Project Initialization & Service Pack Module** (`834d6a2`)
  - Next.js 16.5.3 App Router + TypeScript strict + Vitest + Playwright + locally bundled Inter Variable & Noto Sans Devanagari Variable fonts + `.env.example` + `docker-compose.yml` (Redis 7.4 ephemeral, `--save "" --appendonly no`).
  - Typed service pack loader (`src/services/packLoader.ts`), Zod schema validator (`src/services/schema.ts`), SHA-256 checksum verifier, passage resolver (`src/services/sourceResolver.ts`), and strict `demo` vs `approved` mode isolation.
- [x] **M2. Domain Rule Engine & Capabilities C01–C06, C10** (`70607b2`)
  - Pure typed state transitions & projections (`src/domain/engine.ts`), deterministic PII screening/masking (`src/domain/redaction.ts`), bilingual Hindi/Hinglish/English normalization (`src/domain/normalizer.ts`).
  - **C01** minimum document intelligence & alternative bundle planner (`src/domain/planner.ts`), **C02** consequence-aware speech verification (`src/domain/consequence.ts`), **C03** optional non-graded teach-back (`src/domain/teachback.ts`), **C04** interruption state preservation, **C05** dual-passage source conflict detection (`src/domain/conflicts.ts`), **C06** monotonic revision invalidation, **C10** redacted reasoning history.
- [x] **M3. Backend API, Session Security, Rate Limits & Exports (including C07)** (`8bf7e8b`)
  - Versioned `/api/v1/session`, `/api/v1/turn`, `/api/v1/action`, `/api/v1/voice`, `/api/v1/sources/[passageId]`, `/api/v1/case`, `/api/v1/case/pdf`, `/api/v1/case/audio`, plus `/healthz` and `/readyz`.
  - Redis Lua CAS + atomic token-bucket rate limiter (`RedisSessionStore`) and isolated bounded single-process `MemorySessionStore` (`src/server/store.ts`).
  - Real Sarvam AI **Saaras v4** (`saaras:v4`, `codemix` mode) STT, **Bulbul v4 Flash** (`bulbul:v4-flash`) TTS, and Gemini/OpenAI structured extraction adapters alongside deterministic `PROVIDER_MODE=fixture` (`src/providers/adapters.ts`), WAV synthesizer (`src/providers/wav.ts`), Chromium A4 bilingual PDF generator (`src/print/pdfGenerator.ts`), and **C07** opt-in neutral audio reminder export.
- [x] **M4. Editorial Bilingual UI (`/`, `/case`) & C04, C07, C08, C10** (`0cfecd2`)
  - Strict `#101010` (60%) / `#F8F7F2` (30%) / `#FFDA20` (10%) editorial palette, zero external font/analytics CDNs, zero emoji.
  - Real Web Audio analyser waveform & MediaRecorder + `<15ms` synchronous barge-in interruption (**C04**), simulated speech drawer in demo fixture mode, native `<dialog>` source reader with 2-passage conflict view (**C05**), optional spoken check (**C03**), closed-by-default *"What changed?"* `<details>` (**C10**), downloadable neutral audio sheet (**C07**), *"Use less data"* low-bandwidth speech mode & user-confirmed reconnect hold (**C08**), privacy & start-over dialogs.
  - **C11** (offline ASR) and **C12** (document OCR) deferred by design; experimental gates documented in `docs/DEVELOPER-NOTES.md`.
- [x] **M5. C09 Adversarial Testing, Offline Evaluation CLI & Full Test Matrix**
  - **C09** 200-case adversarial runner (`scripts/adversarial-runner.ts`) -> **200/200 passed** (`artifacts/adversarial-report.json`, `artifacts/scenario-matrix-observed.csv`).
  - Offline paired baseline-vs-candidate evaluation CLI (`scripts/evaluate.ts`) -> **PASS** (`8/9` candidate exact cases vs `6/9` naive baseline, `0` stale actions, `0` unauthorized decisions; `artifacts/paired-evaluation-dry-run.json`).
  - Real Chromium A4 sample PDF generator (`scripts/generate-samples.ts`) -> `artifacts/sample-mock-referral.pdf` (276,869 bytes) and `artifacts/sample-mock-summary.pdf` (51,238 bytes).
- [x] **M6. Multi-Viewport Browser Verification, Design Refinements & Final Handoff**
  - Playwright E2E & multi-viewport suite (`tests/browser/navi-ai.spec.ts`) -> **3/3 passed** across all 7 required viewports (`320×640`, `390×844`, `844×390`, `768×1024`, `1024×768`, `1440×900`, `1920×1080`) with zero horizontal overflow.
  - Live interactive browser QA across desktop (`1440×900`) and mobile (`390×844`) viewports verified zero console/page errors and led to targeted refinements: single `<h1>` per route (`<h2>` modal dialog titles), sticky desktop voice column keeping primary speech controls above the `1440×900` fold, distinct `.meaning-toggle-btn` vs `.source-link-btn` styling, human-readable bilingual labels in *"What changed?"*, and `{ active: false }` `200 OK` on cold unauthenticated session checks.

## Verified Commands & Actual Results

| Command | Result | Details |
|---|---|---|
| `node ../tests/check.mjs` | **PASS** | 36 structured residence cases, 32 demo passages |
| `npm run pack:validate` | **PASS** | `delhi-wcd-widow-new@demo.2026-12-27.2`, SHA-256 verified |
| `npm run lint` | **PASS** | `tsc --noEmit` + static policy & palette/branding lint guard |
| `npm run typecheck` | **PASS** | Zero TypeScript strict errors |
| `npm test` | **PASS (114/114)** | 5 suites: `pack.test.ts` (8), `domain.test.ts` (43), `spoken-scenarios.test.ts` (48), `providers-contract.test.ts` (5), `api-security-and-routes.test.ts` (10); 0 failed, 0 skipped |
| `npm run test:adversarial` | **PASS (200/200)** | All 200 C09 scenario matrix cases passed, 0 failed |
| `npm run eval:dry-run` | **PASS** | Paired dry-run: Candidate `8/9` vs Baseline `6/9`, `0` stale actions, `0` unauthorized decisions |
| `npm run samples:generate` | **PASS** | Generated `sample-mock-referral.pdf` & `sample-mock-summary.pdf` via headless Chromium |
| `npm run build` | **PASS** | Next.js 16.5.3 production build, 0 warnings |
| `npm run test:browser` | **PASS (3/3)** | Multi-viewport overflow checks (7 sizes), full worked correction story, C01–C10, PDF & WAV exports, multi-context session isolation |

## Pending External Dependencies / Items Requiring Organizer or Live Credentials

1. **Live Speech & LLM API Keys (`PROVIDER_MODE=live`)**: `SARVAM_API_KEY` and `GEMINI_API_KEY` / `OPENAI_API_KEY` are not present in this local workspace. Vendor request/response schemas, timeouts, and circuit-breaker fallbacks are verified by contract tests (`tests/integration/providers-contract.test.ts`), while live vendor network latency and live microphone transcription require real keys in `.env.local`.
2. **Redis Daemon for Multi-Instance / Production Mode (`STORE_MODE=redis`)**: Docker / local `redis-server` is not running on this host; local single-process verification uses `STORE_MODE=memory` (`npm run dev:demo` / `npm run start:demo`), while `RedisSessionStore` and `docker-compose.yml` are ready for `docker compose up -d redis`.
3. **EY Organizer-Approved Service Pack (`PACK_MODE=approved`)**: The public Delhi WCD fixture (`approvedForEY: false`) is strictly isolated to `PACK_MODE=demo`. Deploying in judged competition mode requires supplying the official organizer-approved pack manifest via `APPROVED_PACK_PATH` and `APPROVED_PACK_EXPECTED_ID`.
4. **Human Speaker Evaluation (`8 speakers × 5 tasks = 40 paired trials`)**: `npm run eval:dry-run` verifies the paired evaluator and reports developer dry-run metrics (`artifacts/paired-evaluation-dry-run.json`), which must not be cited as human speaker study results until real volunteer speaker recordings are run against `tests/fixtures/held-out-plan.csv`.
