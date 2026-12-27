import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as createSession, GET as getSession, DELETE as deleteSession } from '@/app/api/v1/session/route';
import { POST as postTurn } from '@/app/api/v1/turn/route';
import { POST as postAction } from '@/app/api/v1/action/route';
import { POST as postVoice } from '@/app/api/v1/voice/route';
import { GET as getSource } from '@/app/api/v1/sources/[passageId]/route';
import { GET as getCase } from '@/app/api/v1/case/route';
import { POST as postPdf } from '@/app/api/v1/case/pdf/route';
import { POST as postAudio } from '@/app/api/v1/case/audio/route';
import { GET as getHealthz } from '@/app/healthz/route';
import { GET as getReadyz } from '@/app/readyz/route';
import { MemorySessionStore, resetSessionStoreForTests } from '@/server/store';
import { getServerConfig } from '@/server/config';
import { clearPackCacheForTests, withdrawPackVersion } from '@/services/packLoader';
import { buildEscapedPrintHtml } from '@/print/pdfGenerator';

const ORIGIN = 'http://127.0.0.1:3000';

function extractCookieValue(res: Response, name = 'navi_session'): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  return match?.[1] ?? '';
}

function makeJsonReq(
  urlPath: string,
  method: 'GET' | 'POST' | 'DELETE',
  opts?: {
    body?: unknown;
    cookie?: string;
    csrf?: string;
    origin?: string;
  },
): NextRequest {
  const headers: Record<string, string> = {};
  if (opts?.origin !== '') {
    headers.origin = opts?.origin ?? ORIGIN;
  }
  headers.host = '127.0.0.1:3000';
  if (opts?.cookie) {
    headers.cookie = `navi_session=${opts.cookie}`;
  }
  if (opts?.csrf) {
    headers['x-csrf-token'] = opts.csrf;
  }
  if (opts?.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  return new NextRequest(`${ORIGIN}${urlPath}`, {
    method,
    headers,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

describe('Backend API Integration, Security, Concurrency & Exports', () => {
  let store: MemorySessionStore;

  beforeEach(() => {
    process.env.PACK_MODE = 'demo';
    process.env.PROVIDER_MODE = 'fixture';
    process.env.STORE_MODE = 'memory';
    process.env.APP_ORIGIN = ORIGIN;
    process.env.SESSION_SECRET = 'integration-test-session-secret-32chars-minimum';
    clearPackCacheForTests();
    store = new MemorySessionStore(getServerConfig());
    resetSessionStoreForTests(store);
  });

  async function bootstrapSession(locale: 'hi' | 'en' = 'hi') {
    const res = await createSession(
      makeJsonReq('/api/v1/session', 'POST', {
        body: { consent: true, locale },
      }),
    );
    expect(res.status).toBe(201);
    const cookie = extractCookieValue(res);
    expect(cookie.length).toBeGreaterThan(20);
    const data = (await res.json()) as {
      revision: number;
      responseId: string;
      csrfToken: string;
      projection: { residenceAction: string; currentOutput: string };
    };
    return { cookie, csrf: data.csrfToken, data };
  }

  it('GET /healthz and /readyz return minimal probe status with zero secret leakage', async () => {
    const h = await getHealthz();
    expect(h.status).toBe(200);
    const hJson = await h.json();
    expect(hJson).toEqual({ status: 'ok' });

    const r = await getReadyz();
    expect(r.status).toBe(200);
    const rJson = await r.json();
    expect(rJson).toEqual({ status: 'ready' });
  });

  it('enforces explicit consent, Origin validation, and CSRF protection on mutating routes', async () => {
    // Missing consent -> 400
    const noConsent = await createSession(
      makeJsonReq('/api/v1/session', 'POST', { body: { consent: false, locale: 'hi' } }),
    );
    expect(noConsent.status).toBe(400);

    // Cross-origin -> 403
    const badOrigin = await createSession(
      makeJsonReq('/api/v1/session', 'POST', {
        body: { consent: true, locale: 'hi' },
        origin: 'https://malicious.example.com',
      }),
    );
    expect(badOrigin.status).toBe(403);

    // Missing CSRF on /turn -> 403
    const { cookie } = await bootstrapSession();
    const noCsrf = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        body: { requestId: 'req_12345', baseRevision: 0, text: 'Aath saal se Delhi mein hoon' },
      }),
    );
    expect(noCsrf.status).toBe(403);
  });

  it('isolates sessions strictly (Test 13): User B cannot play User A responseId or read User A case', async () => {
    const userA = await bootstrapSession('en');
    const userB = await bootstrapSession('hi');

    const turnA = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie: userA.cookie,
        csrf: userA.csrf,
        body: {
          requestId: 'req_userA_1',
          baseRevision: 0,
          text: 'Delhi widow pension. I have my Class 10 certificate.',
        },
      }),
    );
    expect(turnA.status).toBe(200);
    const turnAData = await turnA.json();

    // User B tries to synthesize User A's responseId -> 409/403
    const crossVoice = await postVoice(
      makeJsonReq('/api/v1/voice', 'POST', {
        cookie: userB.cookie,
        csrf: userB.csrf,
        body: {
          responseId: turnAData.responseId,
          locale: 'en',
          revision: turnAData.revision,
        },
      }),
    );
    expect([403, 409]).toContain(crossVoice.status);

    // User B's case remains completely empty
    const caseB = await getCase(makeJsonReq('/api/v1/case', 'GET', { cookie: userB.cookie }));
    const caseBJson = await caseB.json();
    expect(caseBJson.projection.hasFacts).toBe(false);
  });

  it('handles two-tab conflicting commits (Test 14) and stale TTS/PDF/audio rejections (Tests 04, 05, 06, 34)', async () => {
    const { cookie, csrf, data: init } = await bootstrapSession('hi');

    // Step 1: 8 years stay -> confirm
    const t1 = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'turn_stay_8yr',
          baseRevision: init.revision,
          text: 'Delhi widow pension. Aath saal se Delhi mein hoon.',
        },
      }),
    );
    const d1 = await t1.json();
    const c1 = await postAction(
      makeJsonReq('/api/v1/action', 'POST', {
        cookie,
        csrf,
        body: {
          action: 'confirm',
          pendingId: d1.projection.pendingConfirmation.id,
          baseRevision: d1.revision,
        },
      }),
    );
    const dc1 = await c1.json();

    // Step 2: Explicitly no papers -> confirm (REFER_NONE)
    const t2 = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'turn_no_papers',
          baseRevision: dc1.revision,
          text: 'Mere paas koi bhi rehne ka kaagaz nahi hai.',
        },
      }),
    );
    const d2 = await t2.json();
    const c2 = await postAction(
      makeJsonReq('/api/v1/action', 'POST', {
        cookie,
        csrf,
        body: {
          action: 'confirm',
          pendingId: d2.projection.pendingConfirmation.id,
          baseRevision: d2.revision,
        },
      }),
    );
    const witnessState = await c2.json();
    expect(witnessState.projection.residenceAction).toBe('REFER_NONE');
    const oldWitnessRev = witnessState.revision;
    const oldWitnessRespId = witnessState.responseId;

    // Tab 1 and Tab 2 both try to submit at baseRevision = oldWitnessRev
    const tab1 = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'tab1_correction',
          baseRevision: oldWitnessRev,
          text: 'Rukiye, do saal ke bijli ke bills mil gaye.',
        },
      }),
    );
    expect(tab1.status).toBe(200);
    const tab1Pending = await tab1.json();

    const tab2Stale = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'tab2_conflicting',
          baseRevision: oldWitnessRev,
          text: 'Pichhle paanch saal ke rent agreements hain.',
        },
      }),
    );
    expect(tab2Stale.status).toBe(409);

    // While pending correction is active, PDF export is blocked with 409!
    const blockedPdf = await postPdf(
      makeJsonReq('/api/v1/case/pdf', 'POST', {
        cookie,
        csrf,
        body: { revision: tab1Pending.revision, outputType: 'mock_referral' },
      }),
    );
    expect(blockedPdf.status).toBe(409);

    // Confirm Tab 1 correction -> REFER_PARTIAL
    const c3 = await postAction(
      makeJsonReq('/api/v1/action', 'POST', {
        cookie,
        csrf,
        body: {
          action: 'confirm',
          pendingId: tab1Pending.projection.pendingConfirmation.id,
          baseRevision: tab1Pending.revision,
        },
      }),
    );
    const corrected = await c3.json();
    expect(corrected.projection.residenceAction).toBe('REFER_PARTIAL');

    // Test 05: Late TTS request for oldWitnessRespId / oldWitnessRev MUST be rejected with 409!
    const staleVoice = await postVoice(
      makeJsonReq('/api/v1/voice', 'POST', {
        cookie,
        csrf,
        body: {
          responseId: oldWitnessRespId,
          locale: 'hi',
          revision: oldWitnessRev,
        },
      }),
    );
    expect(staleVoice.status).toBe(409);

    // Current TTS request succeeds and streams private no-store WAV audio
    const validVoice = await postVoice(
      makeJsonReq('/api/v1/voice', 'POST', {
        cookie,
        csrf,
        body: {
          responseId: corrected.responseId,
          locale: 'hi',
          revision: corrected.revision,
        },
      }),
    );
    expect(validVoice.status).toBe(200);
    expect(validVoice.headers.get('content-type')).toBe('audio/wav');
    expect(validVoice.headers.get('cache-control')).toContain('no-store');
    const wavBytes = Buffer.from(await validVoice.arrayBuffer());
    expect(wavBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');

    // Test 06: PDF export for oldWitnessRev MUST return 409!
    const stalePdf = await postPdf(
      makeJsonReq('/api/v1/case/pdf', 'POST', {
        cookie,
        csrf,
        body: { revision: oldWitnessRev, outputType: 'mock_referral' },
      }),
    );
    expect(stalePdf.status).toBe(409);

    // Current PDF export returns valid PDF stream (%PDF-)
    const freshPdf = await postPdf(
      makeJsonReq('/api/v1/case/pdf', 'POST', {
        cookie,
        csrf,
        body: { revision: corrected.revision, outputType: 'mock_referral' },
      }),
    );
    expect(freshPdf.status).toBe(200);
    expect(freshPdf.headers.get('content-type')).toBe('application/pdf');
    const pdfBuf = Buffer.from(await freshPdf.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('enforces idempotency deduplication on identical replay and 409 on payload mismatch (Test 15)', async () => {
    const { cookie, csrf } = await bootstrapSession('en');

    const first = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'idem_req_001',
          baseRevision: 0,
          text: 'Delhi widow pension. I have my Class 10 certificate.',
        },
      }),
    );
    expect(first.status).toBe(200);
    const firstData = await first.json();
    expect(firstData.revision).toBe(1);

    // Identical replay -> returns exact revision 1 without advancing to revision 2!
    const replay = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'idem_req_001',
          baseRevision: 0,
          text: 'Delhi widow pension. I have my Class 10 certificate.',
        },
      }),
    );
    expect(replay.status).toBe(200);
    expect(replay.headers.get('x-idempotent-replay')).toBe('true');
    const replayData = await replay.json();
    expect(replayData.revision).toBe(1);

    // Reusing key with different text -> 409!
    const mismatch = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: {
          requestId: 'idem_req_001',
          baseRevision: 0,
          text: 'Different payload with same request ID',
        },
      }),
    );
    expect(mismatch.status).toBe(409);
  });

  it('enforces C07 downloadable audio consent, neutral filename, and revision gates (Test 35)', async () => {
    const { cookie, csrf } = await bootstrapSession('hi');

    // Advance to partial referral
    const t1 = await (
      await postTurn(
        makeJsonReq('/api/v1/turn', 'POST', {
          cookie,
          csrf,
          body: {
            requestId: 'c07_t1',
            baseRevision: 0,
            text: 'Delhi widow pension. Aath saal se Delhi mein hoon. Do saal ke bijli ke bills hain.',
          },
        }),
      )
    ).json();

    const confirmed = await (
      await postAction(
        makeJsonReq('/api/v1/action', 'POST', {
          cookie,
          csrf,
          body: {
            action: 'confirm',
            pendingId: t1.projection.pendingConfirmation.id,
            baseRevision: t1.revision,
          },
        }),
      )
    ).json();

    // Without consent -> 400
    const noConsentAudio = await postAudio(
      makeJsonReq('/api/v1/case/audio', 'POST', {
        cookie,
        csrf,
        body: {
          revision: confirmed.revision,
          locale: 'hi',
          consent: false,
          template: 'neutral_next_step',
        },
      }),
    );
    expect(noConsentAudio.status).toBe(400);

    // User-supplied script attempt -> 400
    const freeTextAttempt = await postAudio(
      makeJsonReq('/api/v1/case/audio', 'POST', {
        cookie,
        csrf,
        body: {
          revision: confirmed.revision,
          locale: 'hi',
          consent: true,
          template: 'neutral_next_step',
          customText: 'Injected text',
        },
      }),
    );
    expect(freeTextAttempt.status).toBe(400);

    // Consented download succeeds with neutral filename and no-store header
    const okAudio = await postAudio(
      makeJsonReq('/api/v1/case/audio', 'POST', {
        cookie,
        csrf,
        body: {
          revision: confirmed.revision,
          locale: 'hi',
          consent: true,
          template: 'neutral_next_step',
        },
      }),
    );
    expect(okAudio.status).toBe(200);
    expect(okAudio.headers.get('content-disposition')).toBe(
      'attachment; filename="preparation-next-step.wav"',
    );
    expect(okAudio.headers.get('cache-control')).toContain('no-store');
  });

  it('rejects oversize or malformed audio uploads before vendor work (Test 21)', async () => {
    const { cookie, csrf } = await bootstrapSession('hi');

    // Invalid non-audio binary disguised as audio.wav -> 415
    const badForm = new FormData();
    badForm.append('requestId', 'bad_audio_1');
    badForm.append('baseRevision', '0');
    badForm.append(
      'audio',
      new Blob([Buffer.from('<html>not audio</html>')], { type: 'audio/wav' }),
      'fake.wav',
    );
    const badReq = new NextRequest(`${ORIGIN}/api/v1/turn`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        host: '127.0.0.1:3000',
        cookie: `navi_session=${cookie}`,
        'x-csrf-token': csrf,
      },
      body: badForm,
    });
    const badRes = await postTurn(badReq);
    expect(badRes.status).toBe(415);

    // Oversize > 4 MiB -> 413
    const hugeForm = new FormData();
    hugeForm.append('requestId', 'huge_audio_1');
    hugeForm.append('baseRevision', '0');
    hugeForm.append(
      'audio',
      new Blob([Buffer.alloc(4 * 1024 * 1024 + 128)], { type: 'audio/webm' }),
      'huge.webm',
    );
    const hugeReq = new NextRequest(`${ORIGIN}/api/v1/turn`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        host: '127.0.0.1:3000',
        cookie: `navi_session=${cookie}`,
        'x-csrf-token': csrf,
      },
      body: hugeForm,
    });
    const hugeRes = await postTurn(hugeReq);
    expect(hugeRes.status).toBe(413);
  });

  it('resolves valid source passages, blocks path traversal, and preserves pending questions (Test 23)', async () => {
    const { cookie, csrf } = await bootstrapSession('hi');

    const t1 = await (
      await postTurn(
        makeJsonReq('/api/v1/turn', 'POST', {
          cookie,
          csrf,
          body: {
            requestId: 'src_t1',
            baseRevision: 0,
            text: 'Delhi widow pension. Aaj exactly paanch saal poore hue.',
          },
        }),
      )
    ).json();
    expect(t1.projection.pendingConfirmation).not.toBeNull();

    // Inspect source F1 while pending confirmation is active
    const srcRes = await getSource(makeJsonReq('/api/v1/sources/F1', 'GET', { cookie }), {
      params: Promise.resolve({ passageId: 'F1' }),
    });
    expect(srcRes.status).toBe(200);
    const srcData = await srcRes.json();
    expect(srcData.citation.excerpt).toBe(
      'Residence of minimum 5 years in Delhi before the date of application.',
    );

    // Invalid passage ID -> 400
    const badSrc = await getSource(
      makeJsonReq('/api/v1/sources/..%2Fsecret', 'GET', { cookie }),
      { params: Promise.resolve({ passageId: '../secret' }) },
    );
    expect(badSrc.status).toBe(400);

    // Session pending confirmation is completely intact after source read!
    const sessAfter = await (
      await getSession(makeJsonReq('/api/v1/session', 'GET', { cookie }))
    ).json();
    expect(sessAfter.projection.pendingConfirmation.id).toBe(
      t1.projection.pendingConfirmation.id,
    );
  });

  it('handles session deletion permanently (Test 16) and store outage safely (Test 20) plus pack withdrawal', async () => {
    const { cookie, csrf } = await bootstrapSession('hi');

    // Simulate store outage: new turns are declined with 503
    store.setSimulatedOutageForTests(true);
    const turnDuringOutage = await postTurn(
      makeJsonReq('/api/v1/turn', 'POST', {
        cookie,
        csrf,
        body: { requestId: 'outage_t1', baseRevision: 0, text: 'Aath saal se' },
      }),
    );
    expect(turnDuringOutage.status).toBe(503);
    store.setSimulatedOutageForTests(false);

    // Delete session -> revoked tombstone prevents resurrection
    const delRes = await deleteSession(
      makeJsonReq('/api/v1/session', 'DELETE', { cookie, csrf }),
    );
    expect(delRes.status).toBe(200);

    const afterDel = await getSession(makeJsonReq('/api/v1/session', 'GET', { cookie }));
    expect(afterDel.status).toBe(401);

    // Pack withdrawal stops active session cleanly
    const fresh = await bootstrapSession('en');
    withdrawPackVersion('delhi-wcd-widow-new', 'demo.2026-12-27.2');
    const afterWithdraw = await getSession(
      makeJsonReq('/api/v1/session', 'GET', { cookie: fresh.cookie }),
    );
    expect(afterWithdraw.status).toBe(503);
  });

  it('escapes all HTML in print template to prevent XSS / script injection in PDF rendering', async () => {
    const { loadActiveServicePack } = await import('@/services/packLoader');
    const { createInitialCaseState, projectCaseState } = await import('@/domain/engine');
    const mod = loadActiveServicePack({ packMode: 'demo' });
    const st = createInitialCaseState(mod, 'en');
    const proj = projectCaseState(mod, st);
    proj.nextAction.textEn = '<img src=x onerror=alert(1)><script>evil()</script>';
    const html = buildEscapedPrintHtml(mod, proj, '2026-12-28T00:00:00Z');
    expect(html).not.toContain('<script>evil()');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
  });
});
