import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getServerConfig, MICRO_INR_PER_INR } from '@/server/config';
import { resolveDeploymentCapabilities } from '@/server/policy';
import {
  AtomicProviderBudgetService,
  computeSarvamChargeMicroInr,
  FileLockedBudgetDriver,
  formatBudgetAdmissionDay,
} from '@/server/budget';
import { ProviderCallSpy, UnauthorizedLiveProviderCallError } from '@/providers/spy';

interface BillingVectorsFixture {
  fields: string[];
  rows: Array<[string, string, number, number, number, number, number]>;
}

describe('Stage 1 — Deployment Policies, V01–V24 Billing Vectors & Atomic Sarvam Budget Guard', () => {
  const vectorsPath = path.resolve(process.cwd(), 'tests/fixtures/billing-vectors.json');
  const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8')) as BillingVectorsFixture;

  let spy: ProviderCallSpy;

  beforeEach(() => {
    spy = new ProviderCallSpy({ blockLivePaidHosts: true });
  });

  it('blocks any live paid provider hostname or reserved .invalid domain under zero-spend spy (COST01)', () => {
    expect(() => spy.assertUrlPermitted('https://api.sarvam.ai/text-to-speech')).toThrowError(
      UnauthorizedLiveProviderCallError,
    );
    expect(() =>
      spy.assertUrlPermitted('https://generativelanguage.googleapis.com/v1beta/models'),
    ).toThrowError(UnauthorizedLiveProviderCallError);
    expect(() => spy.assertUrlPermitted('https://river-library.invalid/guide-2')).toThrowError(
      UnauthorizedLiveProviderCallError,
    );
    expect(() => spy.assertUrlPermitted('http://127.0.0.1:3000/api/v1/session')).not.toThrow();
  });

  it('enforces strict competition vs general vs simulation deployment capability boundaries', () => {
    const compCfg = getServerConfig({
      PACK_MODE: 'approved',
      DEPLOYMENT_POLICY: 'competition',
      STORE_MODE: 'redis',
      PROVIDER_MODE: 'live',
      PAID_PROVIDER_KILL_SWITCH: 'true',
      SESSION_SECRET: 'a'.repeat(40),
      SARVAM_API_KEY: 'dummy-sarvam',
      GEMINI_API_KEY: 'dummy-gemini',
    });
    const compCaps = resolveDeploymentCapabilities(compCfg);
    expect(compCaps.policy).toBe('competition');
    expect(compCaps.allowMultiService).toBe(false);
    expect(compCaps.allowPublicWebFetch).toBe(false);
    expect(compCaps.allowCitedPublicResearch).toBe(false);
    expect(compCaps.allowLocalDocumentReview).toBe(false);
    expect(compCaps.allowRemoteDocumentAi).toBe(false);
    expect(compCaps.allowExtensionPairing).toBe(false);
    expect(compCaps.allowSyntheticFictionalPacks).toBe(false);
    expect(compCaps.failClosedOnMissingPack).toBe(true);

    // Rejects PACK_MODE=approved combined with DEPLOYMENT_POLICY=general
    expect(() =>
      getServerConfig({
        PACK_MODE: 'approved',
        DEPLOYMENT_POLICY: 'general',
        STORE_MODE: 'redis',
        PROVIDER_MODE: 'live',
        SESSION_SECRET: 'a'.repeat(40),
        SARVAM_API_KEY: 'k1',
        GEMINI_API_KEY: 'k2',
      }),
    ).toThrow(/cannot run under general or simulation/);

    // Rejects invalid/non-numeric budget values instead of treating as unlimited
    expect(() =>
      getServerConfig({
        PACK_MODE: 'demo',
        SARVAM_DEV_DAILY_CAP_INR: 'unlimited',
      }),
    ).toThrow(/Invalid budget fields never mean unlimited/);

    // General mode uses 600s (10-minute) idle timeout and keeps global kill switch winning
    const genCfg = getServerConfig({
      PACK_MODE: 'demo',
      DEPLOYMENT_POLICY: 'general',
      PAID_PROVIDER_KILL_SWITCH: 'true',
      ENABLE_PAID_SARVAM: 'true',
      ENABLE_REMOTE_DOCUMENT_AI: 'true',
    });
    expect(genCfg.sessionIdleTtlSeconds).toBe(600);
    expect(genCfg.gates.enablePaidSarvam).toBe(false);
    expect(genCfg.gates.enableRemoteDocumentAi).toBe(false);
  });

  describe('V01–V24 Mathematical Billing Vectors (Section 10.8)', () => {
    it.each(vectors.rows)(
      '%s (%s): stt=%ds, tts=%d chars, parse=%d, extract=%d => %d microINR',
      (_id, _label, sttSeconds, ttsChars, parsePages, extractionPages, expectedMicroInr) => {
        const computed = computeSarvamChargeMicroInr(
          { sttSeconds, ttsChars, parsePages, extractionPages },
          'payg-voice-v1',
        );

        // Independent BigInt rational oracle:
        // stt = sttSeconds * 490000 / 60; tts = ttsChars * 2000; parse = parsePages * 500000; extract = extractionPages * 1000000
        const oracleMicro = Number(
          (BigInt(sttSeconds) * 490_000n) / 60n +
            BigInt(ttsChars) * 2_000n +
            BigInt(parsePages) * 500_000n +
            BigInt(extractionPages) * 1_000_000n,
        );

        expect(computed).toBe(expectedMicroInr);
        expect(computed).toBe(oracleMicro);
        expect(spy.countDispatchedPaid()).toBe(0);
      },
    );

    it('never rounds tiny sub-second or single-character calls down to zero and rejects unknown rate cards', () => {
      expect(computeSarvamChargeMicroInr({ sttSeconds: 0.5 })).toBeGreaterThan(0);
      expect(computeSarvamChargeMicroInr({ ttsChars: 1 })).toBe(2_000);
      expect(() => computeSarvamChargeMicroInr({ ttsChars: 10 }, 'unpriced-model-v9')).toThrow(
        /Unrecognized Sarvam rate card/,
      );
    });
  });

  describe('Atomic Budget Reservations, Concurrency, Caps, Midnight & Reconciliation (Section 10.7)', () => {
    function makeLedger(overrides?: {
      clock?: () => number;
      confirmedWalletInr?: number | null;
      unlockReserve?: boolean;
      driver?: FileLockedBudgetDriver;
    }) {
      const cfg = getServerConfig({
        PACK_MODE: 'demo',
        PROVIDER_MODE: 'live',
        PAID_PROVIDER_KILL_SWITCH: 'false',
        ENABLE_PAID_SARVAM: 'true',
        ENABLE_REMOTE_DOCUMENT_AI: 'true',
        SESSION_SECRET: 'b'.repeat(40),
        SARVAM_API_KEY: 'dummy-s',
        GEMINI_API_KEY: 'dummy-g',
        ...(overrides?.confirmedWalletInr !== undefined && overrides.confirmedWalletInr !== null
          ? { SARVAM_CONFIRMED_WALLET_BALANCE_INR: String(overrides.confirmedWalletInr) }
          : {}),
        ...(overrides?.unlockReserve ? { UNLOCK_JUDGING_RESERVE: 'true' } : {}),
      });
      return new AtomicProviderBudgetService(
        {
          sarvamBudget: cfg.sarvamBudget,
          aggregateDailyCapMicroInr: 250 * MICRO_INR_PER_INR,
          killSwitchActive: false,
          enablePaidSarvam: true,
          enableRemoteDocumentAi: true,
          clock: overrides?.clock,
        },
        overrides?.driver,
      );
    }

    it('enforces ₹25 daily cap atomically under contention (COST30: ₹24.80 + two concurrent 80-char ₹0.16 TTS calls -> 1 succeeds, 1 denied, final ₹24.96)', async () => {
      const tmpFile = path.join(os.tmpdir(), `navi-budget-race-${Date.now()}.json`);
      try {
        // Two independent instances sharing the durable file-locked driver (simulating 2 app processes)
        const workerA = makeLedger({ driver: new FileLockedBudgetDriver(tmpFile) });
        const workerB = makeLedger({ driver: new FileLockedBudgetDriver(tmpFile) });

        // Pre-settle ₹24.80 across 4 cases (₹6.20 each = 3,100 TTS chars each) so per-case ₹8 cap is not hit
        for (let i = 0; i < 4; i++) {
          const opId = `seed_${i}`;
          const r = await workerA.reserve({
            operationId: opId,
            payloadFingerprint: `fp_${i}`,
            vendor: 'sarvam',
            feature: 'tts',
            caseBudgetHandle: `case_seed_${i}`,
            sarvamUnits: { ttsChars: 3100 }, // 3100 * 2000 = 6,200,000 microINR = ₹6.20
          });
          expect(r.admitted).toBe(true);
          await workerA.settle(opId, {
            sarvamUnits: { ttsChars: 3100 },
            deliveredToUser: true,
          });
        }

        const beforeSummary = await workerA.getOperatorSummary();
        expect(beforeSummary.sarvam.daySettledAndHeldMicroInr).toBe(24_800_000);

        // Two workers race concurrently with 80 TTS chars each (₹0.16 = 160,000 microINR)
        const [resA, resB] = await Promise.all([
          workerA.reserve({
            operationId: 'race_op_A',
            payloadFingerprint: 'fp_race_A',
            vendor: 'sarvam',
            feature: 'tts',
            caseBudgetHandle: 'case_live_A',
            sarvamUnits: { ttsChars: 80 },
          }),
          workerB.reserve({
            operationId: 'race_op_B',
            payloadFingerprint: 'fp_race_B',
            vendor: 'sarvam',
            feature: 'tts',
            caseBudgetHandle: 'case_live_B',
            sarvamUnits: { ttsChars: 80 },
          }),
        ]);

        const winners = [resA, resB].filter((r) => r.admitted);
        const losers = [resA, resB].filter((r) => !r.admitted);
        expect(winners.length).toBe(1);
        expect(losers.length).toBe(1);
        expect(losers[0]?.denialReason).toBe('DAILY_CAP_EXCEEDED');

        await workerA.settle(winners[0]!.operationId, {
          sarvamUnits: { ttsChars: 80 },
          deliveredToUser: true,
        });

        const afterSummary = await workerB.getOperatorSummary();
        expect(afterSummary.sarvam.daySettledAndHeldMicroInr).toBe(24_960_000); // ₹24.96 exact!
      } finally {
        rmSync(tmpFile, { force: true });
        rmSync(`${tmpFile}.lock`, { force: true });
      }
    });

    it('emits one soft warning crossing ₹5.00 (COST32) and blocks at ₹8.00 per-case cap (COST31)', async () => {
      const ledger = makeLedger();

      // Spend ₹4.90 (2,450 TTS chars)
      await ledger.reserve({
        operationId: 'c_1',
        payloadFingerprint: 'fp1',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_alpha',
        sarvamUnits: { ttsChars: 2450 },
      });
      await ledger.settle('c_1', { sarvamUnits: { ttsChars: 2450 }, deliveredToUser: true });

      // Request 100 chars (₹0.20) -> ₹5.10 -> admitted with 1 soft warning (COST32)
      const warnRes = await ledger.reserve({
        operationId: 'c_2',
        payloadFingerprint: 'fp2',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_alpha',
        sarvamUnits: { ttsChars: 100 },
      });
      expect(warnRes.admitted).toBe(true);
      expect(warnRes.softWarningEmitted).toBe(true);
      await ledger.settle('c_2', { sarvamUnits: { ttsChars: 100 }, deliveredToUser: true });
      expect(ledger.getOperatorWarnings().length).toBe(1);

      // Advance to ₹7.90 (+1,400 chars = ₹2.80) -> no duplicate soft warning
      const midRes = await ledger.reserve({
        operationId: 'c_3',
        payloadFingerprint: 'fp3',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_alpha',
        sarvamUnits: { ttsChars: 1400 },
      });
      expect(midRes.admitted).toBe(true);
      expect(midRes.softWarningEmitted).toBe(false);
      await ledger.settle('c_3', { sarvamUnits: { ttsChars: 1400 }, deliveredToUser: true });

      // At ₹7.90, requesting 100 chars (₹0.20 -> ₹8.10) is blocked (COST31)
      const capRes = await ledger.reserve({
        operationId: 'c_4',
        payloadFingerprint: 'fp4',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_alpha',
        sarvamUnits: { ttsChars: 100 },
      });
      expect(capRes.admitted).toBe(false);
      expect(capRes.denialReason).toBe('CASE_CAP_EXCEEDED');
    });

    it('protects ₹200 judging reserve across day rollover (COST33) and pins midnight admission day in Asia/Kolkata', async () => {
      // Start at 2026-12-01 23:59:59 IST (18:29:59 UTC)
      let currentUtc = Date.parse('2026-12-01T18:29:59.000Z');
      const ledger = makeLedger({ clock: () => currentUtc });

      expect(formatBudgetAdmissionDay(currentUtc, 'Asia/Kolkata')).toBe('2026-12-01');

      // Consume ₹799.90 across 32 simulated days (31 days * ₹25 + 1 day * ₹24.90)
      for (let dayIdx = 0; dayIdx < 32; dayIdx++) {
        currentUtc = Date.parse('2026-11-01T06:00:00.000Z') + dayIdx * 86_400_000;
        const dayMicroTarget = dayIdx < 31 ? 25_000_000 : 24_900_000;
        let remaining = dayMicroTarget;
        let chunk = 0;
        while (remaining > 0) {
          const stepMicro = Math.min(remaining, 7_000_000); // <= ₹7 per case
          const chars = stepMicro / 2_000;
          const opId = `hist_${dayIdx}_${chunk++}`;
          const r = await ledger.reserve({
            operationId: opId,
            payloadFingerprint: opId,
            vendor: 'sarvam',
            feature: 'tts',
            caseBudgetHandle: `case_${dayIdx}_${chunk}`,
            sarvamUnits: { ttsChars: chars },
          });
          expect(r.admitted).toBe(true);
          await ledger.settle(opId, { sarvamUnits: { ttsChars: chars }, deliveredToUser: true });
          remaining -= stepMicro;
        }
      }

      // Roll forward to a brand-new day at 23:59:59 IST: ₹799.90 spent, only ₹0.10 left before ₹200 reserve
      currentUtc = Date.parse('2026-12-10T18:29:59.000Z');
      const deniedOverReserve = await ledger.reserve({
        operationId: 'over_reserve',
        payloadFingerprint: 'fp_over',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_new_day',
        sarvamUnits: { ttsChars: 100 }, // ₹0.20 > ₹0.10 remaining
      });
      expect(deniedOverReserve.admitted).toBe(false);
      expect(deniedOverReserve.denialReason).toBe('PROJECT_BUDGET_OR_RESERVE_EXCEEDED');

      // Request ₹0.08 (40 chars) at 23:59:59 IST -> admitted on 2026-12-10, settled 5 seconds later on 2026-12-11
      const midnightOp = await ledger.reserve({
        operationId: 'midnight_op',
        payloadFingerprint: 'fp_mid',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_midnight',
        sarvamUnits: { ttsChars: 40 },
      });
      expect(midnightOp.admitted).toBe(true);
      expect(midnightOp.admissionDay).toBe('2026-12-10');

      currentUtc += 5000; // 00:00:04 IST on 2026-12-11
      expect(formatBudgetAdmissionDay(currentUtc, 'Asia/Kolkata')).toBe('2026-12-11');
      await ledger.settle('midnight_op', { sarvamUnits: { ttsChars: 40 }, deliveredToUser: true });

      const dec10 = await ledger.getOperatorSummary('2026-12-10');
      const dec11 = await ledger.getOperatorSummary('2026-12-11');
      expect(dec10.sarvam.daySettledAndHeldMicroInr).toBe(80_000);
      expect(dec11.sarvam.daySettledAndHeldMicroInr).toBe(0);
    });

    it('enforces shared wallet lower bound (₹230 wallet - ₹200 reserve = ₹30 usable), per-provider separation, pre-dispatch cancel (COST09/34), stale wasted billing (COST10), timeout hold (COST36), idempotency (COST37/38), offline fail-closed (COST35), and case unlinking', async () => {
      const ledger = makeLedger({ confirmedWalletInr: 230 });
      const initSummary = await ledger.getOperatorSummary();
      expect(initSummary.isProjectEstimate).toBe(false);
      expect(initSummary.sarvam.projectRemainingUsableMicroInr).toBe(30_000_000); // ₹30 max!

      // Non-Sarvam Gemini charge (5,000 tokens = ₹0.25 = 250,000 microINR) does NOT consume Sarvam allowance
      const gemRes = await ledger.reserve({
        operationId: 'gem_1',
        payloadFingerprint: 'fp_gem',
        vendor: 'gemini',
        feature: 'llm_extract',
        caseBudgetHandle: 'case_mix',
        extractorTokens: 5000,
      });
      expect(gemRes.admitted).toBe(true);
      await ledger.settle('gem_1', { extractorTokens: 5000, deliveredToUser: true });

      // Pre-dispatch cancel when kill switch flips before dispatch (COST09, COST34) -> ₹0 charge
      const preCancel = await ledger.reserve({
        operationId: 'pre_cancel_1',
        payloadFingerprint: 'fp_pre',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_mix',
        sarvamUnits: { ttsChars: 200 },
      });
      expect(preCancel.admitted).toBe(true);
      const disp = await ledger.confirmDispatchOrCancel('pre_cancel_1', {
        killSwitchActive: true,
        paidFeatureEnabled: true,
        sessionAuthorized: true,
        revisionCurrent: true,
      });
      expect(disp.proceed).toBe(false);

      // Post-dispatch interrupted/stale 200-char TTS (COST10) -> ₹0.40 settled once & recorded as wasted
      await ledger.reserve({
        operationId: 'stale_1',
        payloadFingerprint: 'fp_stale',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_mix',
        sarvamUnits: { ttsChars: 200 },
      });
      await ledger.confirmDispatchOrCancel('stale_1', {
        killSwitchActive: false,
        paidFeatureEnabled: true,
        sessionAuthorized: true,
        revisionCurrent: true,
      });
      const s1 = await ledger.settle('stale_1', {
        sarvamUnits: { ttsChars: 200 },
        deliveredToUser: false,
        wastedStaleOrCancelled: true,
      });
      expect(s1.settledMicroInr).toBe(400_000);
      // Duplicate settlement is idempotent (COST37)
      const s1Dup = await ledger.settle('stale_1', {
        sarvamUnits: { ttsChars: 200 },
        deliveredToUser: false,
      });
      expect(s1Dup.alreadySettled).toBe(true);

      // Reusing same operationId with different payload is rejected (COST38)
      const conflict = await ledger.reserve({
        operationId: 'stale_1',
        payloadFingerprint: 'different_payload_fp',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_mix',
        sarvamUnits: { ttsChars: 50 },
      });
      expect(conflict.admitted).toBe(false);
      expect(conflict.denialReason).toBe('OPERATION_KEY_CONFLICT');

      // Unknown post-dispatch timeout retains unresolved hold and blocks automatic retry (COST36)
      await ledger.reserve({
        operationId: 'timeout_1',
        payloadFingerprint: 'fp_to',
        vendor: 'sarvam',
        feature: 'stt',
        caseBudgetHandle: 'case_mix',
        sarvamUnits: { sttSeconds: 60 },
      });
      await ledger.markUnknownTimeout('timeout_1');
      const retryTimeout = await ledger.reserve({
        operationId: 'timeout_1',
        payloadFingerprint: 'fp_to',
        vendor: 'sarvam',
        feature: 'stt',
        caseBudgetHandle: 'case_mix',
        sarvamUnits: { sttSeconds: 60 },
      });
      expect(retryTimeout.admitted).toBe(false);
      expect(retryTimeout.denialReason).toBe('UNRESOLVED_HOLD_BLOCKS_RETRY');

      // Unlinking private case on session expiry preserves financial spend & active holds
      await ledger.unlinkExpiredCase('case_mix');
      const midSummary = await ledger.getOperatorSummary();
      expect(midSummary.sarvam.settledMicroInr).toBe(400_000); // ₹0.40 Sarvam
      expect(midSummary.sarvam.wastedMicroInr).toBe(400_000);
      expect(midSummary.sarvam.unresolvedHoldsMicroInr).toBe(490_000); // ₹0.49 unresolved STT hold
      expect(midSummary.sarvam.cancelledBeforeDispatch).toBe(1);
      expect(midSummary.otherProviders.settledMicroInr).toBe(250_000); // ₹0.25 Gemini separate!
      expect(midSummary.aggregateSettledAndHeldMicroInr).toBe(400_000 + 490_000 + 250_000);

      // Simulated ledger outage fails closed on paid work while allowing 0-cost calls (COST35)
      ledger.setSimulatedOfflineForTests(true);
      const paidWhenDown = await ledger.reserve({
        operationId: 'down_paid',
        payloadFingerprint: 'fp_dp',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_2',
        sarvamUnits: { ttsChars: 50 },
      });
      expect(paidWhenDown.admitted).toBe(false);
      expect(paidWhenDown.denialReason).toBe('LEDGER_UNAVAILABLE');

      const freeWhenDown = await ledger.reserve({
        operationId: 'down_free',
        payloadFingerprint: 'fp_df',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_2',
        sarvamUnits: { ttsChars: 0 },
      });
      expect(freeWhenDown.admitted).toBe(true);
    });
  });
});
