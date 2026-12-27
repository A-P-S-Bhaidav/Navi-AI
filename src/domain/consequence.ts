import type { CaseFactsSnapshot, DurationValue } from './types';

export interface ConsequenceComparison {
  requiresClarification: boolean;
  commonDurationFact: DurationValue | null;
  divergentActions: string[];
  clarificationPromptHi: string | null;
  clarificationPromptEn: string | null;
}

function evaluateHypotheticalResidenceBranch(
  snapshot: CaseFactsSnapshot,
  hypotheticalMonths: number,
): string {
  if (hypotheticalMonths < 60) return 'REFER_SHORT';
  if (hypotheticalMonths === 60) return 'REFER_BOUNDARY';
  const ev = snapshot.evidence.value;
  if (!ev || ev.coverage === 'unknown') {
    return ev?.type ? 'ASK_COVERAGE' : 'ASK_EVIDENCE';
  }
  if (ev.coverage === 'none') return 'REFER_NONE';
  if (ev.coverage === 'partial') return 'REFER_PARTIAL';
  if (
    ev.coverage === 'full_recent' &&
    ev.type &&
    ['electricity', 'water', 'rent', 'telephone', 'gas'].includes(ev.type)
  ) {
    return 'CHECK_LIST';
  }
  return 'REFER_TYPE';
}

/**
 * C02 — Consequence-Aware Speech Verification
 * Simulates each plausible duration reading on a temporary copy without mutating session state.
 * - If all readings produce the identical service branch & next action (e.g. 84m vs 96m -> both > 60m -> ASK_EVIDENCE),
 *   commits only the common supported threshold relation ({ relation: 'gt', months: 60, exactKnown: false })
 *   with ZERO unnecessary repeat question and ZERO invented precision!
 * - If readings produce different actions (e.g. 36m REFER_SHORT vs 96m ASK_EVIDENCE),
 *   requests a targeted clarification naming both readings.
 */
export function compareDurationAlternatives(
  snapshot: CaseFactsSnapshot,
  candidateMonthsList: readonly number[],
): ConsequenceComparison {
  const uniqueMonths = [...new Set(candidateMonthsList)].sort((a, b) => a - b);
  if (uniqueMonths.length <= 1) {
    const m = uniqueMonths[0] ?? 0;
    return {
      requiresClarification: false,
      commonDurationFact: {
        relation: 'eq',
        months: m,
        exactKnown: true,
      },
      divergentActions: [],
      clarificationPromptHi: null,
      clarificationPromptEn: null,
    };
  }

  const branches = uniqueMonths.map((m) => evaluateHypotheticalResidenceBranch(snapshot, m));
  const distinctBranches = [...new Set(branches)];

  // Check if every reading sits strictly above the 60-month threshold and leads to the exact same action
  const allAbove60 = uniqueMonths.every((m) => m > 60);
  const allBelow60 = uniqueMonths.every((m) => m < 60);

  if (distinctBranches.length === 1 && allAbove60) {
    return {
      requiresClarification: false,
      commonDurationFact: {
        relation: 'gt',
        months: 60,
        exactKnown: false,
      },
      divergentActions: distinctBranches,
      clarificationPromptHi: null,
      clarificationPromptEn: null,
    };
  }

  if (distinctBranches.length === 1 && allBelow60) {
    return {
      requiresClarification: false,
      commonDurationFact: {
        relation: 'lt',
        months: 60,
        exactKnown: false,
      },
      divergentActions: distinctBranches,
      clarificationPromptHi: null,
      clarificationPromptEn: null,
    };
  }

  const formatOptHi = (m: number) =>
    m % 12 === 0 ? `${m / 12} साल` : `${m} महीने`;
  const formatOptEn = (m: number) =>
    m % 12 === 0 ? `${m / 12} years` : `${m} months`;

  const hiPair = `${formatOptHi(uniqueMonths[0]!)} से या ${formatOptHi(uniqueMonths[1]!)} से`;
  const enPair = `${formatOptEn(uniqueMonths[0]!)} or ${formatOptEn(uniqueMonths[1]!)}`;

  return {
    requiresClarification: true,
    commonDurationFact: null,
    divergentActions: distinctBranches,
    clarificationPromptHi: `आप दिल्ली में ${hiPair} रह रही हैं? कोई और अवधि हो तो बताइए।`,
    clarificationPromptEn: `Have you lived in Delhi for ${enPair}? If it is another period, please tell me.`,
  };
}
