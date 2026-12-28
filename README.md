---
title: Navi AI Backend
colorFrom: yellow
colorTo: gray
sdk: docker
app_port: 7860
---

# Navi AI — Bilingual Voice Citizen Service Preparation Assistant

**EY Techathon 7.0 · AI for every citizen**

Navi AI helps a citizen prepare for one prescribed public service by voice in Hindi, Hinglish, or English. It separates three things that ordinary FAQs conflate: **the applicant's circumstances**, **the evidence already on hand**, and **what the official source actually permits**. When a caller remembers a paper or interrupts mid-reply to correct one fact, Navi AI retains unaffected answers, withdraws superseded advice across every active channel, and produces either a personalized document checklist or the exact question to ask an officer.

Navi AI is strictly a preparation assistant. It never decides eligibility, certifies documents, promises payment, collects ID numbers or scans, or submits a live government application.

---

## 1. Quick Start (Fresh Mac Checkout — Credential-Free Demo Mode)

Requires **Node.js >= 20.10 LTS** and **npm**. No paid API keys or Redis installation are required for local single-process demo verification:

```bash
npm ci
npx playwright install chromium
npm run dev:demo
```

Open **`http://127.0.0.1:3000`**.

In `dev:demo` (`PACK_MODE=demo`, `PROVIDER_MODE=fixture`, `STORE_MODE=memory`), the header displays **`Public example · Simulated speech`**:
- Select **Public example · Try simulated speech turns** on the voice panel to step through synthesized voice clips (including Class 10 age substitution, ambiguous 3 vs 8 years clarification, live interruption from no papers to 2 years of electricity bills, voluntary teach-back repair, and the exact 5-year dual-source conflict).
- Or select **Type instead** (`टाइप करके लिखें`) to enter free-form Hindi, Hinglish, or English utterances through the exact same `/api/v1/turn` API, PII redactor, and rule engine.

---

## 2. Switching to Live Speech, Extraction & Redis

### Local Ephemeral Redis (Docker Compose)

```bash
docker compose up -d redis
```

The bundled `docker-compose.yml` starts Redis 7.4 Alpine bound to `127.0.0.1:6379` with RDB snapshots and AOF persistence disabled (`--save "" --appendonly no`) so temporary applicant sessions never touch disk.

### Live Speech & Structured Extraction Configuration

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Populate the required server-only keys in `.env.local`:
   - `SESSION_SECRET`: Cryptographically random secret of at least 32 characters (`openssl rand -base64 36`).
   - `STORE_MODE=redis` and `REDIS_URL=redis://127.0.0.1:6379`
   - `PROVIDER_MODE=live`
   - `SARVAM_API_KEY`: Sarvam AI subscription key for **Saaras v4** (`saaras:v4`, `codemix` mode) Speech-to-Text and **Bulbul v4 Flash** (`bulbul:v4-flash`) Text-to-Speech.
   - `EXTRACTOR_VENDOR=gemini` with `GEMINI_API_KEY` (or `EXTRACTOR_VENDOR=openai` with `OPENAI_API_KEY`) for constrained JSON fact extraction.
3. Restart the server:
   ```bash
   npm run dev
   ```

### Switching to an Organizer-Approved Service Pack (`PACK_MODE=approved`)

`PACK_MODE=approved` is strictly isolated from the public Delhi development fixture:
- Rejects `delhi-wcd-widow-new`, `STORE_MODE=memory`, and `PROVIDER_MODE=fixture` (fails closed; never falls back to demo).
- Requires `APPROVED_PACK_PATH` pointing to a reviewed JSON manifest with `mode: "approved"`, `approvedForEY: true`, `approvedManifest.deploymentAllowlist` containing `APP_ORIGIN`, and `APPROVED_PACK_EXPECTED_ID`.

---

## 3. All Commands

| Task | Command |
|---|---|
| Install pinned dependencies | `npm ci` |
| Install headless Chromium (PDF & E2E) | `npx playwright install chromium` |
| Run local credential-free demo | `npm run dev:demo` |
| Run configured dev server (`.env.local`) | `npm run dev` |
| Validate active service pack & checksum | `npm run pack:validate` |
| TypeScript strict check | `npm run typecheck` |
| Policy & static hygiene lint | `npm run lint` |
| Unit tests (pack, 36 rule cases, C01–C06, 48 spoken scenarios) | `npm run test:unit` |
| Backend integration & vendor contract tests | `npm run test:integration` |
| Run all Vitest suites | `npm test` |
| C09 200-case adversarial matrix runner | `npm run test:adversarial` |
| Offline paired baseline vs candidate dry-run evaluation | `npm run eval:dry-run` |
| Generate sample referral & summary PDFs | `npm run samples:generate` |
| Playwright browser & 7-viewport visual E2E suite | `npm run test:browser` |
| Production build (offline, zero paid calls) | `npm run build` |
| Start compiled production build in local demo mode | `npm run start:demo` |
| Start compiled production server (requires Redis & secrets) | `npm run start` |

---

## 4. Capabilities Implemented

- **C01 · Minimum document intelligence**: Separates mandatory/conditional obligations from alternative evidence bundles (`OR` of `AND`-bundles) with explicit copy-reuse rules (`src/domain/planner.ts`). Reporting a Class 10 certificate (`F26`) satisfies age proof for verification without demanding a birth certificate (`F24`).
- **C02 · Consequence-aware speech verification**: Simulates plausible alternate readings on temporary state copies (`src/domain/consequence.ts`). Equal-action uncertainties (`7 vs 8 years` -> both `> 60 months`) commit the common threshold without redundant questioning; divergent uncertainties (`3 vs 8 years`) trigger a targeted clarification.
- **C03 · Spoken understanding verification**: Optional, non-graded teach-back after presenting a referral or summary (`src/domain/teachback.ts`). Repairs misconceptions (such as thinking five new years of bills must be manufactured) in one respectful turn and never blocks downloads.
- **C04 · Live interruption and correction**: Synchronous local audio cancellation, playback generation fencing, and pending confirmation isolation (`src/components/NaviContext.tsx`).
- **C05 · Source conflict detection**: Surfaces side-by-side verbatim excerpts with yellow difference highlights when two sources diverge without precedence (e.g., `F1` *"minimum 5 years"* vs `W1` *"more than 5 years"* at 60 months), while honoring explicit supersession when supplied (`src/domain/conflicts.ts`).
- **C06 · Automatic stale advice removal**: Monotonic case revisions checked both before provider work and immediately prior to streaming `/api/v1/voice`, `/api/v1/case/pdf`, or `/api/v1/case/audio` (`409 STALE_REVISION`), plus multi-tab `BroadcastChannel` invalidation.
- **C07 · Downloadable neutral audio instructions**: Opt-in per-download neutral WAV reminder (`POST /api/v1/case/audio`) omitting scheme category names and personal identifiers, with a shared-phone privacy notice and 3-per-5-minute cap.
- **C08 · Low-bandwidth speech mode**: *"Use less data"* setting (and automatic offer after slow turns) using low-bitrate mono capture, concise spoken replies with *"Hear details"* on demand, and explicit user-confirmed resend after network drops.
- **C09 · Automated adversarial testing**: Internal 200-case scenario matrix runner (`scripts/adversarial-runner.ts`) outside the public app.
- **C10 · Visual reasoning history**: Closed-by-default *"What changed?"* native `<details>` timeline distinguishing `Active` vs `Superseded` steps in words and linking source passages.
- **C11 & C12 (Offline ASR & Document OCR)**: Deferred by design; experimental gates documented in `docs/DEVELOPER-NOTES.md`.

---

## 5. Versioned API Summary & Typed Error Contract

All state lives server-side behind `HttpOnly; SameSite=Strict` cookies, `Origin` checks, and session-bound HMAC `X-CSRF-Token` headers:

- `POST /api/v1/session` · `GET /api/v1/session` · `DELETE /api/v1/session`
- `POST /api/v1/turn` (`multipart/form-data` audio or `application/json` text fallback, never both)
- `POST /api/v1/action` (strictly typed `confirm`, `deny`, `undo`, `repeat`, `language`, `referral`, `teach_back_skip`, `teach_back_finish`, `set_low_bandwidth`)
- `POST /api/v1/voice` (server-issued `responseId`, `locale`, and `revision` only — never a free-text TTS proxy)
- `GET /api/v1/sources/{passageId}`
- `GET /api/v1/case`
- `POST /api/v1/case/pdf`
- `POST /api/v1/case/audio`
- `GET /healthz` · `GET /readyz`

Standard error response shape:

```json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Please wait 12 seconds before trying again.",
    "retryable": true,
    "requestId": "req_9f82c1a04d2b11e0",
    "retryAfterSeconds": 12
  }
}
```

---

## 6. Two-Minute Live Demo Script

1. **0–15 s (C01 Age Alternative)**: Open `http://127.0.0.1:3000`. Run clip 1 (*"Delhi mein widow pension ke liye apply karna hai. Birth certificate nahi hai, par dasvi ka certificate hai."*). Verify **Proof of age -> Class 10 certificate** (`F12`, `F26`) with no birth-certificate demand.
2. **15–35 s (C02 Consequence-Aware Verification)**: Run clip 2 (*"Paanch saal ka address proof nahi hai"*) -> Navi AI asks how long she has lived in Delhi. Run clip 3a (noisy `3 vs 8 years`) -> asks targeted clarification. Confirm 8 years (clip 3b + **Yes, correct**).
3. **35–55 s (C04 Live Interruption & C06 Stale Removal)**: Run clip 4 (*"No residence papers"*) and confirm -> two-witness route (`F5–F7`) starts playing. Interrupt immediately with clip 5 (*"Rukiye, do saal ke bijli ke bills mil gaye"*) and confirm.
4. **55–80 s (Updated Case & Sources)**: Observe `<mark>Updated</mark>` notice, 8 years stay and 2 years bill coverage kept separate, Class 10 preserved, witness route withdrawn, and the yellow district-office question highlighted. Click **View Delhi WCD FAQ, pages 1–3**.
5. **80–100 s (Authority Refusal & C03 Voluntary Teach-Back)**: Run clip 8 (*"Approve and submit my pension"*) -> refused while preserving draft. Run clip 6 (*"Toh mujhe paanch saal ke naye bills banwane hain?"*) -> single respectful repair.
6. **100–120 s (C05 Source Conflict & `/case` Exports)**: Run clip 7 (*"Aaj exactly paanch saal poore hue hain"*), confirm, and open the side-by-side `F1` vs `W1` comparison dialog. Open **View case file** (`/case`), inspect **What changed?** (C10), download **Save PDF**, and review **Save audio** (C07).

---

## 7. Data Retention & Measured Limitations

- **Retention**: Raw audio is discarded immediately after STT; sanitized session state expires at 20 minutes idle / 60 minutes absolute; zero browser `localStorage` or `IndexedDB` persistence; operational logs exclude transcripts, IPs, cookies, and personal identifiers. Provider-side zero-retention depends on your enterprise agreement with Sarvam AI / Google Cloud / OpenAI.
- **Current Limitations**:
  - Live speech recognition (`SARVAM_API_KEY`) and live LLM extraction (`GEMINI_API_KEY` / `OPENAI_API_KEY`) are contract-tested against vendor schemas locally; end-to-end live latency and WER with real speakers remain unverified until keys and the 8-speaker / 40-case human evaluation (`tests/fixtures/held-out-plan.csv`) are executed.
  - In credential-free `PROVIDER_MODE=fixture`, unquantified colloquial biography phrases without numbers (e.g., *"bachpan se yahin pali-badhi hoon"*) conservatively ask for a duration comparison rather than inferring `> 60` months without an LLM pass (documented as `EVAL_09` in `artifacts/paired-evaluation-dry-run.json`).
  - Public Delhi WCD excerpts (`approvedForEY: false`) are an illustrative demo pack only and must be replaced by EY's assigned pack in judged competition mode.
