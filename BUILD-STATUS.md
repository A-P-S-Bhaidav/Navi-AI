# Navi AI — Upgrade Build Status (`feature/navi-paperwork`)

Active master specification: `NAVI-UPGRADE.md` (Revision 2 — Example-driven implementation and Sarvam cost controls).
Baseline reference commit on `main`: `ec3ab92b5afc5ca6b4f7e9ef8fa5ad1aed8dd1bb` (preserved untouched).
Active development branch: `feature/navi-paperwork`
Zero-spend autonomous lock: **ACTIVE** (`PROVIDER_MODE=fixture`, `PAID_PROVIDER_KILL_SWITCH=true`, `ENABLE_PAID_SARVAM=false`).

## Upgrade Milestones (Sections 15–16)

- [x] **U0. Read-Only Baseline & Zero-Spend Lockdown**
  - Read `NAVI-UPGRADE.md` (all 1,409 lines), `ANTIGRAVITY-PROMPT.md`, `BUILD-WEBSITE.md`, `docs/DEVELOPER-NOTES.md`, and `EY_Techathon_7.0_Problem_Statement_1.pdf`.
  - Read-only header/title inspection of `https://navi-ai-jet.vercel.app/` (`HTTP/2 200`, zero test turns sent to production).
  - Baseline check at `ec3ab92`: `pack:validate` PASS, `typecheck` & `lint` PASS, Vitest `114/114` PASS, C09 adversarial `200/200` PASS.
- [x] **U1. Isolate Competition Policies & Guard Provider Spend (Sections 2, 10.2–10.8)**
  - Added server-enforced deployment policy resolver (`src/server/policy.ts`) separating `competition` (`PACK_MODE=approved`), `general`, and `simulation` modes.
  - Added zero-paid-call provider spy & `.invalid` domain network blocker (`src/providers/spy.ts`).
  - Added atomic integer micro-rupee provider usage ledger & reservation guard (`src/server/budget.ts`) with in-memory mutex and cross-process `FileLockedBudgetDriver` (`O_CREAT|O_EXCL`), `Asia/Kolkata` admission-day pinning, per-case `₹5` soft warning / `₹8` hard cap, `₹25` daily cap, `₹1,000` project budget / `₹200` judging reserve, confirmed wallet lower-bound check, pre-dispatch cancel, stale wasted work tracking, unknown timeout holds, and case unlinking.
  - Verified all 24 mathematical vectors `V01–V24` (`tests/fixtures/billing-vectors.json`) and atomic contention tests (`tests/unit/policy-and-budget.test.ts` — `145/145` Vitest tests passing, `0` paid calls).
- [x] **U2. Universal Service Schema, ServiceRegistry & 4 Service Packs (Sections 1.2, 2.1, 2.2)**
  - Refactored `src/services/schema.ts`, `src/services/packLoader.ts`, `src/services/sourceResolver.ts`, and `src/services/registry.ts` with normalized `ServiceMetadata`, optional `residenceActions` (preserving `delhi-demo.json` SHA-256 `0d399eb3...` byte-for-byte), scoped passage resolution (`A02`), immediate version-withdrawal fencing, and fail-closed competition isolation (`M04`, `M05`).
  - Added reviewed `in-passport-adult-fresh.json` (MEA/Passport Seva), `in-pan-individual-correction.json` (Income Tax Rule 114(4)), and synthetic `river-library-membership` (`RL1–RL7`, `.invalid` only) plus dynamic 5th-service registration test (`tests/unit/multi-service-registry.test.ts` — `152/152` Vitest tests passing, `0` paid calls).
- [x] **U3. Official Knowledge Registry, Hybrid Retrieval, PostgreSQL/pgvector Schema & Review CLI (Section 5)**
  - Added PostgreSQL + `pgvector` schema & rollback migrations (`db/migrations/001_public_knowledge_and_budget.sql`, `db/migrations/001_rollback.sql`), `docker-compose.yml` Postgres profile, and `scripts/migrate-dry-run.ts`.
  - Added reviewed issuing-authority registry & PII-free public query sanitizer (`src/knowledge/authorityRegistry.ts`), table-header/footnote-aware HTML parser & version differ (`src/knowledge/chunkerAndParser.ts`), hybrid lexical + aligned multilingual vector retriever (`src/knowledge/hybridRetriever.ts`), background worker (`scripts/worker.ts`), and offline review/promotion/rollback CLI (`src/knowledge/reviewLedger.ts`, `scripts/knowledge-review.ts`).
  - Verified `R01–R10`, bilingual Hindi/Hinglish/English evaluation fixture (`tests/fixtures/retrieval-eval.json`), 10-way concurrent cold single-flight deduplication, crash recovery, and offline review self-approval prevention (`164/164` Vitest tests passing, `0` paid calls).
- [x] **U4. Document Dependency Planner, Multi-Task State, Corrections & 10-Minute Lifecycle (Sections 4, 6, 7)**
  - Extended `src/domain/planner.ts` with recency (`maxAgeDays`), ownership & footnote exemption (`RL3`), disallowed document rejection (`P06`), cross-task reuse consent guard (`P10`), permitted digital/physical format tie-breaking (`7.2`), interval union & combining guard (`48` vs `60` distinct months), and directed supporting-document dependency graph + cycle detection (`7.1`, `7.2`).
  - Added generalized minimal-pair analyzer `src/domain/minimalPairs.ts` (`S10–S18`) and universal multi-task engine `src/domain/multiTaskEngine.ts` supporting single-question answers (`M01`), subordinate PAN task from Passport with consented evidence reuse & parent return (`UX06`, `UX16`, Story D), cited-only services (`M03`), and revision timeline `S01–S09`.
  - Enforced exact 10-minute idle / 60-minute absolute session lifecycle (`L01–L10`) in `src/server/store.ts`, `/api/v1/session`, `/api/v1/action` (`keep_working`, `switch_service`, `return_parent_task`, `consent_cross_task_reuse`), and `/api/v1/turn` (`170/170` Vitest tests passing, `0` paid calls).
- [x] **U5. Privacy-Preserving Local PDF/OCR Document Review & Discrepancy Checks (Section 8)**
  - Added synthetic fictional document generator (`src/documents/syntheticFixtures.ts` via `pdf-lib` + `pngjs`, zero real IDs/seals), local digital PDF text extractor (`unpdf`) + real offline Tesseract.js OCR (`@tesseract.js-data/eng` & `@tesseract.js-data/hin`, `cacheMethod: 'none'`), image rotation/clipping/blur inspector, masked candidate field extractor, conservative name discrepancy comparator (`D07`), single-page remote consent guard (`D11`, `D12`), mid-job cancellation (`D09`), independent-fact retention check on removal (`Story J`), and `/api/v1/documents` endpoint.
  - Verified `D01–D12` and actual offline Tesseract OCR separately from stubbed OCR (`tests/integration/documents-ocr.test.ts` — `173/173` Vitest tests passing, `0` paid calls).
- [x] **U6. Application Drafts, Portal Handoff, Local Practice Portal & Manifest V3 Extension (Section 9)**
  - Added reviewed portal contracts, short-lived single-use nonce pairing, 3-line practice receipt preview, idempotent double-click submission (`B09`), and unknown-timeout status resolution (`B10`) in `src/portal/portalAdapter.ts` and `/api/v1/portal` (disabled in competition mode).
  - Added standalone local two-page fictional River Library practice portal server (`scripts/practice-portal-server.ts` on `127.0.0.1:3200`).
  - Added optional Chromium Manifest V3 side-panel extension (`extension/` + `scripts/package-extension.ts` generating 16/48/128 PNG icons, `openPanelOnActionClick: true`, `chrome.storage.session`, zero `<all_urls>`, zero inline scripts, zero TTS `COST40`) and verified `B01–B12` (`tests/integration/portal-and-extension.test.ts`).
- [x] **U7. Compact Meaning-Preserving Speech, VAD/Trimming, Reuse Caches & COST01–COST40 + COST-REPORT.md (Section 10)**
  - Added compact meaning-preserving speech planner (`src/domain/speechPlan.ts`) reducing the 13-step Hindi reference trace from `1,543` chars (`₹3.576`) / `1,731` verbose chars (`₹3.952`) to `865` chars (`₹2.220`) while fixing Turn 10's missed authority refusal and preserving `F1`/`W1` boundary citations (`834` chars / `₹2.158` with warm static generic hit + 4 free private replays).
  - Added conservative PCM/WAV VAD & silence trimmer protecting soft initial Hindi negations (`src/providers/vad.ts`), 3-tier audio reuse & single-flight speech router (`src/providers/speechRouter.ts`), typed-silent default & volatile tab replay cache (`src/components/NaviContext.tsx`), offline `npm run cost:replay` CLI (`scripts/cost-replay.ts`), and [`COST-REPORT.md`](./COST-REPORT.md).
  - Verified all 40 `COST01–COST40` acceptance tests with positive spy controls (`tests/integration/cost-acceptance.test.ts` — `199/199` Vitest tests & `200/200` C09 adversarial tests passing, `0` paid calls).
- [ ] **U8. Simplified General/Competition Bilingual UI, Multi-Viewport Visual QA & Complete Documentation (Sections 3, 13–16)**
  - In progress: Upgrading `Header.tsx`, `WorkspaceView.tsx`, `CaseFileView.tsx`, `Dialogs.tsx`, `DocumentReviewSheet.tsx`, `PortalHandoffSheet.tsx`, multi-viewport Playwright E2E QA (`320×640` through `1920×1080`), example-ID coverage manifest, and `DEPLOYMENT.md`.
