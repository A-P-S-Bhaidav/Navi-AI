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
- [ ] **U2. Universal Service Schema, ServiceRegistry & 4 Service Packs (Sections 1.2, 2.1, 2.2)**
  - Next task: Refactor `src/services/schema.ts`, `src/services/packLoader.ts`, `src/services/sourceResolver.ts`, and `src/services/registry.ts` to replace single-pack `residenceActions` assumptions with a universal versioned requirement & rule schema + backward-compatible Delhi importer, plus reviewed `in-passport-adult-fresh`, `in-pan-individual-correction`, and synthetic `river-library-membership` packs (proving 4th-service registration without shared-engine branching and passing `M01–M06`, `A02`).
- [ ] **U3. Official Knowledge Registry, Hybrid Retrieval, PostgreSQL/pgvector Schema & Review CLI (Section 5)**
- [ ] **U4. Document Dependency Planner, Multi-Task State, Corrections & 10-Minute Lifecycle (Sections 4, 6, 7)**
- [ ] **U5. Privacy-Preserving Local PDF/OCR Document Review & Discrepancy Checks (Section 8)**
- [ ] **U6. Application Drafts, Portal Handoff, Local Practice Portal & Manifest V3 Extension (Section 9)**
- [ ] **U7. Compact Meaning-Preserving Speech, VAD/Trimming, Reuse Caches & COST01–COST40 + COST-REPORT.md (Section 10)**
- [ ] **U8. Simplified General/Competition Bilingual UI, Multi-Viewport Visual QA & Complete Documentation (Sections 3, 13–16)**
