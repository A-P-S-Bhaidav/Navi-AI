import { it, expect, describe } from 'vitest';
import { createInitialConversationThread } from '@/server/turnOrchestrator';
import { filingHelp } from '@/server/filingHelp';
import { resolveDeploymentCapabilities } from '@/server/policy';
import { getServerConfig } from '@/server/config';

const caps = resolveDeploymentCapabilities(getServerConfig({
  PROVIDER_MODE: 'fixture', STORE_MODE: 'memory', PACK_MODE: 'demo',
  SESSION_SECRET: 'local-only-test-config-with-enough-characters',
  DEPLOYMENT_POLICY: 'general', APP_ORIGIN: 'http://127.0.0.1:3000',
}));

describe('General product filing guidance', () => {
  it('checks typos without silently treating them as facts', () => {
    const t = createInitialConversationThread();
    t.pendingClarification = { topic: 'name_mismatch_which_docs' };
    expect(filingHelp('Aadhart and PANO', t, caps, false)?.control).toBe('verifyPair');
    expect(t.scopedFacts).toEqual({});
    expect(filingHelp('Aadhaar and PAN', t, caps, false)?.control).toBe('pickRecord');
  });

  it('keeps the current general task when describing capabilities', () => {
    const t = createInitialConversationThread();
    t.pendingClarification = { topic: 'passport_variant' };
    const a = filingHelp('what all can you do?', t, caps, false);
    expect(a?.en).toMatch(/You control the official site/);
    expect(t.pendingClarification.topic).toBe('passport_variant');
    expect(filingHelp('आप क्या कर सकते हैं?', t, caps, false)?.info).toBe(true);
  });

  it('avoids promising a draft or submission without an active application', () => {
    const t = createInitialConversationThread();
    for (const request of ['Can you file this?', 'Could you submit my required changes?', 'Submit my application for me']) {
      const help = filingHelp(request, t, caps, false);
      expect(help?.en).toMatch(/Which application/);
      expect(help?.en).not.toMatch(/draft is ready/i);
    }
  });

  it('leaves filing guidance out of the competition and simulation paths', () => {
    for (const policy of ['competition', 'simulation'] as const) {
      expect(filingHelp('Can you file this?', createInitialConversationThread(), { ...caps, policy }, true)).toBeNull();
    }
  });

  it('does not interpret document evidence as a correction request', () => {
    const t = createInitialConversationThread();
    t.pendingClarification = { topic: 'name_mismatch_which_docs' };
    expect(filingHelp('PAN and my school certificate. I need a passport.', t, caps, false)).toBeNull();
    expect(filingHelp('What is a PAN?', t, caps, false)).toBeNull();
  });

  it('does not open a name guide for another service or general language help', () => {
    const t = createInitialConversationThread();
    for (const text of ['Can you apply for a new PAN?', 'Help me update my Aadhaar address.',
      'Can you submit my passport form using PAN?', 'Help me correct my English.',
      'Can you complete a paragraph?', 'Can you help me link PAN and Aadhaar?']) {
      expect(filingHelp(text, t, caps, false), text).toBeNull();
    }
    t.pendingClarification = { topic: 'name_mismatch_which_goal', mentionedDocs: ['passport', 'school_certificate'] };
    expect(filingHelp('Can you submit it?', t, caps, true)?.control).toBeUndefined();
  });

  it('supports Hindi choice, a capability detour, and an immediate filing follow-up', () => {
    const t = createInitialConversationThread();
    const answer = { id: 'a', role: 'assistant' as const, revision: 1, createdAtMs: 1, textEn: '', textHi: '' };
    t.messages.push({ ...answer, helpControl: 'verifyPair' });
    expect(filingHelp('आप क्या कर सकते हैं?', t, caps, false)?.control).toBe('verifyPair');
    expect(filingHelp('हाँ', t, caps, false)?.control).toBe('pickRecord');
    t.messages.push({ ...answer, helpControl: 'pickRecord' });
    expect(filingHelp('पैन ठीक करें', t, caps, false)?.control).toBe('pan');
    expect(filingHelp('आधार ठीक करें', t, caps, false)?.control).toBe('aadhaar');
    t.messages.push({ ...answer, helpControl: 'aadhaar' });
    expect(filingHelp('Can you submit this?', t, caps, true)?.control).toBe('aadhaar');
    expect(filingHelp('Can you submit this?', t, { ...caps, allowPortalGuidance: false }, true)).toBeNull();
  });
});
