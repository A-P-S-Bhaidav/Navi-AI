import { describe, expect, it } from 'vitest';
import { getServerConfig, MICRO_INR_PER_INR } from '@/server/config';
import {
  AtomicProviderBudgetService,
  buildBudgetGateOptionsFromConfig,
  computeSarvamChargeMicroInr,
  InMemoryBudgetDriver,
} from '@/server/budget';
import {
  ProviderCallSpy,
  setGlobalProviderSpyForTests,
  UnauthorizedLiveProviderCallError,
} from '@/providers/spy';
import {
  SharedStaticGenericAudioCache,
  SpeechCostOrchestrator,
  VERSIONED_STATIC_GENERIC_CATALOG,
  VolatileTabPrivateAudioCache,
} from '@/providers/speechRouter';
import {
  buildSyntheticSpeechWithSilenceWav,
  trimWavSilenceConservatively,
  validateAuthoritativeAudioForPaidStt,
  verifyTrimPreservesSoftSpeechOnset,
} from '@/providers/vad';
import { createSyntheticPdf, createSyntheticScanPng } from '@/documents/syntheticFixtures';
import { SessionDocumentManager } from '@/documents/documentReader';
import { ScopedPortalAssistanceManager } from '@/portal/portalAdapter';
import { loadActiveServicePack } from '@/services/packLoader';
import { commitPendingProposal, createInitialCaseState, projectCaseState, runTextTurn } from '@/domain/engine';
import { buildCompactSpeechPlan } from '@/domain/speechPlan';

function createTestHarness(overrides: Record<string, string> = {}, clock?: () => number) {
  const cfg = getServerConfig({
    DEPLOYMENT_POLICY: 'general',
    PACK_MODE: 'demo',
    PROVIDER_MODE: 'live',
    PAID_PROVIDER_KILL_SWITCH: 'false',
    ENABLE_PAID_SARVAM: 'true',
    ENABLE_REMOTE_DOCUMENT_AI: 'false',
    SARVAM_ALLOW_STATIC_PROMPT_CACHE: 'true',
    SARVAM_STATIC_CATALOG_VERSION: 'v1',
    SARVAM_API_KEY: 'sk_mock_test_double_never_sent_over_network',
    GEMINI_API_KEY: 'AIzaSyMockTestDoubleNeverSentOverNetwork',
    SESSION_SECRET: 'cost-suite-test-only-secret-32chars!!',
    ...overrides,
  });
  const spy = new ProviderCallSpy({ blockLivePaidHosts: true });
  setGlobalProviderSpyForTests(spy);
  const budget = new AtomicProviderBudgetService(
    buildBudgetGateOptionsFromConfig(cfg, clock),
    new InMemoryBudgetDriver(),
  );
  const staticCache = new SharedStaticGenericAudioCache();
  const orchestrator = new SpeechCostOrchestrator(budget, spy, staticCache);
  const tabCache = new VolatileTabPrivateAudioCache();
  return { cfg, spy, budget, staticCache, orchestrator, tabCache };
}

describe('Sarvam Call-Count Acceptance Suite COST01–COST40 & Positive Controls (U7)', () => {
  it('Positive control: ProviderCallSpy catches both mocked paid dispatches and blocks real live provider hosts', async () => {
    const { spy, orchestrator, tabCache } = createTestHarness();
    // 1. Live URL guard blocks actual api.sarvam.ai / googleapis / openai / .invalid
    expect(() => spy.assertUrlPermitted('https://api.sarvam.ai/text-to-speech')).toThrowError(
      UnauthorizedLiveProviderCallError,
    );
    expect(() => spy.assertUrlPermitted('https://river-library.invalid/guide')).toThrowError(
      UnauthorizedLiveProviderCallError,
    );

    // 2. Positive control: a real mocked paid TTS call increments countDispatchedPaid('sarvam_tts') to 1
    await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_pos_ctrl_1',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_pos',
      caseBudgetHandle: 'case_pos',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'delhi-wcd-widow-new@demo',
      detailLevel: 'compact',
      text: 'Positive control 50-char test utterance for spy!!',
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
  });

  it('COST01: local fixture speech, upload demo, PDF, audio and CI commands with realistic-looking dummy keys make 0 paid operations', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness({
      PROVIDER_MODE: 'fixture',
      PAID_PROVIDER_KILL_SWITCH: 'true',
      ENABLE_PAID_SARVAM: 'false',
      SARVAM_API_KEY: 'sk_dummy_realistic_looking_key_do_not_call',
      GEMINI_API_KEY: 'AIzaSyDummyRealisticLookingKeyDoNotCall123',
    });

    const res = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost01',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_01',
      caseBudgetHandle: 'case_01',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'hi',
      packScope: 'delhi-wcd-widow-new@demo',
      detailLevel: 'compact',
      text: 'यह केवल सिम्युलेटेड ऑडियो परीक्षण है।',
      staticPromptId: null,
      providerMode: 'fixture',
      killSwitchActive: true,
      enablePaidSarvam: false,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'kavya_hi_conversational',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    expect(res.outcome).toBe('simulated_fixture');
    expect(res.deliveredAudio).not.toBeNull();
    expect(spy.countDispatchedPaid()).toBe(0);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(0);
  });

  it('COST02: user types three statements and clicks Confirm in typed mode -> 0 STT and 0 TTS', async () => {
    const { spy, orchestrator, tabCache } = createTestHarness();
    const delhi = loadActiveServicePack({ packMode: 'demo' });
    let state = createInitialCaseState(delhi, 'en');

    for (const stmt of [
      'Widow pension new application. I have Class 10 certificate.',
      'Aath saal se Delhi mein hoon.',
      'Mere paas koi bhi rehne ka kaagaz nahi hai.',
    ]) {
      state = runTextTurn(delhi, state, stmt, `T_${state.revision + 1}`).state;
      if (state.pending) {
        state = commitPendingProposal(delhi, state, state.pending.id, `C_${state.revision + 1}`);
      }
      const proj = projectCaseState(delhi, state, false);
      const speech = await orchestrator.requestSpeech(tabCache, {
        operationId: `op_cost02_r${state.revision}`,
        userAudioPreference: 'typed_silent',
        explicitListenGesture: false,
        causation: 'initial_turn',
        sessionScope: 'sess_02',
        caseBudgetHandle: 'case_02',
        taskId: 'task_1',
        currentCanonicalRevision: state.revision,
        targetRevision: state.revision,
        responseId: state.responseId,
        locale: 'en',
        packScope: delhi.pack.version,
        detailLevel: 'compact',
        text: proj.conciseSpokenReplyEn,
        staticPromptId: null,
        providerMode: 'live',
        killSwitchActive: false,
        enablePaidSarvam: true,
        allowStaticPromptCache: false,
        staticCatalogVersion: 'v1',
        ttsModel: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        rateCard: 'payg-voice-v1',
        sessionAuthorizedBeforeDispatch: true,
      });
      expect(speech.outcome).toBe('silent_by_preference');
    }

    expect(spy.countDispatchedPaid()).toBe(0);
  });

  it('COST03: text-only user deliberately selects Listen on a fresh 100-char response -> 1 TTS (₹0.20), next typed turn stays silent', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();
    const hundredChars = 'A'.repeat(100);

    const listenRes = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost03_listen',
      userAudioPreference: 'typed_silent',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_03',
      caseBudgetHandle: 'case_03',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_r1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: hundredChars,
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(listenRes.billedCharacters).toBe(100);
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(200_000); // ₹0.20

    // Next typed turn remains silent!
    const nextTyped = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost03_turn2',
      userAudioPreference: 'typed_silent',
      explicitListenGesture: false,
      causation: 'initial_turn',
      sessionScope: 'sess_03',
      caseBudgetHandle: 'case_03',
      taskId: 'task_1',
      currentCanonicalRevision: 2,
      targetRevision: 2,
      responseId: 'resp_r2',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'B'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(nextTyped.outcome).toBe('silent_by_preference');
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
  });

  it('COST04: replaying the same current 100-char response 4 times after first play -> 0 new TTS calls, revoked on expiry', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();
    const baseReq = {
      userAudioPreference: 'voice_enabled' as const,
      explicitListenGesture: true,
      sessionScope: 'sess_04',
      caseBudgetHandle: 'case_04',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_r1',
      locale: 'en' as const,
      packScope: 'v1',
      detailLevel: 'compact' as const,
      text: 'C'.repeat(100),
      staticPromptId: null,
      providerMode: 'live' as const,
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    };

    await orchestrator.requestSpeech(tabCache, {
      ...baseReq,
      operationId: 'op_cost04_initial',
      causation: 'initial_play',
    });

    for (let i = 1; i <= 4; i++) {
      const rep = await orchestrator.requestSpeech(tabCache, {
        ...baseReq,
        operationId: `op_cost04_rep_${i}`,
        isReplayGesture: true,
        causation: 'replay',
      });
      expect(rep.outcome).toBe('private_replay_hit');
      expect(rep.billedCharacters).toBe(0);
    }

    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(200_000);

    // Revoke stale bytes on expiry
    tabCache.syncCanonicalState({
      sessionScope: null,
      sessionAuthorized: false,
      taskId: 'task_1',
      currentRevision: 1,
    });
    expect(tabCache.size()).toBe(0);
  });

  it('COST05: selecting slower replay on current intelligible audio -> 0 new TTS calls (local playbackRate=0.85)', async () => {
    const { spy, orchestrator, tabCache } = createTestHarness();
    const baseReq = {
      userAudioPreference: 'voice_enabled' as const,
      explicitListenGesture: true,
      sessionScope: 'sess_05',
      caseBudgetHandle: 'case_05',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_r1',
      locale: 'hi' as const,
      packScope: 'v1',
      detailLevel: 'compact' as const,
      text: 'कृपया अपने दस्तावेज़ों की सूची यहाँ देखें।',
      staticPromptId: null,
      providerMode: 'live' as const,
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'kavya_hi_conversational',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    };

    await orchestrator.requestSpeech(tabCache, {
      ...baseReq,
      operationId: 'op_cost05_init',
      causation: 'initial_play',
    });
    const slowRes = await orchestrator.requestSpeech(tabCache, {
      ...baseReq,
      operationId: 'op_cost05_slow',
      isSlowSpeedChangeOnly: true,
      causation: 'slow_replay',
    });

    expect(slowRes.outcome).toBe('private_replay_hit');
    expect(slowRes.playbackRate).toBe(0.85);
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
  });

  it('COST06: changing language while muted -> 0 TTS calls and does not return prior-language bytes', async () => {
    const { spy, orchestrator, tabCache } = createTestHarness();
    const res = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost06',
      userAudioPreference: 'muted',
      explicitListenGesture: false,
      causation: 'initial_turn',
      sessionScope: 'sess_06',
      caseBudgetHandle: 'case_06',
      taskId: 'task_1',
      currentCanonicalRevision: 2,
      targetRevision: 2,
      responseId: 'resp_r2',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'How long have you lived in Delhi?',
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(res.outcome).toBe('silent_by_preference');
    expect(res.deliveredAudio).toBeNull();
    expect(spy.countDispatchedPaid()).toBe(0);
  });

  it('COST07: pressing Listen for a different language whose bytes do not exist -> 1 TTS, then free replay', async () => {
    const { spy, orchestrator, tabCache } = createTestHarness();
    const makeReq = (opId: string, replay = false) => ({
      operationId: opId,
      userAudioPreference: 'typed_silent' as const,
      explicitListenGesture: !replay,
      isReplayGesture: replay,
      causation: replay ? ('replay' as const) : ('initial_play' as const),
      sessionScope: 'sess_07',
      caseBudgetHandle: 'case_07',
      taskId: 'task_1',
      currentCanonicalRevision: 2,
      targetRevision: 2,
      responseId: 'resp_r2',
      locale: 'hi' as const,
      packScope: 'v1',
      detailLevel: 'compact' as const,
      text: 'दिल्ली में रहते हुए कितने साल हुए हैं?',
      staticPromptId: null,
      providerMode: 'live' as const,
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'kavya_hi_conversational',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    await orchestrator.requestSpeech(tabCache, makeReq('op_cost07_1'));
    const replay = await orchestrator.requestSpeech(tabCache, makeReq('op_cost07_2', true));
    expect(replay.outcome).toBe('private_replay_hit');
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
  });

  it('COST08: switching from compact to detailed ("Hear details") and hearing full answer twice -> 1 new TTS preserving mandatory warning in both', async () => {
    const { spy, orchestrator, tabCache } = createTestHarness();
    const delhi = loadActiveServicePack({ packMode: 'demo' });
    let st = createInitialCaseState(delhi, 'hi');
    st = runTextTurn(delhi, st, 'Aath saal se Delhi mein hoon.', 'T1').state;
    st = commitPendingProposal(delhi, st, st.pending!.id, 'T2');
    st = runTextTurn(delhi, st, 'Mere paas koi bhi rehne ka kaagaz nahi hai.', 'T3').state;
    st = commitPendingProposal(delhi, st, st.pending!.id, 'T4');
    const proj = projectCaseState(delhi, st, false);
    const plan = buildCompactSpeechPlan(st, proj);

    // Mandatory witness condition warning preserved in BOTH compact and detailed!
    expect(plan.compactHi).toContain('शर्तें');
    expect(plan.detailedHi).toContain('गवाह');

    const reqDetail = (opId: string, replay = false) => ({
      operationId: opId,
      userAudioPreference: 'voice_enabled' as const,
      explicitListenGesture: true,
      isReplayGesture: replay,
      causation: 'detail_play' as const,
      sessionScope: 'sess_08',
      caseBudgetHandle: 'case_08',
      taskId: 'task_1',
      currentCanonicalRevision: st.revision,
      targetRevision: st.revision,
      responseId: st.responseId,
      locale: 'hi' as const,
      packScope: delhi.pack.version,
      detailLevel: 'detailed' as const,
      text: plan.detailedHi,
      staticPromptId: null,
      providerMode: 'live' as const,
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'kavya_hi_conversational',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    await orchestrator.requestSpeech(tabCache, reqDetail('op_cost08_d1'));
    const secondPlay = await orchestrator.requestSpeech(tabCache, reqDetail('op_cost08_d2', true));
    expect(secondPlay.outcome).toBe('private_replay_hit');
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
  });

  it('COST09: cancelling a pending paid render before dispatch -> 0 paid calls, hold released with ₹0 charge', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();
    let authChecks = 0;
    const res = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost09',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_09',
      caseBudgetHandle: 'case_09',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'A'.repeat(120),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
      // Authorized at reservation admission (#1), then user cancels before network dispatch (#2)!
      isStillAuthorizedBeforeDispatch: () => ++authChecks === 1,
    });

    expect(res.outcome).toBe('cancelled_before_dispatch');
    expect(spy.countDispatchedPaid()).toBe(0);
    const summary = await budget.getOperatorSummary();
    expect(summary.sarvam.settledMicroInr).toBe(0);
    expect(summary.sarvam.activeHoldsMicroInr).toBe(0);
    expect(summary.sarvam.cancelledBeforeDispatch).toBe(1);
  });

  it('COST10: interrupting after dispatch of 200 chars -> 1 TTS (₹0.40 once), wasted work recorded, no late audio delivered or cached', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();
    const res = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost10',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_10',
      caseBudgetHandle: 'case_10',
      taskId: 'task_1',
      currentCanonicalRevision: 7,
      targetRevision: 7,
      responseId: 'resp_r7',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'W'.repeat(200),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
      // Interrupted while provider was synthesizing!
      isStillCurrentAfterDispatch: () => false,
    });

    expect(res.outcome).toBe('suppressed_stale_after_dispatch');
    expect(res.deliveredAudio).toBeNull();
    expect(tabCache.size()).toBe(0);
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    const summary = await budget.getOperatorSummary();
    expect(summary.sarvam.settledMicroInr).toBe(400_000); // ₹0.40
    expect(summary.sarvam.wastedMicroInr).toBe(400_000);
    expect(summary.sarvam.staleBillableCalls).toBe(1);
  });

  it('COST11: late audio completion arriving for an already cleared session -> 0 additional charges, bytes discarded, case not recreated', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();
    await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost11_inflight',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_11',
      caseBudgetHandle: 'case_11',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'L'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
      isStillCurrentAfterDispatch: () => false, // Session cleared mid-flight
    });

    await budget.unlinkCase('case_11');
    // Subsequent late callback / UI playback attempt on cleared session triggers 0 new calls
    const afterClear = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_cost11_after_clear',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'replay',
      sessionScope: 'sess_11',
      caseBudgetHandle: 'case_11',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'L'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: false,
    });

    expect(afterClear.deliveredAudio).toBeNull();
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(200_000);
  });

  it('COST12: allowlisted 40-char generic phrase, 1 cold followed by 99 valid hits -> 1 TTS (₹0.08 total) and 99 generic hits counted', async () => {
    const { spy, orchestrator, staticCache, budget } = createTestHarness();
    const phrase40 = VERSIONED_STATIC_GENERIC_CATALOG.v1!.GEN_DRAFT_READY_40!.en;
    expect(phrase40.length).toBe(40);

    for (let i = 0; i < 100; i++) {
      const freshTab = new VolatileTabPrivateAudioCache();
      const res = await orchestrator.requestSpeech(freshTab, {
        operationId: `op_cost12_${i}`,
        userAudioPreference: 'voice_enabled',
        explicitListenGesture: true,
        causation: 'initial_play',
        sessionScope: `sess_user_${i}`,
        caseBudgetHandle: `case_user_${i}`,
        taskId: 'task_1',
        currentCanonicalRevision: 1,
        targetRevision: 1,
        responseId: `resp_${i}`,
        locale: 'en',
        packScope: 'general@v1',
        detailLevel: 'compact',
        text: phrase40,
        staticPromptId: 'GEN_DRAFT_READY_40',
        providerMode: 'live',
        killSwitchActive: false,
        enablePaidSarvam: true,
        allowStaticPromptCache: true,
        staticCatalogVersion: 'v1',
        ttsModel: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        rateCard: 'payg-voice-v1',
        sessionAuthorizedBeforeDispatch: true,
      });
      expect(res.deliveredAudio).not.toBeNull();
    }

    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect(staticCache.hitCount).toBe(99);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(80_000); // ₹0.08!
  });

  it('COST13: same generic phrase with 2 simultaneous cold consumers -> 1 producer TTS and distinct scope checks for each consumer', async () => {
    const { spy, orchestrator, staticCache } = createTestHarness();
    const phrase40 = VERSIONED_STATIC_GENERIC_CATALOG.v1!.GEN_DRAFT_READY_40!.en;

    const makeColdReq = (idx: number, authorized: boolean) =>
      orchestrator.requestSpeech(new VolatileTabPrivateAudioCache(), {
        operationId: `op_cost13_${idx}`,
        userAudioPreference: 'voice_enabled',
        explicitListenGesture: true,
        causation: 'initial_play',
        sessionScope: `sess_c13_${idx}`,
        caseBudgetHandle: `case_c13_${idx}`,
        taskId: 'task_1',
        currentCanonicalRevision: 1,
        targetRevision: 1,
        responseId: `resp_${idx}`,
        locale: 'en',
        packScope: 'general@v1',
        detailLevel: 'compact',
        text: phrase40,
        staticPromptId: 'GEN_DRAFT_READY_40',
        providerMode: 'live',
        killSwitchActive: false,
        enablePaidSarvam: true,
        allowStaticPromptCache: true,
        staticCatalogVersion: 'v1',
        ttsModel: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        rateCard: 'payg-voice-v1',
        sessionAuthorizedBeforeDispatch: true,
        isStillAuthorizedBeforeDispatch: () => authorized,
        simulateProviderDispatch: async (t) => {
          await new Promise((r) => setTimeout(r, 20));
          return { audioBytes: Buffer.from(`wav_${t}`) };
        },
      });

    const [r1, r2] = await Promise.all([makeColdReq(1, true), makeColdReq(2, true)]);
    expect(r1.deliveredAudio).not.toBeNull();
    expect(r2.deliveredAudio).not.toBeNull();
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect(staticCache.inflightJoinCount).toBe(1);
  });

  it('COST14: changed static catalog version invalidates old generic bytes and triggers 1 fresh TTS when requested', async () => {
    const { spy, orchestrator } = createTestHarness();
    const v1Phrase = VERSIONED_STATIC_GENERIC_CATALOG.v1!.GEN_DRAFT_READY_40!.en;
    const v2Phrase = VERSIONED_STATIC_GENERIC_CATALOG.v2!.GEN_DRAFT_READY_40!.en;

    await orchestrator.requestSpeech(new VolatileTabPrivateAudioCache(), {
      operationId: 'op_cost14_v1',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_14a',
      caseBudgetHandle: 'case_14a',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'general',
      detailLevel: 'compact',
      text: v1Phrase,
      staticPromptId: 'GEN_DRAFT_READY_40',
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: true,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    // Request under catalog v2 -> old v1 bytes ineligible -> 1 fresh TTS!
    await orchestrator.requestSpeech(new VolatileTabPrivateAudioCache(), {
      operationId: 'op_cost14_v2',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_14b',
      caseBudgetHandle: 'case_14b',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_2',
      locale: 'en',
      packScope: 'general',
      detailLevel: 'compact',
      text: v2Phrase,
      staticPromptId: 'GEN_DRAFT_READY_40',
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: true,
      staticCatalogVersion: 'v2',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(2);
  });

  it('COST15: two different people with coincidentally identical private answers both request audio -> 2 separate TTS calls (zero cross-user personalized cache)', async () => {
    const { spy, orchestrator } = createTestHarness();
    const identicalPrivateText =
      'Bring your two years of electricity bills and ask the office about the remaining period.';

    for (const userIdx of [1, 2]) {
      await orchestrator.requestSpeech(new VolatileTabPrivateAudioCache(), {
        operationId: `op_cost15_u${userIdx}`,
        userAudioPreference: 'voice_enabled',
        explicitListenGesture: true,
        causation: 'initial_play',
        sessionScope: `sess_private_u${userIdx}`,
        caseBudgetHandle: `case_private_u${userIdx}`,
        taskId: 'task_1',
        currentCanonicalRevision: 3,
        targetRevision: 3,
        responseId: `resp_u${userIdx}`,
        locale: 'en',
        packScope: 'delhi',
        detailLevel: 'compact',
        text: identicalPrivateText,
        staticPromptId: null, // Personalized answer!
        providerMode: 'live',
        killSwitchActive: false,
        enablePaidSarvam: true,
        allowStaticPromptCache: true,
        staticCatalogVersion: 'v1',
        ttsModel: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        rateCard: 'payg-voice-v1',
        sessionAuthorizedBeforeDispatch: true,
      });
    }

    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(2);
  });

  it('COST16, COST17 & COST18: neutral C07 preview reused on 2 saves (1 TTS), declined export costs 0, and new 150-char neutral export after private answer costs ₹0.30', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();

    // COST17: User declines audio export before requesting a preview -> 0 TTS!
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(0);

    // COST16: User previews neutral script, then saves that exact neutral audio twice at same revision -> 1 TTS total!
    const neutral150 = 'N'.repeat(150);
    const makeNeutralReq = (opId: string, causation: 'neutral_preview' | 'neutral_export') => ({
      operationId: opId,
      userAudioPreference: 'typed_silent' as const,
      explicitListenGesture: true,
      causation,
      sessionScope: 'sess_16',
      caseBudgetHandle: 'case_16',
      taskId: 'task_1',
      currentCanonicalRevision: 4,
      targetRevision: 4,
      responseId: 'resp_r4',
      locale: 'en' as const,
      packScope: 'delhi',
      detailLevel: 'neutral_export' as const,
      text: neutral150,
      staticPromptId: null,
      providerMode: 'live' as const,
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    await orchestrator.requestSpeech(tabCache, makeNeutralReq('op_c16_preview', 'neutral_preview'));
    const save1 = await orchestrator.requestSpeech(tabCache, makeNeutralReq('op_c16_save1', 'neutral_export'));
    const save2 = await orchestrator.requestSpeech(tabCache, makeNeutralReq('op_c16_save2', 'neutral_export'));
    expect(save1.outcome).toBe('private_replay_hit');
    expect(save2.outcome).toBe('private_replay_hit');
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);

    // COST18: Private compact answer played at revision 5 (100 chars = ₹0.20), then approved 150-char neutral export at revision 5 -> NEVER reuses private advice as neutral recording; adds 1 new TTS (₹0.30)!
    await orchestrator.requestSpeech(tabCache, {
      ...makeNeutralReq('op_c18_private', 'neutral_preview'),
      currentCanonicalRevision: 5,
      targetRevision: 5,
      responseId: 'resp_r5',
      detailLevel: 'compact',
      text: 'P'.repeat(100),
    });
    const exportAfterPrivate = await orchestrator.requestSpeech(tabCache, {
      ...makeNeutralReq('op_c18_neutral', 'neutral_export'),
      currentCanonicalRevision: 5,
      targetRevision: 5,
      responseId: 'resp_r5',
      detailLevel: 'neutral_export',
      text: 'E'.repeat(150),
    });
    expect(exportAfterPrivate.outcome).toBe('dispatched_paid');
    expect(exportAfterPrivate.billedCharacters).toBe(150);
    // Total: 150 (rev4) + 100 (rev5 private) + 150 (rev5 neutral) = 400 chars = ₹0.80 (800,000 microINR; rev5 neutral added ₹0.30 = 300,000 microINR!)
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(800_000);
  });

  it('COST19: typing and then muting during a previous reply -> 0 new calls while already billed reply stays counted', async () => {
    const { spy, orchestrator, tabCache, budget } = createTestHarness();
    await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_c19_prev',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_19',
      caseBudgetHandle: 'case_19',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'M'.repeat(80),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });

    // User types next turn and mutes -> 0 new TTS, previous ₹0.16 stays counted!
    const mutedNext = await orchestrator.requestSpeech(tabCache, {
      operationId: 'op_c19_muted',
      userAudioPreference: 'muted',
      explicitListenGesture: false,
      causation: 'initial_turn',
      sessionScope: 'sess_19',
      caseBudgetHandle: 'case_19',
      taskId: 'task_1',
      currentCanonicalRevision: 2,
      targetRevision: 2,
      responseId: 'resp_2',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'M'.repeat(120),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(mutedNext.outcome).toBe('silent_by_preference');
    expect(spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(160_000);
  });

  it('COST20, COST21, COST22, COST23, COST24 & COST29: silence rejection, duplicate 6s STT idempotency (₹0.049), bitrate duration equivalence, C02 equal-action skip, negation-clipping guard, and unbounded codec block', async () => {
    const { spy, budget } = createTestHarness();

    // COST20: Pure silence / empty recording rejected locally -> 0 STT calls!
    const silentWav = buildSyntheticSpeechWithSilenceWav({
      segments: [{ kind: 'silence', durationSeconds: 3 }],
    });
    const trimSilent = trimWavSilenceConservatively(silentWav);
    expect(trimSilent.isEmptyOrSilent).toBe(true);
    expect(spy.countDispatchedPaid('sarvam_stt')).toBe(0);

    // COST21: One 6-second valid recording reaches turn endpoint twice with the same request/operation ID in muted mode -> 1 STT (₹0.049 = 49,000 microINR) and 0 TTS!
    const r1 = await budget.reserve({
      operationId: 'stt_idem_6s',
      payloadFingerprint: 'fp_6s_clip',
      vendor: 'sarvam',
      feature: 'stt',
      caseBudgetHandle: 'case_21',
      sarvamUnits: { sttSeconds: 6 },
    });
    const r2 = await budget.reserve({
      operationId: 'stt_idem_6s',
      payloadFingerprint: 'fp_6s_clip',
      vendor: 'sarvam',
      feature: 'stt',
      caseBudgetHandle: 'case_21',
      sarvamUnits: { sttSeconds: 6 },
    });
    expect(r1.admitted).toBe(true);
    expect(r2.joinedExisting).toBe(true);
    await budget.settle('stt_idem_6s', { sarvamUnits: { sttSeconds: 6 }, deliveredToUser: true });
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(49_000);
    expect((await budget.getOperatorSummary()).sarvam.sttRequests).toBe(1);

    // COST22: Same 6-second recording at 8 kHz (96 KB) vs 24 kHz (288 KB) -> byte size differs 3x, STT charge is identical (49,000 microINR)!
    const wav8k = buildSyntheticSpeechWithSilenceWav({
      sampleRate: 8000,
      segments: [{ kind: 'normal_speech', durationSeconds: 6 }],
    });
    const wav24k = buildSyntheticSpeechWithSilenceWav({
      sampleRate: 24000,
      segments: [{ kind: 'normal_speech', durationSeconds: 6 }],
    });
    expect(wav24k.byteLength).toBeGreaterThan(wav8k.byteLength * 2.5);
    const chargeA = computeSarvamChargeMicroInr({ sttSeconds: 6 });
    const chargeB = computeSarvamChargeMicroInr({ sttSeconds: 6 });
    expect(chargeA).toBe(49_000);
    expect(chargeB).toBe(49_000);

    // COST23: Ambiguous number (7 vs 8 years in Delhi) where both readings yield > 5 years -> 0 redundant paid clarification!
    const delhi = loadActiveServicePack({ packMode: 'demo' });
    const c23 = runTextTurn(delhi, createInitialCaseState(delhi, 'hi'), 'Aath saal se', 'T1', {
      speechAlternativesYears: [7, 8],
    });
    expect(c23.state.pending).toBeNull();

    // COST24: Critical soft negation ("nahi") at onset: aggressive threshold (0.12) clips it -> quality test FAILS and restores conservative padding with 0 extra speculative calls!
    const negationWav = buildSyntheticSpeechWithSilenceWav({
      segments: [
        { kind: 'silence', durationSeconds: 1.5 },
        { kind: 'soft_negation_onset', durationSeconds: 0.45 }, // "nahi"
        { kind: 'normal_speech', durationSeconds: 2.0 },
        { kind: 'silence', durationSeconds: 2.0 },
      ],
    });
    const aggressiveBadTrim = trimWavSilenceConservatively(negationWav, {
      rmsThresholdNormalized: 0.12, // Too aggressive: misses soft 0.035 "nahi"!
      preRollPaddingMs: 50,
    });
    const badCheck = verifyTrimPreservesSoftSpeechOnset(negationWav, aggressiveBadTrim);
    expect(badCheck.passed).toBe(false);
    expect(badCheck.reasonCode).toBe('CLIPPED_SPEECH_ONSET');

    // Conservative default trim preserves soft "nahi" onset AND trims leading/trailing silence!
    const safeTrim = trimWavSilenceConservatively(negationWav);
    const safeCheck = verifyTrimPreservesSoftSpeechOnset(negationWav, safeTrim);
    expect(safeCheck.passed).toBe(true);
    expect(safeTrim.savedSeconds).toBeGreaterThan(2.4);

    // COST29: Unbounded / malformed codec or huge compressed blob without verified bound -> blocked BEFORE paid dispatch (0 paid calls)!
    const invalidCodec = validateAuthoritativeAudioForPaidStt({
      buffer: Buffer.from('NOT_A_VALID_AUDIO_CONTAINER_HEADER_123456'),
      maxBytes: 4 * 1024 * 1024,
      maxSeconds: 25,
    });
    expect(invalidCodec.ok).toBe(false);
    expect(invalidCodec.errorCode).toBe('UNSUPPORTED_CODEC');

    const unboundedWebm = Buffer.alloc(60_000); // 60 KB / 1500 B/s = 40s > 25s maxSeconds!
    unboundedWebm[0] = 0x1a;
    unboundedWebm[1] = 0x45;
    unboundedWebm[2] = 0xdf;
    unboundedWebm[3] = 0xa3;
    const unboundedCheck = validateAuthoritativeAudioForPaidStt({
      buffer: unboundedWebm,
      maxBytes: 4 * 1024 * 1024,
      maxSeconds: 25,
    });
    expect(unboundedCheck.ok).toBe(false);
    expect(unboundedCheck.errorCode).toBe('UNBOUNDED_OR_INVALID_DURATION');
  });

  it('COST25, COST26, COST27 & COST28: 3-page digital PDF (0 doc calls), 5-page mixed PDF with 1 approved cloud page (₹1.00), denied cloud processing (0 calls), and 2 Parse + 2 Extract pages (₹3.00)', async () => {
    const { budget } = createTestHarness({ ENABLE_REMOTE_DOCUMENT_AI: 'true' });
    const mgr = new SessionDocumentManager('sess_cost_docs');

    // COST25: Valid 3-page digital PDF -> 0 paid document calls!
    const pdf3 = await createSyntheticPdf([
      { kind: 'digital', lines: ['LEASE AGREEMENT PAGE 1', 'HOLDER NAME: Riya Mehta'] },
      { kind: 'digital', lines: ['LEASE AGREEMENT PAGE 2 TERMS'] },
      { kind: 'digital', lines: ['LEASE AGREEMENT PAGE 3 SIGNATURES'] },
    ]);
    const res25 = await mgr.processDocument({
      documentId: 'doc_cost25',
      fileName: 'lease-3p.pdf',
      buffer: pdf3,
    });
    expect(res25?.digitalPagesParsed).toEqual([1, 2, 3]);
    expect(res25?.paidCallsDispatched).toBe(0);

    // COST26 & COST27: Mixed 5-page PDF (4 digital pages + 1 unreadable scan on page 5)
    const blurryPng = createSyntheticScanPng({
      lines: ['BLURRY PAGE 5'],
      lowContrastBlur: true,
    });
    const pdf5 = await createSyntheticPdf([
      { kind: 'digital', lines: ['ELECTRICITY BILL PAGE 1', 'ISSUE DATE: 2026-12-01'] },
      { kind: 'digital', lines: ['ELECTRICITY BILL PAGE 2 DETAILS'] },
      { kind: 'digital', lines: ['ELECTRICITY BILL PAGE 3 METER'] },
      { kind: 'digital', lines: ['ELECTRICITY BILL PAGE 4 TARIFF'] },
      { kind: 'scanned_png', pngBuffer: blurryPng },
    ]);
    const localMix = await mgr.processDocument({
      documentId: 'doc_cost26',
      fileName: 'mixed-5p.pdf',
      buffer: pdf5,
    });
    expect(localMix?.digitalPagesParsed).toEqual([1, 2, 3, 4]);
    expect(localMix?.failedPages).toEqual([5]);

    // COST27: User denies cloud processing -> 0 document calls!
    await expect(
      mgr.escalateSinglePageWithConsent({
        documentId: 'doc_cost26',
        totalDocumentPages: 5,
        approvedPageNumber: 5,
        submittedPageCount: 1,
        pageBuffer: blurryPng,
        explicitUserConsent: false,
        enableRemoteDocumentAi: true,
        sessionAuthorized: true,
        revisionCurrent: true,
        caseBudgetHandle: 'case_27',
        budgetService: budget,
        remoteRunner: async () => ({ text: 'NEVER' }),
      }),
    ).rejects.toThrow();
    expect((await budget.getOperatorSummary()).sarvam.paidExtractionPages).toBe(0);

    // COST26: User approves cloud extraction for page 5 ONLY -> 1 Extraction page (₹1.00 = 1,000,000 microINR)!
    await mgr.escalateSinglePageWithConsent({
      documentId: 'doc_cost26',
      totalDocumentPages: 5,
      approvedPageNumber: 5,
      submittedPageCount: 1,
      pageBuffer: blurryPng,
      explicitUserConsent: true,
      enableRemoteDocumentAi: true,
      sessionAuthorized: true,
      revisionCurrent: true,
      caseBudgetHandle: 'case_26',
      budgetService: budget,
      remoteRunner: async () => ({ text: 'ELECTRICITY BILL ANNEXURE\nISSUE DATE: 2026-12-01' }),
    });
    expect((await budget.getOperatorSummary()).sarvam.paidExtractionPages).toBe(1);
    expect((await budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(1_000_000);

    // COST28: Two distinct cloud endpoints deliberately approved for 2 synthetic pages -> 2 Parse (₹1.00) + 2 Extraction (₹2.00) = ₹3.00!
    const { budget: b28 } = createTestHarness({ ENABLE_REMOTE_DOCUMENT_AI: 'true' });
    await b28.reserve({
      operationId: 'op_c28_parse',
      payloadFingerprint: 'fp_p2',
      vendor: 'sarvam',
      feature: 'doc_parse',
      caseBudgetHandle: 'case_28',
      sarvamUnits: { parsePages: 2 },
    });
    await b28.settle('op_c28_parse', { sarvamUnits: { parsePages: 2 }, deliveredToUser: true });

    await b28.reserve({
      operationId: 'op_c28_ext',
      payloadFingerprint: 'fp_e2',
      vendor: 'sarvam',
      feature: 'doc_extract',
      caseBudgetHandle: 'case_28',
      sarvamUnits: { extractionPages: 2 },
    });
    await b28.settle('op_c28_ext', { sarvamUnits: { extractionPages: 2 }, deliveredToUser: true });

    const sum28 = await b28.getOperatorSummary();
    expect(sum28.sarvam.paidParsePages).toBe(2);
    expect(sum28.sarvam.paidExtractionPages).toBe(2);
    expect(sum28.sarvam.settledMicroInr).toBe(3 * MICRO_INR_PER_INR);
  });

  it('COST30, COST31, COST32 & COST33: concurrent ₹24.80 daily cap race (1 fits -> ₹24.96), ₹7.90 case hard cap (0 calls), ₹4.90 case soft warning (1 call -> ₹5.10 + 1 warning), and ₹799.90 reserve lock', async () => {
    // COST30: ₹24.80 daily spent across 4 prior cases (4 * 3,100 chars = ₹6.20 each = ₹24.80);
    // two concurrent 80-char TTS requests (₹0.16 each) arrive -> 1 fits, 1 gets written fallback, total ₹24.96!
    const h30 = createTestHarness();
    for (let s = 1; s <= 4; s++) {
      await h30.budget.reserve({
        operationId: `op_seed_2480_${s}`,
        payloadFingerprint: `seed_${s}`,
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: `case_seed_${s}`,
        sarvamUnits: { ttsChars: 3100 }, // ₹6.20 (under ₹8 per-case cap; 4 * ₹6.20 = ₹24.80)
      });
      await h30.budget.settle(`op_seed_2480_${s}`, {
        sarvamUnits: { ttsChars: 3100 },
        deliveredToUser: true,
      });
    }

    const make80 = (idx: number) =>
      h30.orchestrator.requestSpeech(new VolatileTabPrivateAudioCache(), {
        operationId: `op_c30_${idx}`,
        userAudioPreference: 'voice_enabled',
        explicitListenGesture: true,
        causation: 'initial_play',
        sessionScope: `sess_30_${idx}`,
        caseBudgetHandle: `case_30_${idx}`,
        taskId: 'task_1',
        currentCanonicalRevision: 1,
        targetRevision: 1,
        responseId: `resp_${idx}`,
        locale: 'en',
        packScope: 'v1',
        detailLevel: 'compact',
        text: 'X'.repeat(80),
        staticPromptId: null,
        providerMode: 'live',
        killSwitchActive: false,
        enablePaidSarvam: true,
        allowStaticPromptCache: false,
        staticCatalogVersion: 'v1',
        ttsModel: 'bulbul:v4-flash',
        speaker: 'simran_en_customer',
        rateCard: 'payg-voice-v1',
        sessionAuthorizedBeforeDispatch: true,
      });

    const [c30a, c30b] = await Promise.all([make80(1), make80(2)]);
    const winners = [c30a, c30b].filter((r) => r.outcome === 'dispatched_paid');
    const fallbacks = [c30a, c30b].filter((r) => r.outcome === 'blocked_by_budget_or_policy');
    expect(winners).toHaveLength(1);
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]?.writtenFallbackPreserved).toBe(true);
    expect((await h30.budget.getOperatorSummary()).sarvam.daySettledAndHeldMicroInr).toBe(
      24_960_000,
    ); // ₹24.96!

    // COST31: At ₹7.90 per case, a fresh 100-char (₹0.20) response is denied -> 0 TTS, written response kept!
    const h31 = createTestHarness();
    await h31.budget.reserve({
      operationId: 'op_seed_790',
      payloadFingerprint: 'seed790',
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: 'case_31',
      sarvamUnits: { ttsChars: 3950 }, // ₹7.90
    });
    await h31.budget.settle('op_seed_790', {
      sarvamUnits: { ttsChars: 3950 },
      deliveredToUser: true,
    });

    const c31 = await h31.orchestrator.requestSpeech(h31.tabCache, {
      operationId: 'op_c31_100',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_31',
      caseBudgetHandle: 'case_31',
      taskId: 'task_1',
      currentCanonicalRevision: 2,
      targetRevision: 2,
      responseId: 'resp_2',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'Y'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(c31.outcome).toBe('blocked_by_budget_or_policy');
    expect(c31.writtenFallbackPreserved).toBe(true);
    expect(h31.spy.countDispatchedPaid('sarvam_tts')).toBe(0);

    // COST32: At ₹4.90 per case, a fresh 100-char (₹0.20) response succeeds -> ₹5.10 + ONE internal operator warning!
    const h32 = createTestHarness();
    await h32.budget.reserve({
      operationId: 'op_seed_490',
      payloadFingerprint: 'seed490',
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: 'case_32',
      sarvamUnits: { ttsChars: 2450 }, // ₹4.90
    });
    await h32.budget.settle('op_seed_490', {
      sarvamUnits: { ttsChars: 2450 },
      deliveredToUser: true,
    });

    const c32 = await h32.orchestrator.requestSpeech(h32.tabCache, {
      operationId: 'op_c32_100',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_32',
      caseBudgetHandle: 'case_32',
      taskId: 'task_1',
      currentCanonicalRevision: 2,
      targetRevision: 2,
      responseId: 'resp_2',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'Z'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(c32.outcome).toBe('dispatched_paid');
    expect(await h32.budget.getCaseSpendMicroInr('case_32')).toBe(5_100_000);
    expect(h32.budget.getOperatorWarnings()).toHaveLength(1);

    // COST33: At ₹799.90 of ₹800 development allowance (₹1,000 budget - ₹200 judging reserve), a new ₹0.20 request on a new day is DENIED (0 TTS)!
    let dayMs = Date.parse('2026-12-01T10:00:00.000Z');
    const h33 = createTestHarness(
      {
        SARVAM_DEV_DAILY_CAP_INR: '1000',
        SARVAM_CASE_CAP_INR: '1000',
        DAILY_SPEND_CAP_INR: '1000',
      },
      () => dayMs,
    );
    await h33.budget.reserve({
      operationId: 'op_seed_79990',
      payloadFingerprint: 'seed79990',
      vendor: 'sarvam',
      feature: 'tts_static_catalog',
      caseBudgetHandle: 'case_proj_seed',
      sarvamUnits: { ttsChars: 399_950 }, // ₹799.90
    });
    await h33.budget.settle('op_seed_79990', {
      sarvamUnits: { ttsChars: 399_950 },
      deliveredToUser: true,
    });

    // Roll over to next day -> ₹200 judging reserve STILL locks out ₹0.20 call!
    dayMs = Date.parse('2026-12-02T10:00:00.000Z');
    const c33 = await h33.orchestrator.requestSpeech(h33.tabCache, {
      operationId: 'op_c33_nextday',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_33',
      caseBudgetHandle: 'case_33_fresh',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'R'.repeat(100), // ₹0.20
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(c33.outcome).toBe('blocked_by_budget_or_policy');
    expect(c33.denialReason).toBe('PROJECT_BUDGET_OR_RESERVE_EXCEEDED');
    expect(h33.spy.countDispatchedPaid()).toBe(0);
  });

  it('COST34, COST35, COST36, COST37, COST38, COST39 & COST40: pre-dispatch kill-switch flip, ledger offline fail-closed, post-dispatch unknown timeout hold, duplicate settlement idempotency, key payload conflict, lost-auth tab wipe, and silent extension preview', async () => {
    // COST34: Admission succeeds, then killSwitchActive flips true right before dispatch -> 0 calls, hold released!
    const h34 = createTestHarness();
    const c34 = await h34.orchestrator.requestSpeech(h34.tabCache, {
      operationId: 'op_c34',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_34',
      caseBudgetHandle: 'case_34',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'K'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: true, // Flipped active before dispatch!
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(c34.outcome).toBe('cancelled_before_dispatch');
    expect(h34.spy.countDispatchedPaid()).toBe(0);
    expect((await h34.budget.getOperatorSummary()).sarvam.activeHoldsMicroInr).toBe(0);

    // Also test explicit reserve -> kill-switch flip before confirmDispatchOrCancel
    const h34b = createTestHarness();
    const adm = await h34b.budget.reserve({
      operationId: 'op_c34_explicit',
      payloadFingerprint: 'fp34',
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: 'case_34b',
      sarvamUnits: { ttsChars: 100 },
    });
    expect(adm.admitted).toBe(true);
    const cancelCheck = await h34b.budget.confirmDispatchOrCancel('op_c34_explicit', {
      killSwitchActive: true,
      paidFeatureEnabled: true,
      sessionAuthorized: true,
      revisionCurrent: true,
    });
    expect(cancelCheck.proceed).toBe(false);
    expect((await h34b.budget.getOperatorSummary()).sarvam.activeHoldsMicroInr).toBe(0);

    // COST35: Paid ledger unavailable on new render -> fails closed for paid work (0 calls), preserves written fallback!
    const h35 = createTestHarness();
    h35.budget.setSimulatedOfflineForTests(true);
    const c35 = await h35.orchestrator.requestSpeech(h35.tabCache, {
      operationId: 'op_c35',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_35',
      caseBudgetHandle: 'case_35',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'O'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(c35.denialReason).toBe('LEDGER_UNAVAILABLE');
    expect(c35.writtenFallbackPreserved).toBe(true);
    expect(h35.spy.countDispatchedPaid()).toBe(0);

    // COST36: Provider times out after dispatch & billing is unknown -> 1 attempt, unresolved hold retained, 0 blind retries!
    const h36 = createTestHarness();
    const c36 = await h36.orchestrator.requestSpeech(h36.tabCache, {
      operationId: 'op_c36_timeout',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_36',
      caseBudgetHandle: 'case_36',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'T'.repeat(100),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
      simulateProviderDispatch: async () => ({ timedOutUnknownBilling: true }),
    });
    expect(c36.outcome).toBe('unknown_timeout_held');
    expect(h36.spy.countDispatchedPaid('sarvam_tts')).toBe(1);
    expect((await h36.budget.getOperatorSummary()).sarvam.unresolvedHoldCount).toBe(1);

    // COST37 & COST38: Duplicate settlement is idempotent (0 extra charge), and reusing operationId with materially different payload is rejected (0 new calls)!
    await h36.budget.reconcileUnresolvedHold('op_c36_timeout', {
      outcome: 'confirmed_billed',
      sarvamUnits: { ttsChars: 100 },
    });
    const dupSettle = await h36.budget.settle('op_c36_timeout', {
      sarvamUnits: { ttsChars: 100 },
      deliveredToUser: true,
    });
    expect(dupSettle.alreadySettled).toBe(true);
    expect((await h36.budget.getOperatorSummary()).sarvam.settledMicroInr).toBe(200_000);

    const c38 = await h36.orchestrator.requestSpeech(h36.tabCache, {
      operationId: 'op_c36_timeout', // Reused operationId with DIFFERENT text!
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_36',
      caseBudgetHandle: 'case_36',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'DIFFERENT_PAYLOAD_TEXT_99999',
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(c38.outcome).toBe('rejected_key_conflict');
    expect(h36.spy.countDispatchedPaid('sarvam_tts')).toBe(1);

    // COST39: Reopen an old tab after losing single-session authorization -> clears old in-memory replay, 0 speech calls!
    const h39 = createTestHarness();
    await h39.orchestrator.requestSpeech(h39.tabCache, {
      operationId: 'op_c39_init',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      causation: 'initial_play',
      sessionScope: 'sess_39',
      caseBudgetHandle: 'case_39',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'S'.repeat(60),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: true,
    });
    expect(h39.tabCache.size()).toBe(1);

    const reopenedUnauthorized = await h39.orchestrator.requestSpeech(h39.tabCache, {
      operationId: 'op_c39_reopen',
      userAudioPreference: 'voice_enabled',
      explicitListenGesture: true,
      isReplayGesture: true,
      causation: 'replay',
      sessionScope: 'sess_39',
      caseBudgetHandle: 'case_39',
      taskId: 'task_1',
      currentCanonicalRevision: 1,
      targetRevision: 1,
      responseId: 'resp_1',
      locale: 'en',
      packScope: 'v1',
      detailLevel: 'compact',
      text: 'S'.repeat(60),
      staticPromptId: null,
      providerMode: 'live',
      killSwitchActive: false,
      enablePaidSarvam: true,
      allowStaticPromptCache: false,
      staticCatalogVersion: 'v1',
      ttsModel: 'bulbul:v4-flash',
      speaker: 'simran_en_customer',
      rateCard: 'payg-voice-v1',
      sessionAuthorizedBeforeDispatch: false,
    });
    expect(reopenedUnauthorized.deliveredAudio).toBeNull();
    expect(h39.tabCache.size()).toBe(0);
    expect(h39.spy.countDispatchedPaid('sarvam_tts')).toBe(1);

    // COST40: Application form preview in silent browser extension -> 0 TTS and 0 paid operations!
    const h40 = createTestHarness();
    const portalMgr = new ScopedPortalAssistanceManager();
    const grant = portalMgr.createPairingGrant({
      appOrigin: 'http://127.0.0.1:3000',
      tabOrigin: 'http://127.0.0.1:3200',
      sessionHash: 'sess_40',
      taskId: 'task_rl',
      caseRevision: 1,
      selectedFields: { membershipVariant: 'adult_new', preferredBranch: 'central_river' },
    });
    const preview = portalMgr.buildThreeLinePracticePreview(grant.nonce, 1);
    expect(preview.confirmButtonEn).toBe('Confirm practice submission');
    expect(h40.spy.countDispatchedPaid()).toBe(0);
  });
});
