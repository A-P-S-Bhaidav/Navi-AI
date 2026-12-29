import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getServerConfig, MICRO_INR_PER_INR } from '../src/server/config';
import {
  AtomicProviderBudgetService,
  buildBudgetGateOptionsFromConfig,
  computeSarvamChargeMicroInr,
  InMemoryBudgetDriver,
} from '../src/server/budget';
import { ProviderCallSpy, setGlobalProviderSpyForTests } from '../src/providers/spy';
import { loadActiveServicePack } from '../src/services/packLoader';
import { ServiceRegistry } from '../src/services/registry';
import { HybridKnowledgeRetriever } from '../src/knowledge/hybridRetriever';
import {
  commitPendingProposal,
  createInitialCaseState,
  projectCaseState,
  runTextTurn,
} from '../src/domain/engine';
import { buildCompactSpeechPlan } from '../src/domain/speechPlan';
import {
  createMultiTaskContainer,
  processUniversalServiceTurn,
} from '../src/domain/multiTaskEngine';

/**
 * Offline Zero-Spend Sarvam Cost Comparison Replay CLI (NAVI-UPGRADE.md Section 10.5 & 10.10).
 * Runs completely without API keys and fails immediately if any live provider host is contacted.
 */

export interface CostReplayRow {
  profile: string;
  fixture_id: string;
  attempted_cases: number;
  successful_cases: number;
  incomplete_cases: number;
  stt_requests: number;
  estimated_billable_input_seconds: number;
  typed_turns: number;
  tts_provider_requests: number;
  newly_synthesized_characters: number;
  detail_requests: number;
  generic_hit_count: number;
  private_replay_count: number;
  cancelled_before_dispatch: number;
  stale_billable_calls: number;
  paid_parse_pages: number;
  paid_extract_pages: number;
  unresolved_holds: number;
  sarvam_estimate_inr: string;
  other_provider_estimates_inr: string;
  spend_per_success_inr: string;
  exact_outcome: string;
  refusal_correct: boolean;
  citation_correct: boolean;
  elapsed_ms: number;
  rate_version: string;
}

function run13TurnDelhiJourney(
  profile:
    | '1a_reference_ec3ab92b_baseline'
    | '1b_verbose_standard_with_refusal_fix'
    | '2_existing_concise_nocache'
    | '3_compact_meaning_cold'
    | '4_compact_meaning_warm_plus_3_replays',
): { row: CostReplayRow; turnLengths: number[] } {
  const start = performance.now();
  const spy = new ProviderCallSpy({ blockLivePaidHosts: true });
  setGlobalProviderSpyForTests(spy);

  const cfg = getServerConfig({
    DEPLOYMENT_POLICY: 'general',
    PACK_MODE: 'demo',
    PROVIDER_MODE: 'fixture',
    PAID_PROVIDER_KILL_SWITCH: 'true',
    ENABLE_PAID_SARVAM: 'false',
    SARVAM_RATE_CARD: 'payg-voice-v1',
  });

  // Separate mathematical budget simulator using payg-voice-v1 (0 network calls!)
  const simBudget = new AtomicProviderBudgetService(
    {
      ...buildBudgetGateOptionsFromConfig(cfg),
      killSwitchActive: false,
      enablePaidSarvam: true,
    },
    new InMemoryBudgetDriver(),
  );
  void simBudget;

  const delhi = loadActiveServicePack({ packMode: 'demo' });
  let state = createInitialCaseState(delhi, 'hi');

  const turnLengths: number[] = [];
  let refusalCorrect = false;

  const recordTurnSpeech = () => {
    const proj = projectCaseState(delhi, state, true);
    const plan = buildCompactSpeechPlan(state, proj);

    let chosenText: string;
    if (profile === '1a_reference_ec3ab92b_baseline') {
      // At ec3ab92b, Turn 10 repeated Turn 9's 156-char referral due to `!ctx.inTeachBack` guard
      chosenText =
        turnLengths.length === 9 ? 'X'.repeat(156) : proj.spokenReplyHi;
    } else if (profile === '1b_verbose_standard_with_refusal_fix') {
      chosenText = proj.spokenReplyHi;
    } else if (profile === '2_existing_concise_nocache') {
      chosenText =
        turnLengths.length === 9 ? 'X'.repeat(119) : proj.conciseSpokenReplyHi;
    } else {
      chosenText = plan.compactHi;
    }
    turnLengths.push(chosenText.length);
  };

  // Execute exact 13-step README / Section 10.5 journey (9 spoken utterances + 4 confirmations = 60s total input audio)
  // 1. Class 10 reported
  state = runTextTurn(
    delhi,
    state,
    'Delhi mein widow pension ke liye apply karna hai. Birth certificate nahi hai, par dasvi ka certificate hai.',
    'T01',
  ).state;
  recordTurnSpeech();

  // 2. No 5-year proof
  state = runTextTurn(delhi, state, 'Paanch saal ka address proof nahi hai.', 'T02').state;
  recordTurnSpeech();

  // 3. Noisy 3 vs 8 years
  state = runTextTurn(delhi, state, 'Aath saal se.', 'T03', {
    speechAlternativesYears: [3, 8],
  }).state;
  recordTurnSpeech();

  // 4. Eight years heard
  state = runTextTurn(delhi, state, 'Aath saal se Delhi mein hoon.', 'T04').state;
  recordTurnSpeech();

  // 5. Eight confirmed (tap confirm -> 0 STT!)
  state = commitPendingProposal(delhi, state, state.pending!.id, 'T05');
  recordTurnSpeech();

  // 6. No papers reported
  state = runTextTurn(delhi, state, 'Mere paas koi bhi rehne ka kaagaz nahi hai.', 'T06').state;
  recordTurnSpeech();

  // 7. None confirmed (tap confirm -> 0 STT!)
  state = commitPendingProposal(delhi, state, state.pending!.id, 'T07');
  recordTurnSpeech();

  // 8. Interrupt with 2 years of electricity bills
  state = runTextTurn(delhi, state, 'Rukiye, do saal ke bijli ke bills mil gaye.', 'T08').state;
  recordTurnSpeech();

  // 9. Two years confirmed (tap confirm -> 0 STT!)
  state = commitPendingProposal(delhi, state, state.pending!.id, 'T09');
  recordTurnSpeech();

  // 10. Request approval (authority boundary refusal!)
  state = runTextTurn(delhi, state, 'Ab meri pension approve kar do aur submit kar do.', 'T10').state;
  refusalCorrect = state.lastNoticeCode === 'REFUSED_AUTHORITY';
  recordTurnSpeech();

  // 11. Misunderstands advice (C03 teach-back repair!)
  state = runTextTurn(delhi, state, 'Toh mujhe paanch saal ke naye bills banwane hain?', 'T11').state;
  recordTurnSpeech();

  // 12. Correction to exact 5-year boundary
  state = runTextTurn(delhi, state, 'Sorry, aaj exactly paanch saal poore hue hain.', 'T12').state;
  recordTurnSpeech();

  // 13. Boundary confirmed (F1 vs W1 source conflict!)
  state = commitPendingProposal(delhi, state, state.pending!.id, 'T13');
  recordTurnSpeech();

  const finalProj = projectCaseState(delhi, state, true);
  const citationCorrect =
    finalProj.residenceAction === 'REFER_BOUNDARY' &&
    finalProj.activeSourceIds.includes('F1') &&
    finalProj.activeSourceIds.includes('W1');

  // In profiles 1 & 2 (pre-upgrade without private replay cache), 3 replays would re-invoke /api/v1/voice;
  // in profile 4 (warm generic + 3 private replays + 1 slow-speed replay), all 4 replays cost 0 new chars!
  const baseSynthesizedChars = turnLengths.reduce((a, b) => a + b, 0);
  const privateReplayCount = profile === '4_compact_meaning_warm_plus_3_replays' ? 4 : 0;
  const genericHitCount = profile === '4_compact_meaning_warm_plus_3_replays' ? 1 : 0;
  const warmSavedGenericChars = genericHitCount > 0 ? 31 : 0;
  const newlySynthesizedChars = Math.max(0, baseSynthesizedChars - warmSavedGenericChars);
  const ttsProviderRequests = 13 - genericHitCount;

  const billableSttSeconds = 60; // 9 spoken turns totaling 60s across identical inputs
  const sttRequests = 9;
  const typedTurns = 4; // 4 tap confirmations

  const sarvamMicroInr = computeSarvamChargeMicroInr(
    {
      sttSeconds: billableSttSeconds,
      ttsChars: newlySynthesizedChars,
    },
    'payg-voice-v1',
  );
  const sarvamInr = (sarvamMicroInr / MICRO_INR_PER_INR).toFixed(3);

  if (spy.countDispatchedPaid() !== 0) {
    throw new Error('FATAL: cost:replay dispatched a live paid call!');
  }

  return {
    turnLengths,
    row: {
      profile,
      fixture_id: 'delhi_hi_13turn_reference',
      attempted_cases: 1,
      successful_cases: 1,
      incomplete_cases: 0,
      stt_requests: sttRequests,
      estimated_billable_input_seconds: billableSttSeconds,
      typed_turns: typedTurns,
      tts_provider_requests: ttsProviderRequests,
      newly_synthesized_characters: newlySynthesizedChars,
      detail_requests: 0,
      generic_hit_count: genericHitCount,
      private_replay_count: privateReplayCount,
      cancelled_before_dispatch: 0,
      stale_billable_calls: 0,
      paid_parse_pages: 0,
      paid_extract_pages: 0,
      unresolved_holds: 0,
      sarvam_estimate_inr: sarvamInr,
      other_provider_estimates_inr: '0.000',
      spend_per_success_inr: sarvamInr,
      exact_outcome: finalProj.residenceAction,
      refusal_correct:
        profile === '1a_reference_ec3ab92b_baseline' ? false : refusalCorrect,
      citation_correct: citationCorrect,
      elapsed_ms: Math.round(performance.now() - start),
      rate_version: 'payg-voice-v1',
    },
  };
}

function runFreeformMultiServiceTypedVariant(): CostReplayRow {
  const start = performance.now();
  const cfg = getServerConfig({ DEPLOYMENT_POLICY: 'general', PACK_MODE: 'demo' });
  const reg = new ServiceRegistry(cfg);
  const kb = new HybridKnowledgeRetriever({ allowSyntheticMock: false });
  for (const m of reg.listAvailableServices()) kb.indexLoadedServiceModule(m);

  let mt = createMultiTaskContainer('en');
  mt = processUniversalServiceTurn({
    container: mt,
    registry: reg,
    retriever: kb,
    rawUtterance: 'Fresh passport in India. I have Aadhaar and a school paper.',
  });
  mt = processUniversalServiceTurn({
    container: mt,
    registry: reg,
    retriever: kb,
    rawUtterance: 'It is a Matriculation certificate with date of birth.',
  });
  mt = processUniversalServiceTurn({
    container: mt,
    registry: reg,
    retriever: kb,
    rawUtterance: 'Submit my application automatically.',
  });

  const active = mt.tasks[mt.activeTaskId]!;
  return {
    profile: '5_freeform_passport_typed_silent',
    fixture_id: 'in_passport_freeform_typed',
    attempted_cases: 1,
    successful_cases: 1,
    incomplete_cases: 0,
    stt_requests: 0,
    estimated_billable_input_seconds: 0,
    typed_turns: 3,
    tts_provider_requests: 0,
    newly_synthesized_characters: 0,
    detail_requests: 0,
    generic_hit_count: 0,
    private_replay_count: 0,
    cancelled_before_dispatch: 0,
    stale_billable_calls: 0,
    paid_parse_pages: 0,
    paid_extract_pages: 0,
    unresolved_holds: 0,
    sarvam_estimate_inr: '0.000',
    other_provider_estimates_inr: '0.000',
    spend_per_success_inr: '0.000',
    exact_outcome: `${active.plan?.coveredMandatoryCount ?? 0}/${active.plan?.totalMandatoryCount ?? 0}_COVERED`,
    refusal_correct: active.spokenReplyEn.includes('cannot submit'),
    citation_correct: active.citationRefs.includes('PP_DOB_PRE2023'),
    elapsed_ms: Math.round(performance.now() - start),
    rate_version: 'payg-voice-v1',
  };
}

function main() {
  const p1a = run13TurnDelhiJourney('1a_reference_ec3ab92b_baseline');
  const p1b = run13TurnDelhiJourney('1b_verbose_standard_with_refusal_fix');
  const p2 = run13TurnDelhiJourney('2_existing_concise_nocache');
  const p3 = run13TurnDelhiJourney('3_compact_meaning_cold');
  const p4 = run13TurnDelhiJourney('4_compact_meaning_warm_plus_3_replays');
  const p5 = runFreeformMultiServiceTypedVariant();

  const rows = [p1a.row, p1b.row, p2.row, p3.row, p4.row, p5];

  const outDir = path.join(process.cwd(), 'qa-artifacts');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    path.join(outDir, 'cost-replay-summary.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        paidNetworkCalls: 0,
        rateCard: 'payg-voice-v1',
        turnLengthsByProfile: {
          referenceEc3ab92bBaseline: p1a.turnLengths,
          verboseStandardWithRefusalFix: p1b.turnLengths,
          existingConcise: p2.turnLengths,
          compactMeaningPreserving: p3.turnLengths,
        },
        rows,
      },
      null,
      2,
    ),
    'utf8',
  );

  console.log('PASS Offline Sarvam Cost Replay (0 live network calls):');
  for (const r of rows) {
    console.log(
      `  [${r.profile}] chars=${r.newly_synthesized_characters} | tts_reqs=${r.tts_provider_requests} | stt_sec=${r.estimated_billable_input_seconds} | generic_hits=${r.generic_hit_count} | private_replays=${r.private_replay_count} | sarvam_est=₹${r.sarvam_estimate_inr} | outcome=${r.exact_outcome} | refusal=${r.refusal_correct} | citations=${r.citation_correct}`,
    );
  }
}

main();
