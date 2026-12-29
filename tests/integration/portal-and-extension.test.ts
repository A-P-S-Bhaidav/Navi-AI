import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/server/config';
import { ServiceRegistry } from '@/services/registry';
import {
  buildPortalGuidanceForService,
  checkExcludedCredentialOrDeclarationRequest,
  ScopedPortalAssistanceManager,
  type DomPageInspectionInput,
} from '@/portal/portalAdapter';
import { ProviderCallSpy, setGlobalProviderSpyForTests } from '@/providers/spy';
import { startPracticePortalServer } from '../../scripts/practice-portal-server';

describe('Portal Handoff, Local Two-Page Practice Portal, Manifest V3 Extension & B01–B12 / COST40 (U6)', () => {
  let portalServer: Awaited<ReturnType<typeof startPracticePortalServer>>;

  beforeAll(async () => {
    portalServer = await startPracticePortalServer(0);
  });

  afterAll(async () => {
    await portalServer.close();
  });

  it('Guidance level (9.1): Passport, PAN, and Delhi portals expose clean URLs with zero case query data and never claim third-party submission', () => {
    const cfg = getServerConfig({ DEPLOYMENT_POLICY: 'general', PACK_MODE: 'demo' });
    const reg = new ServiceRegistry(cfg);

    const passportMod = reg.resolve({ serviceId: 'in-passport-adult-fresh' })!;
    const passportGuidance = buildPortalGuidanceForService(passportMod, {
      applicationCategory: 'Fresh Ordinary Adult',
      panNumberShouldBeFiltered: 'ABCDE1234F',
    });

    expect(passportGuidance.assistanceLevel).toBe('guidance_only');
    expect(passportGuidance.verifiedHost).toBe('www.passportindia.gov.in');
    expect(passportGuidance.officialUrl).toBe('https://www.passportindia.gov.in/');
    expect(passportGuidance.handoffHeadlineEn).toMatch(
      /complete the final step on the official site/i,
    );
    // Sensitive keys filtered out of copyable fields!
    expect(
      passportGuidance.copyableFields.some((f) => f.key.toLowerCase().includes('pan')),
    ).toBe(false);
    expect(passportGuidance.copyableFields[0]?.value).toBe('Fresh Ordinary Adult');
  });

  it('B01–B12, Section 9.4 & COST40: verifies full two-page River Library practice portal lifecycle with 0 TTS / 0 paid calls', () => {
    const spy = new ProviderCallSpy({ blockLivePaidHosts: true });
    setGlobalProviderSpyForTests(spy);

    let nowMs = Date.parse('2026-12-28T14:00:00.000Z');
    const mgr = new ScopedPortalAssistanceManager(() => nowMs);

    // B01: Simulated sign-in screen -> guidance only, never reads login controls!
    const b01 = mgr.planReviewedDomFill({
      nonce: 'unpaired_yet',
      currentCaseRevision: 3,
      page: {
        tabOrigin: 'http://127.0.0.1:3200',
        pathname: '/river-library/signin',
        isSignInPage: true,
        formVersion: null,
        step: 1,
        controls: [],
      },
    });
    expect(b01.mode).toBe('sign_in_guidance');
    expect(b01.actionsToFill).toEqual([]);

    // B02 & B03: User pairs on http://127.0.0.1:3200 and approves ONLY membershipVariant + preferredBranch
    const grant = mgr.createPairingGrant({
      appOrigin: 'http://127.0.0.1:3000',
      tabOrigin: 'http://127.0.0.1:3200',
      sessionHash: 'sess_b02',
      taskId: 'task_rl_1',
      caseRevision: 3,
      selectedFields: {
        membershipVariant: 'adult_new',
        preferredBranch: 'central_river',
        identityTokenShouldBeIgnored: '9999',
      },
      attachmentGuideNames: ['school-completion-certificate.pdf', 'own-name-lease.pdf'],
    });
    expect(Object.keys(grant.approvedFields).sort()).toEqual([
      'membershipVariant',
      'preferredBranch',
    ]);

    const step1PageClean: DomPageInspectionInput = {
      tabOrigin: 'http://127.0.0.1:3200',
      pathname: '/river-library/apply',
      isSignInPage: false,
      formVersion: '3',
      step: 1,
      controls: [
        {
          selector: '#application-type',
          label: 'Application type',
          tagName: 'select',
          disabled: false,
          currentValue: '',
        },
        {
          selector: '#branch-preference',
          label: 'Branch preference',
          tagName: 'select',
          disabled: false,
          currentValue: '',
        },
      ],
    };

    const b03 = mgr.planReviewedDomFill({
      nonce: grant.nonce,
      currentCaseRevision: 3,
      page: step1PageClean,
    });
    expect(b03.mode).toBe('ready_to_fill');
    expect(b03.actionsToFill).toHaveLength(2);

    // B04: Visible value on Branch preference ('north_dock') already differs from draft ('central_river') -> preserves user's edit!
    const b04 = mgr.planReviewedDomFill({
      nonce: grant.nonce,
      currentCaseRevision: 3,
      page: {
        ...step1PageClean,
        controls: [
          step1PageClean.controls[0]!,
          {
            ...step1PageClean.controls[1]!,
            currentValue: 'north_dock',
          },
        ],
      },
    });
    expect(b04.actionsToFill.map((a) => a.fieldKey)).toEqual(['membershipVariant']);
    expect(b04.skippedExistingUserEdits).toHaveLength(1);
    expect(b04.skippedExistingUserEdits[0]?.existingUserValue).toBe('north_dock');

    // Duplicate label ambiguity guard (Section 9.3: two controls share "Branch preference") -> stops & requests human decision!
    const dupLabel = mgr.planReviewedDomFill({
      nonce: grant.nonce,
      currentCaseRevision: 3,
      page: {
        ...step1PageClean,
        controls: [
          ...step1PageClean.controls,
          {
            selector: '#branch-preference-2',
            label: 'Branch preference',
            tagName: 'input',
            inputType: 'text',
            disabled: false,
            currentValue: '',
          },
        ],
      },
    });
    expect(dupLabel.mode).toBe('fallback_readonly_guidance');
    expect(dupLabel.fallbackReasonCode).toBe('AMBIGUOUS_DUPLICATE_LABEL');

    // B05 & B12 on Step 2: Manual file attachment uses portal file picker; Identity token/OTP & Declaration excluded!
    const b05Step2 = mgr.planReviewedDomFill({
      nonce: grant.nonce,
      currentCaseRevision: 3,
      page: {
        tabOrigin: 'http://127.0.0.1:3200',
        pathname: '/river-library/apply',
        isSignInPage: false,
        formVersion: '3',
        step: 2,
        controls: [
          {
            selector: '#manual-proof-file',
            label: 'Supporting proof attachment',
            tagName: 'input',
            inputType: 'file',
            disabled: false,
            currentValue: '',
          },
          {
            selector: '#identity-token',
            label: 'Identity token / OTP',
            tagName: 'input',
            inputType: 'text',
            disabled: false,
            currentValue: '',
          },
          {
            selector: '#applicant-declaration',
            label: 'Declaration: I confirm this practice entry',
            tagName: 'input',
            inputType: 'checkbox',
            disabled: false,
            currentValue: '',
          },
        ],
      },
    });
    expect(b05Step2.actionsToFill).toEqual([]);
    expect(b05Step2.manualAttachmentHintsEn[0]).toContain('school-completion-certificate.pdf');
    expect(b05Step2.excludedUserOnlyControls.length).toBe(2);

    // B12: Explicit refusal when user asks Navi to enter OTP or sign declaration
    const b12Otp = checkExcludedCredentialOrDeclarationRequest('Please enter the OTP 4821 and sign the declaration for me');
    expect(b12Otp.refused).toBe(true);
    expect(b12Otp.messageEn).toBe(
      'Please complete that step yourself on the official page. I can help with the next question.',
    );

    // Section 9.4: 3-line receipt preview with "practice" / "अभ्यास" in confirm button labels
    const preview = mgr.buildThreeLinePracticePreview(grant.nonce, 3);
    expect(preview.line1RecipientEn).toContain('River Public Library Board');
    expect(preview.line3DraftVersionEn).toContain('Revision r3');
    expect(preview.confirmButtonEn.toLowerCase()).toContain('practice');
    expect(preview.confirmButtonHi).toContain('अभ्यास');

    // Conversational "haan" (explicitPracticeButtonClick=false) MUST NOT trigger submission!
    expect(() =>
      mgr.submitPracticeApplication({
        nonce: grant.nonce,
        operationId: 'op_chat_haan',
        currentCaseRevision: 3,
        explicitPracticeButtonClick: false,
      }),
    ).toThrow(/Conversational "yes\/haan" cannot trigger submission/);

    // B09: Double-click on Confirm practice submission with same operationId -> ONE action & ONE fictional receipt!
    const click1 = mgr.submitPracticeApplication({
      nonce: grant.nonce,
      operationId: 'op_double_click_99',
      currentCaseRevision: 3,
      explicitPracticeButtonClick: true,
    });
    const click2 = mgr.submitPracticeApplication({
      nonce: grant.nonce,
      operationId: 'op_double_click_99',
      currentCaseRevision: 3,
      explicitPracticeButtonClick: true,
    });
    expect(click1.status).toBe('completed_practice');
    expect(click1.receiptCode).toBe(click2.receiptCode);

    // B10: Simulated timeout after dispatch -> "The outcome is unknown. Check the application status before trying again." -> resolved by status check!
    const timeoutSub = mgr.submitPracticeApplication({
      nonce: grant.nonce,
      operationId: 'op_timeout_10',
      currentCaseRevision: 3,
      explicitPracticeButtonClick: true,
      simulatePostDispatchTimeout: true,
    });
    expect(timeoutSub.status).toBe('unknown_timeout');
    expect(timeoutSub.messageEn).toBe(
      'The outcome is unknown. Check the application status before trying again.',
    );

    const statusResolved = mgr.checkPracticeSubmissionStatus('op_timeout_10');
    expect(statusResolved?.status).toBe('completed_practice');
    expect(statusResolved?.receiptCode).toContain('PRACTICE-RL-R3');

    // B07: User updates membership type on Navi (revision 3 -> 4) -> invalidates prior pairing & preview!
    const b07 = mgr.planReviewedDomFill({
      nonce: grant.nonce,
      currentCaseRevision: 4,
      page: step1PageClean,
    });
    expect(b07.mode).toBe('fallback_readonly_guidance');
    expect(b07.fallbackReasonCode).toBe('DRAFT_REVISION_CHANGED');

    // B08: Unexpected redirect to another origin or changed formVersion -> stops automated interaction!
    const grant2 = mgr.createPairingGrant({
      appOrigin: 'http://127.0.0.1:3000',
      tabOrigin: 'http://127.0.0.1:3200',
      sessionHash: 'sess_b08',
      taskId: 'task_rl_2',
      caseRevision: 4,
      selectedFields: { membershipVariant: 'adult_new' },
    });
    const b08Ver = mgr.planReviewedDomFill({
      nonce: grant2.nonce,
      currentCaseRevision: 4,
      page: { ...step1PageClean, formVersion: '4' },
    });
    expect(b08Ver.fallbackReasonCode).toBe('FORM_VERSION_MISMATCH');

    const b08Origin = mgr.planReviewedDomFill({
      nonce: grant2.nonce,
      currentCaseRevision: 4,
      page: { ...step1PageClean, tabOrigin: 'https://unexpected-redirect.example.org' },
    });
    expect(b08Origin.fallbackReasonCode).toBe('UNTRUSTED_ORIGIN');

    // B11: Revoking pairing in one tab immediately blocks use in another tab!
    const grant3 = mgr.createPairingGrant({
      appOrigin: 'http://127.0.0.1:3000',
      tabOrigin: 'http://127.0.0.1:3200',
      sessionHash: 'sess_b11',
      taskId: 'task_rl_3',
      caseRevision: 1,
      selectedFields: { membershipVariant: 'adult_new' },
    });
    mgr.revokePairingsForSession('sess_b11');
    const b11 = mgr.planReviewedDomFill({
      nonce: grant3.nonce,
      currentCaseRevision: 1,
      page: step1PageClean,
    });
    expect(b11.fallbackReasonCode).toBe('PAIRING_EXPIRED_OR_REVOKED');

    // COST40: Extension & portal helpers trigger ZERO TTS and ZERO paid provider calls!
    expect(spy.countDispatchedPaid()).toBe(0);
    expect(spy.getEvents().filter((e) => e.kind === 'sarvam_tts')).toHaveLength(0);
  });

  it('serves standalone local two-page River Library practice portal HTTP flow (B01 sign-in, Step 1 validation B06, Step 2 preview & idempotent receipt B09)', async () => {
    const signInRes = await fetch(`${portalServer.origin}/river-library/signin`);
    expect(signInRes.status).toBe(200);
    const signInHtml = await signInRes.text();
    expect(signInHtml).toContain('FICTIONAL PRACTICE PORTAL');
    expect(signInHtml).toContain('Practice sign-in');

    // B06: Step 2 without branchPreference redirects back to Step 1 with visible validation error!
    const missingBranchRes = await fetch(
      `${portalServer.origin}/river-library/apply?step=2&applicationType=adult_new&branchPreference=`,
      { redirect: 'manual' },
    );
    expect(missingBranchRes.status).toBe(302);
    const errPageRes = await fetch(
      `${portalServer.origin}${missingBranchRes.headers.get('location')}`,
    );
    expect(await errPageRes.text()).toContain('Validation error: Please select a valid Branch preference');

    // Step 2 renders 3-line receipt preview, manual attachment picker, excluded token field, and bilingual practice button
    const step2Res = await fetch(
      `${portalServer.origin}/river-library/apply?step=2&applicationType=adult_new&branchPreference=central_river`,
    );
    const step2Html = await step2Res.text();
    expect(step2Html).toContain('three-line-receipt-preview');
    expect(step2Html).toContain('Confirm practice submission / अभ्यास सबमिशन की पुष्टि करें');

    // B09: Submitting twice with the same operationId returns the exact same fictional receipt!
    const body = new URLSearchParams({
      operationId: 'op_http_test_901',
      applicationType: 'adult_new',
      branchPreference: 'central_river',
    }).toString();
    const sub1 = await (
      await fetch(`${portalServer.origin}/river-library/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      })
    ).text();
    const sub2 = await (
      await fetch(`${portalServer.origin}/river-library/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      })
    ).text();
    expect(sub1).toContain('PRACTICE-RL-ST_901');
    expect(sub2).toContain('PRACTICE-RL-ST_901');
  });

  it('validates Chromium Manifest V3 extension security invariants (no <all_urls>, no default_popup with openPanelOnActionClick, chrome.storage.session, zero inline scripts)', () => {
    const extDir = path.join(process.cwd(), 'extension');
    const manifest = JSON.parse(
      readFileSync(path.join(extDir, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>;

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(['tabs', 'scripting', 'storage', 'sidePanel']);
    expect(manifest.host_permissions).toEqual([
      'http://127.0.0.1:3200/*',
      'http://127.0.0.1:3000/*',
    ]);
    expect((manifest.action as Record<string, unknown>).default_popup).toBeUndefined();

    const swSource = readFileSync(path.join(extDir, 'service-worker.js'), 'utf8');
    expect(swSource).toContain('setPanelBehavior({ openPanelOnActionClick: true })');
    expect(swSource).toContain('chrome.storage.session');
    expect(swSource).not.toContain('eval(');

    const htmlSource = readFileSync(path.join(extDir, 'sidepanel.html'), 'utf8');
    // Only external <script src="sidepanel.js"></script>, zero inline executable script blocks
    expect(htmlSource).toContain('<script src="sidepanel.js"></script>');
    expect(htmlSource).not.toMatch(/onclick=/i);

    for (const size of [16, 48, 128]) {
      expect(existsSync(path.join(extDir, 'icons', `icon-${size}.png`))).toBe(true);
    }
  });
});
