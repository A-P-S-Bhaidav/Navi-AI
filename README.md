# Navi AI — Bilingual Voice & Paperwork Preparation Assistant

**EY Techathon 7.0 · AI for every citizen**

Navi AI helps citizens prepare paperwork and public-service applications in **Hindi, Hinglish, and English** by voice or typing. It keeps three things strictly separate: **the person's circumstances**, **the documents they already hold**, and **what official primary rules actually say**. When someone interrupts mid-reply, corrects a number, checks a local PDF/scan, or explores a prerequisite like fixing a PAN name before a Passport application, Navi AI preserves unaffected facts, withdraws obsolete instructions across every surface, and produces a cited checklist, an exact question for the office, or a truthful official-website handoff.

Navi AI is a **preparation assistant**. It never decides eligibility, certifies authenticity, promises benefits, silently mixes unrelated services, or submits an official government form.

---

## 1. Quick Start (Mac / Linux — Zero-Spend Local Mode)

Requires **Node.js >= 20.10 LTS** and **npm**. Zero paid API credits or Docker containers are required for the local single-process mode (`₹0.00` vendor spend):

```bash
npm ci
npx playwright install chromium
npm run dev:demo
```

Open **`http://127.0.0.1:3000`**.

- **General Multi-Service Arrival (`UX01`):** Ask freely about **Indian Passport** (`in-passport-adult-fresh`), **PAN Correction** (`in-pan-individual-correction`), **Delhi Widow Pension** (`delhi-wcd-widow-new`), or cited official queries without pre-selecting a department.
- **Local Document Review (`UX04`):** Click **Add a document** (`दस्तावेज़ जोड़ें`) to inspect digital PDFs (`unpdf`) or scanned images (offline `tesseract.js` `eng` + `hin`) locally with conservative name-discrepancy detection (`D07`) and 10-minute session deletion.
- **Sample Voice Journey:** Open **Try a sample conversation (simulated speech)** to run the 13-step Hindi/Hinglish live-interruption, misconception-repair, and dual-source conflict (`F1` vs `W1`) demonstration.
- **Fictional Practice Portal & Chromium MV3 Extension (`UX07` / Section 9):** Run `npm run portal:practice` (`http://127.0.0.1:3200`) and load `extension/` unpacked in Chromium (`npm run ext:package`) to demonstrate scoped side-panel form filling and a visibly fictional practice receipt.

For complete Docker Compose (`Redis` + `PostgreSQL/pgvector` + worker), EY competition mode (`PACK_MODE=approved`), Sarvam ₹1,000 budget unlock, Vercel setup, and rollback instructions, see **[`DEPLOYMENT.md`](./DEPLOYMENT.md)** and **[`COST-REPORT.md`](./COST-REPORT.md)**.

---

## 2. Commands Reference

| Task | Command |
|---|---|
| Install dependencies | `npm ci` |
| Install Chromium for PDF export & E2E tests | `npx playwright install chromium` |
| Start local zero-spend general demo (`127.0.0.1:3000`) | `npm run dev:demo` |
| Start dev server with `.env.local` | `npm run dev` |
| Validate all bundled service packs & SHA-256 checksums | `npm run pack:validate` |
| TypeScript strict check + static policy/emoji/storage lint | `npm run lint` |
| Run all Vitest unit & integration suites (`199` tests) | `npm test` |
| Run C09 200-case adversarial matrix | `npm run test:adversarial` |
| Run offline Sarvam ₹1,000 cost comparison replay (`0` network calls) | `npm run cost:replay` |
| Dry-run PostgreSQL + `pgvector` schema & rollback validation | `npm run db:migrate:dry-run` |
| Run public knowledge ingestion worker (`--once` bounded pass) | `npm run kb:worker -- --once` |
| Offline two-person knowledge review / promotion / rollback CLI | `npm run kb:review -- list` |
| Start standalone local 2-page River Library practice portal (`:3200`) | `npm run portal:practice` |
| Validate & package Chromium Manifest V3 side-panel extension | `npm run ext:package` |
| Run Playwright multi-viewport & accessibility E2E suite | `npm run test:browser` |
| Generate sample referral & summary PDFs | `npm run samples:generate` |
| Compile production Next.js build (offline, zero paid calls) | `npm run build` |

---

## 3. Architecture & Upgrade Highlights

- **Strict Policy Separation (`src/server/policy.ts`):** Server-enforced `competition` (`PACK_MODE=approved`), `general`, and `simulation` policies. Competition mode fails closed on missing/withdrawn packs and disables multi-service lookup, public retrieval, uploads/OCR, synthetic packs, and portal extensions.
- **Sarvam ₹1,000 Credit Guardrails (`src/server/budget.ts`, `src/domain/speechPlan.ts`, `src/providers/speechRouter.ts`, `src/providers/vad.ts`):**
  - Atomic integer `microINR` ledger with cross-process file/mutex locking, `Asia/Kolkata` admission-day pinning, `₹200` locked judging reserve (`₹800` dev ceiling), `₹25/day` cap, `₹5/case` soft warning, and `₹8/case` hard cap.
  - Meaning-preserving compact speech (`865` chars / `₹2.220` vs `1,543` baseline / `₹3.576` on the 13-step Hindi reference trace), zero automatic TTS in typed-silent mode, free volatile tab replay (`0` calls on repeat or `0.85×` slow playback), allowlisted versioned generic prompt cache, and conservative VAD silence trimming protecting initial Hindi negations.
  - Verified across **`24/24` `V01–V24`** billing vectors and **`40/40` `COST01–COST40`** call-count acceptance tests ([`COST-REPORT.md`](./COST-REPORT.md)).
- **Universal Service Packs, Hybrid Retrieval & Dependency Planner (`src/services/*`, `src/knowledge/*`, `src/domain/planner.ts`, `src/domain/multiTaskEngine.ts`):**
  - Reviewed packs for Delhi Widow Pension (preserved byte-for-byte), Indian Passport (MEA), PAN Correction (Income Tax Rule 114(4)), and synthetic River Library (`RL1–RL7`, `.invalid`), plus dynamic 5th-service registration without shared-engine edits.
  - Table-header/footnote HTML parser, aligned multilingual vector + lexical retriever with parent/footnote expansion (`RL2+RL3`), conflict preservation, prompt-injection neutralization, subordinate task return (`Passport -> PAN -> Passport`), and exact 10-minute (`600s`) idle / 60-minute (`3600s`) absolute session expiry.
- **Privacy-Preserving Local PDF/OCR & Scoped Portal Assistance (`src/documents/*`, `src/portal/*`, `extension/`):**
  - Local `unpdf` digital PDF extraction + offline `tesseract.js` (`eng` + `hin`) OCR with masked fields, conservative name discrepancy checks (`D07`), single-page remote consent guard, reviewed official-portal handoff (`UX07`), and an optional Manifest V3 side-panel extension paired to the local fictional practice portal (`127.0.0.1:3200`).

---

## 4. Measured Limitations

- **Live Provider Field Latency & Human Speaker Study:** Vendor adapters (`Saaras v4`, `Bulbul v4 Flash`, Gemini/OpenAI) are contract-tested and guarded by atomic `microINR` caps, while autonomous development spent **`₹0.00` (`0` live paid calls)**. Real-speaker WER, live network latency, and the blank 40-case human evaluation sheet (`tests/fixtures/held-out-plan.csv`) require consented operator sessions.
- **Portal Scope:** Real government websites (`passportindia.gov.in`, `tin.tin.nsdl.com`, `edistrict.delhigovt.nic.in`) receive **guidance and copyable non-sensitive summaries only**; DOM field filling and practice receipts are restricted to contract-approved origins (demonstrated end-to-end on the local fictional `127.0.0.1:3200` portal).
