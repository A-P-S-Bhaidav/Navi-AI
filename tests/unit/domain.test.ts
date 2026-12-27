import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadActiveServicePack, validateAndIndexPack } from '@/services/packLoader';
import {
  createInitialCaseState,
  advanceStructuredRuleCase,
  evaluateResidenceAction,
  runTextTurn,
  commitPendingProposal,
  projectCaseState,
  type StructuredRuleEvent,
} from '@/domain/engine';
import { computeMinimumDocumentPlan, computeIntervalUnionMonths } from '@/domain/planner';
import { screenAndRedactTranscript } from '@/domain/redaction';

interface RuleFixture {
  id: string;
  name: string;
  events: StructuredRuleEvent[];
  expected: Record<string, unknown>;
}

describe('Domain Engine — 36 Structured Residence Rule Cases', () => {
  const mod = loadActiveServicePack({ packMode: 'demo' });
  const ruleCasesPath = path.resolve(process.cwd(), 'tests/fixtures/rule-cases.json');
  const ruleCases = JSON.parse(readFileSync(ruleCasesPath, 'utf8')) as RuleFixture[];

  for (const tc of ruleCases) {
    it(`${tc.id}: ${tc.name}`, () => {
      const finalState = tc.events.reduce(
        (st, ev) => advanceStructuredRuleCase(mod, st, ev),
        createInitialCaseState(mod, 'en'),
      );
      const res = evaluateResidenceAction(mod, finalState.snapshot, finalState.pending !== null);

      const mappedResult: Record<string, unknown> = {
        action: res.action,
        months: finalState.snapshot.duration.value?.months ?? null,
        type: finalState.snapshot.evidence.value?.type ?? null,
        covered: finalState.snapshot.evidence.value?.months ?? null,
        revision: finalState.revision,
        refused: finalState.lastNoticeCode === 'REFUSED_AUTHORITY',
      };

      for (const [k, expectedVal] of Object.entries(tc.expected)) {
        expect(mappedResult[k]).toEqual(expectedVal);
      }

      expect(res.maySuggestWitnesses).toBe(tc.expected.action === 'REFER_NONE');
      if (res.action === 'CONFIRM') {
        expect(res.exportBlocked).toBe(true);
      } else {
        expect(mod.pack.residenceActions.some((a) => a.id === res.action)).toBe(true);
      }
    });
  }
});

describe('Capabilities C01–C06, C10 & PII Redaction', () => {
  const mod = loadActiveServicePack({ packMode: 'demo' });

  it('C01: Synthetic multi-obligation planner handles allowReuse=true (S15) and allowReuse=false (S45)', () => {
    // S15: R1 accepts A|B, R2 accepts A|C, R3 requires D+E. Reuse of A explicitly allowed. Reported: A, C, D.
    const makeReqs = (allowReuseA: boolean) => [
      {
        requirementId: 'R1',
        applicability: 'mandatory' as const,
        bundles: [
          {
            bundleId: 'R1_A',
            items: [{ itemId: 'A', labelEn: 'A', labelHi: 'A', passageIds: ['P1'], allowReuse: allowReuseA }],
          },
          {
            bundleId: 'R1_B',
            items: [{ itemId: 'B', labelEn: 'B', labelHi: 'B', passageIds: ['P1'], allowReuse: false }],
          },
        ],
      },
      {
        requirementId: 'R2',
        applicability: 'mandatory' as const,
        bundles: [
          {
            bundleId: 'R2_A',
            items: [{ itemId: 'A', labelEn: 'A', labelHi: 'A', passageIds: ['P2'], allowReuse: allowReuseA }],
          },
          {
            bundleId: 'R2_C',
            items: [{ itemId: 'C', labelEn: 'C', labelHi: 'C', passageIds: ['P2'], allowReuse: false }],
          },
        ],
      },
      {
        requirementId: 'R3',
        applicability: 'mandatory' as const,
        bundles: [
          {
            bundleId: 'R3_DE',
            items: [
              { itemId: 'D', labelEn: 'D', labelHi: 'D', passageIds: ['P3'], allowReuse: false },
              { itemId: 'E', labelEn: 'E', labelHi: 'E', passageIds: ['P3'], allowReuse: false },
            ],
          },
        ],
      },
    ];

    const planWithReuse = computeMinimumDocumentPlan(makeReqs(true), [
      { itemId: 'A' },
      { itemId: 'C' },
      { itemId: 'D' },
    ]);
    expect(planWithReuse.label).toBe('minimum');
    expect(planWithReuse.newlyRequestedItems).toEqual(['E']);
    // Carries A, D, E (3 distinct items instead of 4!)
    expect(planWithReuse.distinctItemsToCarry.sort()).toEqual(['A', 'D', 'E']);

    const planWithoutReuse = computeMinimumDocumentPlan(makeReqs(false), [
      { itemId: 'A' },
      { itemId: 'C' },
      { itemId: 'D' },
    ]);
    expect(planWithoutReuse.newlyRequestedItems).toEqual(['E']);
    // Must assign A to R1 and C to R2 (4 distinct items: A, C, D, E)
    expect(planWithoutReuse.distinctItemsToCarry.sort()).toEqual(['A', 'C', 'D', 'E']);

    // S45: Only 1 copy of A reported, reuse prohibited -> cannot satisfy both R1 and R2 with single A!
    const s45Plan = computeMinimumDocumentPlan(makeReqs(false).slice(0, 2), [{ itemId: 'A' }]);
    expect(s45Plan.coveredMandatoryCount).toBe(1);
    expect(s45Plan.newlyRequestedItems.length).toBe(1);
  });

  it('C01: Computes non-overlapping interval unions accurately without summing overlaps', () => {
    // Years 1..3 (0..36) and Years 2..3 (12..36) -> 36 months (3 years), NOT 60 months!
    expect(
      computeIntervalUnionMonths([
        { startMonth: 0, endMonth: 36 },
        { startMonth: 12, endMonth: 36 },
      ]),
    ).toBe(36);
  });

  it('C02: Skips unnecessary clarification for 7 vs 8 years, asks targeted clarification for 3 vs 8 years', () => {
    const s0 = createInitialCaseState(mod, 'hi');
    const equalTurn = runTextTurn(mod, s0, 'Aath saal se', 'T1', {
      speechAlternativesYears: [7, 8],
    });
    expect(equalTurn.state.pending).toBeNull();
    expect(equalTurn.state.snapshot.duration.value).toEqual({
      relation: 'gt',
      months: 60,
      exactKnown: false,
    });
    expect(equalTurn.projection.residenceAction).toBe('ASK_EVIDENCE');

    const diffTurn = runTextTurn(mod, s0, 'Aath saal se', 'T1', {
      speechAlternativesYears: [3, 8],
    });
    expect(diffTurn.state.pending).not.toBeNull();
    expect(diffTurn.state.snapshot.duration.value).toBeNull();
    expect(diffTurn.projection.headlineHi).toContain('3 साल');
    expect(diffTurn.projection.headlineHi).toContain('8 साल');
  });

  it('Worked story (T01–T08): Class 10 survives residence interruption, witness advice withdrawn, C03 repair works', () => {
    let st = createInitialCaseState(mod, 'hi');

    // T01: Class 10 reported, birth certificate absent
    st = runTextTurn(
      mod,
      st,
      'Delhi mein widow pension ke liye apply karna hai. Birth certificate nahi hai, par dasvi ka certificate hai.',
      'T01',
    ).state;
    expect(st.snapshot.items.age?.status).toBe('reported');
    expect(st.snapshot.items.age?.selectedOption).toBe('class10_certificate');

    // T02-T03: 8 years confirmed
    st = runTextTurn(mod, st, 'Aath saal se Delhi mein hoon.', 'T02').state;
    expect(st.pending).not.toBeNull();
    st = commitPendingProposal(mod, st, st.pending!.id, 'T03');
    expect(st.snapshot.duration.value?.months).toBe(96);

    // T04-T05: Explicitly no papers -> witness route
    st = runTextTurn(mod, st, 'Mere paas koi bhi rehne ka kaagaz nahi hai.', 'T04').state;
    expect(st.pending).not.toBeNull();
    st = commitPendingProposal(mod, st, st.pending!.id, 'T05');
    let proj = projectCaseState(mod, st);
    expect(proj.residenceAction).toBe('REFER_NONE');
    expect(proj.maySuggestWitnesses).toBe(true);

    // T06: Interrupt with 2 years of electricity bills
    st = runTextTurn(mod, st, 'Rukiye, do saal ke bijli ke bills mil gaye.', 'T06').state;
    proj = projectCaseState(mod, st);
    expect(proj.residenceAction).toBe('CONFIRM');
    expect(proj.exportBlocked).toBe(true);
    expect(proj.maySuggestWitnesses).toBe(false);

    // T07: Confirm 2 years of bills -> keeps 96m & 24m distinct, keeps Class 10, withdraws witness advice!
    st = commitPendingProposal(mod, st, st.pending!.id, 'T07');
    proj = projectCaseState(mod, st);
    expect(proj.residenceAction).toBe('REFER_PARTIAL');
    expect(proj.currentOutput).toBe('mock_referral');
    expect(proj.maySuggestWitnesses).toBe(false);
    expect(st.snapshot.duration.value?.months).toBe(96);
    expect(st.snapshot.evidence.value?.months).toBe(24);
    expect(st.snapshot.items.age?.selectedOption).toBe('class10_certificate');
    expect(proj.correctionBanner).not.toBeNull();
    expect(proj.nextAction.officeQuestionHi).toContain('2 साल');
    expect(proj.nextAction.officeQuestionHi).toContain('बिजली के बिल');
    expect(proj.auditHistory.some((h) => h.statusTag === 'superseded')).toBe(true);

    // T08: C03 Teach-back misunderstanding repair ("Toh mujhe paanch saal ke naye bills banwane hain?")
    expect(proj.teachBack.available).toBe(true);
    st = runTextTurn(mod, st, 'Toh mujhe paanch saal ke naye bills banwane hain?', 'T08').state;
    proj = projectCaseState(mod, st);
    expect(proj.teachBack.status).toBe('repaired');
    expect(proj.teachBack.feedbackHi).toContain('नए बिल बनवाने की बात नहीं कही गई');
    expect(proj.exportBlocked).toBe(false); // Never blocks case file!
  });

  it('Positive path matches expected-files.json mock_summary structure', () => {
    let st = createInitialCaseState(mod, 'en');
    st = runTextTurn(
      mod,
      st,
      'Delhi widow pension ka naya form bharna hai. Yahan saat saal ho gaye. Last five years ke saare rent agreements hain.',
      'T01',
    ).state;
    st = commitPendingProposal(mod, st, st.pending!.id, 'T02');

    st = runTextTurn(
      mod,
      st,
      'Aadhaar card hai, birth certificate hai, death certificate bhi. Photo aur income declaration ready hain.',
      'T03',
    ).state;
    st = runTextTurn(
      mod,
      st,
      'Delhi ka single account hai, Aadhaar linked hai aur poore saal ka statement bhi hai.',
      'T04',
    ).state;

    const proj = projectCaseState(mod, st);
    expect(proj.currentOutput).toBe('mock_summary');
    expect(proj.exportBlocked).toBe(false);
    expect(proj.checklist.filter((c) => !c.conditional).every((c) => c.status === 'reported')).toBe(
      true,
    );
    expect(proj.checklist.find((c) => c.id === 'conditional')?.status).toBe('conditional');
    expect(proj.nextAction.sourceIds).toEqual(['F17', 'F18', 'F21', 'F22', 'F10']);
    // Must never claim eligibility or official approval
    expect(proj.headlineEn.toLowerCase()).not.toContain('eligible');
    expect(proj.headlineEn.toLowerCase()).not.toContain('approved');
  });

  it('C05: Explicit supersession resolves 60-month boundary conflict when a pack ranks sources', () => {
    const rawSuperseding = JSON.parse(JSON.stringify(mod.pack));
    rawSuperseding.explicitPrecedenceOrder = ['F', 'W']; // F1 ("minimum 5 years") controls over W1
    const supMod = validateAndIndexPack(
      rawSuperseding,
      JSON.stringify(rawSuperseding),
      'demo',
    );
    let st = createInitialCaseState(supMod, 'en');
    st = advanceStructuredRuleCase(supMod, st, { duration: 60 });
    const res = evaluateResidenceAction(supMod, st.snapshot, false);
    expect(res.action).toBe('ASK_EVIDENCE');
    expect(res.conflict).toBeNull();
  });

  it('PII Redaction masks Aadhaar, Devanagari digits, OTPs, bank accounts, and names without echoing', () => {
    const r1 = screenAndRedactTranscript(
      'Mera naam Sunita Devi hai, Aadhaar number 4829 1920 3847 aur OTP hai 839201',
    );
    expect(r1.piiDetected).toBe(true);
    expect(r1.sanitizedText).not.toContain('4829');
    expect(r1.sanitizedText).not.toContain('839201');
    expect(r1.sanitizedText).not.toContain('Sunita');

    const r2 = screenAndRedactTranscript('मेरा आधार नंबर ४८२९ १९२० ३८४७ है');
    expect(r2.piiDetected).toBe(true);
    expect(r2.sanitizedText).not.toContain('४८२९');
  });
});
