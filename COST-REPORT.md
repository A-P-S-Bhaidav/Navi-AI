# Sarvam ₹1,000 Credit Optimization & Billing Verification Report

## 1. Actual Spend vs Planning Rate Estimates

- **Actual paid API spend incurred during autonomous development, testing, OCR, extension checks, and replay evaluation:** **`₹0.00` (`0` live network requests)** across Sarvam, Gemini, and OpenAI.
- All automated checks execute under zero-spend guardrails (`PROVIDER_MODE=fixture`, `PAID_PROVIDER_KILL_SWITCH=true`, `ENABLE_PAID_SARVAM=false`) with `ProviderCallSpy` blocking live paid hosts (`api.sarvam.ai`, `generativelanguage.googleapis.com`, `api.openai.com`).
- All Rupee figures below are **deterministic offline rate-card projections** computed in integer `microINR` (`1 INR = 1,000,000 microINR`) under the pinned **`payg-voice-v1`** planning schedule (`NAVI-UPGRADE.md` Section 10.1–10.8):
  - **Sarvam Saaras STT:** `₹0.49 / minute` (`490,000 microINR` per 60s proportional; `ceil(sttSeconds * 490_000 / 60)`).
  - **Sarvam Bulbul v4 Flash TTS:** `₹2.00 / 1,000 UTF-16 characters` (`2,000 microINR` per character).
  - **Sarvam Document Parse:** `₹0.50 / page` (`500,000 microINR` per page; off by default).
  - **Sarvam Document Extraction:** `₹1.00 / page` (`1,000,000 microINR` per page; off by default).
  - **Non-Sarvam model extraction (Gemini / OpenAI):** accounted in independent provider scopes so vendor usage is never conflated with the ₹1,000 Sarvam credit pool.

---

## 2. Reproducible Before-and-After Comparison (`npm run cost:replay`)

Command:

```bash
npm run cost:replay
```

Source script: [`scripts/cost-replay.ts`](./scripts/cost-replay.ts) · Machine output: `qa-artifacts/cost-replay-summary.json`.

### 2.1 Fixed 13-Step Hindi Reference Journey (`delhi_hi_13turn_reference`, 9 spoken turns = 60s STT + 4 tap confirmations)

| Turn | Event | Reference `ec3ab92b` chars | Verbose w/ Turn-10 refusal fix | Existing concise chars | Upgraded compact meaning-preserving (`speechPlan.ts`) | Protected meaning verified |
|---:|---|---:|---:|---:|---:|---|
| 1 | Class 10 reported | 126 | 126 | 38 | **76** | Names Class 10 as listed age option + asks Delhi stay duration |
| 2 | Missing 5-year proof | 126 | 126 | 38 | **61** | Does not repeat Class 10 or conflate missing paper with short stay |
| 3 | Noisy 3 vs 8 years | 71 | 71 | 71 | **31** | Disambiguates 3 vs 8 years (`allowlistedStaticPromptId: ask_3_or_8_years_v1`) |
| 4 | 8 years heard | 32 | 32 | 32 | **26** | Confirms 8-year stay proposal |
| 5 | 8 years confirmed | 73 | 73 | 73 | **42** | Asks about any residence paper, even partial duration |
| 6 | No papers reported | 44 | 44 | 44 | **37** | Confirms complete absence before witness procedure |
| 7 | None confirmed | 298 | 298 | 220 | **99** | Preserves 2-witness category & evidence conditions + offers `"Hear details"` |
| 8 | Interrupt: 2-yr bills | 48 | 48 | 48 | **40** | Cancels prior playback and confirms 2-year bill coverage |
| 9 | 2-yr bills confirmed | 156 | 156 | 119 | **111** | Withdraws witness route; states district-office partial-coverage referral |
| 10 | Request approval | 156 *(missed refusal)* | 344 | 119 *(missed)* / 291 | **77** | **Fixed:** speaks explicit authority refusal instead of repeating referral |
| 11 | Misconception check | 156 | 156 | 119 | **102** | Repairs `"5 years of new bills"` misconception without grading |
| 12 | Exact 5-yr boundary | 32 | 32 | 32 | **44** | Confirms residence duration change (not bill coverage) |
| 13 | Boundary confirmed | 225 | 225 | 154 | **119** | States both `F1` ("at least 5 years") and `W1` ("more than 5 years") readings |
| **Total** | **13 responses** | **1,543** | **1,731** | **1,107** | **865** | **`REFER_BOUNDARY` + `F1, W1` + explicit authority refusal** |

### 2.2 Operator Replay Summary Table

| Profile | Fixture | STT Reqs | STT Sec | Typed / Tap | TTS Reqs | Newly Synthesized Chars | Generic Hits | Private Replays | Sarvam Est (`payg-voice-v1`) | Full Cases / ₹1,000 | Full Cases / ₹800 Dev | Outcome | Refusal OK | Citations OK |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---|
| `1a_reference_ec3ab92b_baseline` | `delhi_hi_13turn_reference` | 9 | 60 | 4 | 13 | 1,543 | 0 | 0 | **₹3.576** | 279 | 223 | `REFER_BOUNDARY` | `false` *(Turn 10 bug)* | `true` |
| `1b_verbose_standard_with_refusal_fix` | `delhi_hi_13turn_reference` | 9 | 60 | 4 | 13 | 1,731 | 0 | 0 | **₹3.952** | 253 | 202 | `REFER_BOUNDARY` | `true` | `true` |
| `2_existing_concise_nocache` | `delhi_hi_13turn_reference` | 9 | 60 | 4 | 13 | 1,107 | 0 | 0 | **₹2.704** | 369 | 295 | `REFER_BOUNDARY` | `true` | `true` |
| `3_compact_meaning_cold` | `delhi_hi_13turn_reference` | 9 | 60 | 4 | 13 | **865** | 0 | 0 | **₹2.220** | **450** | **360** | `REFER_BOUNDARY` | `true` | `true` |
| `4_compact_meaning_warm_plus_3_replays` | `delhi_hi_13turn_reference` | 9 | 60 | 4 | **12** | **834** | **1** | **4** | **₹2.158** | **463** | **370** | `REFER_BOUNDARY` | `true` | `true` |
| `5_freeform_passport_typed_silent` | `in_passport_freeform_typed` | **0** | **0** | 3 | **0** | **0** | 0 | 0 | **₹0.000** | Unlimited (₹0) | Unlimited (₹0) | `2/2_COVERED` | `true` | `true` |

**Measured reduction on fixed 13-turn voice trace:**
- Versus `ec3ab92b` reference (`1,543` chars / `₹3.576`): **`-678` TTS characters (`-43.9%` TTS chars, `-37.9%` total speech estimate `₹3.576 -> ₹2.220`)** while fixing Turn 10's missed authority refusal.
- Versus verbose standard with Turn-10 refusal fixed (`1,731` chars / `₹3.952`): **`-866` TTS characters (`-50.0%` TTS chars, `-43.8%` total speech estimate `₹3.952 -> ₹2.220`)**.
- With 1 warm allowlisted static prompt hit + 3 standard replays + 1 slow (`0.85×`) replay: **`834` chars / `₹2.158`** (`0` additional synthesis calls for all 4 replays).
- For typed-only or muted sessions (`5_freeform_passport_typed_silent`): **`0` STT and `0` TTS calls (`₹0.000`)**.

### 2.3 Session Formula & Low / Typical / High Session Estimate Table (Revision 3 · Section 10)

Per-session Sarvam estimate formula (subject to actual per-request provider rounding and verified current pricing at `https://www.sarvam.ai/api-pricing`):

$$\text{Session Spend} = \sum \left(\text{billed STT seconds} \times \frac{\text{price per minute}}{60}\right) + \sum \left(\text{billed TTS units} \times \frac{\text{price per 1,000}}{1,000}\right) + \text{paid page operations}$$

Under the pinned `payg-voice-v1` planning schedule (`₹0.49 / min` STT, `₹2.00 / 1,000` UTF-16 TTS characters, `₹0.50 / page` Parse, `₹1.00 / page` Extraction) — **illustrative planning inputs only, not vendor invoice guarantees**:

| Session Profile | Labeled Input Assumptions | STT Formula Term | TTS Formula Term | Paid Doc Pages | Estimated Session Spend (`payg-voice-v1`) | Illustrative Sessions per Verified `₹800` Dev Pool* | Illustrative Sessions per Verified `₹1,000` Pool* |
|---|---|---:|---:|---:|---:|---:|---:|
| **Zero-Spend Typed / Local Review (`Auto` or `Off`)** | `0` spoken turns, `5` typed turns, `2` browser-local PDF/OCR checks, `0` Listen clicks | `₹0.000` (`0s`) | `₹0.000` (`0` chars) | `₹0.000` (`0` pg) | **`₹0.000`** | No Sarvam charge | No Sarvam charge |
| **Low Voice Session** | `3` short spoken turns (`18s` total trimmed STT), `Voice replies: Auto` (`240` compact TTS chars + `1` free replay), `0` cloud doc pages | `₹0.147` (`18 × 0.49 / 60`) | `₹0.480` (`240 × 2.00 / 1000`) | `₹0.000` (`0` pg) | **`₹0.627`** | ~1,275 sessions | ~1,594 sessions |
| **Typical Voice + Paperwork Session** | `9` spoken turns (`60s` total STT) + `4` tap/typed turns, `Voice replies: Auto` (`834` compact TTS chars w/ `1` generic hit + `4` free tab replays), browser-local doc check (`0` cloud pages) | `₹0.490` (`60 × 0.49 / 60`) | `₹1.668` (`834 × 2.00 / 1000`) | `₹0.000` (`0` pg) | **`₹2.158`** | ~370 sessions | ~463 sessions |
| **High Voice + Consented Cloud Page Session** | `15` spoken/typed turns w/ `Voice replies: On` (`120s` STT, `2,400` TTS chars incl. `2` `"Hear details"` expansions + `1` `150`-char neutral audio export) + `1` explicitly consented remote OCR page | `₹0.980` (`120 × 0.49 / 60`) | `₹5.100` (`2,550 × 2.00 / 1000`) | `₹1.000` (`1` extract pg) | **`₹7.080`** *(within `₹8` case cap)* | ~112 sessions | ~141 sessions |

*\*Remaining session counts depend strictly on the **verified remaining spendable credits** in the operator's Sarvam dashboard (`SARVAM_CONFIRMED_WALLET_BALANCE_INR`) minus the `₹200` locked judging reserve (`SARVAM_JUDGING_RESERVE_INR`), and are illustrative planning estimates rather than guaranteed capacity. Non-Sarvam general-answer / structured-extractor tokens (Gemini / OpenAI) are metered in separate provider scopes.*

---

## 3. Credit Allocation Envelope & Free Fallbacks

### 3.1 ₹1,000 Sarvam Credit Envelope (`src/server/config.ts` & `src/server/budget.ts`)

| Scope | Configured Limit | Enforcement & Behavior |
|---|---:|---|
| Autonomous dev, CI, Playwright, local demos | **₹0.00** | `PROVIDER_MODE=fixture`, `PAID_PROVIDER_KILL_SWITCH=true`, `ENABLE_PAID_SARVAM=false` |
| Total project budget (`SARVAM_PROJECT_BUDGET_INR`) | **₹1,000.00** | Hard ceiling across all days and restarts |
| Locked judging reserve (`SARVAM_JUDGING_RESERVE_INR`) | **₹200.00** | Locked unless `UNLOCK_JUDGING_RESERVE=true` is explicitly set by operator (`₹800.00` dev ceiling) |
| Daily spend cap (`SARVAM_DEV_DAILY_CAP_INR`) | **₹25.00 / day** | Pinned to admission day in `Asia/Kolkata` (`SARVAM_BUDGET_TIMEZONE`) |
| Per-case soft warning (`SARVAM_CASE_WARN_INR`) | **₹5.00 / case** | Emits 1 internal operator warning; never exposes developer wallet balance to user |
| Per-case hard cap (`SARVAM_CASE_CAP_INR`) | **₹8.00 / case** | Denies new paid synthesis cleanly; preserves full written checklist, free replay, and local actions |
| Confirmed wallet lower bound (`SARVAM_CONFIRMED_WALLET_BALANCE_INR`) | Optional | When lower than internal ledger headroom, enforces `(wallet - reserve)` lower bound |

### 3.2 Free Fallbacks & Reuse Flags

- **Private in-memory tab replay (`NaviContext.tsx` & `VolatileTabPrivateAudioCache`):** Enabled automatically per active tab; invalidated immediately on any revision advance, dispute, service change, 10-minute idle expiry, or session clear. Never touches `localStorage`, `IndexedDB`, or cross-user caches.
- **Shared static generic prompt cache (`SARVAM_ALLOW_STATIC_PROMPT_CACHE`):** Defaults to `false` until operator verifies voice license reuse terms; caches only versioned allowlisted generic prompts (`STATIC_GENERIC_CATALOG_V1`) keyed by `(catalogVersion, promptId, locale, model, speaker, codec, sampleRate)` with single-flight concurrent deduplication.
- **Local document processing (`unpdf` + offline `tesseract.js`):** Digital PDFs and clear scans are extracted 100% locally (`0` cloud pages). Remote document AI (`ENABLE_REMOTE_DOCUMENT_AI=false`) requires explicit single-page user consent and budget admission.
- **Automatic written fallback (`UX08`):** Whenever any cap, kill switch, or ledger outage blocks paid audio, the full cited written response, typed turns, local document review, PDF export, and session deletion remain 100% functional.

---

## 4. Individual Test Verification Results (`V01–V24` & `COST01–COST40`)

### 4.1 Billing Calculation Vectors (`V01–V24`) — **24 / 24 PASSED**

Verified in [`tests/unit/policy-and-budget.test.ts`](./tests/unit/policy-and-budget.test.ts) against [`tests/fixtures/billing-vectors.json`](./tests/fixtures/billing-vectors.json) with `0` live network calls:

| Vector | Case | Inputs (`sttSec`, `ttsChars`, `parsePg`, `extractPg`) | Expected `microINR` | Observed `microINR` | Status |
|---|---|---|---:|---:|---|
| `V01` | `fixture` | `0, 0, 0, 0` | `0` | `0` | PASS |
| `V02` | `typed_only` | `0, 0, 0, 0` | `0` | `0` | PASS |
| `V03` | `one_minute` | `60, 0, 0, 0` | `490,000` | `490,000` | PASS |
| `V04` | `short_stt` | `6, 0, 0, 0` | `49,000` | `49,000` | PASS |
| `V05` | `quick_question` | `30, 400, 0, 0` | `1,045,000` | `1,045,000` | PASS |
| `V06` | `hi_reference` | `60, 1543, 0, 0` | `3,576,000` | `3,576,000` | PASS |
| `V07` | `hi_existing_concise` | `60, 1107, 0, 0` | `2,704,000` | `2,704,000` | PASS |
| `V08` | `hi_proposed` | `60, 865, 0, 0` | `2,220,000` | `2,220,000` | PASS |
| `V09` | `hi_plus_details` | `60, 1115, 0, 0` | `2,720,000` | `2,720,000` | PASS |
| `V10` | `en_reference` | `60, 1618, 0, 0` | `3,726,000` | `3,726,000` | PASS |
| `V11` | `en_existing_concise` | `60, 1303, 0, 0` | `3,096,000` | `3,096,000` | PASS |
| `V12` | `cold_generic` | `0, 40, 0, 0` | `80,000` | `80,000` | PASS |
| `V13` | `valid_private_replay` | `0, 0, 0, 0` | `0` | `0` | PASS |
| `V14` | `neutral_export` | `0, 150, 0, 0` | `300,000` | `300,000` | PASS |
| `V15` | `long_application` | `120, 3000, 0, 0` | `6,980,000` | `6,980,000` | PASS |
| `V16` | `long_plus_extraction` | `120, 3000, 0, 4` | `10,980,000` | `10,980,000` | PASS |
| `V17` | `local_ocr` | `0, 0, 0, 0` | `0` | `0` | PASS |
| `V18` | `selected_page` | `0, 0, 0, 1` | `1,000,000` | `1,000,000` | PASS |
| `V19` | `parse_only` | `0, 0, 4, 0` | `2,000,000` | `2,000,000` | PASS |
| `V20` | `both_endpoints` | `0, 0, 2, 2` | `3,000,000` | `3,000,000` | PASS |
| `V21` | `stale_but_billed` | `0, 200, 0, 0` | `400,000` | `400,000` | PASS |
| `V22` | `at_case_limit` | `0, 4000, 0, 0` | `8,000,000` | `8,000,000` | PASS |
| `V23` | `over_case_limit` | `0, 4001, 0, 0` | `8,002,000` | `8,002,000` | PASS |
| `V24` | `mixed_case` | `90, 925, 1, 2` | `5,085,000` | `5,085,000` | PASS |

### 4.2 Call-Count Acceptance Suite (`COST01–COST40`) — **40 / 40 PASSED**

Verified with positive spy controls in [`tests/integration/cost-acceptance.test.ts`](./tests/integration/cost-acceptance.test.ts) (and `COST40` also verified end-to-end in [`tests/integration/portal-and-extension.test.ts`](./tests/integration/portal-and-extension.test.ts)):

| ID | Scenario | Expected Paid Calls | Observed Paid Calls | Status |
|---|---|---|---|---|
| `COST01` | Local fixture speech, upload, PDF, audio & dummy keys | `0` | `0` (simulated audio flagged) | PASS |
| `COST02` | 3 typed statements + Confirm in typed mode | `0` | `0` | PASS |
| `COST03` | Text-only user clicks Listen on 100-char response, then types next turn | `1 TTS` (`₹0.20`) | `1 TTS` (`200,000 microINR`), next turn silent | PASS |
| `COST04` | Replay active 100-char response 4× after initial play; revoke on expiry | `0 new` | `1` initial + `0` across 4 replays; revoked on expiry | PASS |
| `COST05` | Slow (`0.85×`) replay on active intelligible audio | `0 new` | `0 new` | PASS |
| `COST06` | Switch language while muted / silent | `0` | `0` | PASS |
| `COST07` | Press Listen after switching to a new language, then replay | `1 TTS` | `1 TTS` in new locale + `0` on replay | PASS |
| `COST08` | Switch compact -> `"Hear details"` and play full answer twice | `1 TTS` | `1 TTS` for full variant + `0` on 2nd play | PASS |
| `COST09` | Cancel pending paid render before dispatch | `0` | `0` (full hold released) | PASS |
| `COST10` | Interrupt after dispatch of 200 chars | `1 TTS` (`₹0.40`) | `1 TTS` settled as wasted; bytes suppressed | PASS |
| `COST11` | Late audio completion for cleared session | `0 additional` | Settled once, bytes discarded, case not recreated | PASS |
| `COST12` | Allowlisted 40-char generic phrase: 1 cold + 99 warm hits | `1 TTS` (`₹0.08`) | `1 TTS` (`80,000 microINR`), `99` cache hits | PASS |
| `COST13` | 2 simultaneous consumers on cold generic phrase | `1 TTS` | `1` single-flight producer, both consumers served | PASS |
| `COST14` | Generic phrase after catalog version bump | `1 fresh TTS` | Old version invalidated; `1` fresh render | PASS |
| `COST15` | 2 different users with identical private answers request audio | `2 TTS` | `2 TTS` (zero cross-user private cache sharing) | PASS |
| `COST16` | Approve neutral audio preview, then save twice at same revision | `1 TTS total` | `1 TTS total` (`0` on second save) | PASS |
| `COST17` | Decline audio export modal before preview/consent | `0` | `0` | PASS |
| `COST18` | New 150-char neutral recording after revision change | `1 new TTS` (`₹0.30`) | `1 new TTS` (`300,000 microINR`), zero PII | PASS |
| `COST19` | Typing and muting during previous reply | `0 new` | Playback halted; `0` new calls | PASS |
| `COST20` | Silence, empty audio, or duplicate stop event | `0` | `0` | PASS |
| `COST21` | 6-second recording sent twice with same `requestId` in muted mode | `1 STT` (`₹0.049`) | `1 STT` (`49,000 microINR`), `0 TTS` | PASS |
| `COST22` | Same 6-second duration at two compressed bitrates | `1 STT / run` | Identical `49,000 microINR`; byte size reported separately | PASS |
| `COST23` | Ambiguous `7 vs 8 years` where both exceed 5-year threshold | `0 redundant` | `0` extra clarification call (`>60m` bound preserved) | PASS |
| `COST24` | Unsafe trim clips initial negation (`"नहीं"`) | `0 speculative` | Quality check fails; safer pre-roll padding restored | PASS |
| `COST25` | 3-page valid digital PDF | `0 doc calls` | `0` (extracted locally via `unpdf`) | PASS |
| `COST26` | 5-page mixed PDF with 1 unreadable scan + single-page consent | `1 Extraction` (`₹1.00`) | `1` Extraction page (`1,000,000 microINR`); 4 local | PASS |
| `COST27` | Same mixed PDF when user denies cloud processing | `0 doc calls` | `0` (manual / retake fallback) | PASS |
| `COST28` | Deliberate approval of Parse + Extraction on 2 synthetic pages | `2 Parse + 2 Extract` (`₹3.00`) | `3,000,000 microINR` tracked distinctly | PASS |
| `COST29` | Invalid container or duration exceeding server ceiling despite fake client hint | `0` | Blocked before dispatch (`0` calls) | PASS |
| `COST30` | At `₹24.80` daily spend, 2 concurrent 80-char (`₹0.16`) TTS requests | `1 TTS` | `1` admitted (`₹24.96`), `1` gets written fallback | PASS |
| `COST31` | At `₹7.90` case spend, fresh 100-char (`₹0.20`) TTS requested | `0` | Denied at `₹8.00` cap; case & written text preserved | PASS |
| `COST32` | At `₹4.90` case spend, fresh 100-char (`₹0.20`) TTS requested | `1 TTS` | Admitted (`₹5.10`), 1 internal warning, no public balance | PASS |
| `COST33` | At `₹799.90` dev spend, `₹0.20` request across day rollover | `0` | Denied to protect `₹200` judging reserve | PASS |
| `COST34` | Kill switch flips between reservation and dispatch | `0` | Hold released before dispatch (`0` calls) | PASS |
| `COST35` | Paid budget ledger unavailable | `0` | Fails closed for paid calls; free text & delete still work | PASS |
| `COST36` | Provider times out after dispatch (unknown billability) | `1 attempt` | `1` attempt, unresolved hold retained, no auto-retry | PASS |
| `COST37` | Duplicate settlement callback for same operation | `0 new` | Idempotent settlement (`settledMicroInr` counted once) | PASS |
| `COST38` | Same `operationId` reused with different payload hash | `0 new` | Rejected (`BUDGET_OPERATION_PAYLOAD_MISMATCH`) | PASS |
| `COST39` | Stale tab reopened after losing session authorization | `0` | Volatile replay & private state cleared; `0` calls | PASS |
| `COST40` | Silent MV3 browser extension preview & practice fill | `0` | `0` STT/TTS/LLM calls | PASS |
