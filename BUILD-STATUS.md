# Navi AI — Repair & Generalization Build Status (`main` · Revision 3)

Active master specification: `NAVI-REPAIR.md` (Revision 3 · 29–30 December 2026), preserving compatible requirements from `NAVI-UPGRADE.md`, `BUILD-WEBSITE.md`, and `ANTIGRAVITY-PROMPT.md`.
Reviewed baseline on `origin/main`: `bd7b8a2e8f344c4c74921515ea4f03133c8a67b7`
Zero-spend autonomous lock: **VERIFIED (`₹0.00` live vendor spend; `0` outbound paid API requests across Sarvam, Gemini, and OpenAI; `0` real government portal submissions)**.

---

## 1. Root Causes Reproduced & Repaired Across the Owner's Reported Complaints

| Complaint / Symptom | Baseline Failing Condition (`bd7b8a2`) | Changed Files | Verified Repair & Before/After Evidence |
|---|---|---|---|
| **1. Microphone recording fails after a few seconds (`R04–R08`, `R13`)** | `src/providers/vad.ts:307–312` guessed compressed WebM/MP4 duration via `bytes / 1500`, rejecting any `MediaRecorder` clip above `37,500` bytes (e.g. a `4.14s` `67,023`-byte Chromium WebM/Opus stream) with `400 UNBOUNDED_OR_INVALID_DURATION` before STT. | `src/providers/pcm.ts`, `src/providers/vad.ts`, `src/providers/wav.ts`, `src/components/NaviContext.tsx`, `src/app/api/v1/turn/route.ts` | Browser normalizes recordings via `OfflineAudioContext` into canonical `16,000 Hz` mono signed 16-bit PCM WAV (`44`-byte RIFF header, `800,044` bytes max at `25s`, plus `startDirectPcmFallbackRecorder` fallback). Server measures exact duration from decoded PCM frames (`inspectNaviPcm` / `decodeAndCanonicalizeWav`) or container metadata before trimming and protects soft negations (`"no"`, `"नहीं"`, `"मत"`). Verified in `pcm-and-audio-repair.test.ts` (`19` tests) and live-configured Chromium E2E (`repair-acceptance-and-live-audio.spec.ts`). |
| **2. Replies are silent; typing permanently silences speech; errors are invisible (`R09–R12`)** | `NaviContext.tsx` forced `typed_silent` on every typed turn, swallowed `/api/v1/voice` failures and browser `NotAllowedError` autoplay rejections, evicted cached blobs on `audio.src = ''` stop, and `adapters.ts` hardcoded `hi-IN` on STT and omitted `output_audio_codec: 'wav'` while sending redundant `target_language_code` on TTS. | `src/components/Header.tsx`, `src/components/NaviContext.tsx`, `src/components/WorkspaceView.tsx`, `src/providers/adapters.ts`, `src/server/voiceTrace.ts`, `src/app/api/v1/turn/route.ts` | Added accessible `Voice replies: Auto \| On \| Off` control (`Auto`: spoken -> speak, typed -> silent; `On`: speaks concise reply on **both** typed and spoken turns — verified by `"voice-enabled typed turn survives input switch"`; `Off`: silent, one-time `Listen` leaves preference `Off`), immediate voice-mute commands (`"shared phone"`, `"आवाज़ बंद करो"`), `"Tap to hear"` autoplay recovery (`0` extra TTS calls), privacy-safe `voiceTrace.ts`, and Sarvam `saaras:v4` / `bulbul:v4-flash` schema fixes. |
| **3. Harmless user descriptions corrupted into `[REDACTED]` (`R02`, `R03`)** | `src/domain/redaction.ts:24–25` used case-insensitive `/i` ASCII regexes after `"My name is"` / `"मेरा नाम"`, corrupting `"My name is different on two papers."` into `"My name is [REDACTED] papers."` and `"मेरा नाम अलग है।"` into `"मेरा नाम [REDACTED]।"`. | `src/domain/redaction.ts`, `tests/unit/redaction-meaning.test.ts` | Implemented 3-representation Unicode-aware screening (`visibleText` with natural labels `[Name hidden]` / `[Code hidden]`, `intentText`, minimal session state). Preserves all harmless English, ALL-CAPS, Hindi Devanagari, and Hinglish descriptions verbatim while masking real disclosures (`"My name is Tara Example"`, `"my name is tara example"`, `"मेरा नाम सीमा उदाहरण है"`) and dual-script ASCII/Devanagari OTPs (`123456` / `१२३४५६`), plus `"Edit what I said"` for voice turns. |
| **4. Fragmented 59/41 split screen & simulation clutter (`R01`, `R25`)** | Permanent 2-column split screen on `/`, upfront 4-row empty checklist preview, guessed pre-hydration `"Simulated speech"` badge, and `allowPracticePortalSimulator: true` / `allowExtensionPairing: true` leaking into `general` policy. | `src/components/WorkspaceView.tsx`, `src/components/Header.tsx`, `src/components/CaseDrawerSheet.tsx`, `src/components/DocumentReviewSheet.tsx`, `src/app/globals.css`, `src/server/policy.ts` | Replaced split screen with one fluid chronological single-thread conversation (`~60%` warm paper `#F8F7F2`, `~30%` ink `#101010`, `~10%` yellow `#FFDA20`), `60 px` header (`Navi AI`, language toggle, `Voice replies`, `More` menu), calm empty state (*“What can I help you with?”* / *“मैं आपकी क्या मदद करूँ?”*), IME-safe auto-growing composer, contextual reply actions, and an on-demand dismissible Case Checklist Drawer (desktop) / Sheet (mobile). |
| **5. General conversations & unfamiliar official services fail or fall into Delhi Widow Pension (`R14–R16`, `R18–R24`)** | Every turn routed into the pack wizard (`"What is 17% of 850?"` became a pension turn); Passport/PAN packs had placeholder hashes (`1111...`, `2222...`); `/api/v1/documents` accepted server bytes when `ENABLE_PERSONAL_UPLOADS=false`; `budget.ts` defaulted to per-process memory. | `src/server/turnOrchestrator.ts`, `src/providers/generalAnswer.ts`, `src/knowledge/publicResearcher.ts`, `src/services/packLoader.ts`, `src/services/packs/*.json`, `src/documents/browserLocalReader.ts`, `src/portal/agenticTools.ts`, `src/server/budget.ts` | Built 7-way general turn orchestrator (`control \| general_answer \| clarify \| paperwork_research \| case_update \| document_review \| portal_action`), Unicode word-boundary routing, live official-source HTTPS researcher + durable disk index, verified real SHA-256 pack digests (`3ba564aa...`, `c4ef87ac...`), `0`-byte browser-local PDF/image reader when `ENABLE_PERSONAL_UPLOADS=false`, 10 typed portal capability tools + isolated sandbox receipt proof, and distributed `RedisBudgetDriver` / `FileLockedBudgetDriver` (fail-closed on store outage). |

---

## 2. Verification Matrix (`R01–R26`)

| ID | Requirement | Status | Automated / Live-Contract Proof |
|---|---|---|---|
| `R01` | Fresh general page on phone (`320/360/390 px`) and desktop (`1440 px`) | **PASS** | `tests/browser/navi-ai.spec.ts` (single composer, `0` split-screen columns, `0` practice UI, neutral pre-hydration) |
| `R02` | Built-in name mismatch phrase & paraphrases across EN, ALL-CAPS, HI, Hinglish | **PASS** | `tests/unit/redaction-meaning.test.ts` & `tests/integration/general-router-and-research.test.ts` |
| `R03` | Synthetic identifiers, names & ASCII/Devanagari OTPs mixed with safe text | **PASS** | `tests/unit/redaction-meaning.test.ts` & `repair-acceptance-and-live-audio.spec.ts` (provider spy, DOM & state checked) |
| `R04` | Browser `MediaRecorder` stream `> 37,500` bytes (`4–8s`) through live-style gate | **PASS** | `repair-acceptance-and-live-audio.spec.ts` (`>37.5 KB` WebM normalized to `16 kHz` WAV -> `1` STT dispatch) |
| `R05` | `1, 4, 10, 20, 25s` valid audio + over-limit `>25s` rejection; `44.1/48 kHz` & stereo downmix | **PASS** | `tests/unit/pcm-and-audio-repair.test.ts` (`encodePcm16`, `inspectNaviPcm`, `decodeAndCanonicalizeWav`) |
| `R06` | Malformed RIFF, bad byte rate, header mismatch, empty, `>4 MiB`, silence, unsupported codec | **PASS** | `tests/unit/pcm-and-audio-repair.test.ts` (`0` paid dispatches, distinct recovery codes) |
| `R07` | Chromium `MediaRecorder` WebM, Web Audio PCM fallback & MP4 container duration inspection | **PASS** *(Emulation / Contract)* | Chromium desktop/mobile viewports + MP4 `mvhd` parser tested; physical iPhone/Mac Safari hardware noted under external checks |
| `R08` | English, Hindi & mixed speech with soft `"no"` / `"नहीं"` onset guard | **PASS** | `tests/unit/pcm-and-audio-repair.test.ts` (`verifyTrimPreservesSoftSpeechOnset`, `en-IN`/`hi-IN`/`unknown` STT hints) |
| `R09` | Spoken question in `Auto`: `1` STT, `1` answer, `1` TTS on miss, playback starts & ends | **PASS** *(HTTP Double)* | `repair-acceptance-and-live-audio.spec.ts` (live Next.js server + local HTTP Sarvam STT/TTS double; human listening noted separately) |
| `R10` | Type in `Auto` (`0` TTS), switch `On`, type twice (`2` TTS), switch `Off`, click `Listen` + replay | **PASS** | `upgrade-journeys-and-viewports.spec.ts` (`"voice-enabled typed turn survives input switch"`) |
| `R11` | Autoplay `NotAllowedError` (`Tap to hear`), empty blob, `429`, timeout, `5xx` | **PASS** | `repair-acceptance-and-live-audio.spec.ts` (`0` duplicate TTS calls on `Tap to hear`, written answer preserved) |
| `R12` | Interrupt active reply, switch goal (`fresh -> reissue`), reject delayed old TTS | **PASS** | `general-router-and-research.test.ts` & `repair-acceptance-and-live-audio.spec.ts` (`403/409` on revoked `responseId`) |
| `R13` | Double-tap Stop, cancel during capture, offline/clear session during capture | **PASS** | `repair-acceptance-and-live-audio.spec.ts` (at most `1` dispatch on double-stop; `0` on cancel, tracks released) |
| `R14` | Arithmetic (`17% of 850`), unseen explanation, Hindi 2-line follow-up, topic change | **PASS** | `general-router-and-research.test.ts` & `repair-acceptance-and-live-audio.spec.ts` (2nd unseen question set included) |
| `R15` | Clean-session unknown paperwork + 2 real unregistered public services (`gov.uk`) | **PASS** | `general-router-and-research.test.ts` (live read-only HTTPS fetch of 2 unregistered `www.gov.uk` procedures, `0` paid calls) |
| `R16` | Warm cache (`304`), cold restart, rule change (`vA -> vB`), contradictory notice, `410` withdrawal | **PASS** | `general-router-and-research.test.ts` (`DurablePublicResearcher` disk persistence & contradiction office question) |
| `R17` | Cross-session isolation across case, file, voice ID, and portal operations | **PASS** | `tests/integration/api-security-and-routes.test.ts` & `tests/browser/navi-ai.spec.ts` |
| `R18` | Local-only document mode (`ENABLE_PERSONAL_UPLOADS=false`): `0` file bytes sent + `403` server gate | **PASS** | `upgrade-journeys-and-viewports.spec.ts` (`0` multipart requests) & `repair-reproduction.test.ts` (`403` direct POST) |
| `R19` | Synthetic digital PDF, scanned Hindi/English PNG (offline Tesseract), discrepancy, removal | **PASS** | `agentic-tools-and-budget.test.ts` & `documents-ocr.test.ts` (`0` real identity files used) |
| `R20` | Live passport filing request without authority connector | **PASS** | `general-router-and-research.test.ts` & `agentic-tools-and-budget.test.ts` (`Draft` + verified `passportindia.gov.in` step, `0` writes) |
| `R21` | Approved practice sandbox (`River Library`): review, cancel, expired grant, changed payload, replay | **PASS** | `agentic-tools-and-budget.test.ts` (exactly `1` sandbox write across tampered/expired/duplicate attempts) |
| `R22` | `600s` (`10-minute`) inactivity expiry across sessions while keeping public KB reusable | **PASS** | `tests/unit/planner-and-lifecycle.test.ts` & `api-security-and-routes.test.ts` |
| `R23` | Competition profile (`PACK_MODE=approved`): blocks general chat, public discovery, practice & bad packs | **PASS** | `tests/unit/policy-and-budget.test.ts` & `pack.test.ts` |
| `R24` | Concurrent reservations across 2 budget instances, restart persistence, kill switch & fail-closed outage | **PASS** | `agentic-tools-and-budget.test.ts` & `cost-acceptance.test.ts` (`COST01–COST40`, `V01–V24`) |
| `R25` | `320 px` narrow mobile, `200%` zoom, Hindi Devanagari input, WCAG skip-link keyboard navigation | **PASS** | `upgrade-journeys-and-viewports.spec.ts` (`0` horizontal overflow across `320/360/390/768/1024/1440 px`) |
| `R26` | Git synchronization to `origin/main` & public Vercel deployment verification | **IN PROGRESS** | Verified immediately after final Stage 5/6 commit & push to `origin/main` |

---

## 3. Release Gate Command Results (`₹0.00` Paid Spend)

| Command | Result | Details & Timing |
|---|---|---|
| `npm run typecheck` | **PASS** | `tsc --noEmit` — `0` errors |
| `npm run lint` | **PASS** | Strict TypeScript + static policy/storage/emoji hygiene check across `src/` |
| `npm run pack:validate` | **PASS** | All 4 packs (`delhi-wcd-widow-new`, `in-passport-adult-fresh`, `in-pan-individual-correction`, `river-library-membership`) validated with real SHA-256 digests |
| `npm test` | **PASS** | **`17 / 17` suites (`242 / 242` tests passed, `0` failed, `0` skipped)** in `9.32s` |
| `npm run test:adversarial` | **PASS** | **`200 / 200`** C09 adversarial matrix scenarios passed (`0` failed) |
| `npm run cost:replay` | **PASS** | All 6 profiles verified (`0` live network calls; `-43.9%` TTS chars vs baseline; `COST-REPORT.md` updated) |
| `npm run eval:dry-run` | **PASS** | Candidate `9/9` exact vs naive baseline `6/9` (`0` stale actions, `0` unauthorized claims) |
| `npm run db:migrate:dry-run` | **PASS** | `12` tables, `pgvector`, RLS, and rollback SQL verified |
| `npm run kb:worker -- --once` | **PASS** | Indexed `3` reviewed packs (`43` chunks) + durable public research snapshot (`0` paid calls) |
| `npm run ext:package` | **PASS** | Manifest V3 side-panel extension & icons validated (`0` `<all_urls>`) |
| `npm run build` | **PASS** | Next.js `16.5.3` production build compiled cleanly (`0` warnings/errors) |
| `npm run test:browser` | **PASS** | **`9 / 9` Playwright Chromium E2E journeys passed (`0` failed, `0` skipped)** in `34.7s` (including live-configured server + local HTTP Sarvam/Gemini double) |
| `git diff --check` | **PASS** | Zero whitespace or conflict markers |

---

## 4. Verification Boundaries & Remaining Owner Actions

We report separate, un-conflated statuses across every boundary (`NAVI-REPAIR.md` Section 11):

1. **Browser Emulation & Synthetic Web Audio (`VERIFIED`):** Exercised real Chromium `MediaRecorder` (`audio/webm;codecs=opus` `>37.5 KB`), `OfflineAudioContext` `16 kHz` resampling, `encodePcm16` / `inspectNaviPcm`, `<audio>` playback events, autoplay `NotAllowedError` (`Tap to hear`), and `320 px`–`1440 px` viewports.
2. **Live-Configured Provider Contract Double (`VERIFIED`):** Exercised `PROVIDER_MODE=live` Next.js production build against a local loopback HTTP server implementing Sarvam `saaras:v4` (`/speech-to-text`), Sarvam `bulbul:v4-flash` (`/text-to-speech`), and Gemini `generateContent`, counting exact socket dispatches while blocking all external vendor hosts.
3. **Real Public Official-Source HTTPS Retrieval (`VERIFIED`):** Exercised live read-only HTTPS fetches and durable indexing against unregistered official `www.gov.uk` services and verified SHA-256 digests against real `passportindia.gov.in` and `incometaxindia.gov.in` PDFs (`0` paid API calls).
4. **Isolated Practice Sandbox (`VERIFIED`):** Exercised single-use payload-digest-bound approval grants and fictional `PRACTICE-RECEIPT` verification against the isolated loopback River Library practice server (`0` external authority writes).
5. **Physical Hardware & Paid Vendor Live Check (`OWNER MANUAL CHECK`):** Automated CI intentionally spent **`₹0.00` (`0` paid vendor calls)** and did not access physical iPhone/Mac microphones or speakers. Before public live voice traffic, the owner should confirm remaining Sarvam credits in the Sarvam Dashboard, verify Upstash Redis (`STORE_MODE=redis`) + `PAID_PROVIDER_KILL_SWITCH=false` under a `₹5` daily pilot cap, and run one spoken human listening check on macOS/iOS Safari and Chrome.
6. **Real Government Filing Connectors (`NOT AUTHORIZED / HONEST DRAFT ONLY`):** No official government submission API or DOM contract is authorized; real public services (`Passport`, `PAN`, `Delhi Widow Pension`, dynamic research) enforce `Guidance` + `Draft` (`0` external portal writes).
