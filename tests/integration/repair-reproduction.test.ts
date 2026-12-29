import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { screenAndRedactTranscript } from '@/domain/redaction';
import { resolveDeploymentCapabilities } from '@/server/policy';
import { getServerConfig } from '@/server/config';
import { validateAndIndexPack, loadBundledPackFile } from '@/services/packLoader';
import { POST as createSession } from '@/app/api/v1/session/route';
import { POST as postTurn } from '@/app/api/v1/turn/route';
import { POST as postDocuments } from '@/app/api/v1/documents/route';
import { MemorySessionStore, resetSessionStoreForTests } from '@/server/store';
import { createSyntheticPdf } from '@/documents/syntheticFixtures';

const ORIGIN = 'http://127.0.0.1:3000';

function extractCookie(res: Response, name = 'navi_session'): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const m = raw.match(new RegExp(`${name}=([^;]+)`));
  return m?.[1] ?? '';
}

describe('NAVI-REPAIR Revision 3 — Baseline Bug Reproductions & Regression Locks', () => {
  beforeEach(() => {
    process.env.DEPLOYMENT_POLICY = 'general';
    process.env.PACK_MODE = 'demo';
    process.env.PROVIDER_MODE = 'fixture';
    process.env.STORE_MODE = 'memory';
    process.env.APP_ORIGIN = ORIGIN;
    process.env.SESSION_SECRET = 'repair-repro-secret-minimum-32-characters-long';
    process.env.ENABLE_PERSONAL_UPLOADS = 'false';
    process.env.ENABLE_PORTAL_EXTENSION = 'true';
    resetSessionStoreForTests(new MemorySessionStore(getServerConfig()));
  });

  it('Repro 1 (R02/R03): preserves harmless name-mismatch descriptions across EN/HI/Hinglish while redacting actual disclosures', () => {
    const harmless = [
      'My name is different on two papers.',
      'My name is missing from my card.',
      'My name is spelled wrong.',
      'MY NAME IS NOT THE SAME ON BOTH DOCUMENTS.',
      'My name is not printed on my father’s bill.',
      'मेरा नाम अलग है।',
      'मेरे दो कागज़ों में नाम अलग-अलग है।',
      'mera naam alag hai dono documents pe',
      'I have lived here for 8 years, not 3.',
    ];

    for (const phrase of harmless) {
      const res = screenAndRedactTranscript(phrase);
      expect(res.sanitizedText, `Corrupted harmless phrase: ${phrase}`).toBe(phrase);
      expect(res.piiDetected, `False-positive PII on: ${phrase}`).toBe(false);
    }

    // Actual disclosures must still be masked while keeping surrounding issue intact
    const discEn = screenAndRedactTranscript('My name is Tara Example, but my PAN spelling is wrong.');
    expect(discEn.piiDetected).toBe(true);
    expect(discEn.sanitizedText).not.toContain('Tara Example');
    expect(discEn.sanitizedText).toContain('PAN spelling is wrong');

    const discLower = screenAndRedactTranscript('my name is tara example');
    expect(discLower.piiDetected).toBe(true);
    expect(discLower.sanitizedText.toLowerCase()).not.toContain('tara example');

    const discHi = screenAndRedactTranscript('मेरा नाम सीमा उदाहरण है, लेकिन नाम गलत छपा है।');
    expect(discHi.piiDetected).toBe(true);
    expect(discHi.sanitizedText).not.toContain('सीमा उदाहरण');
    expect(discHi.sanitizedText).toContain('लेकिन नाम गलत छपा है');
  });

  it('Repro 2 (R01/Section 6): general mode does not leak practice simulator or synthetic River Library when ENABLE_PORTAL_EXTENSION=true', () => {
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'general',
      PACK_MODE: 'demo',
      ENABLE_PORTAL_EXTENSION: 'true',
    });
    const caps = resolveDeploymentCapabilities(cfg);
    expect(caps.policy).toBe('general');
    expect(caps.allowPracticePortalSimulator).toBe(false);
    expect(caps.allowSyntheticFictionalPacks).toBe(false);
  });

  it('Repro 3 (R14): general mode answers "What is 17% of 850?" with 144.5 and creates zero Delhi pension facts', async () => {
    const sRes = await createSession(
      new NextRequest(`${ORIGIN}/api/v1/session`, {
        method: 'POST',
        headers: { origin: ORIGIN, host: '127.0.0.1:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ consent: true, locale: 'en' }),
      }),
    );
    const cookie = extractCookie(sRes);
    const sData = (await sRes.json()) as { csrfToken: string; revision: number };

    const tRes = await postTurn(
      new NextRequest(`${ORIGIN}/api/v1/turn`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          host: '127.0.0.1:3000',
          cookie: `navi_session=${cookie}`,
          'x-csrf-token': sData.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          requestId: 'req_math_17pct',
          baseRevision: sData.revision,
          text: 'What is 17% of 850?',
        }),
      }),
    );
    expect(tRes.status).toBe(200);
    const body = (await tRes.json()) as {
      projection: { headlineEn: string; subtextEn: string; hasFacts: boolean; packId: string };
    };
    const combined = `${body.projection.headlineEn} ${body.projection.subtextEn}`;
    expect(combined).toContain('144.5');
    expect(combined.toLowerCase()).not.toContain('widow pension');
    expect(body.projection.hasFacts).toBe(false);
  });

  it('Repro 4 (R18): blocks direct multipart server uploads to /api/v1/documents when ENABLE_PERSONAL_UPLOADS=false', async () => {
    const sRes = await createSession(
      new NextRequest(`${ORIGIN}/api/v1/session`, {
        method: 'POST',
        headers: { origin: ORIGIN, host: '127.0.0.1:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ consent: true, locale: 'en' }),
      }),
    );
    const cookie = extractCookie(sRes);
    const sData = (await sRes.json()) as { csrfToken: string };

    const pdfBytes = await createSyntheticPdf([
      { kind: 'digital', lines: ['ELECTRICITY BILL', 'ISSUE DATE: 2026-11-10'] },
    ]);
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), 'bill.pdf');

    const docRes = await postDocuments(
      new NextRequest(`${ORIGIN}/api/v1/documents`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          host: '127.0.0.1:3000',
          cookie: `navi_session=${cookie}`,
          'x-csrf-token': sData.csrfToken,
        },
        body: fd,
      }),
    );
    expect(docRes.status).toBe(403);
  });

  it('Repro 5 (Section 8): reviewed service packs do not use repeated-digit placeholder snapshotSHA256 hashes', () => {
    const passport = loadBundledPackFile('in-passport-adult-fresh.json', ['reviewed']);
    const pan = loadBundledPackFile('in-pan-individual-correction.json', ['reviewed']);

    for (const mod of [passport, pan]) {
      for (const doc of mod.pack.documents) {
        expect(
          /^([0-9a-f])\1{15,}$/i.test(doc.snapshotSHA256),
          `Placeholder hash in ${mod.pack.id}:${doc.id} -> ${doc.snapshotSHA256}`,
        ).toBe(false);
      }
    }

    // And pack validator itself must reject placeholder hashes on reviewed packs
    const fakePack = structuredClone(passport.pack);
    fakePack.documents[0]!.snapshotSHA256 = '1'.repeat(64);
    expect(() =>
      validateAndIndexPack(fakePack, JSON.stringify(fakePack), ['reviewed']),
    ).toThrow();
  });
});
