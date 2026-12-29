# Navi AI — Complete Setup, Deployment, Release Gates & Rollback Runbook

This runbook documents every supported runtime configuration of **Navi AI** (`main` · Revision 3), including credential-free local runs, Docker Compose (`Redis` + `PostgreSQL/pgvector` + background worker), EY Techathon 7.0 competition mode (`PACK_MODE=approved`), general conversational + paperwork deployment on Vercel, browser-local document reading, typed agentic portal tools (`Guidance | Draft | Assisted entry | Authorized submission | Practice`), distributed Sarvam ₹1,000 budget controls (`RedisBudgetDriver`), and rollback procedures.

> **Zero-Spend Safety Default:** Autonomous builds, CI, Playwright runs, and local demos execute with `PROVIDER_MODE=fixture`, `PAID_PROVIDER_KILL_SWITCH=true`, and `ENABLE_PAID_SARVAM=false` (`₹0.00` live vendor spend). Never enable live paid keys without confirming your current Sarvam dashboard balance and setting explicit caps first.

---

## 1. Prerequisites (macOS / Linux)

- **Node.js:** `>= 20.10.0` LTS (`node --version`)
- **npm:** `>= 10` (`npm --version`)
- **Headless Chromium (for A4 PDF generation & Playwright E2E):** `npx playwright install chromium`
- **Optional (for distributed persistence & knowledge indexing):** Docker Desktop / Docker Compose v2 (`docker compose version`)

---

## 2. Deployment Modes & Capability Matrix

| Capability | `general` (`DEPLOYMENT_POLICY=general`) | `simulation` (`DEPLOYMENT_POLICY=simulation`) | `competition` (`PACK_MODE=approved`) |
|---|---|---|---|
| Open general conversation (math, units, explanations, translations) | **Enabled** | **Enabled** | **Disabled** (strictly scoped to assigned pack) |
| Reviewed multi-service packs (`Delhi`, `Passport`, `PAN`) | **Enabled** (verified SHA-256 digests) | **Enabled** | **Disabled** (only 1 pinned approved pack) |
| Dynamic official-source HTTPS research (unregistered public services) | **Enabled** (allowlisted public domains + durable index) | **Enabled** | **Disabled** |
| Synthetic 4th service (`River Library .invalid`) & practice simulator | **Disabled** (`0` practice UI/flags) | **Enabled** | **Disabled** |
| Browser-local document reading (`ENABLE_PERSONAL_UPLOADS=false`) | **Enabled** (`0` file bytes sent to server) | **Enabled** | **Disabled** unless `ALLOW_APPROVED_UPLOADS=true` |
| Consented server PDF/OCR (`ENABLE_PERSONAL_UPLOADS=true`) | Opt-in per session (`403` when `false`) | Opt-in per session | **Disabled** (`403`, UI absent) |
| Typed portal tools (`list_portal_capabilities`, `generate_submission_draft`, `prepare_portal_handoff`) | `Guidance` + `Draft` (`0` real portal writes) | `Guidance` + `Draft` + `Practice` (`127.0.0.1:3200` sandbox receipt) | **Disabled** (`403`, UI absent) |
| Optional MV3 extension single-use pairing | **Disabled** (`allowExtensionPairing: false`) | **Enabled** (`127.0.0.1:3200`) | **Disabled** |
| Distributed provider budget (`RedisBudgetDriver`) | Required in `STORE_MODE=redis` (fails closed on outage) | Memory / FileLocked / Redis | Required (`STORE_MODE=redis`) |
| Missing / withdrawn / tampered pack fallback | Rejects invalid digest or future verification date | Rejects invalid digest | **Fails closed (`503`)** |
| Session idle / max TTL | `10m` (`600s`) / `60m` (`3600s`) | `10m` / `60m` | `10m` / `60m` |

### Per-Service Portal Capability Tiers (`src/portal/agenticTools.ts`)

| Service / Domain | Capability Tier | Cited Answers & Checklist | Printable Draft & Neutral Audio | Document Review | Official Handoff / Submission Behavior |
|---|---|---|---|---|---|
| `delhi-wcd-widow-new` (`demo.2026-12-27.2`) | `Draft` + `Guidance` | Yes (`32` passages, `9` rows, `F1/W1` conflict) | Yes | Browser-local default (`0` server bytes) | Non-sensitive draft + `edistrict.delhigovt.nic.in` handoff (`0` portal writes) |
| `in-passport-adult-fresh` (`reviewed.2026-12-28.1`) | `Draft` + `Guidance` | Yes (`6` MEA passages; real SHA-256 `3ba564aa...`) | Yes | Browser-local default | Non-sensitive draft + `passportindia.gov.in` handoff; live filing refused (`0` portal writes) |
| `in-pan-individual-correction` (`reviewed.2026-12-28.1`) | `Draft` + `Guidance` | Yes (`5` Rule 114(4) passages; real SHA-256 `c4ef87ac...`) | Yes | Browser-local default | Non-sensitive draft + `tin.tin.nsdl.com` / `incometaxindia.gov.in` handoff (`0` portal writes) |
| `river-library-membership` (`sim.2026-12-28.2`, `.invalid`) | `Practice` (`simulation` only) | Yes (`RL1–RL7`, `RL3` exemption) | Yes (labeled practice) | Browser-local / local | Single-use payload-digest-bound approval grant -> isolated `127.0.0.1` sandbox receipt |
| Dynamic official public services (`gov.in`, `nic.in`, `gov.uk`, etc.) | `Guidance` | Live HTTPS fetch + passage extraction + durable cache | Cited summary | Browser-local manual/file | Verified official domain link + unresolved questions clearly labeled |

---

## 3. Versioned Environment Configuration Reference

Never commit `.env.local` or print secret values in logs. Copy `.env.example` to `.env.local`:

| Variable | Purpose | Required Mode | Safe Default | Where to Obtain / Local Command |
|---|---|---|---|---|
| `DEPLOYMENT_POLICY` | Active policy (`general`, `competition`, `simulation`) | All | `general` | Chosen per environment (`PACK_MODE=approved` forces `competition`) |
| `PACK_MODE` | `demo` (bundled packs) or `approved` (pinned EY manifest) | All | `demo` | Set `approved` only when organizer supplies signed pack |
| `APPROVED_PACK_PATH` | Filesystem path to EY-approved JSON pack | `competition` | *(empty)* | Organizer-supplied manifest path |
| `APPROVED_PACK_EXPECTED_ID` | Expected `id` inside approved JSON manifest | `competition` | *(empty)* | Organizer-supplied service ID |
| `APP_ORIGIN` | Canonical origin enforced on `Origin` header & cookies | All | `http://127.0.0.1:3000` | Local `http://127.0.0.1:3000` or your exact `https://<app>.vercel.app` |
| `SESSION_SECRET` | HMAC secret (`>= 32` chars) for session hashes & CSRF | `live` / Prod | *(empty in template)* | Generate via `openssl rand -base64 36` |
| `SESSION_IDLE_TTL_SECONDS` | Private case idle expiration (`L01–L04`) | All | `600` (10 min) | Keep `600` |
| `SESSION_ABSOLUTE_TTL_SECONDS` | Absolute maximum private session lifetime | All | `3600` (60 min) | Keep `3600` |
| `STORE_MODE` | `memory` (local single-process) or `redis` (ephemeral distributed) | `redis` in Prod | `memory` | Local Docker Redis or Upstash Redis TLS URL |
| `REDIS_URL` | Ephemeral Redis connection URI | `STORE_MODE=redis` | `redis://127.0.0.1:6379` | Upstash Console (`rediss://default:<token>@<host>:6379`) |
| `DATABASE_URL` | Durable PostgreSQL + `pgvector` for public knowledge & budget ledger | Worker / Prod KB | `postgresql://navi:navi_local_dev@127.0.0.1:5432/navi_public_kb` | Local `docker compose up -d postgres` or Neon / Supabase Postgres |
| `PROVIDER_MODE` | `fixture` (zero-cost deterministic) or `live` | `live` for real mic/TTS | `fixture` | Keep `fixture` until pilot caps are verified |
| `PAID_PROVIDER_KILL_SWITCH` | Master emergency shutoff (`true` blocks all paid calls) | All | `true` | Flip to `false` only during authorized live pilot |
| `ENABLE_PAID_SARVAM` | Enables paid Sarvam STT/TTS calls when kill switch is `false` | Live voice | `false` | Flip to `true` only during authorized live pilot |
| `ENABLE_REMOTE_DOCUMENT_AI` | Cloud document OCR fallback for single consented pages | Optional | `false` | Keep `false` (local `unpdf` + offline Tesseract need `0` credits) |
| `ENABLE_PERSONAL_UPLOADS` | Permits user file uploads on public internet hosts | Optional | `false` | Keep `false` until privacy/DPA signoff |
| `SARVAM_PROJECT_BUDGET_INR` | Total project Sarvam budget ceiling | All | `1000` | Matches ₹1,000 Sarvam credit pool |
| `SARVAM_JUDGING_RESERVE_INR` | Locked reserve unavailable during development | All | `200` | Leaves `₹800` max development envelope |
| `UNLOCK_JUDGING_RESERVE` | Operator-only switch to unlock `₹200` judging reserve | Judging day | `false` | Set `true` only immediately prior to live judging |
| `SARVAM_CONFIRMED_WALLET_BALANCE_INR` | Lower-bound override from Sarvam dashboard balance | Recommended | *(empty)* | Read current balance in Sarvam AI Dashboard |
| `SARVAM_DEV_DAILY_CAP_INR` | Daily Sarvam spend cap in `Asia/Kolkata` | All | `25` | `₹25/day` ( start with `5` for initial smoke check ) |
| `SARVAM_CASE_WARN_INR` | Per-case internal operator warning threshold | All | `5` | `₹5/case` |
| `SARVAM_CASE_CAP_INR` | Per-case hard paid Sarvam ceiling | All | `8` | `₹8/case` |
| `SARVAM_ALLOW_STATIC_PROMPT_CACHE` | Cross-session caching of allowlisted generic prompts | Optional | `false` | Enable only after verifying voice license reuse terms |
| `SARVAM_RATE_CARD` | Pinned rate schedule for atomic `microINR` reservations | All | `payg-voice-v1` | Verify against Sarvam pricing page |
| `SARVAM_API_KEY` | Server-only Sarvam AI subscription key | `PROVIDER_MODE=live` | *(empty)* | Sarvam AI Dashboard (`dashboard.sarvam.ai`) |
| `EXTRACTOR_VENDOR` | Structured JSON extractor (`gemini` or `openai`) | `PROVIDER_MODE=live` | `gemini` | Choose `gemini` or `openai` |
| `GEMINI_API_KEY` | Server-only Gemini API key | `EXTRACTOR_VENDOR=gemini` | *(empty)* | Google AI Studio (`aistudio.google.com`) |
| `OPENAI_API_KEY` | Server-only OpenAI API key | `EXTRACTOR_VENDOR=openai` | *(empty)* | OpenAI Platform (`platform.openai.com`) |
| `PRACTICE_PORTAL_ORIGIN` | Origin for standalone local practice portal | `simulation` | `http://127.0.0.1:3200` | `npm run portal:practice` |

---

## 4. Step-by-Step Local & Infrastructure Execution

### 4.1 Single-Process Zero-Spend Local Launch (No Docker, ₹0 Cost)

```bash
cd navi-ai
npm ci
npx playwright install chromium
npm run pack:validate
npm run dev:demo
```

- **Verify:** Open `http://127.0.0.1:3000` and `http://127.0.0.1:3000/healthz` -> `{"status":"ok"}`.
- **Recovery:** If port `3000` is busy, stop the existing process or pass `--port 3001` and match `APP_ORIGIN`.

### 4.2 Distributed Local Profile (Docker Compose: Ephemeral Redis + PostgreSQL/pgvector + Worker)

```bash
cd navi-ai
docker compose up -d redis postgres
npm run db:migrate:dry-run
```

Apply the SQL schema to local Docker PostgreSQL (never run against an unverified production database without backup):

```bash
psql "postgresql://navi:navi_local_dev@127.0.0.1:5432/navi_public_kb" \
  -f db/migrations/001_public_knowledge_and_budget.sql
```

Run a bounded single-pass ingestion worker check and inspect offline source review commands:

```bash
npm run kb:worker -- --once
npm run kb:review -- list
```

### 4.3 Local Fictional Two-Page Practice Portal & Chromium MV3 Side-Panel Extension

1. Package/validate the extension icons and manifest:
   ```bash
   npm run ext:package
   ```
2. Start Navi AI in `simulation` mode (`DEPLOYMENT_POLICY=simulation ENABLE_PORTAL_EXTENSION=true`) on `http://127.0.0.1:3000` and start the standalone practice portal on `http://127.0.0.1:3200`:
   ```bash
   npm run portal:practice
   ```
3. Open Chromium / Google Chrome -> `chrome://extensions` -> enable **Developer mode** -> click **Load unpacked** -> select `navi-ai/extension/`.
4. Open `http://127.0.0.1:3200`, generate a 2-minute single-use pairing code in Navi AI's Portal Handoff sheet, paste it into the extension side panel, review mapped non-sensitive fields, and test manual-edit preservation and the fictional practice receipt (`PRACTICE-RECEIPT — NOT AN OFFICIAL SUBMISSION`).

---

## 5. Operator-Only Live Sarvam Smoke Check (Controlled Pilot)

Do **not** enable paid calls in CI or public unthrottled previews. When ready to test your real microphone with `SARVAM_API_KEY` and `GEMINI_API_KEY`:

1. Check your current wallet balance in the Sarvam Dashboard and set a tight initial pilot cap (`₹5` daily cap) in `.env.local`:
   ```dotenv
   STORE_MODE=redis
   REDIS_URL=rediss://default:<YOUR_UPSTASH_TOKEN>@<YOUR_UPSTASH_HOST>:6379
   SESSION_SECRET=<32+_CHAR_RANDOM_SECRET>
   PROVIDER_MODE=live
   PAID_PROVIDER_KILL_SWITCH=false
   ENABLE_PAID_SARVAM=true
   SARVAM_CONFIRMED_WALLET_BALANCE_INR=1000
   SARVAM_DEV_DAILY_CAP_INR=5
   SARVAM_CASE_WARN_INR=3
   SARVAM_CASE_CAP_INR=5
   SARVAM_JUDGING_RESERVE_INR=200
   UNLOCK_JUDGING_RESERVE=false
   ```
2. Restart `npm run dev`, speak **one synthetic 5-second test sentence containing zero personal identifiers** (e.g., *"I need a passport. Can I use my Class 10 certificate?"*), verify audio playback and free in-memory replay (`Replay` triggers `0` new synthesis calls), and compare the Sarvam dashboard balance once settled.
3. **Immediately re-lock** after testing:
   ```dotenv
   PROVIDER_MODE=fixture
   PAID_PROVIDER_KILL_SWITCH=true
   ENABLE_PAID_SARVAM=false
   ```

---

## 6. Deploying to Vercel (Preview vs Production)

1. **Hosting architecture:**
   - **Next.js App (`navi-ai` root directory):** Deploy to Vercel (`Node.js 20.x` runtime).
   - **Private ephemeral session store:** Connect Upstash Redis (`STORE_MODE=redis`, `REDIS_URL=rediss://...`) with TLS enabled.
   - **Public knowledge store (`PostgreSQL + pgvector`):** Provision Neon or Supabase Postgres (`DATABASE_URL`), enable `CREATE EXTENSION IF NOT EXISTS vector;`, and run `db/migrations/001_public_knowledge_and_budget.sql`.
   - **Background ingestion worker (`scripts/worker.ts`):** Run out-of-band (scheduled GitHub Action, Cloud Run job, or developer CLI) — never inside a synchronous Vercel user request.
2. **Separate Vercel Preview vs Production variables:**
   - **Preview Environment:** Keep `PROVIDER_MODE=fixture`, `PAID_PROVIDER_KILL_SWITCH=true`, `ENABLE_PAID_SARVAM=false`, `ENABLE_PERSONAL_UPLOADS=false` so preview URLs can never drain your ₹1,000 Sarvam credit pool.
   - **Production Environment:** Set exact `APP_ORIGIN=https://<your-production-domain>.vercel.app`, strong `SESSION_SECRET`, `STORE_MODE=redis`, `TRUSTED_PROXY_HOPS=1`, and keep `PAID_PROVIDER_KILL_SWITCH=true` until all manual signoffs in Section 7 are completed.

---

## 7. Mandatory Manual Approvals Before Public Live Launch

1. **Source & Policy Signoff:** Two-person review (`propose` -> `approve` -> `promote` via `npm run kb:review`) of every non-synthetic service pack and authority excerpt (`Passport`, `PAN`, or any newly indexed circular).
2. **Vendor Data Processing & Retention Review:** Confirm provider zero-retention / enterprise terms with Sarvam AI and Google Gemini / OpenAI before allowing real citizens to speak sensitive case details.
3. **Personal Document Upload Gate:** Keep `ENABLE_PERSONAL_UPLOADS=false` and `ENABLE_REMOTE_DOCUMENT_AI=false` on public hosts until legal/privacy review confirms temporary handling.
4. **Portal Authorization:** Never enable automated form filling against any real government website without explicit written authorization from the competent department and a version-pinned DOM contract.
5. **EY Competition Mode Switch:** When EY Techathon 7.0 organizers issue an official pack, set `PACK_MODE=approved`, `APPROVED_PACK_PATH`, and `APPROVED_PACK_EXPECTED_ID`, then run `npm run pack:validate` and verify `/readyz` returns `200`.

---

## 8. Rollback Procedures

- **Emergency Paid Provider Shutoff (< 1 minute):** Set `PAID_PROVIDER_KILL_SWITCH=true` (and `ENABLE_PAID_SARVAM=false`) in Vercel Environment Variables and redeploy / restart. Active sessions automatically degrade to full written checklists, typed turns, local PDF/OCR review, and free in-memory audio replay (`UX08`).
- **Knowledge Revision Rollback:** Roll back a promoted source snapshot using the offline review CLI:
  ```bash
  npm run kb:review -- rollback --service <SERVICE_ID> --reviewer <OPERATOR_ID> --reason "Superseded circular"
  ```
- **Service Pack Withdrawal:** Withdraw an erroneous pack version via `withdrawPackVersion(serviceId, version)` or revert the pack JSON on `feature/navi-paperwork`; existing sessions pinned to a withdrawn checksum immediately invalidate with `409 PACK_VERSION_CHANGED` rather than serving stale rules.
- **Database Schema Rollback:** Execute the paired down-migration after backing up financial audit rows:
  ```bash
  psql "$DATABASE_URL" -f db/migrations/001_rollback.sql
  ```
