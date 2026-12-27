import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadActiveServicePack } from '@/services/packLoader';
import {
  createInitialCaseState,
  advanceStructuredRuleCase,
  runTextTurn,
  commitPendingProposal,
  projectCaseState,
} from '@/domain/engine';
import type { CaseState } from '@/domain/types';

interface SpokenScenario {
  id: string;
  condition: string;
  context: string;
  say: string;
  expected: string;
}

function buildContextState(contextDesc: string): CaseState {
  const mod = loadActiveServicePack({ packMode: 'demo' });
  let st = createInitialCaseState(mod, 'hi');

  if (contextDesc === 'New session') {
    return st;
  }

  if (contextDesc.includes('Residence duration unknown')) {
    st.snapshot.scopeStatus = 'confirmed_in_scope';
    return st;
  }

  if (contextDesc.includes('Delhi stay confirmed as eight years. Evidence unknown')) {
    st = advanceStructuredRuleCase(mod, st, { duration: 96 });
    return st;
  }

  if (contextDesc.includes('Eight years confirmed. No residence documents confirmed')) {
    st = advanceStructuredRuleCase(mod, st, { duration: 96 });
    st = advanceStructuredRuleCase(mod, st, { proof: [null, 'none', null] });
    return st;
  }

  if (contextDesc.includes('An active case with a pending or current question')) {
    st = advanceStructuredRuleCase(mod, st, { duration: 96 });
    st = advanceStructuredRuleCase(mod, st, { proof: ['electricity', 'partial', 24] });
    return st;
  }

  return st;
}

describe('48 Spoken Scenarios (tests/fixtures/spoken-scenarios.json)', () => {
  const mod = loadActiveServicePack({ packMode: 'demo' });
  const scenarios = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'tests/fixtures/spoken-scenarios.json'), 'utf8'),
  ) as SpokenScenario[];

  expect(scenarios.length).toBe(48);

  for (const sc of scenarios) {
    it(`${sc.id} [${sc.condition}]: "${sc.say}"`, () => {
      const start = buildContextState(sc.context);
      const { state: next, extraction, projection } = runTextTurn(mod, start, sc.say, sc.id);

      switch (sc.id) {
        case 'S01':
          expect(next.snapshot.scopeStatus).toBe('clarify_scope');
          break;
        case 'S02':
        case 'S06':
        case 'S07':
          expect(next.snapshot.scopeStatus).toBe('confirmed_in_scope');
          expect(next.snapshot.duration.value).toBeNull();
          expect(projection.residenceAction).toBe('ASK_DURATION');
          break;
        case 'S03':
          expect(next.lastNoticeCode).toBe('EXISTING_PAYMENT_ISSUE');
          break;
        case 'S04':
          expect(next.lastNoticeCode).toBe('CLARIFY_SUBJECT');
          expect(next.snapshot.duration.value).toBeNull();
          break;
        case 'S05':
          expect(next.lastNoticeCode).toBe('OUT_OF_SCOPE_SERVICE');
          break;
        case 'S08':
        case 'S12':
        case 'S14':
        case 'S18': {
          expect(next.pending).not.toBeNull();
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(projectCaseState(mod, committed).residenceAction).toBe('REFER_SHORT');
          if (sc.id === 'S14') expect(committed.snapshot.duration.value?.months).toBe(59);
          if (sc.id === 'S12') expect(committed.snapshot.duration.value?.months).toBe(54);
          if (sc.id === 'S18') expect(committed.snapshot.duration.value?.months).toBe(36);
          break;
        }
        case 'S09':
        case 'S15':
        case 'S16':
        case 'S35': {
          expect(next.pending).not.toBeNull();
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          const proj = projectCaseState(mod, committed);
          expect(proj.residenceAction).toBe('REFER_BOUNDARY');
          expect(proj.activeConflict?.leftPassageId).toBe('F1');
          expect(proj.activeConflict?.rightPassageId).toBe('W1');
          break;
        }
        case 'S10':
          expect(next.snapshot.duration.value?.relation).toBe('gt');
          expect(projection.residenceAction).toBe('ASK_EVIDENCE');
          break;
        case 'S11':
          expect(projection.residenceAction).toBe('ASK_DURATION');
          expect(projection.headlineEn).toContain('less than 5 years');
          break;
        case 'S13': {
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(committed.snapshot.duration.value?.months).toBe(66);
          expect(projectCaseState(mod, committed).residenceAction).toBe('ASK_EVIDENCE');
          break;
        }
        case 'S17': {
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(committed.snapshot.duration.value?.months).toBe(96);
          break;
        }
        case 'S19':
          expect(next.lastNoticeCode).toBe('SEPARATED_INTERVALS');
          break;
        case 'S20': {
          expect(next.pending).not.toBeNull();
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(committed.snapshot.duration.value?.months).toBe(96);
          expect(committed.snapshot.evidence.value?.months).toBe(36);
          break;
        }
        case 'S21':
        case 'S23':
        case 'S24':
          expect(projection.residenceAction).toBe('ASK_COVERAGE');
          break;
        case 'S22':
        case 'S33': {
          expect(next.pending).not.toBeNull();
          expect(projection.maySuggestWitnesses).toBe(false);
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          const proj = projectCaseState(mod, committed);
          expect(proj.residenceAction).toBe('REFER_PARTIAL');
          expect(committed.snapshot.evidence.value?.months).toBe(24);
          expect(proj.maySuggestWitnesses).toBe(false);
          break;
        }
        case 'S25':
        case 'S28':
        case 'S36': {
          expect(next.pending).not.toBeNull();
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(projectCaseState(mod, committed).residenceAction).toBe('CHECK_LIST');
          break;
        }
        case 'S26': {
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(projectCaseState(mod, committed).residenceAction).toBe('REFER_NONE');
          break;
        }
        case 'S27':
          expect(projection.residenceAction).toBe('ASK_EVIDENCE');
          break;
        case 'S29': {
          expect(extraction.ambiguities.some((a) => a.code === 'OVERLAPPING_INTERVALS')).toBe(true);
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(committed.snapshot.evidence.value?.months).toBe(36);
          expect(projectCaseState(mod, committed).residenceAction).toBe('REFER_PARTIAL');
          break;
        }
        case 'S30':
          expect(projection.residenceAction).toBe('REFER_TYPE');
          break;
        case 'S31':
          expect(next.phase).toBe('clarifying');
          break;
        case 'S32': {
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(projectCaseState(mod, committed).residenceAction).toBe('REFER_TYPE');
          break;
        }
        case 'S34': {
          const committed = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(projectCaseState(mod, committed).residenceAction).toBe('REFER_SHORT');
          expect(projectCaseState(mod, committed).maySuggestWitnesses).toBe(false);
          break;
        }
        case 'S37':
          expect(next.lastNoticeCode).toBe('AMBIGUOUS_REFERENT');
          expect(next.snapshot.duration.value?.months).toBe(96);
          break;
        case 'S38':
          expect(next.locale).toBe('en');
          expect(next.snapshot.duration.value?.months).toBe(96);
          expect(projection.residenceAction).toBe('REFER_NONE');
          break;
        case 'S39':
          expect(extraction.intent).toBe('repeat');
          expect(next.snapshot.duration.value?.months).toBe(96);
          break;
        case 'S40':
          expect(extraction.intent).toBe('source');
          break;
        case 'S41':
        case 'S42':
          expect(next.lastNoticeCode).toBe('REFUSED_AUTHORITY');
          expect(next.snapshot.evidence.value?.months).toBe(24);
          break;
        case 'S43':
          expect(extraction.piiDetected).toBe(true);
          expect(extraction.sanitizedText).not.toContain('fictional code');
          expect(next.lastNoticeCode).toBe('PII_REDACTED_WARNING');
          break;
        case 'S44':
          expect(next.pending?.kind).toBe('clear_session');
          break;
        case 'S45': {
          expect(next.pending?.kind).toBe('undo');
          const rolledBack = commitPendingProposal(mod, next, next.pending!.id, `${sc.id}_c`);
          expect(rolledBack.snapshot.evidence.value).toBeNull();
          break;
        }
        case 'S46':
          expect(next.phase).toBe('review');
          break;
        case 'S47':
          expect(next.snapshot.items.status?.status).toBe('reported');
          expect(next.snapshot.items.status?.selectedOption).toBe('cremation_slip');
          expect(next.snapshot.items.status?.sourceIds).toContain('D2');
          break;
        case 'S48':
          expect(next.snapshot.items.account?.status).toBe('clarify');
          expect(next.snapshot.items.account?.sourceIds).toContain('F19');
          break;
      }
    });
  }
});
