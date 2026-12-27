/**
 * C01 — Minimum Document Intelligence & Multi-Obligation Bundle Planner
 *
 * Separates:
 * 1. Applicable obligations (mandatory | conditional | inapplicable | unresolved)
 * 2. Permissible evidence bundles (OR of alternative bundles; each bundle is an AND of evidence items)
 * 3. Reported applicant documents (respecting ownership, coverage, and explicit reuse rules)
 *
 * Orders feasible plans by:
 *   1) Greatest supported coverage of mandatory obligations
 *   2) Fewest newly requested items
 *   3) Fewest distinct items to carry
 *   4) Confirmed caller preference or deterministic rule/bundle ID
 */

export type RequirementApplicability = 'mandatory' | 'conditional' | 'inapplicable' | 'unresolved';

export interface PlannerEvidenceItem {
  itemId: string;
  labelEn: string;
  labelHi: string;
  passageIds: string[];
  allowReuse: boolean;
  ownership?: 'applicant' | 'deceased_spouse' | 'household';
  requiredCoverageMonths?: number;
}

export interface PlannerBundle {
  bundleId: string;
  items: PlannerEvidenceItem[]; // AND of all items in bundle
}

export interface PlannerRequirement {
  requirementId: string;
  applicability: RequirementApplicability;
  bundles: PlannerBundle[]; // OR across bundles
}

export interface ReportedInventoryItem {
  itemId: string;
  copiesAvailable?: number; // default 1 unless unlimited/reusable
  ownershipValid?: boolean; // default true
  coverageMonths?: number | null;
  preferred?: boolean;
}

export interface RequirementAssignment {
  requirementId: string;
  applicability: RequirementApplicability;
  chosenBundleId: string | null;
  satisfied: boolean;
  satisfiedByReported: string[];
  missingItems: string[];
  passageIds: string[];
  tiedAlternativeBundles: string[];
}

export interface MinimumDocumentPlan {
  label: 'minimum' | 'supported_suggestion';
  coveredMandatoryCount: number;
  totalMandatoryCount: number;
  newlyRequestedItems: string[];
  distinctItemsToCarry: string[];
  assignments: RequirementAssignment[];
  unresolvedRequirements: string[];
  conditionalRequirements: string[];
}

interface CandidateSolution {
  assignments: Array<{
    requirementId: string;
    bundle: PlannerBundle | null;
    satisfiedByReported: string[];
    missingItems: string[];
  }>;
  coveredMandatoryCount: number;
  newlyRequestedSet: Set<string>;
  carrySet: Set<string>;
  preferenceHits: number;
  lexKey: string;
}

export function computeMinimumDocumentPlan(
  requirements: readonly PlannerRequirement[],
  reported: readonly ReportedInventoryItem[],
  maxStates = 4096,
): MinimumDocumentPlan {
  const reportedMap = new Map<string, ReportedInventoryItem>();
  for (const r of reported) {
    if (r.ownershipValid === false) continue;
    reportedMap.set(r.itemId, r);
  }

  const mandatoryReqs = requirements.filter((r) => r.applicability === 'mandatory');
  const unresolvedRequirements = requirements
    .filter((r) => r.applicability === 'unresolved')
    .map((r) => r.requirementId);
  const conditionalRequirements = requirements
    .filter((r) => r.applicability === 'conditional')
    .map((r) => r.requirementId);

  let exploredStates = 0;
  let searchTruncated = false;
  const solutions: CandidateSolution[] = [];

  // Track how many times each reported item copy has been consumed across obligations
  const usedReportedCounts = new Map<string, number>();

  function canUseReportedCopy(itemDef: PlannerEvidenceItem): boolean {
    const rep = reportedMap.get(itemDef.itemId);
    if (!rep) return false;
    if (
      itemDef.requiredCoverageMonths !== undefined &&
      (rep.coverageMonths === null ||
        rep.coverageMonths === undefined ||
        rep.coverageMonths < itemDef.requiredCoverageMonths)
    ) {
      return false;
    }
    if (itemDef.allowReuse) {
      return true;
    }
    const alreadyUsed = usedReportedCounts.get(itemDef.itemId) ?? 0;
    const copies = rep.copiesAvailable ?? 1;
    return alreadyUsed < copies;
  }

  const currentChoices: CandidateSolution['assignments'] = [];

  function dfs(index: number) {
    if (exploredStates >= maxStates) {
      searchTruncated = true;
      return;
    }
    if (index === mandatoryReqs.length) {
      exploredStates++;
      let coveredMandatoryCount = 0;
      const newlyRequestedSet = new Set<string>();
      const carrySet = new Set<string>();
      let preferenceHits = 0;

      // Notice: when reuse across requirements is NOT allowed and two requirements both need X
      // which is missing, X must be obtained separately (counted per non-reusable copy or distinct item)
      let missingCopyTokens = 0;
      const missingReusableSeen = new Set<string>();

      for (const choice of currentChoices) {
        if (!choice.bundle) continue;
        if (choice.missingItems.length === 0) {
          coveredMandatoryCount++;
        }
        for (const itemDef of choice.bundle.items) {
          carrySet.add(itemDef.itemId);
          const rep = reportedMap.get(itemDef.itemId);
          if (rep?.preferred) preferenceHits++;
          if (choice.missingItems.includes(itemDef.itemId)) {
            if (itemDef.allowReuse) {
              if (!missingReusableSeen.has(itemDef.itemId)) {
                missingReusableSeen.add(itemDef.itemId);
                newlyRequestedSet.add(itemDef.itemId);
                missingCopyTokens++;
              }
            } else {
              missingCopyTokens++;
              newlyRequestedSet.add(
                newlyRequestedSet.has(itemDef.itemId)
                  ? `${itemDef.itemId}#${choice.requirementId}`
                  : itemDef.itemId,
              );
            }
          }
        }
      }

      const lexKey = currentChoices
        .map((c) => `${c.requirementId}:${c.bundle?.bundleId ?? 'NONE'}`)
        .join('|');

      solutions.push({
        assignments: currentChoices.map((c) => ({
          ...c,
          satisfiedByReported: [...c.satisfiedByReported],
          missingItems: [...c.missingItems],
        })),
        coveredMandatoryCount,
        newlyRequestedSet,
        carrySet,
        preferenceHits,
        lexKey,
      });
      return;
    }

    const req = mandatoryReqs[index]!;
    if (req.bundles.length === 0) {
      currentChoices.push({
        requirementId: req.requirementId,
        bundle: null,
        satisfiedByReported: [],
        missingItems: [],
      });
      dfs(index + 1);
      currentChoices.pop();
      return;
    }

    for (const bundle of req.bundles) {
      const satisfiedByReported: string[] = [];
      const missingItems: string[] = [];
      const consumedNonReusable: string[] = [];

      for (const itemDef of bundle.items) {
        if (canUseReportedCopy(itemDef)) {
          satisfiedByReported.push(itemDef.itemId);
          if (!itemDef.allowReuse) {
            const prev = usedReportedCounts.get(itemDef.itemId) ?? 0;
            usedReportedCounts.set(itemDef.itemId, prev + 1);
            consumedNonReusable.push(itemDef.itemId);
          }
        } else {
          missingItems.push(itemDef.itemId);
        }
      }

      currentChoices.push({
        requirementId: req.requirementId,
        bundle,
        satisfiedByReported,
        missingItems,
      });
      dfs(index + 1);
      currentChoices.pop();

      for (const itemId of consumedNonReusable) {
        const prev = usedReportedCounts.get(itemId) ?? 1;
        if (prev <= 1) usedReportedCounts.delete(itemId);
        else usedReportedCounts.set(itemId, prev - 1);
      }
    }
  }

  dfs(0);

  if (solutions.length === 0) {
    return {
      label: 'supported_suggestion',
      coveredMandatoryCount: 0,
      totalMandatoryCount: mandatoryReqs.length,
      newlyRequestedItems: [],
      distinctItemsToCarry: [],
      assignments: [],
      unresolvedRequirements,
      conditionalRequirements,
    };
  }

  const compareSolutions = (a: CandidateSolution, b: CandidateSolution): number => {
    // 1. Greatest supported coverage of completely satisfied mandatory obligations
    if (b.coveredMandatoryCount !== a.coveredMandatoryCount) {
      return b.coveredMandatoryCount - a.coveredMandatoryCount;
    }
    // 2. Fewest newly requested items (never trading mandatory obligations since every mandatory gets a bundle)
    if (a.newlyRequestedSet.size !== b.newlyRequestedSet.size) {
      return a.newlyRequestedSet.size - b.newlyRequestedSet.size;
    }
    // 3. Fewest distinct items to carry
    if (a.carrySet.size !== b.carrySet.size) {
      return a.carrySet.size - b.carrySet.size;
    }
    // 4. Confirmed caller preference
    if (b.preferenceHits !== a.preferenceHits) {
      return b.preferenceHits - a.preferenceHits;
    }
    // 5. Deterministic rule/bundle ID tie-breaker
    return a.lexKey.localeCompare(b.lexKey);
  };

  solutions.sort(compareSolutions);
  const best = solutions[0]!;

  // Identify any tied optimal solutions (equal coverage, newly requested count, and carry count)
  const tiedOptimal = solutions.filter(
    (s) =>
      s.coveredMandatoryCount === best.coveredMandatoryCount &&
      s.newlyRequestedSet.size === best.newlyRequestedSet.size &&
      s.carrySet.size === best.carrySet.size,
  );

  const assignments: RequirementAssignment[] = requirements.map((req) => {
    if (req.applicability !== 'mandatory') {
      return {
        requirementId: req.requirementId,
        applicability: req.applicability,
        chosenBundleId: null,
        satisfied: false,
        satisfiedByReported: [],
        missingItems: [],
        passageIds: req.bundles.flatMap((b) => b.items.flatMap((i) => i.passageIds)),
        tiedAlternativeBundles: [],
      };
    }

    const chosen = best.assignments.find((a) => a.requirementId === req.requirementId)!;
    const tiedBundles = new Set<string>();
    for (const altSol of tiedOptimal) {
      const altChoice = altSol.assignments.find((a) => a.requirementId === req.requirementId);
      if (altChoice?.bundle && altChoice.bundle.bundleId !== chosen.bundle?.bundleId) {
        tiedBundles.add(altChoice.bundle.bundleId);
      }
    }

    const passageIds = chosen.bundle
      ? [...new Set(chosen.bundle.items.flatMap((i) => i.passageIds))]
      : [];

    return {
      requirementId: req.requirementId,
      applicability: 'mandatory',
      chosenBundleId: chosen.bundle?.bundleId ?? null,
      satisfied: chosen.bundle !== null && chosen.missingItems.length === 0,
      satisfiedByReported: chosen.satisfiedByReported,
      missingItems: chosen.missingItems,
      passageIds,
      tiedAlternativeBundles: [...tiedBundles],
    };
  });

  const cleanNewItems = [...best.newlyRequestedSet].map((id) => id.split('#')[0]!);

  return {
    label: !searchTruncated && unresolvedRequirements.length === 0 ? 'minimum' : 'supported_suggestion',
    coveredMandatoryCount: best.coveredMandatoryCount,
    totalMandatoryCount: mandatoryReqs.length,
    newlyRequestedItems: [...new Set(cleanNewItems)],
    distinctItemsToCarry: [...best.carrySet],
    assignments,
    unresolvedRequirements,
    conditionalRequirements,
  };
}

/**
 * Computes the true non-overlapping union of document intervals (in months)
 * so overlapping papers (e.g. years 1..3 and years 2..3) are NEVER summed to 5 years!
 */
export function computeIntervalUnionMonths(
  intervals: ReadonlyArray<{ startMonth: number; endMonth: number }>,
): number {
  const valid = intervals
    .filter((iv) => Number.isFinite(iv.startMonth) && Number.isFinite(iv.endMonth) && iv.endMonth > iv.startMonth)
    .map((iv) => ({ start: Math.min(iv.startMonth, iv.endMonth), end: Math.max(iv.startMonth, iv.endMonth) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (valid.length === 0) return 0;

  let total = 0;
  let curStart = valid[0]!.start;
  let curEnd = valid[0]!.end;

  for (let i = 1; i < valid.length; i++) {
    const next = valid[i]!;
    if (next.start <= curEnd) {
      curEnd = Math.max(curEnd, next.end);
    } else {
      total += curEnd - curStart;
      curStart = next.start;
      curEnd = next.end;
    }
  }
  total += curEnd - curStart;
  return total;
}
