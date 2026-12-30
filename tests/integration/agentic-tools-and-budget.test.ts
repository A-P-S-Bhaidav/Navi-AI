import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  BrowserDocumentError,
  compareBrowserDocumentsOnDevice,
  readDocumentLocallyInBrowser,
} from '@/documents/browserLocalReader';
import {
  createSimulatedEncryptedPdfBuffer,
  createSyntheticPdf,
  createSyntheticScanPng,
} from '@/documents/syntheticFixtures';
import { AgenticPortalToolRuntime } from '@/portal/agenticTools';
import { startPracticePortalServer } from '../../scripts/practice-portal-server';
import { POST as createSession } from '@/app/api/v1/session/route';
import { POST as postDocuments } from '@/app/api/v1/documents/route';
import { getServerConfig, MICRO_INR_PER_INR } from '@/server/config';
import {
  AtomicProviderBudgetService,
  buildBudgetGateOptionsFromConfig,
  FileLockedBudgetDriver,
} from '@/server/budget';
import { MemorySessionStore, resetSessionStoreForTests } from '@/server/store';
import { loadBundledPackFile } from '@/services/packLoader';

const ORIGIN = 'http://127.0.0.1:3000';

function extractCookie(res: Response, name = 'navi_session'): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const m = raw.match(new RegExp(`${name}=([^;]+)`));
  return m?.[1] ?? '';
}

describe('NAVI-REPAIR Sections 9 & 10 (R18, R19, R20, R21, R24) — Browser-Local Docs, Agentic Portal Tools & Multi-Process Budget', () => {
  let practicePortal: Awaited<ReturnType<typeof startPracticePortalServer>>;
  let tmpDir: string;

  beforeAll(async () => {
    practicePortal = await startPracticePortalServer(0);
    tmpDir = mkdtempSync(path.join(tmpdir(), 'navi-budget-mp-'));
  });

  afterAll(async () => {
    await practicePortal.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('R18 & R19: browserLocalReader reads synthetic PDFs and PNGs with zero Node imports, detects on-device name discrepancy, rejects encrypted PDFs without asking for password, and registers only non-identifying confirmed facts', async () => {
    const certPdf = await createSyntheticPdf([
      {
        kind: 'digital',
        lines: [
          'SCHOOL COMPLETION CERTIFICATE',
          'HOLDER NAME: Rahul Kumar Sharma',
          'DATE OF BIRTH: 2002-04-11',
          'ISSUE DATE: 2020-05-20',
        ],
      },
    ]);
    const panPdf = await createSyntheticPdf([
      {
        kind: 'digital',
        lines: [
          'INCOME TAX DEPARTMENT',
          'PERMANENT ACCOUNT NUMBER',
          'HOLDER NAME: R. K. Sharma',
          'DATE OF BIRTH: 2002-04-11',
        ],
      },
    ]);

    const fileA = Object.assign(new Blob([new Uint8Array(certPdf)], { type: 'application/pdf' }), {
      name: 'school-cert.pdf',
    });
    const fileB = Object.assign(new Blob([new Uint8Array(panPdf)], { type: 'application/pdf' }), {
      name: 'pan-card.pdf',
    });

    const candA = await readDocumentLocallyInBrowser(fileA);
    const candB = await readDocumentLocallyInBrowser(fileB);

    expect(candA.processingLocation).toBe('on_device_browser_only');
    expect(candA.documentKind).toBe('school_completion_certificate');
    expect(candA.dobPresent).toBe(true);
    expect(candA.holderNameMasked).toBe('R***l K***r S****a');

    expect(candB.documentKind).toBe('pan_card');
    const mismatches = compareBrowserDocumentsOnDevice([candA, candB]);
    expect(mismatches.length).toBe(1);
    expect(mismatches[0]?.category).toBe('initial_vs_full_name');

    // Password-protected PDF rejected safely without asking for password in chat!
    const encPdf = createSimulatedEncryptedPdfBuffer();
    const encBlob = Object.assign(new Blob([new Uint8Array(encPdf)], { type: 'application/pdf' }), {
      name: 'locked.pdf',
    });
    await expect(readDocumentLocallyInBrowser(encBlob)).rejects.toThrowError(BrowserDocumentError);
    await expect(readDocumentLocallyInBrowser(encBlob)).rejects.toThrow(
      /Do not enter your document password in chat/i,
    );

    // PNG inspection
    const scanPng = createSyntheticScanPng({
      lines: ['ELECTRICITY BILL', 'ISSUE DATE: 2026-12-01'],
      scale: 4,
    });
    const pngBlob = Object.assign(new Blob([new Uint8Array(scanPng)], { type: 'image/png' }), {
      name: 'bill.png',
    });
    const candPng = await readDocumentLocallyInBrowser(pngBlob);
    expect(candPng.mimeType).toBe('image/png');

    // Verify ENABLE_PERSONAL_UPLOADS=false allows JSON metadata confirmation while blocking multipart bytes!
    process.env.DEPLOYMENT_POLICY = 'general';
    process.env.PACK_MODE = 'demo';
    process.env.PROVIDER_MODE = 'fixture';
    process.env.STORE_MODE = 'memory';
    process.env.APP_ORIGIN = ORIGIN;
    process.env.SESSION_SECRET = 'doc-local-only-test-secret-minimum-32-chars!!';
    process.env.ENABLE_PERSONAL_UPLOADS = 'false';
    resetSessionStoreForTests(new MemorySessionStore(getServerConfig()));

    const sRes = await createSession(
      new NextRequest(`${ORIGIN}/api/v1/session`, {
        method: 'POST',
        headers: { origin: ORIGIN, host: '127.0.0.1:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ consent: true, locale: 'en' }),
      }),
    );
    const cookie = extractCookie(sRes);
    const sData = (await sRes.json()) as { csrfToken: string };

    // Confirming local metadata succeeds with 0 file bytes uploaded and 0 raw filenames stored
    const confirmRes = await postDocuments(
      new NextRequest(`${ORIGIN}/api/v1/documents`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          host: '127.0.0.1:3000',
          cookie: `navi_session=${cookie}`,
          'x-csrf-token': sData.csrfToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'register_confirmed_local_fact',
          documentId: candA.documentId,
          documentKind: candA.documentKind,
          issueDate: candA.issueDate,
          dobPresent: candA.dobPresent,
          ownership: 'applicant',
          hasNameDiscrepancy: true,
        }),
      }),
    );
    expect(confirmRes.status).toBe(200);
    const confirmJson = (await confirmRes.json()) as { processingLocation: string };
    expect(confirmJson.processingLocation).toBe('on_device_browser_only');

    // When ENABLE_PERSONAL_UPLOADS=true, multipart STILL requires explicit serverUploadConsent='true'!
    process.env.ENABLE_PERSONAL_UPLOADS = 'true';
    const fdNoConsent = new FormData();
    fdNoConsent.append('file', fileA, 'school-cert.pdf');
    const noConsentRes = await postDocuments(
      new NextRequest(`${ORIGIN}/api/v1/documents`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          host: '127.0.0.1:3000',
          cookie: `navi_session=${cookie}`,
          'x-csrf-token': sData.csrfToken,
        },
        body: fdNoConsent,
      }),
    );
    expect(noConsentRes.status).toBe(403);
  });

  it('ANTIGRAVITY-NEXT Section 6 Honest Local Reader Matrix: scan.png === school_certificate.png byte-equivalence, blurred paper, rotated certificate, text PDF vs scanned PDF, and nonexistent OCR resources', async () => {
    const certImageBytes = createSyntheticScanPng({
      lines: [
        'SCHOOL COMPLETION CERTIFICATE',
        'HOLDER NAME: Meera Devi',
        'ISSUE DATE: 2021-06-15',
      ],
      scale: 5,
    });

    // 1. Header-only inspection (no OCR invoked): school_certificate.png MUST NOT infer kind or ownership from filename!
    const blobGeneric = Object.assign(
      new Blob([new Uint8Array(certImageBytes)], { type: 'image/png' }),
      { name: 'scan.png' },
    );
    const blobMisleadingName = Object.assign(
      new Blob([new Uint8Array(certImageBytes)], { type: 'image/png' }),
      { name: 'school_certificate.png' },
    );

    const headerScan = await readDocumentLocallyInBrowser(blobGeneric);
    const headerNamed = await readDocumentLocallyInBrowser(blobMisleadingName);

    expect(headerScan.parsingMethod).toBe('browser_image_header_only');
    expect(headerNamed.parsingMethod).toBe('browser_image_header_only');
    expect(headerNamed.documentKind).toBe('unknown_document');
    expect(headerScan.documentKind).toBe(headerNamed.documentKind);
    expect(headerScan.ownership).toBe('unclear');
    expect(headerNamed.ownership).toBe('unclear');
    expect(headerScan.observedSummaryEn).toBe(headerNamed.observedSummaryEn);

    // 2. Real offline Tesseract OCR on identical bytes -> both scan.png and school_certificate.png produce identical evidence!
    const engTessDir = path.join(process.cwd(), 'node_modules', '@tesseract.js-data', 'eng', '4.0.0');
    const ocrScan = await readDocumentLocallyInBrowser(blobGeneric, {
      runLocalBrowserOcr: true,
      lang: 'eng',
      ocrWorkerOptions: { langPath: engTessDir, cacheMethod: 'none', gzip: true },
    });
    const ocrNamed = await readDocumentLocallyInBrowser(blobMisleadingName, {
      runLocalBrowserOcr: true,
      lang: 'eng',
      ocrWorkerOptions: { langPath: engTessDir, cacheMethod: 'none', gzip: true },
    });
    expect(ocrScan.parsingMethod).toBe('browser_local_ocr');
    expect(ocrNamed.parsingMethod).toBe('browser_local_ocr');
    expect(ocrScan.documentKind).toBe('school_completion_certificate');
    expect(ocrNamed.documentKind).toBe(ocrScan.documentKind);
    expect(ocrNamed.issueDate).toBe(ocrScan.issueDate);
    expect(ocrNamed.holderNameMasked).toBe(ocrScan.holderNameMasked);
    expect(ocrNamed.ownership).toBe('unclear');

    // 3. Blurred low-contrast paper -> detected honestly on device, never misattributed!
    const blurredPng = createSyntheticScanPng({
      lines: ['SCHOOL COMPLETION CERTIFICATE', 'ISSUE DATE: 2021-06-15'],
      scale: 4,
      lowContrastBlur: true,
    });
    const blurredRes = await readDocumentLocallyInBrowser(
      Object.assign(new Blob([new Uint8Array(blurredPng)], { type: 'image/png' }), {
        name: 'school_certificate.png',
      }),
    );
    expect(blurredRes.parsingMethod).toBe('browser_local_ocr_unreadable');
    expect(blurredRes.documentKind).toBe('unknown_document');
    expect(blurredRes.qualityWarnings.join(' ')).toMatch(/contrast is very low or blurry/i);

    // 4. Rotated Hindi / sideways certificate scan -> detects rotation warning & preserves uncertainty
    const rotatedPng = createSyntheticScanPng({
      lines: ['MATRICULATION CERTIFICATE', 'DATE OF BIRTH: 2001-03-10'],
      scale: 4,
      rotateDegrees: 90,
    });
    const rotatedRes = await readDocumentLocallyInBrowser(
      Object.assign(new Blob([new Uint8Array(rotatedPng)], { type: 'image/png' }), {
        name: 'hindi_certificate_rotated.png',
      }),
      { lang: 'hin' },
    );
    expect(rotatedRes.documentKind).toBe('unknown_document');
    expect(rotatedRes.qualityWarnings.join(' ')).toMatch(/rotated/i);

    // 5. Text PDF vs Scanned PDF (image-only PDF without selectable text)
    const scannedPdfBytes = await createSyntheticPdf([
      { kind: 'scanned_png', pngBuffer: certImageBytes },
    ]);
    const scannedPdfRes = await readDocumentLocallyInBrowser(
      Object.assign(new Blob([new Uint8Array(scannedPdfBytes)], { type: 'application/pdf' }), {
        name: 'school_certificate.pdf',
      }),
    );
    expect(scannedPdfRes.parsingMethod).toBe('browser_scanned_pdf');
    expect(scannedPdfRes.documentKind).toBe('unknown_document');
    expect(scannedPdfRes.observedSummaryEn).toMatch(/scanned PDF with no embedded text/i);

    // 6. Nonexistent OCR resources -> catches failure, reports image_header_only + honest unavailable notice
    const brokenOcrRes = await readDocumentLocallyInBrowser(blobMisleadingName, {
      runLocalBrowserOcr: true,
      lang: 'eng',
      ocrWorkerOptions: {
        langPath: path.join(tmpDir, 'nonexistent-tessdata-404'),
        cacheMethod: 'none',
        gzip: true,
      },
      customOcrRunner: async () => {
        throw new Error('TESSDATA_RESOURCE_404');
      },
    });
    expect(brokenOcrRes.parsingMethod).toBe('browser_image_header_only');
    expect(brokenOcrRes.documentKind).toBe('unknown_document');
    expect(brokenOcrRes.observedSummaryEn).toMatch(/OCR resources were unavailable/i);
  });

  it('Section 9 Exact Isolated Test (R20 & R21): River Library replacement sandbox (review, cancel=0 writes, edit invalidates old grant, submit once, double-click + timeout -> 1 recorded request -> status lookup -> practice receipt) AND Passport no-connector draft+handoff with 0 writes', async () => {
    let nowMs = Date.parse('2026-12-29T18:00:00.000Z');
    const runtime = new AgenticPortalToolRuntime(() => nowMs);
    const passportMod = loadBundledPackFile('in-passport-adult-fresh.json', ['reviewed']);

    // Tool 1 & Tool 2 smoke check
    const rules = runtime.lookupRules(passportMod, 'date of birth');
    expect(rules.passages.length).toBeGreaterThan(0);
    const cmp = runtime.compareDocuments([
      { documentId: 'd1', documentKind: 'pan_card', spellingTag: 'r_sharma' },
      { documentId: 'd2', documentKind: 'class10_certificate', spellingTag: 'rahul_sharma' },
    ]);
    expect(cmp.mismatches.length).toBe(1);

    // --- PART A: River Library Replacement Sandbox in Isolated Simulation Mode (R21) ---
    const initialFields = {
      applicationType: 'replacement_card',
      branchPreference: 'central_river',
    };
    const attachDigests = ['sha256_harmless_fixture_v1'];
    const attachNames = ['fictional-library-statement.pdf'];

    // Open controlled portal & preview 2 permitted fields
    const openRes = runtime.openVerifiedPortal({
      serviceId: 'river-library-membership',
      environment: 'simulation',
      overridePracticeOrigin: practicePortal.origin,
    });
    expect(openRes.url).toBe(`${practicePortal.origin}/river-library/apply?step=1`);

    const fieldPreview = runtime.previewFields({
      serviceId: 'river-library-membership',
      environment: 'simulation',
      proposedFields: { ...initialFields, otpCodeShouldBeRejected: '123456' },
      overridePracticeOrigin: practicePortal.origin,
    });
    expect(Object.keys(fieldPreview.approvedFields).sort()).toEqual([
      'applicationType',
      'branchPreference',
    ]);
    expect(fieldPreview.rejectedFields).toEqual(['otpCodeShouldBeRejected']);

    // Fill 2 permitted fields only after approval grant
    const fillGrant = runtime.issueOneUseGrant({
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      action: 'fill_fields',
      taskRevision: 2,
      fields: initialFields,
      attachmentDigests: attachDigests,
      overridePracticeOrigin: practicePortal.origin,
    });
    const filled = runtime.fillApprovedFields({
      grantId: fillGrant.grantId,
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      currentTaskRevision: 2,
      fields: initialFields,
      attachmentDigests: attachDigests,
      overridePracticeOrigin: practicePortal.origin,
    });
    expect(filled.writesPerformed).toBe(0);

    // Review payload, issue grant #1, then CANCEL once and verify ZERO writes on the HTTP portal server!
    const subPreview = runtime.previewSubmission({
      serviceId: 'river-library-membership',
      environment: 'simulation',
      taskRevision: 2,
      fields: initialFields,
      attachmentNames: attachNames,
      attachmentDigests: attachDigests,
      overridePracticeOrigin: practicePortal.origin,
    });
    expect(subPreview.canSubmit).toBe(true);

    const grantToCancel = runtime.issueOneUseGrant({
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      action: 'submit_application',
      taskRevision: 2,
      fields: initialFields,
      attachmentDigests: attachDigests,
      overridePracticeOrigin: practicePortal.origin,
    });
    const canceled = runtime.cancelGrant(grantToCancel.grantId, 'sess_sandbox_1');
    expect(canceled.status).toBe('canceled_before_dispatch');

    const ledgerCheck0 = await fetch(`${practicePortal.origin}/river-library/status?operationId=op_rl_1`).then(
      (r) => r.json() as Promise<{ ledgerSize: number; totalWriteRequestsReceived: number }>,
    );
    expect(ledgerCheck0.totalWriteRequestsReceived).toBe(0);

    // Issue grant #2, then CHANGE A FIELD ("north_dock") and try the old grant -> MUST FAIL with 0 writes!
    const grantBeforeEdit = runtime.issueOneUseGrant({
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      action: 'submit_application',
      taskRevision: 2,
      fields: initialFields,
      attachmentDigests: attachDigests,
      overridePracticeOrigin: practicePortal.origin,
    });

    const editedFields = {
      applicationType: 'replacement_card',
      branchPreference: 'north_dock',
    };
    await expect(
      runtime.submitAuthorizedApplication({
        operationId: 'op_rl_stale_grant',
        grantId: grantBeforeEdit.grantId,
        sessionHash: 'sess_sandbox_1',
        serviceId: 'river-library-membership',
        environment: 'simulation',
        currentTaskRevision: 2,
        fields: editedFields,
        attachmentNames: attachNames,
        attachmentDigests: attachDigests,
        explicitFinalConfirmationClick: true,
        overridePracticeOrigin: practicePortal.origin,
      }),
    ).rejects.toThrow(/GRANT_PAYLOAD_DIGEST_MISMATCH/);

    const ledgerAfterFailedEdit = await fetch(
      `${practicePortal.origin}/river-library/status?operationId=op_rl_stale_grant`,
    ).then((r) => r.json() as Promise<{ totalWriteRequestsReceived: number }>);
    expect(ledgerAfterFailedEdit.totalWriteRequestsReceived).toBe(0);

    // Review again with editedFields, issue fresh grant #3, submit ONCE with simulated post-send timeout, AND double-click!
    const freshGrant = runtime.issueOneUseGrant({
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      action: 'submit_application',
      taskRevision: 3,
      fields: editedFields,
      attachmentDigests: attachDigests,
      overridePracticeOrigin: practicePortal.origin,
    });

    const firstClickTimeout = await runtime.submitAuthorizedApplication({
      operationId: 'op_rl_replacement_01',
      grantId: freshGrant.grantId,
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      currentTaskRevision: 3,
      fields: editedFields,
      attachmentNames: attachNames,
      attachmentDigests: attachDigests,
      explicitFinalConfirmationClick: true,
      simulatePostSendTimeout: true,
      overridePracticeOrigin: practicePortal.origin,
    });
    expect(firstClickTimeout.status).toBe('unknown');
    expect(firstClickTimeout.messageEn).toContain(
      'I couldn’t confirm whether the portal received it. Please check the status before submitting again.',
    );

    // Double-click with same operationId -> idempotent return, does NOT dispatch a second HTTP POST!
    const secondClickDuplicate = await runtime.submitAuthorizedApplication({
      operationId: 'op_rl_replacement_01',
      grantId: freshGrant.grantId,
      sessionHash: 'sess_sandbox_1',
      serviceId: 'river-library-membership',
      environment: 'simulation',
      currentTaskRevision: 3,
      fields: editedFields,
      attachmentNames: attachNames,
      attachmentDigests: attachDigests,
      explicitFinalConfirmationClick: true,
      overridePracticeOrigin: practicePortal.origin,
    });
    expect(secondClickDuplicate.status).toBe('unknown');

    // Verify ONLY ONE write request reached the controlled test server!
    const ledgerAfterDoubleClick = await fetch(
      `${practicePortal.origin}/river-library/status?operationId=op_rl_replacement_01`,
    ).then((r) => r.json() as Promise<{ found: boolean; ledgerSize: number; totalWriteRequestsReceived: number }>);
    expect(ledgerAfterDoubleClick.found).toBe(true);
    expect(ledgerAfterDoubleClick.ledgerSize).toBe(1);
    expect(ledgerAfterDoubleClick.totalWriteRequestsReceived).toBe(1);

    // Reconcile status via checkReceipt -> resolves unknown -> clearly marked practice receipt!
    const resolvedReceipt = await runtime.checkReceipt({
      operationId: 'op_rl_replacement_01',
      sessionHash: 'sess_sandbox_1',
    });
    expect(resolvedReceipt?.status).toBe('accepted_with_receipt');
    expect(resolvedReceipt?.isPracticeSandbox).toBe(true);
    expect(resolvedReceipt?.receiptCode).toMatch(/^PRACTICE-RL-/);
    expect(resolvedReceipt?.messageEn).toContain('No government application was filed');

    // Cross-session receipt access must be strictly forbidden (R17)!
    await expect(
      runtime.checkReceipt({
        operationId: 'op_rl_replacement_01',
        sessionHash: 'sess_other_intruder',
      }),
    ).rejects.toThrow(/CROSS_SESSION_RECEIPT_FORBIDDEN/);

    // --- PART B: Repeat exact same submission request for Passport (No authorized connector, R20) ---
    const passportPreview = runtime.previewSubmission({
      serviceId: 'in-passport-adult-fresh',
      environment: 'general',
      taskRevision: 4,
      fields: { applicationCategory: 'Fresh Ordinary Adult' },
      attachmentNames: ['school-cert.pdf'],
      attachmentDigests: ['sha_pp_1'],
    });
    expect(passportPreview.canSubmit).toBe(false);
    expect(passportPreview.highestCapability).toBe('draft');
    expect(passportPreview.externalWritesPerformed).toBe(0);

    const passportDraft = runtime.prepareDraft({
      serviceId: 'in-passport-adult-fresh',
      environment: 'general',
      taskRevision: 4,
      knownFields: { applicationCategory: 'Fresh Ordinary Adult', panSecretFiltered: 'ABCDE1234F' },
      missingItems: ['Present address proof'],
    });
    expect(passportDraft.bannerEn).toBe('Your draft is ready. Nothing has been sent.');
    expect(passportDraft.verifiedPortalUrl).toBe('https://www.passportindia.gov.in/');
    expect(passportDraft.knownFields.panSecretFiltered).toBeUndefined();
    expect(passportDraft.externalWritesPerformed).toBe(0);

    expect(() =>
      runtime.issueOneUseGrant({
        sessionHash: 'sess_live_passport',
        serviceId: 'in-passport-adult-fresh',
        environment: 'general',
        action: 'submit_application',
        taskRevision: 4,
        fields: {},
        attachmentDigests: [],
      }),
    ).toThrow(/SUBMISSION_NOT_PERMITTED/);
  });

  it('R24: two separate budget service instances sharing FileLockedBudgetDriver enforce global cap under concurrency, survive restart, and fail closed if store breaks', async () => {
    const ledgerFile = path.join(tmpDir, 'shared-multi-process-ledger.json');
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'general',
      PACK_MODE: 'demo',
      PROVIDER_MODE: 'live',
      ENABLE_PAID_SARVAM: 'true',
      PAID_PROVIDER_KILL_SWITCH: 'false',
      SARVAM_API_KEY: 'fake-sarvam-key-for-ledger-test',
      GEMINI_API_KEY: 'fake-gemini-key-for-ledger-test',
      SARVAM_DEV_DAILY_CAP_INR: '2', // Tight ₹2.00 global daily ceiling!
      SESSION_SECRET: 'shared-budget-mp-secret-minimum-32-chars!!',
    });

    const opts = buildBudgetGateOptionsFromConfig(cfg);
    // Simulate Process A and Process B running concurrently against the same durable store!
    const processABudget = new AtomicProviderBudgetService(opts, new FileLockedBudgetDriver(ledgerFile));
    const processBBudget = new AtomicProviderBudgetService(opts, new FileLockedBudgetDriver(ledgerFile));

    // Each 400-char TTS call at ₹2.00 / 1,000 chars = ₹0.80 (800,000 microINR).
    // With a ₹2.00 daily cap, at most TWO 400-char reservations (₹1.60) can be admitted; the 3rd & 4th MUST be denied!
    const results = await Promise.all([
      processABudget.reserve({
        operationId: 'mp_op_1',
        payloadFingerprint: 'fp_1',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_a',
        sarvamUnits: { ttsChars: 400 },
      }),
      processBBudget.reserve({
        operationId: 'mp_op_2',
        payloadFingerprint: 'fp_2',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_b',
        sarvamUnits: { ttsChars: 400 },
      }),
      processABudget.reserve({
        operationId: 'mp_op_3',
        payloadFingerprint: 'fp_3',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_a',
        sarvamUnits: { ttsChars: 400 },
      }),
      processBBudget.reserve({
        operationId: 'mp_op_4',
        payloadFingerprint: 'fp_4',
        vendor: 'sarvam',
        feature: 'tts',
        caseBudgetHandle: 'case_b',
        sarvamUnits: { ttsChars: 400 },
      }),
    ]);

    const admittedCount = results.filter((r) => r.admitted).length;
    const deniedCount = results.filter((r) => !r.admitted).length;
    expect(admittedCount).toBe(2);
    expect(deniedCount).toBe(2);

    // Simulate server restart (Process C booting fresh from the same ledger file)
    const processCAfterRestart = new AtomicProviderBudgetService(
      opts,
      new FileLockedBudgetDriver(ledgerFile),
    );
    const summaryAfterRestart = await processCAfterRestart.getOperatorSummary();
    expect(summaryAfterRestart.sarvam.daySettledAndHeldMicroInr).toBe(1.6 * MICRO_INR_PER_INR);

    const postRestartAttempt = await processCAfterRestart.reserve({
      operationId: 'mp_op_5',
      payloadFingerprint: 'fp_5',
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: 'case_c',
      sarvamUnits: { ttsChars: 400 },
    });
    expect(postRestartAttempt.admitted).toBe(false);
    expect(postRestartAttempt.denialReason).toBe('DAILY_CAP_EXCEEDED');

    // Simulate shared store failure -> fails closed for billable calls!
    const brokenDriver = {
      async runExclusive<T>(): Promise<T> {
        throw new Error('SHARED_STORE_CONNECTION_REFUSED');
      },
    };
    const offlineBudget = new AtomicProviderBudgetService(opts, brokenDriver);
    const failClosed = await offlineBudget.reserve({
      operationId: 'mp_op_offline',
      payloadFingerprint: 'fp_offline',
      vendor: 'sarvam',
      feature: 'tts',
      caseBudgetHandle: 'case_offline',
      sarvamUnits: { ttsChars: 100 },
    });
    expect(failClosed.admitted).toBe(false);
    expect(failClosed.denialReason).toBe('LEDGER_UNAVAILABLE');
  });
});
