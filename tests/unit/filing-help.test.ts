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

  it('interprets positive vs negative document polarity accurately across English, Hindi, Hinglish, and unseen paraphrases', () => {
    const t = createInitialConversationThread();
    t.pendingClarification = {
      topic: 'name_mismatch_which_goal',
      mentionedDocs: ['pan_card', 'aadhaar_card'],
    };

    // Never interpret "My Aadhaar spelling is right" as a request to correct Aadhaar!
    for (const phrase of [
      'My Aadhaar spelling is right.',
      'Aadhaar carries my intended name',
      'आधार सही है',
      'Aadhaar sahi hai',
    ]) {
      const res = filingHelp(phrase, t, caps, false);
      expect(res?.control, phrase).toBe('confirmPanTarget');
      expect(res?.en).toMatch(/correct your PAN/i);
    }

    // Both records contrasted in one utterance ("My Aadhaar is right. Change PAN.", "मेरे पैन में नाम गलत है। आधार सही है। आप जमा कर दोगे?")
    for (const phrase of [
      'My Aadhaar is right. Change PAN.',
      'PAN is wrong. Do it with me.',
      'PAN has the wrong name.',
      'मेरे पैन में नाम गलत है। आधार सही है। आप जमा कर दोगे?',
      'PAN card has a typo, Aadhaar looks fine',
    ]) {
      const res = filingHelp(phrase, t, caps, false);
      expect(res?.activateGuide, phrase).toBe('pan');
    }

    // Uncertainty ("I don't know which name is correct.")
    const unsure = filingHelp("I don't know which name is correct.", t, caps, false);
    expect(unsure?.en).toMatch(/will not guess your legal name/i);
    expect(unsure?.activateGuide).toBeUndefined();
  });

  it('withdraws PAN draft and closes PAN guide on target reversal, goal exit, or read-only guidance lock', () => {
    const t = createInitialConversationThread();
    t.activeGuide = {
      guideKey: 'pan',
      stepIndex: 2,
      totalSteps: 6,
      closed: false,
      taskRevision: 3,
      updatedAtMs: 100,
    };
    t.activeGoal = {
      type: 'pack',
      id: 'in-pan-individual-correction',
      labelEn: 'PAN name correction',
      labelHi: 'पैन में नाम सुधार',
    };

    // Rule 114(4) school certificate check preserves active PAN guide
    const school = filingHelp('What if I only have my school certificate?', t, caps, false);
    expect(school?.info).toBe(true);
    expect(school?.en).toMatch(/Rule 114\(4\)/);
    expect(school?.citations?.map((c) => c.id)).toContain('PAN_DOB_DOCS');
    expect(school?.closeActiveGuide).toBeUndefined();

    // Frozen site & acknowledgement number checks preserve active guide without inviting duplicate submit
    const frozen = filingHelp('I already applied but the site froze.', t, caps, false);
    expect(frozen?.en).toMatch(/do not submit a duplicate request/i);
    const ack = filingHelp("I'm on a page asking about an acknowledgement number.", t, caps, false);
    expect(ack?.en).toMatch(/keep that number private/i);

    // Colloquial Hinglish reversal ("Ruko, maine ulta bola. PAN sahi hai.") pauses PAN until Aadhaar confirmed
    const hinglishFlip = filingHelp('Ruko, maine ulta bola. PAN sahi hai.', t, caps, false);
    expect(hinglishFlip?.control).toBe('confirmAadhaarTarget');
    expect(hinglishFlip?.closeActiveGuide).toBe(true);
    expect(hinglishFlip?.withdrawPreviousTarget).toBe('pan');

    // Full target switch ("Wait, PAN sahi hai. Aadhaar mein galti hai." / "My PAN is correct, Aadhaar is wrong")
    for (const flip of [
      'Wait, PAN sahi hai. Aadhaar mein galti hai.',
      'My PAN is correct, Aadhaar is wrong',
    ]) {
      const switched = filingHelp(flip, t, caps, false);
      expect(switched?.activateGuide, flip).toBe('aadhaar');
      expect(switched?.withdrawPreviousTarget, flip).toBe('pan');
    }

    // Leaving name correction for new PAN or PAN-Aadhaar linking closes the guide
    const newPan = filingHelp('I meant a new PAN', t, caps, false);
    expect(newPan?.closeActiveGuide).toBe(true);
    expect(newPan?.leaveCorrectionForProcedure).toBe('new_pan');

    const link = filingHelp('I need to link PAN with Aadhaar.', t, caps, false);
    expect(link?.closeActiveGuide).toBe(true);
    expect(link?.leaveCorrectionForProcedure).toBe('pan_aadhaar_link');

    // Read-only guidance lock ("Only explain this. Don't touch anything.")
    const lockRes = filingHelp("Only explain this. Don't touch anything.", t, caps, false);
    expect(lockRes?.setGuidanceOnlyLock).toBe(true);
  });
});
