/**
 * Minimum Document Intelligence, Multi-Obligation Bundle Planner & Directed Dependency Graph
 * (NAVI-UPGRADE.md Section 7, 7.1, 7.2 & C01)
 *
 * Separates:
 * 1. Applicable obligations (mandatory | conditional | inapplicable | unresolved)
 * 2. Permissible evidence bundles (OR of alternative bundles; each bundle is an AND of evidence items)
 * 3. Reported applicant documents (respecting ownership, recency maxAgeDays, coverage intervals,
 *    copy counts, cross-task consent, format preference, and explicit reuse rules)
 * 4. Directed supporting-document acquisition dependencies with cycle detection.
 *
 * Orders feasible plans by:
 *   1) Greatest supported coverage of mandatory obligations
 *   2) Fewest newly requested items (never sacrificing a mandatory item)
 *   3) Fewest distinct items to carry
 *   4) Confirmed caller preference (including permitted digital vs physical original tie-breaker)
 *   5) Deterministic rule/bundle ID tie-breaker
 */

import type { LoadedServiceModule } from '@/services/packLoader';

export type RequirementApplicability = 'mandatory' | 'conditional' | 'inapplicable' | 'unresolved';

export interface PlannerEvidenceItem {
  itemId: string;
  documentKind?: string;
  labelEn: string;
  labelHi: string;
  passageIds: string[];
  allowReuse: boolean;
  ownership?: 'applicant' | 'deceased_spouse' | 'household' | 'named_holder_with_note' | 'spouse';
  requiredCoverageMonths?: number;
  maxAgeDays?: number;
  requiredCopies?: number;
  formatPreference?: 'digital_or_physical' | 'physical_original' | 'digital_allowed';
  exemptWhenOwnNamePassageId?: string;
}

export interface PlannerBundle {
  bundleId: string;
  items: PlannerEvidenceItem[]; // AND of all items in bundle
}

export interface PlannerDisallowedRule {
  documentKind: string;
  labelEn: string;
  labelHi: string;
  reasonEn: string;
  reasonHi: string;
  passageIds: string[];
}

export interface PlannerRequirement {
  requirementId: string;
  applicability: RequirementApplicability;
  bundles: PlannerBundle[]; // OR across bundles
  disallowedDocuments?: PlannerDisallowedRule[];
}

export interface ReportedInventoryItem {
  itemId: string;
  documentKind?: string;
  copiesAvailable?: number; // default 1 unless unlimited/reusable
  ownershipValid?: boolean; // default true
  ownershipRelation?: 'applicant' | 'household' | 'deceased_spouse' | 'spouse' | 'other_person' | 'uncertain';
  coverageMonths?: number | null;
  ageDays?: number | null;
  dateAmbiguousNearBoundary?: boolean;
  availableFormat?: 'digital' | 'physical' | 'both';
  fromOtherTaskId?: string;
  consentedForCurrentTask?: boolean;
  preferred?: boolean;
}

export interface RejectedInventoryNotice {
  requirementId: string;
  itemId: string;
  reasonCode:
    | 'DISALLOWED_DOCUMENT_KIND'
    | 'EXCEEDED_MAX_AGE_DAYS'
    | 'INSUFFICIENT_COVERAGE_MONTHS'
    | 'OWNERSHIP_INVALID'
    | 'OWNERSHIP_UNCERTAIN'
    | 'AMBIGUOUS_BOUNDARY_DATE'
    | 'CROSS_TASK_CONSENT_REQUIRED';
  explanationEn: string;
  explanationHi: string;
  passageIds: string[];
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

export interface AcquisitionDependencyEdge {
  targetItemId: string;
  // OR of alternative prerequisite sets; each inner array is an AND of required items
  prerequisiteAlternatives: Array<{
    branchId: string;
    requiresItemIds: string[];
    authorityEn: string;
    passageIds: string[];
  }>;
}

export interface AcquisitionResolution {
  targetItemId: string;
  status: 'resolvable' | 'cycle_blocked' | 'no_dependency_rule';
  chosenBranchId: string | null;
  orderedSteps: Array<{
    obtainItemId: string;
    usingItems: string[];
    authorityEn: string;
    passageIds: string[];
  }>;
  cyclePath: string[];
  officeQuestionEn: string | null;
  officeQuestionHi: string | null;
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
  rejectedNotices?: RejectedInventoryNotice[];
  pendingCrossTaskConsentItems?: string[];
  ownershipClarificationItems?: string[];
  boundaryDateClarificationItems?: string[];
  dependencyResolutions?: AcquisitionResolution[];
}

export interface PlannerSolveOptions {
  maxStates?: number;
  callerFormatPreference?: 'digital' | 'physical';
  unavailableItemIds?: ReadonlySet<string>;
  dependencyEdges?: readonly AcquisitionDependencyEdge[];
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
  duplicateNonReusableMissingCount: number;
  carrySet: Set<string>;
  preferenceHits: number;
  formatMatchHits: number;
  lexKey: string;
}

export function computeMinimumDocumentPlan(
  requirements: readonly PlannerRequirement[],
  reported: readonly ReportedInventoryItem[],
  maxStatesOrOptions: number | PlannerSolveOptions = 4096,
): MinimumDocumentPlan {
  const opts: PlannerSolveOptions =
    typeof maxStatesOrOptions === 'number'
      ? { maxStates: maxStatesOrOptions }
      : maxStatesOrOptions;
  const maxStates = opts.maxStates ?? 4096;
  const unavailableSet = opts.unavailableItemIds ?? new Set<string>();

  const rejectedNotices: RejectedInventoryNotice[] = [];
  const pendingCrossTaskConsentItems = new Set<string>();
  const ownershipClarificationItems = new Set<string>();
  const boundaryDateClarificationItems = new Set<string>();

  // Check disallowed documents across requirements first (Example P06: attendance_note != completion_certificate)
  for (const req of requirements) {
    if (!req.disallowedDocuments) continue;
    for (const rep of reported) {
      const repKind = rep.documentKind ?? rep.itemId;
      for (const dis of req.disallowedDocuments) {
        if (repKind === dis.documentKind || rep.itemId === dis.documentKind) {
          rejectedNotices.push({
            requirementId: req.requirementId,
            itemId: rep.itemId,
            reasonCode: 'DISALLOWED_DOCUMENT_KIND',
            explanationEn: dis.reasonEn,
            explanationHi: dis.reasonHi,
            passageIds: [...dis.passageIds],
          });
        }
      }
    }
  }

  const reportedMap = new Map<string, ReportedInventoryItem>();
  for (const r of reported) {
    if (r.fromOtherTaskId && r.consentedForCurrentTask !== true) {
      pendingCrossTaskConsentItems.add(r.itemId);
      rejectedNotices.push({
        requirementId: 'cross_task',
        itemId: r.itemId,
        reasonCode: 'CROSS_TASK_CONSENT_REQUIRED',
        explanationEn: `Ask permission before reusing "${r.itemId}" from task ${r.fromOtherTaskId}, then re-evaluate under this service's rules.`,
        explanationHi: `पिछले कार्य (${r.fromOtherTaskId}) के दस्तावेज़ "${r.itemId}" को यहाँ उपयोग करने से पहले अनुमति लें और इस सेवा के नियमों से पुनः जाँचें।`,
        passageIds: [],
      });
      continue;
    }
    if (r.ownershipRelation === 'uncertain') {
      ownershipClarificationItems.add(r.itemId);
      continue;
    }
    if (r.ownershipValid === false || r.ownershipRelation === 'other_person') {
      continue;
    }
    if (r.dateAmbiguousNearBoundary) {
      boundaryDateClarificationItems.add(r.itemId);
      continue;
    }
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

  const usedReportedCounts = new Map<string, number>();

  function canUseReportedCopy(reqId: string, itemDef: PlannerEvidenceItem): boolean {
    const rep = reportedMap.get(itemDef.itemId);
    if (!rep) return false;

    // Ownership match check
    if (itemDef.ownership && rep.ownershipRelation) {
      if (itemDef.ownership === 'applicant' && rep.ownershipRelation !== 'applicant') {
        return false;
      }
      if (
        itemDef.ownership === 'household' &&
        rep.ownershipRelation !== 'household' &&
        rep.ownershipRelation !== 'applicant'
      ) {
        return false;
      }
    }

    // Coverage months check
    if (
      itemDef.requiredCoverageMonths !== undefined &&
      (rep.coverageMonths === null ||
        rep.coverageMonths === undefined ||
        rep.coverageMonths < itemDef.requiredCoverageMonths)
    ) {
      return false;
    }

    // Recency / maxAgeDays check (Example P07: 120 days > 90 days fails under RL2!)
    if (
      itemDef.maxAgeDays !== undefined &&
      rep.ageDays !== null &&
      rep.ageDays !== undefined &&
      rep.ageDays > itemDef.maxAgeDays
    ) {
      if (
        !rejectedNotices.some(
          (n) =>
            n.requirementId === reqId &&
            n.itemId === rep.itemId &&
            n.reasonCode === 'EXCEEDED_MAX_AGE_DAYS',
        )
      ) {
        rejectedNotices.push({
          requirementId: reqId,
          itemId: rep.itemId,
          reasonCode: 'EXCEEDED_MAX_AGE_DAYS',
          explanationEn: `Document age (${rep.ageDays} days) exceeds the current ${itemDef.maxAgeDays}-day limit.`,
          explanationHi: `दस्तावेज़ की अवधि (${rep.ageDays} दिन) वर्तमान ${itemDef.maxAgeDays}-दिन की सीमा से अधिक है।`,
          passageIds: [...itemDef.passageIds],
        });
      }
      return false;
    }

    const neededCopies = itemDef.requiredCopies ?? 1;
    if (itemDef.allowReuse) {
      const copies = rep.copiesAvailable ?? neededCopies;
      return copies >= neededCopies;
    }
    const alreadyUsed = usedReportedCounts.get(itemDef.itemId) ?? 0;
    const copies = rep.copiesAvailable ?? 1;
    return alreadyUsed + neededCopies <= copies;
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
      let formatMatchHits = 0;
      let duplicateNonReusableMissingCount = 0;
      const missingReusableSeen = new Set<string>();
      const satisfiedNonReusableSeen = new Set<string>();

      for (const choice of currentChoices) {
        if (!choice.bundle) continue;
        if (choice.missingItems.length === 0) {
          coveredMandatoryCount++;
        }
        for (const itemId of choice.satisfiedByReported) {
          const def = choice.bundle.items.find((x) => x.itemId === itemId);
          if (def && !def.allowReuse) {
            satisfiedNonReusableSeen.add(itemId);
          }
        }
      }

      for (const choice of currentChoices) {
        if (!choice.bundle) continue;
        for (const itemDef of choice.bundle.items) {
          carrySet.add(itemDef.itemId);
          const rep = reportedMap.get(itemDef.itemId);
          if (rep?.preferred) preferenceHits++;
          if (opts.callerFormatPreference === 'digital') {
            if (
              itemDef.formatPreference === 'digital_allowed' ||
              itemDef.formatPreference === 'digital_or_physical'
            ) {
              formatMatchHits++;
            }
          } else if (opts.callerFormatPreference === 'physical') {
            if (
              itemDef.formatPreference === 'physical_original' ||
              itemDef.formatPreference === 'digital_or_physical'
            ) {
              formatMatchHits++;
            }
          }

          if (choice.missingItems.includes(itemDef.itemId)) {
            if (itemDef.allowReuse) {
              if (!missingReusableSeen.has(itemDef.itemId)) {
                missingReusableSeen.add(itemDef.itemId);
                newlyRequestedSet.add(itemDef.itemId);
              }
            } else {
              if (
                satisfiedNonReusableSeen.has(itemDef.itemId) ||
                newlyRequestedSet.has(itemDef.itemId)
              ) {
                duplicateNonReusableMissingCount++;
              }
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
        duplicateNonReusableMissingCount,
        carrySet,
        preferenceHits,
        formatMatchHits,
        lexKey,
      });
      return;
    }

    const req = mandatoryReqs[index]!;
    const feasibleBundles = req.bundles.filter(
      (b) => !b.items.some((it) => unavailableSet.has(it.itemId) && !reportedMap.has(it.itemId)),
    );
    const bundlesToExplore = feasibleBundles.length > 0 ? feasibleBundles : req.bundles;

    if (bundlesToExplore.length === 0) {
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

    for (const bundle of bundlesToExplore) {
      const satisfiedByReported: string[] = [];
      const missingItems: string[] = [];
      const consumedNonReusable: Array<{ itemId: string; count: number }> = [];

      for (const itemDef of bundle.items) {
        if (canUseReportedCopy(req.requirementId, itemDef)) {
          satisfiedByReported.push(itemDef.itemId);
          if (!itemDef.allowReuse) {
            const needed = itemDef.requiredCopies ?? 1;
            const prev = usedReportedCounts.get(itemDef.itemId) ?? 0;
            usedReportedCounts.set(itemDef.itemId, prev + needed);
            consumedNonReusable.push({ itemId: itemDef.itemId, count: needed });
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

      for (const entry of consumedNonReusable) {
        const prev = usedReportedCounts.get(entry.itemId) ?? entry.count;
        if (prev <= entry.count) usedReportedCounts.delete(entry.itemId);
        else usedReportedCounts.set(entry.itemId, prev - entry.count);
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
      rejectedNotices,
      pendingCrossTaskConsentItems: [...pendingCrossTaskConsentItems],
      ownershipClarificationItems: [...ownershipClarificationItems],
      boundaryDateClarificationItems: [...boundaryDateClarificationItems],
    };
  }

  // If dependency edges are provided, penalize missing items whose acquisition graph is cycle-blocked!
  const cycleBlockedCache = new Map<string, boolean>();
  const availableIds = new Set(reportedMap.keys());
  const isItemCycleBlocked = (itemId: string): boolean => {
    if (!opts.dependencyEdges || opts.dependencyEdges.length === 0) return false;
    const cached = cycleBlockedCache.get(itemId);
    if (cached !== undefined) return cached;
    const res = traceAcquisitionDependencyForTarget(itemId, opts.dependencyEdges, availableIds);
    const blocked = res.status === 'cycle_blocked';
    cycleBlockedCache.set(itemId, blocked);
    return blocked;
  };

  const countBlockedMissing = (s: CandidateSolution): number => {
    let blocked = 0;
    for (const rawId of s.newlyRequestedSet) {
      const cleanId = rawId.split('#')[0]!;
      if (isItemCycleBlocked(cleanId)) blocked++;
    }
    return blocked;
  };

  const compareSolutions = (a: CandidateSolution, b: CandidateSolution): number => {
    // 1. Greatest supported coverage of completely satisfied mandatory obligations
    if (b.coveredMandatoryCount !== a.coveredMandatoryCount) {
      return b.coveredMandatoryCount - a.coveredMandatoryCount;
    }
    // 2. Prefer acyclic obtainable missing items over cycle-blocked missing items (Section 7.1 & 7.2)
    const aBlocked = countBlockedMissing(a);
    const bBlocked = countBlockedMissing(b);
    if (aBlocked !== bBlocked) {
      return aBlocked - bBlocked;
    }
    // 3. Fewest newly requested items
    if (a.newlyRequestedSet.size !== b.newlyRequestedSet.size) {
      return a.newlyRequestedSet.size - b.newlyRequestedSet.size;
    }
    // 4. Avoid asking for a duplicate second copy of an already-possessed non-reusable document when an alternative exists
    if (a.duplicateNonReusableMissingCount !== b.duplicateNonReusableMissingCount) {
      return a.duplicateNonReusableMissingCount - b.duplicateNonReusableMissingCount;
    }
    // 5. Fewest distinct items to carry
    if (a.carrySet.size !== b.carrySet.size) {
      return a.carrySet.size - b.carrySet.size;
    }
    // 5. Confirmed caller preference & permitted digital/physical format preference (Section 7.2 Worked tie)
    if (b.preferenceHits !== a.preferenceHits) {
      return b.preferenceHits - a.preferenceHits;
    }
    if (b.formatMatchHits !== a.formatMatchHits) {
      return b.formatMatchHits - a.formatMatchHits;
    }
    // 6. Deterministic rule/bundle ID tie-breaker
    return a.lexKey.localeCompare(b.lexKey);
  };

  solutions.sort(compareSolutions);
  const best = solutions[0]!;

  const tiedOptimal = solutions.filter(
    (s) =>
      s.coveredMandatoryCount === best.coveredMandatoryCount &&
      countBlockedMissing(s) === countBlockedMissing(best) &&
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

  const cleanNewItems = [...new Set([...best.newlyRequestedSet].map((id) => id.split('#')[0]!))];

  const dependencyResolutions =
    opts.dependencyEdges && opts.dependencyEdges.length > 0
      ? cleanNewItems.map((missingId) =>
          traceAcquisitionDependencyForTarget(missingId, opts.dependencyEdges!, availableIds),
        )
      : undefined;

  const hasUnresolvedInputs =
    unresolvedRequirements.length > 0 ||
    ownershipClarificationItems.size > 0 ||
    boundaryDateClarificationItems.size > 0 ||
    pendingCrossTaskConsentItems.size > 0;

  return {
    label: !searchTruncated && !hasUnresolvedInputs ? 'minimum' : 'supported_suggestion',
    coveredMandatoryCount: best.coveredMandatoryCount,
    totalMandatoryCount: mandatoryReqs.length,
    newlyRequestedItems: cleanNewItems,
    distinctItemsToCarry: [...best.carrySet],
    assignments,
    unresolvedRequirements,
    conditionalRequirements,
    rejectedNotices,
    pendingCrossTaskConsentItems: [...pendingCrossTaskConsentItems],
    ownershipClarificationItems: [...ownershipClarificationItems],
    boundaryDateClarificationItems: [...boundaryDateClarificationItems],
    dependencyResolutions,
  };
}

/**
 * Directed supporting-document acquisition graph solver with cycle detection & branch breaking
 * (Section 7, 7.1 & 7.2 Worked dependencies).
 */
export function traceAcquisitionDependencyForTarget(
  targetItemId: string,
  edges: readonly AcquisitionDependencyEdge[],
  availableInventoryIds: ReadonlySet<string>,
  maxDepth = 6,
): AcquisitionResolution {
  const edgeMap = new Map<string, AcquisitionDependencyEdge>();
  for (const e of edges) {
    edgeMap.set(e.targetItemId, e);
  }

  if (!edgeMap.has(targetItemId)) {
    return {
      targetItemId,
      status: 'no_dependency_rule',
      chosenBranchId: null,
      orderedSteps: [],
      cyclePath: [],
      officeQuestionEn: null,
      officeQuestionHi: null,
    };
  }

  let observedCycle: string[] = [];

  function solveNode(
    itemId: string,
    ancestors: string[],
    depth: number,
  ): {
    ok: boolean;
    branchId: string | null;
    steps: AcquisitionResolution['orderedSteps'];
  } {
    if (availableInventoryIds.has(itemId)) {
      return { ok: true, branchId: null, steps: [] };
    }
    const cycleIdx = ancestors.indexOf(itemId);
    if (cycleIdx !== -1) {
      const loop = [...ancestors.slice(cycleIdx), itemId];
      if (observedCycle.length === 0) observedCycle = loop;
      return { ok: false, branchId: null, steps: [] };
    }
    if (depth >= maxDepth) {
      return { ok: false, branchId: null, steps: [] };
    }

    const edge = edgeMap.get(itemId);
    if (!edge) {
      // Base obtainable leaf document (no prerequisite cycle)
      return { ok: true, branchId: null, steps: [] };
    }

    // Prioritize branches whose required items are ALREADY in availableInventoryIds!
    const sortedBranches = [...edge.prerequisiteAlternatives].sort((a, b) => {
      const aMissing = a.requiresItemIds.filter((id) => !availableInventoryIds.has(id)).length;
      const bMissing = b.requiresItemIds.filter((id) => !availableInventoryIds.has(id)).length;
      return aMissing - bMissing || a.branchId.localeCompare(b.branchId);
    });

    for (const branch of sortedBranches) {
      const nextAncestors = [...ancestors, itemId];
      let branchOk = true;
      const subSteps: AcquisitionResolution['orderedSteps'] = [];

      for (const reqId of branch.requiresItemIds) {
        const sub = solveNode(reqId, nextAncestors, depth + 1);
        if (!sub.ok) {
          branchOk = false;
          break;
        }
        for (const st of sub.steps) {
          if (!subSteps.some((x) => x.obtainItemId === st.obtainItemId)) {
            subSteps.push(st);
          }
        }
      }

      if (branchOk) {
        subSteps.push({
          obtainItemId: itemId,
          usingItems: [...branch.requiresItemIds],
          authorityEn: branch.authorityEn,
          passageIds: [...branch.passageIds],
        });
        return {
          ok: true,
          branchId: branch.branchId,
          steps: subSteps,
        };
      }
    }

    return { ok: false, branchId: null, steps: [] };
  }

  const solved = solveNode(targetItemId, [], 0);
  if (solved.ok) {
    return {
      targetItemId,
      status: 'resolvable',
      chosenBranchId: solved.branchId,
      orderedSteps: solved.steps,
      cyclePath: [],
      officeQuestionEn: null,
      officeQuestionHi: null,
    };
  }

  const conflictPair =
    observedCycle.length >= 2
      ? `${observedCycle[0]} and ${observedCycle[1]}`
      : targetItemId;

  return {
    targetItemId,
    status: 'cycle_blocked',
    chosenBranchId: null,
    orderedSteps: [],
    cyclePath: observedCycle,
    officeQuestionEn: `I could not find a documented starting point between ${conflictPair}. Ask which paper the office can issue first.`,
    officeQuestionHi: `${conflictPair} के बीच कोई स्पष्ट प्रारंभिक दस्तावेज़ नहीं मिला। कार्यालय से पूछें कि वे पहले कौन सा कागज़ जारी कर सकते हैं।`,
  };
}

/**
 * Computes the true non-overlapping union of document intervals (in months)
 * so overlapping papers (e.g. Jan 2021-Dec 2023 and Jan 2023-Dec 2024 = 48 months, NOT 60!)
 * are counted accurately, AND enforces whether the service pack permits combining multiple sources (Section 7.2).
 */
export function computeIntervalUnionMonths(
  intervals: ReadonlyArray<{ startMonth: number; endMonth: number }>,
): number {
  const valid = intervals
    .filter(
      (iv) =>
        Number.isFinite(iv.startMonth) &&
        Number.isFinite(iv.endMonth) &&
        iv.endMonth > iv.startMonth,
    )
    .map((iv) => ({
      start: Math.min(iv.startMonth, iv.endMonth),
      end: Math.max(iv.startMonth, iv.endMonth),
    }))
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

export function evaluateCombinedDocumentIntervals(params: {
  intervals: ReadonlyArray<{ startMonth: number; endMonth: number; isIsolatedPointBill?: boolean }>;
  requiredMonths: number;
  allowCombiningSources: boolean;
}): {
  distinctCoveredMonths: number;
  satisfied: boolean;
  reasonCode: 'SATISFIED' | 'COMBINING_NOT_PERMITTED' | 'ISOLATED_BILL_NOT_CONTINUOUS' | 'INSUFFICIENT_UNION_MONTHS';
} {
  if (params.intervals.some((iv) => iv.isIsolatedPointBill)) {
    return {
      distinctCoveredMonths: 0,
      satisfied: false,
      reasonCode: 'ISOLATED_BILL_NOT_CONTINUOUS',
    };
  }

  if (!params.allowCombiningSources && params.intervals.length > 1) {
    const maxSingle = Math.max(
      0,
      ...params.intervals.map((iv) => Math.max(0, iv.endMonth - iv.startMonth)),
    );
    return {
      distinctCoveredMonths: maxSingle,
      satisfied: maxSingle >= params.requiredMonths,
      reasonCode: maxSingle >= params.requiredMonths ? 'SATISFIED' : 'COMBINING_NOT_PERMITTED',
    };
  }

  const unionMonths = computeIntervalUnionMonths(params.intervals);
  return {
    distinctCoveredMonths: unionMonths,
    satisfied: unionMonths >= params.requiredMonths,
    reasonCode: unionMonths >= params.requiredMonths ? 'SATISFIED' : 'INSUFFICIENT_UNION_MONTHS',
  };
}

/**
 * Converts any validated LoadedServiceModule's declarative checklist rows and alternativeBundles
 * into PlannerRequirement[] and solves the applicant's personal document plan (Section 7.2 P01–P10).
 */
export function solveServicePackDocumentPlan(
  mod: LoadedServiceModule,
  reported: readonly ReportedInventoryItem[],
  facts?: Record<string, string | undefined>,
  options?: PlannerSolveOptions,
): MinimumDocumentPlan {
  const requirements: PlannerRequirement[] = [];
  const dependencyEdges: AcquisitionDependencyEdge[] = [...(options?.dependencyEdges ?? [])];

  for (const row of mod.pack.checklist) {
    let applicability: RequirementApplicability = row.conditional ? 'conditional' : 'mandatory';
    if (row.appliesWhenFactEquals) {
      const val = facts?.[row.appliesWhenFactEquals.factKey];
      if (!val) {
        applicability = 'unresolved';
      } else if (row.appliesWhenFactEquals.allowedValues.includes(val)) {
        applicability = 'mandatory';
      } else {
        applicability = 'inapplicable';
      }
    }

    const bundles: PlannerBundle[] = (row.alternativeBundles ?? []).map((bundleItems, idx) => ({
      bundleId: `${row.id}_b${idx + 1}_${bundleItems.map((i) => i.optionId).join('_plus_')}`,
      items: bundleItems.map((opt) => ({
        itemId: opt.optionId,
        documentKind: opt.documentKind ?? opt.optionId,
        labelEn: opt.labelEn,
        labelHi: opt.labelHi,
        passageIds: [...opt.passageIds],
        allowReuse: opt.allowReuseAcrossRequirements,
        ownership: opt.ownership,
        requiredCoverageMonths: opt.requiresCoverageMonths,
        maxAgeDays: opt.maxAgeDays,
        requiredCopies: opt.requiredCopies,
        formatPreference: opt.formatPreference,
        exemptWhenOwnNamePassageId: opt.exemptWhenOwnNamePassageId,
      })),
    }));

    if (row.acquisitionDependencies) {
      for (const dep of row.acquisitionDependencies) {
        const existingEdge = dependencyEdges.find((e) => e.targetItemId === dep.missingOptionId);
        const branch = {
          branchId: `${row.id}_dep_${dep.requiresOptionIds.join('_')}`,
          requiresItemIds: [...dep.requiresOptionIds],
          authorityEn: dep.authorityEn,
          passageIds: [...dep.passageIds],
        };
        if (existingEdge) {
          existingEdge.prerequisiteAlternatives.push(branch);
        } else {
          dependencyEdges.push({
            targetItemId: dep.missingOptionId,
            prerequisiteAlternatives: [branch],
          });
        }
      }
    }

    requirements.push({
      requirementId: row.id,
      applicability,
      bundles,
      disallowedDocuments: row.disallowedDocuments?.map((d) => ({
        documentKind: d.documentKind,
        labelEn: d.labelEn,
        labelHi: d.labelHi,
        reasonEn: d.reasonEn,
        reasonHi: d.reasonHi,
        passageIds: [...d.passageIds],
      })),
    });
  }

  return computeMinimumDocumentPlan(requirements, reported, {
    ...options,
    dependencyEdges,
  });
}
