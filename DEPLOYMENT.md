# Navi AI — Complete Setup, Deployment, Live Assistance, Release Gates & Rollback Runbook

This runbook documents every supported runtime configuration of **Navi AI** (`main` · Revision 4), including:
- Credential-free zero-spend local runs (`http://127.0.0.1:3000`)
- Authoritative 8-level task capability resolution (`Guidance`, `Local document review`, `Private preparation draft`, `Official destination handoff`, `Live step observation`, `Reviewed field preview & fill`, `Authorized submission`, `Practice simulation`)
- Persistent task-scoped `<FilingGuide>` and unconnected desktop/mobile fallback
- Scoped Chromium Manifest V3 side-panel browser assistance (`Connect this tab`, automatic step observation, user-edit-preserving fill, sensitive-step pause, and `Stop helping` revocation) on the controlled practice portal (`http://127.0.0.1:3200`)
- Filename-free browser-local document reading with exact reader attribution
- Vercel unified vs `BACKEND_ORIGIN` split topology (`next.config.ts`)
- Official authority connector prerequisites (`Protean / UTIITSL`, `Income Tax e-Filing`, `UIDAI`, `MEA Passport Seva`, `GNCTD e-District`)
- Distributed Sarvam ₹1,000 budget controls (`RedisBudgetDriver`), EY Techathon 7.0 competition mode (`PACK_MODE=approved`), and `< 1 minute` rollback procedures.

> **Zero-Spend Safety Default:** Autonomous builds, CI, Playwright runs, and local demos execute with `PROVIDER_MODE=fixture`, `PAID_PROVIDER_KILL_SWITCH=true`, and `ENABLE_PAID_SARVAM=false` (`₹0.00` live vendor spend; `0` real government portal transactions). Never enable live paid keys without confirming your current Sarvam dashboard balance and setting explicit caps first.

---

## 1. Prerequisites (macOS / Linux)

- **Node.js:** `>= 20.10.0` LTS (`node --version`)
- **npm:** `>= 10` (`npm --version`)
- **Chromium (for Playwright E2E, MV3 extension E2E & A4 PDF generation):** `npx playwright install chromium`
- **Optional (for local distributed Redis + PostgreSQL/pgvector + worker):** Docker Desktop / Docker Compose v2 (`docker compose version`)

---

## 2. Deployment Modes & Authoritative 8-Level Capability Matrix

All surfaces — typed `"What all can you do?"`, spoken voice summaries, private preparation drafts, and `/api/v1/portal` tools — query the single server-authoritative resolver (`resolveAuthoritativeSessionCapabilities` in `src/portal/agenticTools.ts`).

| Capability | `general` (`DEPLOYMENT_POLICY=general`) | `simulation` (`DEPLOYMENT_POLICY=simulation`) | `competition` (`PACK_MODE=approved`) |
|---|---|---|---|
| Open general conversation (math, units, explanations, side questions) | **Enabled** (preserves active task & guide step) | **Enabled** | **Disabled** (strictly scoped to assigned pack) |
| Reviewed multi-service packs (`Delhi`, `Passport`, `PAN`) & polarity-aware correction | **Enabled** (verified SHA-256 digests) | **Enabled** | **Disabled** (only 1 pinned approved pack) |
| Dynamic official-source HTTPS research (unregistered public services) | **Enabled** (`allowPublicDomainResearch`; transport-enforced) | **Enabled** | **Disabled** (`0` network discovery fetches) |
| Persistent `<FilingGuide>` with contextual unconnected helpers & pop-out | **Enabled** (`320 px`–`1440 px`, desktop & mobile) | **Enabled** | **Disabled** |
| Filename-free browser-local document reading (`ENABLE_PERSONAL_UPLOADS=false`) | **Enabled** (`0` file bytes sent to server; exact reader attribution) | **Enabled** | **Disabled** unless `ALLOW_APPROVED_UPLOADS=true` |
| Consented server PDF/OCR (`ENABLE_PERSONAL_UPLOADS=true`) | Opt-in per session (`403` when `false`) | Opt-in per session | **Disabled** (`403`, UI absent) |
| Reviewable `PreparationDraftArtifact` (labeled private preparation) | **Enabled** (invalidates on target reversal) | **Enabled** | Approved case checklist & mock summary |
| Controlled practice portal (`127.0.0.1:3200`) & MV3 **Connect this tab** | **Disabled** (`0` practice UI/flags) | **Enabled** (when `ENABLE_PORTAL_EXTENSION=true`) | **Disabled** |
| Single-use payload-digest-bound submission & ledger receipt | **Disabled** (`0` real government portal writes) | **Practice only** (`PRACTICE-RL-*` on `127.0.0.1:3200`) | **Disabled** (`0` writes; mock summary/referral only) |
| Distributed provider budget (`RedisBudgetDriver`) | Required in `STORE_MODE=redis` (fails closed on outage) | Memory / FileLocked / Redis | Required (`STORE_MODE=redis`) |
| Session idle / absolute TTL | `10m` (`600s`) / `60m` (`3600s`) — revokes pairings & grants on expiry | `10m` / `60m` | `10m` / `60m` |

### Per-Service Official Integration & Authorization Requirements

Adding a domain to code or toggling a feature flag **never** grants government filing access. Each public service enforces honest capability boundaries until official legal/technical onboarding is completed:

| Service | Supported Today Without Partner Credentials | Official Integration / Agreement Required for Live Assisted Entry or Submission | Verified Public Reference |
|---|---|---|---|
| **PAN Name / Data Correction** (`in-pan-individual-correction`) | Polarity confirmation (`PAN wrong, Aadhaar right`), Rule 114(4) POI/POA/DOB checklist, filename-free local file review, private preparation draft, 6-step `<FilingGuide>` with contextual field help & `pan.utiitsl.com/csf.html` / `incometax.gov.in` handoff (`0` writes). | Written **PAN Service Agency (PSA) / TIN Facilitation / E-Return Intermediary (ERI)** agreement with **UTIITSL** or **Protean eGov Technologies (NSDL)**, partner credentials, and version-pinned form/API contract. Citizen login, Aadhaar OTP, fee payment, and e-Sign remain user-controlled. | `https://www.pan.utiitsl.com/csf.html` (`GET 200`); `https://www.incometax.gov.in/` (`GET 200`) |
| **Aadhaar Update vs Demographic Name Correction** (UIDAI guidance) | Distinguishes **Document Update** (refreshing POI/POA without changing name) from **Demographic Name Update** (minor/major spelling or name change), PAN-Aadhaar linking, and address updates; warns when an in-person **Aadhaar Seva Kendra** visit is required (`0` writes). | Statutory **AUA / KUA / ASA** (Authentication / e-KYC User Agency) or **UIDAI Registrar / Enrollment Agency** licensing under the **Aadhaar Act, 2016**, HSM/biometric/OTP compliance, and UIDAI technical onboarding. No general third-party web filing API exists. | `https://uidai.gov.in/en` (`HEAD` edge `500/503` instability; `GET 200` on `/en`) |
| **Fresh / Reissue Indian Passport** (`in-passport-adult-fresh`) | Fresh vs reissue clarification, PAN-as-evidence routing (without misrouting into PAN correction), MEA annexure/DOB/address checklist, private preparation draft, and `passportindia.gov.in` handoff (`0` writes). | Authorized **MEA Passport Seva Programme (PSP)** partner integration agreement; citizen login, appointment fee payment, and in-person **PSK / POPSK** biometric verification remain mandatory. | `https://www.passportindia.gov.in/` |
| **Delhi Widow Pension** (`delhi-wcd-widow-new`) | 32 cited official passages, 9-row eligibility & document checklist, `F1/W1` discrepancy warning, printable A4 summary, neutral audio, and `edistrict.delhigovt.nic.in` handoff (`0` writes). | Written **GNCTD Department of Women & Child Development / Delhi e-District** CSC or departmental API authorization. | `https://edistrict.delhigovt.nic.in/` |
| **River Library Membership (Practice Sandbox)** (`river-library-membership`) | Full 8-level proof in `simulation` mode only: **Connect this tab**, live step observation (`Sign-in` -> `Step 1` -> `Step 2`), `branch_required` validation guidance, user-edit-preserving fill, sensitive-step pause, **Stop helping** revocation, cancel (`0` writes), and single-use `PRACTICE-RL-*` receipt. | Isolated loopback simulator (`http://127.0.0.1:3200`) — **never** enabled in `general` or `competition` deployments. | Local `scripts/practice-portal-server.ts` |

---

## 3. Versioned Environment Configuration Reference

Never commit `.env.local` or print secret values in logs. Copy `.env.example` to `.env.local`:

| Variable | Purpose | Required Mode | Safe Default | Notes / Topology Impact |
|---|---|---|---|---|
| `DEPLOYMENT_POLICY` | Active policy (`general`, `competition`, `simulation`) | All | `general` | `PACK_MODE=approved` forces `competition` |
| `PACK_MODE` | `demo` (bundled packs) or `approved` (pinned EY manifest) | All | `demo` | Set `approved` only for judged EY competition profile |
| `APPROVED_PACK_PATH` | Filesystem path to EY-approved JSON pack | `competition` | *(empty)* | Organizer-supplied manifest path |
| `APPROVED_PACK_EXPECTED_ID` | Expected `id` inside approved JSON manifest | `competition` | *(empty)* | Organizer-supplied service ID |
| `APP_ORIGIN` | Canonical frontend origin enforced on `Origin` header & cookies | All | `http://127.0.0.1:3000` | Must match exact public URL (e.g. `https://navi-ai-jet.vercel.app`) with no trailing slash |
| `BACKEND_ORIGIN` | Optional external backend origin for `next.config.ts` API rewrites | Optional split hosting | *(unset / empty)* | **Unset (default on Vercel):** Vercel serves `/api/v1/*`, `/healthz`, `/readyz` directly. **Set:** Next.js proxies `/api/v1/*`, `/healthz`, `/readyz` to `${BACKEND_ORIGIN}` — that backend host **must** deploy the matching commit! |
| `ENABLE_PORTAL_EXTENSION` | Permits `/api/v1/portal/extension` pairing in `simulation` mode | `simulation` only | `false` | Ignored in `general` and `competition` (`allowExtensionPairing: false`) |
| `PRACTICE_PORTAL_ORIGIN` | Loopback origin for controlled practice portal | `simulation` | `http://127.0.0.1:3200` | Must match `extension/manifest.json` `host_permissions` |
| `SESSION_SECRET` | HMAC secret (`>= 32` chars) for session hashes & CSRF | `live` / Prod | *(empty in template)* | Generate via `openssl rand -base64 36` |
| `SESSION_IDLE_TTL_SECONDS` | Private case inactivity window (`10 minutes`) | All | `600` | Revokes active pairings and pending grants on expiry |
| `SESSION_ABSOLUTE_TTL_SECONDS` | Maximum private session lifetime (`60 minutes`) | All | `3600` | Keep `3600` |
| `STORE_MODE` | `memory` (local single-process) or `redis` (ephemeral distributed) | `redis` in Prod | `memory` | Upstash Redis TLS recommended on Vercel |
| `REDIS_URL` | Ephemeral Redis connection URI | `STORE_MODE=redis` | `redis://127.0.0.1:6379` | Upstash (`rediss://default:<token>@<host>:6379`) — do **not** wrap in `redis-cli` flags |
| `TRUSTED_PROXY_HOPS` | Proxy hop count for client IP rate limiting | Prod behind Vercel | `1` | Set `1` on Vercel |
| `DATABASE_URL` | Durable PostgreSQL + `pgvector` for public KB & budget ledger | Optional worker / PG KB | `postgresql://navi:navi_local_dev@127.0.0.1:5432/navi_public_kb` | Optional when using bundled packs + disk KB cache; required for `scripts/worker.ts` PG sync |
| `PROVIDER_MODE` | `fixture` (zero-cost deterministic) or `live` | `live` for real mic/TTS | `fixture` | Keep `fixture` until pilot caps are verified |
| `PAID_PROVIDER_KILL_SWITCH` | Master emergency shutoff (`true` blocks all paid calls) | All | `true` | Flip to `false` only during authorized live pilot |
| `ENABLE_PAID_SARVAM` | Enables paid Sarvam STT/TTS calls when kill switch is `false` | Live voice | `false` | Flip to `true` only during authorized live pilot |
| `ENABLE_REMOTE_DOCUMENT_AI` | Cloud document OCR fallback for single consented pages | Optional | `false` | Keep `false` (browser-local reader uses `0` paid calls) |
| `ENABLE_PERSONAL_UPLOADS` | Permits user file bytes to leave browser to `/api/v1/documents` | Optional | `false` | Keep `false` (`0` file bytes leave device; server returns `403`) |
| `SARVAM_PROJECT_BUDGET_INR` | Total project Sarvam budget ceiling | All | `1000` | Matches ₹1,000 Sarvam credit pool |
| `SARVAM_JUDGING_RESERVE_INR` | Locked reserve unavailable during development | All | `200` | Leaves `₹800` max development envelope |
| `UNLOCK_JUDGING_RESERVE` | Operator-only switch to unlock `₹200` judging reserve | Judging day | `false` | Set `true` only immediately prior to live judging |
| `SARVAM_CONFIRMED_WALLET_BALANCE_INR` | Lower-bound override from Sarvam dashboard balance | Recommended | *(empty)* | Read current balance in Sarvam AI Dashboard |
| `SARVAM_DEV_DAILY_CAP_INR` | Daily Sarvam spend cap in `Asia/Kolkata` | All | `25` | Start with `5` (`₹5/day`) for initial physical-device smoke check |
| `SARVAM_CASE_WARN_INR` | Per-case internal operator warning threshold | All | `5` | `₹5/case` |
| `SARVAM_CASE_CAP_INR` | Per-case hard paid Sarvam ceiling | All | `8` | `₹8/case` |
| `SARVAM_API_KEY` | Server-only Sarvam AI subscription key | `PROVIDER_MODE=live` | *(empty)* | Sarvam AI Dashboard (`dashboard.sarvam.ai`) |
| `EXTRACTOR_VENDOR` | Structured JSON/general model (`gemini` or `openai`) | `PROVIDER_MODE=live` | `gemini` | Choose `gemini` or `openai` |
| `GEMINI_API_KEY` | Server-only Gemini API key | `EXTRACTOR_VENDOR=gemini` | *(empty)* | Google AI Studio (`aistudio.google.com`) |

---

## 4. Step-by-Step Local Execution, Browser Extension & Mobile Fallback

### 4.1 Single-Process Zero-Spend Local Launch (`http://127.0.0.1:3000`, ₹0 Cost)

```bash
cd navi-ai
npm ci
npx playwright install chromium
npm run pack:validate
npm run build
npm run start:demo
```

- **Verify:**
  - Open `http://127.0.0.1:3000`
  - `curl -sS http://127.0.0.1:3000/healthz` -> `{"status":"ok",...}`
  - `curl -sS http://127.0.0.1:3000/readyz` -> HTTP `200` (`"ready":true`)
- **For interactive development with hot reload:** run `npm run dev:demo` instead of `npm run build && npm run start:demo`.

### 4.2 Unpacked Chromium MV3 Browser Helper & Controlled Practice Portal (`http://127.0.0.1:3200`)

1. **Validate and package the MV3 extension (`extension/`):**
   ```bash
   cd navi-ai
   npm run ext:package
   ```
   - Confirms `manifest_version: 3`, valid 16/48/128 PNG icons, `sidePanel` permission, and narrowly scoped `host_permissions` (`http://127.0.0.1:3200/*`, plus localhost dev API origins `http://127.0.0.1:3000/*` and `http://127.0.0.1:3100/*` — **zero `<all_urls>`**).
2. **Start the isolated practice portal and Navi AI in `simulation` mode:**
   ```bash
   # Terminal 1: Controlled River Library practice portal on 127.0.0.1:3200
   cd navi-ai
   npm run portal:practice

   # Terminal 2: Navi AI in simulation mode with extension pairing enabled
   cd navi-ai
   DEPLOYMENT_POLICY=simulation ENABLE_PORTAL_EXTENSION=true PACK_MODE=demo PROVIDER_MODE=fixture STORE_MODE=memory ALLOW_DEMO_IN_START=true SESSION_SECRET=local-demo-only-navi-ai-secret-32chars-min APP_ORIGIN=http://127.0.0.1:3000 npx next start --hostname 127.0.0.1 --port 3000
   ```
3. **Install the unpacked extension in Google Chrome / Chromium:**
   - Open `chrome://extensions` -> toggle **Developer mode** ON -> click **Load unpacked** -> select `/path/to/navi-ai/extension`.
   - Click the **Navi AI Practice Helper** toolbar icon to open the Chrome Side Panel.
4. **Pair and supervise (`Connect this tab`):**
   - On `http://127.0.0.1:3000`, click **Connect this tab** inside the Practice Sandbox card to mint a 2-minute, single-use pairing code bound to your `sessionId` and `taskRevision`.
   - Navigate a tab to `http://127.0.0.1:3200/river-library/signin`, paste the code in the Side Panel, and click **Connect this tab**.
   - **What Navi observes:** Only structured page cues (`signin | step_1 | step_2`, `formVersion: v3`, `branch_required` validation cue, and which non-sensitive field keys the user edited). Raw page text, cookies, session tokens, entered values, passwords, OTPs, and files are **never** read or transmitted. Pairing authorizes `0` writes.
   - **Automatic pause & user-edit preservation:** Navi pauses automatically on Sign-In and Step 2 (attachments, OTP/token, declaration). On Step 1, if you change `Branch preference` on the page, Navi preserves your edit (`dirtyFieldKeys`) and requires a fresh preview before filling remaining fields.
5. **How to revoke access (`Stop helping`):**
   - Click **Stop helping** in either the Navi web app, the Chrome Side Panel, or clear/expire the session, or switch to a different task/origin. Revocation deletes the server token and clears `chrome.storage.session`, preventing further observation or fills even after reloading the portal tab. To remove the helper completely, click **Remove** on `chrome://extensions`.

### 4.3 What Works Without Installing the Extension (Desktop & Mobile Paths)

Ordinary users **never** need to install the browser extension to use Navi AI:
- **Desktop & Laptop Browsers (without extension):** Full conversational triage, polarity-aware PAN/Aadhaar/Passport guidance, authoritative `"What all can you do?"` capability answers, filename-free browser-local PDF/image review, reviewable `PreparationDraftArtifact`, and the persistent `<FilingGuide>` with contextual one-tap helpers (`"I'm on a different step"`, `"What does this field mean?"`, `"I have a problem"`, `"Resume"` — shown contextually, never all four at once), neutral step speech (`"Hear this step"`), and `"Pop out guide"` (Document Picture-in-Picture / companion window, or clean inline fallback if pop-ups are blocked).
- **Mobile Phones (`320 px`–`430 px`, iOS Safari & Android Chrome, where Chrome desktop extensions do not run):** Single-column responsive thread, compact single-row header, persistent inline `<FilingGuide>` saved per active task (`stepIndex` survives tab switches to the official mobile portal and back, side questions, Hindi/English toggles, and blocked pop-ups), neutral spoken step guidance, and `0`-byte on-device document checks.

---

## 5. Deploying & Verifying Frontend and API Backend (`Vercel` vs `BACKEND_ORIGIN`)

1. **Inspect `next.config.ts` API routing:**
   - **Unified Vercel Topology (`BACKEND_ORIGIN` unset — recommended default):** Vercel serves both the Next.js frontend (`/`) and all App Router API routes (`/api/v1/session`, `/api/v1/turn`, `/api/v1/documents`, `/api/v1/portal`, `/healthz`, `/readyz`) from the same Git commit pushed to `origin/main`.
   - **Split Frontend/Backend Topology (`BACKEND_ORIGIN` set):** `next.config.ts` rewrites `/api/v1/:path*`, `/healthz`, and `/readyz` to `${BACKEND_ORIGIN}`. If `BACKEND_ORIGIN` points to a separate host (e.g., Render, Railway, Cloud Run, or VPS), pushing to `origin/main` updates `/api/v1/turn` **only** after that backend service also deploys the new commit.
2. **Post-deploy verification (zero-spend, zero real portal writes):**
   Always verify **both** the frontend HTML and `/api/v1/turn` behavior separately (a `200` homepage alone never proves the updated API route is live):
   ```bash
   # 1. Health & readiness
   curl -fsS https://navi-ai-jet.vercel.app/healthz
   curl -fsS https://navi-ai-jet.vercel.app/readyz

   # 2. Mint an ephemeral session & run a deterministic synthetic 2-turn check
   curl -i -X POST https://navi-ai-jet.vercel.app/api/v1/session \
     -H "Origin: https://navi-ai-jet.vercel.app" \
     -H "Content-Type: application/json" \
     -d '{"uiLanguage":"en"}'
   ```
   Then send `"My name is different on two papers."` followed by `"Aadhart and PANO"` to `POST /api/v1/turn` (with the session cookie and `x-navi-csrf` header) and confirm the JSON response contains `"helpControl":"verifyPair"` (`"Did you mean Aadhaar and PAN?"`), followed by `DELETE /api/v1/session` cleanup.

---

## 6. Authorized Physical-Device Voice Pilot & EY Competition Readiness

### 6.1 Private Physical-Device Microphone & Playback Smoke Check
Automated CI uses synthetic audio and local HTTP provider doubles (`₹0.00` spend) — mocked transcripts cannot measure real acoustic recognition accuracy. Before enabling live public voice traffic:
1. Confirm your remaining Sarvam wallet balance in `dashboard.sarvam.ai`.
2. In your target environment (`.env.local` or Vercel Production with `STORE_MODE=redis` and `REDIS_URL=rediss://...`), set:
   - `PROVIDER_MODE=live`
   - `PAID_PROVIDER_KILL_SWITCH=false`
   - `ENABLE_PAID_SARVAM=true`
   - `SARVAM_DEV_DAILY_CAP_INR=5` (`₹5` pilot cap), `SARVAM_CASE_CAP_INR=5`, `SARVAM_JUDGING_RESERVE_INR=200`, `UNLOCK_JUDGING_RESERVE=false`
3. On a physical laptop and phone (Chrome & iOS Safari), speak **one short fictional sentence with zero real personal identifiers** (e.g., *"My name is different on two papers"*), confirm speech transcription, concise spoken reply, `"Tap to hear"` if autoplay is blocked, and free replay (`0` extra synthesis calls).
4. Re-lock (`PAID_PROVIDER_KILL_SWITCH=true`, `ENABLE_PAID_SARVAM=false`, `PROVIDER_MODE=fixture`) unless keeping the capped pilot open.

### 6.2 EY Techathon 7.0 Judged Competition Profile (`PACK_MODE=approved`)
Keep the judged competition workflow strictly isolated from open web discovery, browser pairing, and real portal activity:
- Set `DEPLOYMENT_POLICY=competition`, `PACK_MODE=approved`, `APPROVED_PACK_PATH=<organizer-pack.json>`, and `APPROVED_PACK_EXPECTED_ID=<service-id>`.
- Verify `npm run pack:validate` passes and `/readyz` returns `200` (`policy: "competition"`).
- In this mode, Navi serves only approved pack evidence in the single-thread UI, supports typed and spoken confirmations, produces the printable mock case summary/referral, and blocks `allowExtensionPairing`, `allowPublicDomainResearch`, and all external portal writes.

---

## 7. Rollback Procedures

- **Emergency Paid Provider Shutoff (< 1 minute):** Set `PAID_PROVIDER_KILL_SWITCH=true` and `ENABLE_PAID_SARVAM=false` (and `PROVIDER_MODE=fixture` if desired) in Vercel Environment Variables and redeploy. Active sessions continue working with deterministic typed answers, `<FilingGuide>`, local document review, and cached audio replay.
- **Application Deployment Rollback (< 1 minute):** In **Vercel Dashboard -> Project -> Deployments**, open the previous verified production deployment (`946ce09` or prior stable build) and click **Instant Rollback** (or run `git revert <commit-sha> && git push origin HEAD:main`). If `BACKEND_ORIGIN` is configured, roll back that backend service to the matching commit simultaneously.
- **Service Pack / Knowledge Rollback:** Run `npm run kb:review -- rollback --service <SERVICE_ID> --reviewer <OPERATOR_ID> --reason "Superseded circular"` or withdraw an erroneous pack version (`409 PACK_VERSION_CHANGED` invalidates stale drafts safely).
- **Database Schema Rollback (if PostgreSQL KB is used):** Back up budget audit rows, then run `psql "$DATABASE_URL" -f db/migrations/001_rollback.sql`.
