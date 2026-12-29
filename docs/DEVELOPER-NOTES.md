# Navi AI — Developer Notes, Upgrade Architecture & Experimental Gates

> **Historical Note on Round-1 `C11`/`C12` Deferral:** In the original single-service Round-1 build (`ec3ab92b`), both `C11` (Offline speech recognition) and `C12` (Document OCR) were deferred outside the web product. Under the `NAVI-UPGRADE.md` (Revision 2) architecture on `feature/navi-paperwork`:
> - **Local Document Extraction & Offline OCR (`Section 8`, `D01–D12`)** is now **ACTIVE in `general` and `simulation` policies** (`src/documents/documentReader.ts`, `/api/v1/documents`, `src/components/DocumentReviewSheet.tsx`), using local `unpdf` digital PDF extraction and local offline `tesseract.js` (`@tesseract.js-data/eng` & `hin`, `cacheMethod: 'none'`) with zero cloud calls by default, while remaining **strictly disabled (`403` and UI omitted) in `competition` mode (`PACK_MODE=approved`)**.
> - **On-device browser offline ASR (`C11`)** remains **deferred** until quantized Hindi/Hinglish model licensing and offline low-end Android benchmarks are authorized.

---

## 1. Capability & Subsystem Map

| Subsystem / ID | Status | Policy Availability | Key Modules |
|---|---|---|---|
| `C01–C10` Core voice, planner, conflict, stale-fencing, neutral audio, low-data, 200-case adversarial & history | Active | All policies | `src/domain/*`, `src/components/*`, `scripts/adversarial-runner.ts` |
| Deployment policy isolation (`M01–M06`) | Active | Server-enforced | `src/server/policy.ts`, `src/services/registry.ts` |
| Atomic `microINR` Sarvam budget ledger, compact speech, VAD & 3-tier reuse (`V01–V24`, `COST01–COST40`) | Active | All policies (`₹0` default) | `src/server/budget.ts`, `src/domain/speechPlan.ts`, `src/providers/{vad,speechRouter,spy}.ts` |
| Official authority registry, HTML table/footnote chunker, hybrid retriever & review CLI (`R01–R10`) | Active | `general` & `simulation` | `src/knowledge/*`, `db/migrations/*`, `scripts/{worker,knowledge-review}.ts` |
| Multi-task engine, minimal pairs (`S10–S18`), subordinate task return & 10-minute lifecycle (`L01–L10`) | Active | `general` & `simulation` (`10m` TTL in all) | `src/domain/{minimalPairs,multiTaskEngine,planner}.ts`, `src/server/store.ts` |
| Local digital PDF + offline Tesseract OCR & conservative name discrepancy checks (`D01–D12`) | Active | `general` & `simulation` (off in `competition`) | `src/documents/{documentReader,syntheticFixtures}.ts`, `src/app/api/v1/documents/route.ts` |
| Portal handoff, standalone fictional practice portal & Chromium MV3 side-panel extension (`B01–B12`) | Active | Guidance in `general`; full practice in `simulation`; off in `competition` | `src/portal/portalAdapter.ts`, `scripts/practice-portal-server.ts`, `extension/*` |
| `C11` On-device browser offline speech recognition | Deferred | Disabled | Requires licensed quantized Hindi/Hinglish ASR model & air-gapped Android benchmark |

---

## 2. Storage & Privacy Boundaries

1. **Public Knowledge Store (`PostgreSQL + pgvector`):** Stores only public authority registries, immutable source document versions, passage chunks, public vector embeddings, publication review audit records, and **text-free** financial budget ledger rows (`provider_budget_operations` unlinks `case_budget_handle` on session delete/expiry). Personal uploads, transcripts, and applicant facts are **never** written to or embedded into PostgreSQL.
2. **Private Session State (`MemorySessionStore` / Ephemeral `RedisSessionStore`):** Keyed by HMAC-SHA256 hashed session token, expiring after `600s` (10 minutes) idle or `3600s` (60 minutes) absolute lifetime. Background `GET` polls do not extend the idle clock (`L03`); only deliberate user turns or `"Keep working"` (`L04`) extend activity up to the 60-minute cap.
3. **Browser Memory:** Private replay audio blobs and current projections live strictly in volatile React tab memory (`Map<string, Blob>`), revoked immediately via `URL.revokeObjectURL` on revision advance, service switch, `pageshow` BFCache restore, 10-minute expiry, or `"Start over"`. `scripts/lint-check.mjs` blocks `localStorage.setItem`, `indexedDB.open`, third-party CDNs/analytics, and emojis across `src/`.

---

## 3. Reindex & Counterfactual Verification Notes

- **Chunk Reindex Reuse (`R09`):** When a reviewed public circular changes, `chunkerAndParser.ts` diffs paragraphs/rows by content hash and `hybridRetriever.ts` re-embeds only changed chunks while invalidating withdrawn guidance.
- **Delhi Counterfactuals Preserved:** `src/services/delhi/delhi-demo.json` retains SHA-256 `0d399eb35ad1444e1a8a54fb0e930a2c076ae6c7824d1d8f103860cf3987b843`, passing all 36 structured rule cases, 48 spoken scenarios, and 200 C09 adversarial tests alongside the Passport, PAN, and River Library test suites.
