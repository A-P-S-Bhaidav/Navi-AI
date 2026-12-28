import { describe, expect, it } from 'vitest';
import { getServerConfig } from '@/server/config';
import {
  computeSessionLifecycleStatus,
  MemorySessionStore,
  SessionRevokedOrExpiredError,
  type StoredSessionRecord,
} from '@/server/store';
import {
  AtomicProviderBudgetService,
  buildBudgetGateOptionsFromConfig,
  InMemoryBudgetDriver,
} from '@/server/budget';
import { ServiceRegistry } from '@/services/registry';
import { loadActiveServicePack } from '@/services/packLoader';
import { HybridKnowledgeRetriever } from '@/knowledge/hybridRetriever';
import {
  computeMinimumDocumentPlan,
  evaluateCombinedDocumentIntervals,
  solveServicePackDocumentPlan,
  traceAcquisitionDependencyForTarget,
  type AcquisitionDependencyEdge,
  type PlannerRequirement,
} from '@/domain/planner';
import { analyzeMinimalPairDistinctions } from '@/domain/minimalPairs';
import {
  confirmUniversalTaskPending,
  createMultiTaskContainer,
  grantCrossTaskEvidenceConsent,
  interruptPlaybackOnSpeechStart,
  isTaskArtifactCurrent,
  processUniversalServiceTurn,
  returnToParentTask,
  setDocumentOwnershipDispute,
} from '@/domain/multiTaskEngine';
import {
  commitPendingProposal,
  createInitialCaseState,
  dismissPendingProposal,
  projectCaseState,
  runTextTurn,
} from '@/domain/engine';

describe('Document Dependency Planner, Multi-Task Engine & 10-Minute Lifecycle (U4)', () => {
  it('Section 7.1: solves synthetic reuse/non-reuse/unavailability, detects E<->F cycle, and breaks loop via G', () => {
    const buildReqs = (allowAReuse: boolean, includeGAlternative = false): PlannerRequirement[] => [
      {
        requirementId: 'req1',
        applicability: 'mandatory',
        bundles: [
          {
            bundleId: 'r1_A',
            items: [{ itemId: 'A', labelEn: 'A', labelHi: 'A', passageIds: ['P1'], allowReuse: allowAReuse }],
          },
          {
            bundleId: 'r1_B',
            items: [{ itemId: 'B', labelEn: 'B', labelHi: 'B', passageIds: ['P1'], allowReuse: false }],
          },
        ],
      },
      {
        requirementId: 'req2',
        applicability: 'mandatory',
        bundles: [
          {
            bundleId: 'r2_A',
            items: [{ itemId: 'A', labelEn: 'A', labelHi: 'A', passageIds: ['P2'], allowReuse: allowAReuse }],
          },
          {
            bundleId: 'r2_C',
            items: [{ itemId: 'C', labelEn: 'C', labelHi: 'C', passageIds: ['P2'], allowReuse: false }],
          },
        ],
      },
      {
        requirementId: 'req3',
        applicability: 'mandatory',
        bundles: [
          {
            bundleId: 'r3_DE',
            items: [
              { itemId: 'D', labelEn: 'D', labelHi: 'D', passageIds: ['P3'], allowReuse: false },
              { itemId: 'E', labelEn: 'E', labelHi: 'E', passageIds: ['P3'], allowReuse: false },
            ],
          },
          ...(includeGAlternative
            ? [
                {
                  bundleId: 'r3_DG',
                  items: [
                    { itemId: 'D', labelEn: 'D', labelHi: 'D', passageIds: ['P3'], allowReuse: false },
                    { itemId: 'G', labelEn: 'G', labelHi: 'G', passageIds: ['P3'], allowReuse: false },
                  ],
                },
              ]
            : []),
        ],
      },
    ];

    // 1) A reuse allowed -> picks A, D, E (fewer distinct items to carry than A, C, D, E!)
    const withReuse = computeMinimumDocumentPlan(buildReqs(true), [
      { itemId: 'A' },
      { itemId: 'C' },
      { itemId: 'D' },
    ]);
    expect(withReuse.distinctItemsToCarry.sort()).toEqual(['A', 'D', 'E']);
    expect(withReuse.newlyRequestedItems).toEqual(['E']);

    // 2) A reuse disallowed -> uses A and C separately plus D and E
    const withoutReuse = computeMinimumDocumentPlan(buildReqs(false), [
      { itemId: 'A' },
      { itemId: 'C' },
      { itemId: 'D' },
    ]);
    expect(withoutReuse.distinctItemsToCarry.sort()).toEqual(['A', 'C', 'D', 'E']);
    expect(withoutReuse.coveredMandatoryCount).toBe(2);

    // 3) C is unavailable and A cannot be reused -> obtains B for req1 while using A for req2!
    const cUnavailable = computeMinimumDocumentPlan(
      buildReqs(false),
      [{ itemId: 'A' }, { itemId: 'D' }],
      { unavailableItemIds: new Set(['C']) },
    );
    expect(cUnavailable.newlyRequestedItems.sort()).toEqual(['B', 'E']);

    // 4) E requires F and F requires E -> cycle detected!
    const cycleEdges: AcquisitionDependencyEdge[] = [
      {
        targetItemId: 'E',
        prerequisiteAlternatives: [
          { branchId: 'e_needs_f', requiresItemIds: ['F'], authorityEn: 'Test Office', passageIds: ['P3'] },
        ],
      },
      {
        targetItemId: 'F',
        prerequisiteAlternatives: [
          { branchId: 'f_needs_e', requiresItemIds: ['E'], authorityEn: 'Test Office', passageIds: ['P3'] },
        ],
      },
    ];
    const cycleCheck = traceAcquisitionDependencyForTarget('E', cycleEdges, new Set(['A', 'D']));
    expect(cycleCheck.status).toBe('cycle_blocked');
    expect(cycleCheck.cyclePath).toEqual(['E', 'F', 'E']);
    expect(cycleCheck.officeQuestionEn).toMatch(/could not find a documented starting point/i);

    // 5) Authorized alternative G breaks the loop -> planner prefers acyclic G over cycle-blocked E!
    const loopBroken = computeMinimumDocumentPlan(
      buildReqs(true, true),
      [{ itemId: 'A' }, { itemId: 'D' }],
      { dependencyEdges: cycleEdges },
    );
    expect(loopBroken.newlyRequestedItems).toEqual(['G']);
  });

  it('Section 7.2: satisfies River Library P01–P10, interval union (48 vs 60 months), digital format tie-break, and lease branch loop-break', () => {
    const cfg = getServerConfig({ DEPLOYMENT_POLICY: 'simulation', PACK_MODE: 'demo' });
    const registry = new ServiceRegistry(cfg);
    const rl = registry.resolve({ serviceId: 'river-library-membership' })!;

    // P01: Completion certificate + own-name lease -> 2/2 covered, 0 new items
    const p01 = solveServicePackDocumentPlan(rl, [
      { itemId: 'school_completion_certificate', ownershipRelation: 'applicant' },
      { itemId: 'own_name_lease', ownershipRelation: 'applicant' },
    ]);
    expect(p01.coveredMandatoryCount).toBe(2);
    expect(p01.newlyRequestedItems).toEqual([]);
    expect(p01.distinctItemsToCarry).not.toContain('library_partner_card');

    // P02: Partner card + recent own-name bill, no lease -> uses RL3, no signed note demanded!
    const p02 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      { itemId: 'own_name_utility_bill_90d', ownershipRelation: 'applicant', ageDays: 45 },
    ]);
    expect(p02.coveredMandatoryCount).toBe(2);
    expect(p02.newlyRequestedItems).toEqual([]);
    expect(p02.distinctItemsToCarry).not.toContain('signed_residence_note');
    expect(p02.assignments.find((a) => a.requirementId === 'rl_address')?.passageIds).toContain('RL3');

    // P03: Partner card + recent household bill, no signed note or lease -> address NOT satisfied alone!
    const p03 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      { itemId: 'household_utility_bill_90d', ownershipRelation: 'household', ageDays: 45 },
    ]);
    expect(p03.coveredMandatoryCount).toBe(1);
    expect(p03.assignments.find((a) => a.requirementId === 'rl_address')?.satisfied).toBe(false);

    // P04: Same as P03 + existing own lease -> uses existing lease, 2/2 covered, zero missing-note warning!
    const p04 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      { itemId: 'household_utility_bill_90d', ownershipRelation: 'household', ageDays: 45 },
      { itemId: 'own_name_lease', ownershipRelation: 'applicant' },
    ]);
    expect(p04.coveredMandatoryCount).toBe(2);
    expect(p04.newlyRequestedItems).toEqual([]);
    expect(p04.distinctItemsToCarry).toContain('own_name_lease');
    expect(p04.distinctItemsToCarry).not.toContain('signed_residence_note');

    // P05: Lease subsequently withdrawn -> reopens address, keeps identity intact!
    const p05 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      { itemId: 'household_utility_bill_90d', ownershipRelation: 'household', ageDays: 45 },
    ]);
    expect(p05.assignments.find((a) => a.requirementId === 'rl_identity')?.satisfied).toBe(true);
    expect(p05.assignments.find((a) => a.requirementId === 'rl_address')?.satisfied).toBe(false);

    // P06: Attendance note + current lease -> rejects attendance note (RL1, RL7), keeps address covered, identity open!
    const p06 = solveServicePackDocumentPlan(rl, [
      { itemId: 'attendance_note', documentKind: 'attendance_note', ownershipRelation: 'applicant' },
      { itemId: 'own_name_lease', ownershipRelation: 'applicant' },
    ]);
    expect(p06.assignments.find((a) => a.requirementId === 'rl_address')?.satisfied).toBe(true);
    expect(p06.assignments.find((a) => a.requirementId === 'rl_identity')?.satisfied).toBe(false);
    expect(p06.rejectedNotices?.[0]?.reasonCode).toBe('DISALLOWED_DOCUMENT_KIND');
    expect(p06.rejectedNotices?.[0]?.passageIds).toEqual(['RL1', 'RL7']);

    // P07: Partner card + household bill at day 120 + signed note -> fails 90-day RL2 rule!
    const p07 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      { itemId: 'household_utility_bill_90d', ownershipRelation: 'household', ageDays: 120 },
      { itemId: 'signed_residence_note', ownershipRelation: 'household' },
    ]);
    expect(p07.assignments.find((a) => a.requirementId === 'rl_address')?.satisfied).toBe(false);
    expect(p07.rejectedNotices?.some((n) => n.reasonCode === 'EXCEEDED_MAX_AGE_DAYS')).toBe(true);

    // P08: Partner card + bill owner uncertain -> flags ownershipClarificationItems
    const p08 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      { itemId: 'own_name_utility_bill_90d', ownershipRelation: 'uncertain', ageDays: 30 },
    ]);
    expect(p08.ownershipClarificationItems).toEqual(['own_name_utility_bill_90d']);
    expect(p08.label).toBe('supported_suggestion');

    // P09: Partner card + bill date unclear near 90-day boundary -> flags boundaryDateClarificationItems
    const p09 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      {
        itemId: 'own_name_utility_bill_90d',
        ownershipRelation: 'applicant',
        dateAmbiguousNearBoundary: true,
      },
    ]);
    expect(p09.boundaryDateClarificationItems).toEqual(['own_name_utility_bill_90d']);

    // P10: Partner card + lease from another task without consent -> held in pendingCrossTaskConsentItems
    const p10 = solveServicePackDocumentPlan(rl, [
      { itemId: 'library_partner_card', ownershipRelation: 'applicant' },
      {
        itemId: 'own_name_lease',
        ownershipRelation: 'applicant',
        fromOtherTaskId: 'task_passport',
        consentedForCurrentTask: false,
      },
    ]);
    expect(p10.pendingCrossTaskConsentItems).toEqual(['own_name_lease']);
    expect(p10.assignments.find((a) => a.requirementId === 'rl_address')?.satisfied).toBe(false);

    // Worked interval union: Jan 2021-Dec 2023 (0..36) + Jan 2023-Dec 2024 (24..48) = 48 distinct months (NOT 60!)
    const iv48 = evaluateCombinedDocumentIntervals({
      intervals: [
        { startMonth: 0, endMonth: 36 },
        { startMonth: 24, endMonth: 48 },
      ],
      requiredMonths: 60,
      allowCombiningSources: true,
    });
    expect(iv48.distinctCoveredMonths).toBe(48);
    expect(iv48.satisfied).toBe(false);

    // Adding Jan-Dec 2025 (48..60) -> 60 distinct months!
    const iv60 = evaluateCombinedDocumentIntervals({
      intervals: [
        { startMonth: 0, endMonth: 36 },
        { startMonth: 24, endMonth: 48 },
        { startMonth: 48, endMonth: 60 },
      ],
      requiredMonths: 60,
      allowCombiningSources: true,
    });
    expect(iv60.distinctCoveredMonths).toBe(60);
    expect(iv60.satisfied).toBe(true);

    // Isolated 5-year-old bill cannot establish continuous coverage
    const ivIsolated = evaluateCombinedDocumentIntervals({
      intervals: [{ startMonth: 0, endMonth: 1, isIsolatedPointBill: true }],
      requiredMonths: 60,
      allowCombiningSources: true,
    });
    expect(ivIsolated.reasonCode).toBe('ISOLATED_BILL_NOT_CONTINUOUS');

    // Worked format tie: both A (digital_allowed) and B (physical_original) available -> honors digital preference
    const tiePlan = computeMinimumDocumentPlan(
      [
        {
          requirementId: 'tie_req',
          applicability: 'mandatory',
          bundles: [
            {
              bundleId: 'b_physical',
              items: [
                {
                  itemId: 'B_ORIG',
                  labelEn: 'Physical B',
                  labelHi: 'B',
                  passageIds: ['T1'],
                  allowReuse: false,
                  formatPreference: 'physical_original',
                },
              ],
            },
            {
              bundleId: 'b_digital',
              items: [
                {
                  itemId: 'A_DIG',
                  labelEn: 'Digital A',
                  labelHi: 'A',
                  passageIds: ['T1'],
                  allowReuse: false,
                  formatPreference: 'digital_allowed',
                },
              ],
            },
          ],
        },
      ],
      [{ itemId: 'B_ORIG' }, { itemId: 'A_DIG' }],
      { callerFormatPreference: 'digital' },
    );
    expect(tiePlan.assignments[0]?.chosenBundleId).toBe('b_digital');
    expect(tiePlan.assignments[0]?.tiedAlternativeBundles).toContain('b_physical');
  });

  it('Section 4.2: preserves all 9 minimal pairs S10–S18 across Hindi, Hinglish, and English', () => {
    // S10: Missing proof vs short stay
    const s10a = analyzeMinimalPairDistinctions('Paanch saal ka proof nahi hai.');
    const s10b = analyzeMinimalPairDistinctions('Mujhe yahan aaye paanch saal nahi hue.');
    expect(s10a.residenceDistinction).toBe('missing_proof_only');
    expect(s10b.residenceDistinction).toBe('short_stay_below_threshold');

    // S11: Count vs period
    const s11a = analyzeMinimalPairDistinctions('Do bills hain.');
    const s11b = analyzeMinimalPairDistinctions('Do saal ke bills hain.');
    expect(s11a.temporalDocumentKind).toBe('count_without_period');
    expect(s11a.parsedQuantityOrMonths).toBe(2);
    expect(s11b.temporalDocumentKind).toBe('continuous_covered_interval');
    expect(s11b.parsedQuantityOrMonths).toBe(24);

    // S12: One old date vs continuous interval
    const s12a = analyzeMinimalPairDistinctions('Do saal purana bill hai.');
    const s12b = analyzeMinimalPairDistinctions('Pichhle do saal ke saare bills hain.');
    expect(s12a.temporalDocumentKind).toBe('single_old_document_date');
    expect(s12b.temporalDocumentKind).toBe('continuous_covered_interval');

    // S13: Hypothesis vs reported possession (neither establishes applicant ownership!)
    const s13a = analyzeMinimalPairDistinctions('If my father has a bill, can I use it?');
    const s13b = analyzeMinimalPairDistinctions("I have a bill in my father's name.");
    expect(s13a.ownershipAssertion).toBe('hypothetical_inquiry');
    expect(s13b.ownershipAssertion).toBe('possesses_relative_document');
    expect(s13a.documentSubject).not.toBe('applicant');
    expect(s13b.documentSubject).toBe('household_parent_or_spouse');

    // S14: Applicant paper vs daughter's paper
    const s14a = analyzeMinimalPairDistinctions('Meri marksheet.');
    const s14b = analyzeMinimalPairDistinctions('Meri beti ki marksheet.');
    expect(s14a.documentSubject).toBe('applicant');
    expect(s14b.documentSubject).toBe('third_party_child_or_other');

    // S15: Preparation question vs live status request
    const s15a = analyzeMinimalPairDistinctions('My PAN has a spelling issue.');
    const s15b = analyzeMinimalPairDistinctions('Has my PAN correction been processed?');
    expect(s15a.serviceRequestKind).toBe('preparation');
    expect(s15b.serviceRequestKind).toBe('live_status_check');

    // S16: Want form draft vs submit command
    const s16a = analyzeMinimalPairDistinctions('I want the form.');
    const s16b = analyzeMinimalPairDistinctions('Submit the form.');
    expect(s16a.actionIntentKind).toBe('prepare_or_view_form');
    expect(s16b.actionIntentKind).toBe('submit_application_command');

    // S17: No bills vs no residence papers at all
    const s17a = analyzeMinimalPairDistinctions("I don't have any bills.");
    const s17b = analyzeMinimalPairDistinctions("I don't have any residence papers.");
    expect(s17a.negationScope).toBe('specific_bills_only');
    expect(s17b.negationScope).toBe('all_residence_papers');

    // S18: Late "Yes" for an old language prompt cannot authorize a newer pending ownership correction
    const s18Match = analyzeMinimalPairDistinctions('Yes', {
      activePromptId: 'prompt_lang_1',
      replyTargetsPromptId: 'prompt_lang_1',
    });
    const s18LateMismatch = analyzeMinimalPairDistinctions('Yes', {
      activePromptId: 'pend_ownership_corr_8',
      replyTargetsPromptId: 'prompt_lang_1',
    });
    expect(s18Match.affirmativeBinding.boundToPromptId).toBe('prompt_lang_1');
    expect(s18LateMismatch.affirmativeBinding.boundToPromptId).toBeNull();
    expect(s18LateMismatch.affirmativeBinding.rejectedStaleOrMismatchedPrompt).toBe(true);
  });

  it('Section 4.1: executes worked revision timeline S01–S09 (barge-in, pending witness suppression, duplicate confirm, stale R7 drop, 2nd-tab conflict, dispute & retract)', () => {
    const delhi = loadActiveServicePack({ packMode: 'demo' });
    let state = createInitialCaseState(delhi, 'en');

    // Build up to revision 7: 8 years (96 months), no residence papers, Class 10 age paper confirmed (S01)
    const runUtterance = (text: string) => {
      state = runTextTurn(delhi, state, text, `T${state.revision + 1}`).state;
    };

    runUtterance('Delhi mein widow pension ke liye apply karna hai. Dasvi ka certificate hai.');
    runUtterance('Aath saal se Delhi mein hoon.');
    if (state.pending) {
      state = commitPendingProposal(delhi, state, state.pending.id, 'ACT_CONFIRM_DUR');
    }
    runUtterance('Mere paas koi bhi rehne ka kaagaz nahi hai.');
    if (state.pending) {
      state = commitPendingProposal(delhi, state, state.pending.id, 'ACT_CONFIRM_NO_DOCS');
    }

    const projS01 = projectCaseState(delhi, state, true);
    const revBeforeBargeIn = state.revision;
    const r7ResponseId = state.responseId;
    expect(projS01.residenceAction).toBe('REFER_NONE');
    expect(projS01.maySuggestWitnesses).toBe(true);

    // S02: User starts speaking mid-word -> stops local playback generation G4->G5 without changing confirmed facts!
    let container = createMultiTaskContainer('en');
    container.playbackGeneration = 4;
    container = interruptPlaybackOnSpeechStart(container);
    expect(container.playbackGeneration).toBe(5);
    expect(state.revision).toBe(revBeforeBargeIn);

    // S03: User says "Rukiye, do saal ke bijli ke bills mil gaye." -> creates pending proposal, hides witness advice & blocks export!
    runUtterance('Rukiye, do saal ke bijli ke bills mil gaye.');
    expect(state.pending).not.toBeNull();
    const pendingId = state.pending!.id;
    const projS03 = projectCaseState(delhi, state, true);
    expect(projS03.residenceAction).toBe('CONFIRM');
    expect(projS03.maySuggestWitnesses).toBe(false);
    expect(projS03.exportBlocked).toBe(true);

    // S04: Confirm pending proposal -> commits next revision; age stays reported, duration stays 96m, residence becomes partial/clarify!
    const committed = commitPendingProposal(delhi, state, pendingId, 'ACT_CONFIRM');
    const projS04 = projectCaseState(delhi, committed, true);
    expect(committed.snapshot.duration.value?.months).toBe(96);
    expect(committed.snapshot.items.age?.status).toBe('reported');
    expect(projS04.residenceAction).toBe('REFER_PARTIAL');
    expect(projS04.maySuggestWitnesses).toBe(false);

    // S04 duplicate retry & S06 second-tab consumed pending rejection on MultiTaskSessionContainer
    const cfg = getServerConfig({ DEPLOYMENT_POLICY: 'simulation', PACK_MODE: 'demo' });
    const reg = new ServiceRegistry(cfg);
    const kb = new HybridKnowledgeRetriever({ allowSyntheticMock: true });
    for (const m of reg.listAvailableServices()) kb.indexLoadedServiceModule(m);

    let mt = createMultiTaskContainer('en');
    mt = processUniversalServiceTurn({
      container: mt,
      registry: reg,
      retriever: kb,
      rawUtterance: "New adult library card. I have my mother's utility bill.",
    });
    const oldRespId = mt.tasks[mt.activeTaskId]!.responseId;
    const oldRev = mt.tasks[mt.activeTaskId]!.caseRevision;

    mt = processUniversalServiceTurn({
      container: mt,
      registry: reg,
      retriever: kb,
      rawUtterance: 'Actually, the utility bill is in my own name.',
    });
    const rlPendingId = mt.tasks[mt.activeTaskId]!.pending!.id;
    const baseRev = mt.tasks[mt.activeTaskId]!.caseRevision;

    // S04: Confirm once, then repeat exact same actionId -> idempotent!
    const firstConfirm = confirmUniversalTaskPending({
      container: mt,
      registry: reg,
      pendingId: rlPendingId,
      actionId: 'req_tab1_confirm',
      expectedBaseRevision: baseRev,
    });
    expect(firstConfirm.ok).toBe(true);
    const revAfterFirst = firstConfirm.container.tasks[firstConfirm.container.activeTaskId]!.caseRevision;

    const dupConfirm = confirmUniversalTaskPending({
      container: firstConfirm.container,
      registry: reg,
      pendingId: rlPendingId,
      actionId: 'req_tab1_confirm',
      expectedBaseRevision: baseRev,
    });
    expect(dupConfirm.ok).toBe(true);
    expect(dupConfirm.container.tasks[dupConfirm.container.activeTaskId]!.caseRevision).toBe(
      revAfterFirst,
    );

    // S05: Late speech/PDF from oldRev / oldRespId is rejected!
    expect(
      isTaskArtifactCurrent(firstConfirm.container, {
        taskId: firstConfirm.container.activeTaskId,
        revision: oldRev,
        responseId: oldRespId,
      }),
    ).toBe(false);
    expect(r7ResponseId).not.toBe(committed.responseId);

    // S06: Second tab tries to confirm already-consumed pendingId with a DIFFERENT actionId -> rejected!
    const secondTabConfirm = confirmUniversalTaskPending({
      container: firstConfirm.container,
      registry: reg,
      pendingId: rlPendingId,
      actionId: 'req_tab2_different',
      expectedBaseRevision: baseRev,
    });
    expect(secondTabConfirm.ok).toBe(false);
    expect(secondTabConfirm.errorCode).toBe('CONSUMED_OR_STALE_PENDING');

    // S07 & S08: Dispute ownership of document without losing other facts, then retract dispute without fabricating new docs
    mt = firstConfirm.container;
    const invCountBeforeDispute = mt.tasks[mt.activeTaskId]!.confirmedInventory.length;
    mt = setDocumentOwnershipDispute({
      container: mt,
      registry: reg,
      itemId: 'own_name_utility_bill_90d',
      disputed: true,
    });
    expect(mt.tasks[mt.activeTaskId]!.exportBlocked).toBe(true);
    expect(mt.tasks[mt.activeTaskId]!.confirmedInventory.length).toBe(invCountBeforeDispute);

    mt = setDocumentOwnershipDispute({
      container: mt,
      registry: reg,
      itemId: 'own_name_utility_bill_90d',
      disputed: false,
    });
    expect(mt.tasks[mt.activeTaskId]!.disputedItemIds).toEqual([]);
    expect(mt.tasks[mt.activeTaskId]!.confirmedInventory.length).toBe(invCountBeforeDispute);

    // Also verify dismissPendingProposal on Delhi state restores active advice cleanly
    const dismissed = dismissPendingProposal(state, pendingId);
    expect(dismissed.pending).toBeNull();
  });

  it('M01–M06 & Story D: handles Passport discriminating question, subordinate PAN task with consented reuse, cited-only trade licence, and unconfirmed service', () => {
    const cfg = getServerConfig({ DEPLOYMENT_POLICY: 'general', PACK_MODE: 'demo' });
    const reg = new ServiceRegistry(cfg);
    const kb = new HybridKnowledgeRetriever({ allowSyntheticMock: false });
    for (const m of reg.listAvailableServices()) kb.indexLoadedServiceModule(m);

    // Register a cited-only official notice for Municipal Trade Licence (M03 / Story F)
    kb.registerCitedOfficialSections({
      serviceId: 'municipal-trade-licence',
      version: 'cited.2026.1',
      sourceUrl: 'https://mcdonline.nic.in/trade-licence-notice',
      documentId: 'MCD_TL_NOTICE',
      checkedDate: '2026-12-28',
      sections: [
        {
          passageCode: 'MCD_TL_1',
          sectionLocator: 'Clause 4 — Shop Premises Proof',
          pageNumber: 1,
          excerptText: 'Enclose registered lease deed or property tax receipt for commercial premises.',
        },
      ],
    });

    // M01: Fresh Passport with Aadhaar + ambiguous "school paper" -> asks discriminating school_doc_kind question!
    let mt = createMultiTaskContainer('en');
    mt = processUniversalServiceTurn({
      container: mt,
      registry: reg,
      retriever: kb,
      rawUtterance:
        'What documents do I need for a fresh passport in India? I have an Aadhaar card and a school paper.',
    });
    const passportTask1 = mt.tasks[mt.activeTaskId]!;
    expect(passportTask1.serviceKey?.serviceId).toBe('in-passport-adult-fresh');
    expect(passportTask1.activeDiscriminatingQuestionId).toBe('school_doc_kind');
    expect(passportTask1.spokenReplyEn).toMatch(/Matriculation or School Leaving Certificate/i);

    // Story D / UX06: User mentions fixing PAN name before this passport application -> proposes subordinate PAN task!
    mt = processUniversalServiceTurn({
      container: mt,
      registry: reg,
      retriever: kb,
      rawUtterance: 'I need to fix my PAN name before this passport application.',
    });
    const subPending = mt.tasks[mt.activeTaskId]!.pending!;
    expect(subPending.kind).toBe('open_subordinate_task');

    const parentId = mt.activeTaskId;
    const confirmedSub = confirmUniversalTaskPending({
      container: mt,
      registry: reg,
      pendingId: subPending.id,
      actionId: 'act_open_pan',
      expectedBaseRevision: subPending.baseRevision,
    });
    expect(confirmedSub.ok).toBe(true);
    mt = confirmedSub.container;

    const panTask = mt.tasks[mt.activeTaskId]!;
    expect(panTask.serviceKey?.serviceId).toBe('in-pan-individual-correction');
    expect(panTask.parentTaskId).toBe(parentId);
    // P10 / UX16: Aadhaar from parent Passport task is NOT silently reused without explicit consent!
    expect(panTask.plan?.pendingCrossTaskConsentItems).toContain('aadhaar_card');

    // Grant cross-task consent -> Aadhaar is now evaluated under PAN Rule 114(4)!
    mt = grantCrossTaskEvidenceConsent({
      container: mt,
      registry: reg,
      itemIds: ['aadhaar_card'],
    });
    expect(mt.tasks[mt.activeTaskId]!.plan?.pendingCrossTaskConsentItems).toEqual([]);

    // Return cleanly to parent Passport task ("Back to passport")
    mt = returnToParentTask(mt);
    expect(mt.activeTaskId).toBe(parentId);
    expect(mt.tasks[mt.activeTaskId]!.serviceKey?.serviceId).toBe('in-passport-adult-fresh');

    // M03 / Story F: Cited-only service answers with citation & authority, NO authoritative checklist!
    let citedMt = createMultiTaskContainer('en');
    citedMt = processUniversalServiceTurn({
      container: citedMt,
      registry: reg,
      retriever: kb,
      rawUtterance: 'What premises proof is needed for a commercial shop?',
      targetCitedServiceId: 'municipal-trade-licence',
    });
    const citedTask = citedMt.tasks[citedMt.activeTaskId]!;
    expect(citedTask.coverageLevel).toBe('cited_information');
    expect(citedTask.citationRefs).toEqual(['MCD_TL_1']);
    expect(citedTask.exportBlocked).toBe(true);

    // M06: Completely unindexed service -> honest abstention with zero guessed rules!
    let unconfMt = createMultiTaskContainer('en');
    unconfMt = processUniversalServiceTurn({
      container: unconfMt,
      registry: reg,
      retriever: kb,
      rawUtterance: 'What documents are needed for a deep-sea fishing vessel permit?',
    });
    expect(unconfMt.tasks[unconfMt.activeTaskId]!.coverageLevel).toBe('unconfirmed');
  });

  it('Section 6.1: enforces exact 10-minute idle & 60-minute absolute lifecycle L01–L10 with injected clock', async () => {
    const t0 = Date.parse('2026-12-28T12:00:00.000Z');
    let nowMs = t0;
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'general',
      PACK_MODE: 'demo',
      SESSION_IDLE_TTL_SECONDS: '600',
      SESSION_ABSOLUTE_TTL_SECONDS: '3600',
    });
    const store = new MemorySessionStore(cfg, () => nowMs);
    const budgetCfg = getServerConfig({
      DEPLOYMENT_POLICY: 'general',
      PACK_MODE: 'demo',
      PAID_PROVIDER_KILL_SWITCH: 'false',
      ENABLE_PAID_SARVAM: 'true',
      SESSION_IDLE_TTL_SECONDS: '600',
      SESSION_ABSOLUTE_TTL_SECONDS: '3600',
    });
    const budget = new AtomicProviderBudgetService(
      buildBudgetGateOptionsFromConfig(budgetCfg, () => nowMs),
      new InMemoryBudgetDriver(),
    );
    const delhi = loadActiveServicePack({ packMode: 'demo' });

    // L01 (12:00:00): Create session -> idle deadline 12:10:00, absolute deadline 13:00:00
    const initialRecord: StoredSessionRecord = {
      sessionHash: 'sess_L01_hash',
      createdAtMs: nowMs,
      lastActiveAtMs: nowMs,
      absoluteExpiresAtMs: nowMs + 3_600_000,
      consentAcceptedAtMs: nowMs,
      state: { ...createInitialCaseState(delhi, 'en'), revision: 1 },
      permittedResponses: {},
      usage: {
        cumulativeAudioSeconds: 0,
        cumulativeTtsChars: 0,
        cumulativeModelTokens: 0,
        estimatedSpendInr: 0,
      },
    };
    await store.createSession(initialRecord);
    const statusL01 = computeSessionLifecycleStatus(initialRecord, 600_000, nowMs);
    expect(statusL01.idleExpiresAtMs).toBe(Date.parse('2026-12-28T12:10:00.000Z'));
    expect(statusL01.absoluteExpiresAtMs).toBe(Date.parse('2026-12-28T13:00:00.000Z'));

    // L02 (12:07:00): Browser refresh polls current case (touchIdle=false) -> deadline stays 12:10:00!
    nowMs = Date.parse('2026-12-28T12:07:00.000Z');
    const polled = await store.getSession('sess_L01_hash', false);
    expect(polled).not.toBeNull();
    const statusL02 = computeSessionLifecycleStatus(polled!, 600_000, nowMs);
    expect(statusL02.idleExpiresAtMs).toBe(Date.parse('2026-12-28T12:10:00.000Z'));
    expect(statusL02.isIdleWarningActive).toBe(false);

    // L03 (12:09:00): 1-minute idle warning active locally (0 paid TTS!)
    nowMs = Date.parse('2026-12-28T12:09:00.000Z');
    const statusL03 = computeSessionLifecycleStatus(polled!, 600_000, nowMs);
    expect(statusL03.isIdleWarningActive).toBe(true);
    expect(statusL03.remainingSeconds).toBe(60);

    // L04 (12:09:30): User explicitly selects "Keep working" -> deadline becomes 12:19:30!
    nowMs = Date.parse('2026-12-28T12:09:30.000Z');
    const kept = await store.touchDeliberateActivity('sess_L01_hash');
    expect(kept).not.toBeNull();
    const statusL04 = computeSessionLifecycleStatus(kept!, 600_000, nowMs);
    expect(statusL04.idleExpiresAtMs).toBe(Date.parse('2026-12-28T12:19:30.000Z'));

    // L05 (12:19:29): Background work finishes for active revision 1 -> accepted WITHOUT extending 12:19:30 deadline!
    nowMs = Date.parse('2026-12-28T12:19:29.000Z');
    const bgUpdated: StoredSessionRecord = {
      ...kept!,
      state: { ...kept!.state, revision: 2 },
    };
    await store.saveSessionCAS('sess_L01_hash', 1, bgUpdated, { extendIdle: false });
    const afterBg = await store.getSession('sess_L01_hash', false);
    expect(afterBg?.state.revision).toBe(2);
    expect(computeSessionLifecycleStatus(afterBg!, 600_000, nowMs).idleExpiresAtMs).toBe(
      Date.parse('2026-12-28T12:19:30.000Z'),
    );

    // Reserve a dispatched call before expiry to test L07 single accounting after expiry
    const inFlightOp = await budget.reserve({
      operationId: 'op_late_speech_L07',
      payloadFingerprint: 'fp_late_L07',
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: 'sess_L01_hash',
      sarvamUnits: { ttsChars: 100 },
    });
    expect(inFlightOp.admitted).toBe(true);

    // L06 (12:19:30): Exact boundary! Old tab requests PDF / session -> rejected immediately!
    nowMs = Date.parse('2026-12-28T12:19:30.000Z');
    expect(await store.getSession('sess_L01_hash', false)).toBeNull();

    // L07 (12:19:32): Late OCR / speech arrives -> session write rejected, billable call settled once as wasted, case unlinked!
    nowMs = Date.parse('2026-12-28T12:19:32.000Z');
    await expect(
      store.saveSessionCAS('sess_L01_hash', 2, bgUpdated, { extendIdle: false }),
    ).rejects.toThrowError(SessionRevokedOrExpiredError);

    await budget.settle('op_late_speech_L07', {
      sarvamUnits: { ttsChars: 100 },
      deliveredToUser: false,
      wastedStaleOrCancelled: true,
    });
    // Idempotent duplicate settlement attempt charges only once!
    await budget.settle('op_late_speech_L07', {
      sarvamUnits: { ttsChars: 100 },
      deliveredToUser: false,
      wastedStaleOrCancelled: true,
    });
    await budget.unlinkCase('sess_L01_hash');
    const snapL07 = await budget.getOperatorSummary();
    expect(snapL07.sarvam.wastedMicroInr).toBe(200_000); // 100 chars * ₹2/1k = ₹0.20 = 200,000 microINR once!

    // L08 (12:20:00): Fresh conversation -> empty inventory, fresh IDs, zero old state
    nowMs = Date.parse('2026-12-28T12:20:00.000Z');
    const freshRecord: StoredSessionRecord = {
      ...initialRecord,
      sessionHash: 'sess_L08_fresh',
      createdAtMs: nowMs,
      lastActiveAtMs: nowMs,
      absoluteExpiresAtMs: nowMs + 3_600_000,
      state: createInitialCaseState(delhi, 'en'),
    };
    await store.createSession(freshRecord);
    const loadedFresh = await store.getSession('sess_L08_fresh', false);
    expect(loadedFresh?.state.revision).toBe(0);

    // L09 (12:58:00 on a separate 12:00-13:00 run): Explicit activity cannot push past 13:00:00!
    nowMs = Date.parse('2026-12-28T12:00:00.000Z');
    await store.createSession({
      ...initialRecord,
      sessionHash: 'sess_L09_abs',
      createdAtMs: t0,
      lastActiveAtMs: Date.parse('2026-12-28T12:50:00.000Z'),
      absoluteExpiresAtMs: Date.parse('2026-12-28T13:00:00.000Z'),
    });
    nowMs = Date.parse('2026-12-28T12:58:00.000Z');
    const touchedAt58 = await store.touchDeliberateActivity('sess_L09_abs');
    const statusL09 = computeSessionLifecycleStatus(touchedAt58!, 600_000, nowMs);
    expect(statusL09.effectiveExpiresAtMs).toBe(Date.parse('2026-12-28T13:00:00.000Z'));
    expect(statusL09.remainingSeconds).toBe(120); // At most 2 minutes remain!

    // L10: "Delete my session" succeeds immediately even when turn/export rate limits are exhausted!
    for (let i = 0; i < 5; i++) {
      await store.checkRateLimit('pdf_export', 'sess_L09_abs', 'net_test_1');
    }
    const rlExhausted = await store.checkRateLimit('pdf_export', 'sess_L09_abs', 'net_test_1');
    expect(rlExhausted.allowed).toBe(false);

    await store.deleteSession('sess_L09_abs');
    expect(await store.isRevoked('sess_L09_abs')).toBe(true);
    expect(await store.getSession('sess_L09_abs', false)).toBeNull();
  });
});
