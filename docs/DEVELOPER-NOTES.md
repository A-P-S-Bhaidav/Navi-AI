# Navi AI — Developer Notes & Deferred Experimental Gates

This document records internal architectural boundaries, counterfactual testing notes, and the explicit experimental gates for **C11 (Offline speech recognition)** and **C12 (Document OCR)**, both of which are deferred outside the active web product by design.

## 1. Active vs Deferred Capabilities

| ID | Capability | Status | Location |
|---|---|---|---|
| C01 | Minimum document intelligence | Active | `src/domain/planner.ts`, `src/domain/engine.ts` |
| C02 | Consequence-aware speech verification | Active | `src/domain/consequence.ts`, `src/domain/engine.ts` |
| C03 | Spoken understanding verification (voluntary teach-back) | Active | `src/domain/teachback.ts`, `src/components/WorkspaceView.tsx` |
| C04 | Live interruption and correction | Active | `src/components/NaviContext.tsx`, `src/domain/engine.ts` |
| C05 | Source conflict detection | Active | `src/domain/conflicts.ts`, `src/components/Dialogs.tsx` |
| C06 | Automatic stale advice removal | Active | `src/server/store.ts`, `src/app/api/v1/*`, `src/components/NaviContext.tsx` |
| C07 | Downloadable neutral audio instructions | Active | `src/app/api/v1/case/audio/route.ts`, `src/components/Dialogs.tsx` |
| C08 | Low-bandwidth speech mode | Active | `src/components/NaviContext.tsx`, `src/components/Dialogs.tsx` |
| C09 | Automated adversarial testing (200-case matrix) | Active (internal CLI) | `scripts/adversarial-runner.ts` |
| C10 | Visual reasoning history ("What changed?") | Active | `src/components/WorkspaceView.tsx`, `src/components/CaseFileView.tsx` |
| C11 | Offline speech recognition | **Deferred** | No public route or UI control |
| C12 | Document OCR | **Deferred** | No camera permission, upload box, or public route |

## 2. Counterfactual Verification Notes

In addition to the canonical correction path (8 years stay + 2 years of electricity bills -> `REFER_PARTIAL` with Class 10 age alternative preserved and two-witness guidance withdrawn):

- **Full 5-year rent agreement counterfactual**: Replacing the correction with rent agreements covering the full latest 5 years transitions to `CHECK_LIST` (`F4`), retiring the missing-period referral and advancing to remaining unchecked items.
- **Count-only counterfactual**: Saying `"mere paas do bills hain"` without a covered duration transitions to `ASK_COVERAGE` rather than assuming 2 years.
- **Single-bill age counterfactual**: Saying `"ek bill jo do saal purana hai"` transitions to `ASK_COVERAGE` because one document's print date does not establish continuous coverage.
- **Exact 60-month boundary counterfactual**: Reporting `"aaj paanch saal poore hue"` prioritizes the `F1` vs `W1` boundary conflict (`REFER_BOUNDARY`), surfacing both excerpts side by side without silently picking one.

## 3. Experimental Gate for C11 — Offline Speech Recognition (Deferred)

- **Scope boundary**: Browser `webkitSpeechRecognition` / Web Speech API must **never** be labeled offline without proving operation with all device networking disabled.
- **Prerequisites before enabling an experiment**:
  1. Explicit organizer authorization for a licensed quantized on-device Hindi/Hinglish ASR model.
  2. Explicit opt-in model download with exact megabyte size and device storage disclosure, cached separately from personal data with a one-tap delete control.
  3. Local recognition produces only an unconfirmed local draft; service rule evaluation still waits for server verification unless a signed, current, permitted offline pack is pinned and audited.
  4. **Release gate**: Verify with all network interfaces disabled on declared low-cost Android hardware: zero outbound requests, zero retained raw audio, bounded peak RAM, battery measurement, and parity on negations, numbers, durations, and code-switches against online STT.

## 4. Experimental Gate for C12 — Document OCR (Deferred)

- **Scope boundary**: The primary citizen journey operates 100% by voice (with accessible typed fallback) and requests zero camera permissions or document uploads.
- **Prerequisites before enabling an experiment**:
  1. Explicit organizer authorization, a demonstrated spoken-workflow evidence gap, and a reviewed privacy policy.
  2. Local on-device crop & redaction hiding names, addresses, ID numbers, and QR codes prior to any OCR pass; zero default cloud image upload.
  3. Extract candidate document type and printed date/range only — never claim authenticity, identity verification, or continuous residence from a single dated bill.
  4. Require explicit spoken/button confirmation of extracted candidate dates and immediate buffer zeroing on completion, cancel, or timeout.
  5. **Release gate**: Adversarial benchmark across blur, glare, folds, mixed Devanagari/Latin scripts, multiple dates, and misleading printed text, demonstrating fewer user steps than asking a single voice question.
