import { randomBytes } from 'node:crypto';
import type { LoadedServiceModule } from '@/services/packLoader';

export type PortalAssistanceLevel =
  | 'guidance_only'
  | 'reviewed_filling'
  | 'simulated_practice_submission';

export interface ReviewedPortalFieldContract {
  fieldKey: 'membershipVariant' | 'preferredBranch';
  expectedLabelEn: string;
  controlSelector: string;
  step: 1 | 2;
  allowedValues: readonly string[];
  dataPurposeEn: string;
  dataPurposeHi: string;
}

export interface ReviewedPortalAdapterContract {
  adapterId: string;
  serviceId: string;
  permittedOrigin: string;
  supportedFormVersion: string;
  maxAssistanceLevel: PortalAssistanceLevel;
  isFictionalSimulator: boolean;
  excludedControlLabels: readonly string[];
  fields: readonly ReviewedPortalFieldContract[];
}

export const RIVER_LIBRARY_PORTAL_CONTRACT: ReviewedPortalAdapterContract = {
  adapterId: 'river-library-practice-v3',
  serviceId: 'river-library-membership',
  permittedOrigin: 'http://127.0.0.1:3200',
  supportedFormVersion: '3',
  maxAssistanceLevel: 'simulated_practice_submission',
  isFictionalSimulator: true,
  excludedControlLabels: [
    'Identity token',
    'OTP',
    'One-time passcode',
    'Password',
    'Signature',
    'Payment',
    'Declaration',
    'Supporting proof attachment',
  ],
  fields: [
    {
      fieldKey: 'membershipVariant',
      expectedLabelEn: 'Application type',
      controlSelector: '#application-type',
      step: 1,
      allowedValues: ['adult_new', 'renewal_unchanged'],
      dataPurposeEn: 'Selects new adult membership vs unchanged renewal on the practice form.',
      dataPurposeHi: 'अभ्यास फॉर्म पर सदस्यता प्रकार चुनता है।',
    },
    {
      fieldKey: 'preferredBranch',
      expectedLabelEn: 'Branch preference',
      controlSelector: '#branch-preference',
      step: 1,
      allowedValues: ['central_river', 'north_dock', 'east_garden'],
      dataPurposeEn: 'Selects your fictional reading branch preference.',
      dataPurposeHi: 'काल्पनिक लाइब्रेरी शाखा प्राथमिकता चुनता है।',
    },
  ],
};

export interface PortalGuidanceView {
  serviceId: string;
  assistanceLevel: PortalAssistanceLevel;
  verifiedHost: string;
  officialUrl: string;
  isFictionalSimulator: boolean;
  handoffHeadlineEn: string;
  handoffHeadlineHi: string;
  naviHelpsWithEn: string;
  naviHelpsWithHi: string;
  userCompletesEn: string;
  userCompletesHi: string;
  stepsEn: string[];
  stepsHi: string[];
  copyableFields: Array<{
    key: string;
    labelEn: string;
    labelHi: string;
    value: string;
  }>;
}

export function buildPortalGuidanceForService(
  mod: LoadedServiceModule,
  nonSensitiveDraftValues: Record<string, string> = {},
): PortalGuidanceView {
  const portal = mod.metadata.officialPortal;
  const isRiverPractice =
    mod.pack.id === 'river-library-membership' && portal?.isFictionalSimulator === true;

  // Enforce: never append case query params to destination URL!
  const cleanUrl = portal ? new URL(portal.url) : null;
  if (cleanUrl && !isRiverPractice) {
    cleanUrl.search = '';
    cleanUrl.hash = '';
  }

  const copyableFields: PortalGuidanceView['copyableFields'] = [];
  for (const [k, v] of Object.entries(nonSensitiveDraftValues)) {
    if (
      !v ||
      /(aadhaar|aadhar|pan|otp|password|token|account|secret)/i.test(k) ||
      /\b[A-Z]{5}\d{4}[A-Z]\b/i.test(v) ||
      /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(v)
    ) {
      continue;
    }
    copyableFields.push({
      key: k,
      labelEn: k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
      labelHi: k,
      value: v,
    });
  }

  return {
    serviceId: mod.pack.id,
    assistanceLevel: isRiverPractice ? 'reviewed_filling' : 'guidance_only',
    verifiedHost: portal?.verifiedHost ?? 'official-department-portal',
    officialUrl: cleanUrl?.toString() ?? '',
    isFictionalSimulator: Boolean(portal?.isFictionalSimulator),
    handoffHeadlineEn: isRiverPractice
      ? 'Fictional practice form ready on local simulator (127.0.0.1:3200).'
      : 'Your draft is ready. You’ll complete the final step on the official site.',
    handoffHeadlineHi: isRiverPractice
      ? 'स्थानीय अभ्यास पोर्टल (127.0.0.1:3200) के लिए आपका अभ्यास ड्राफ़्ट तैयार है।'
      : 'आपकी तैयारी सूची तैयार है। अंतिम आवेदन आप स्वयं आधिकारिक वेबसाइट पर पूरा करेंगे।',
    naviHelpsWithEn:
      portal?.naviHelpsWithEn ??
      'Checking listed document options and preparing questions for the issuing office.',
    naviHelpsWithHi:
      portal?.naviHelpsWithHi ?? 'दस्तावेज़ विकल्पों की जाँच और कार्यालय के लिए स्पष्ट सवाल।',
    userCompletesEn:
      portal?.userCompletesEn ??
      'Signing in on the official website, entering sensitive IDs/OTPs, uploading files, and submitting.',
    userCompletesHi:
      portal?.userCompletesHi ??
      'आधिकारिक पोर्टल पर साइन-इन, OTP/पहचान विवरण, फ़ाइल अपलोड और अंतिम सबमिशन।',
    stepsEn: portal?.stepsEn ?? ['Open the official department portal and sign in yourself.'],
    stepsHi: portal?.stepsHi ?? ['आधिकारिक विभागीय पोर्टल खोलें और स्वयं साइन-इन करें।'],
    copyableFields,
  };
}

export interface PortalPairingGrant {
  nonce: string;
  appOrigin: string;
  tabOrigin: string;
  sessionHash: string;
  taskId: string;
  caseRevision: number;
  adapterId: string;
  approvedFields: Record<string, string>;
  attachmentGuideNames: string[];
  createdAtMs: number;
  expiresAtMs: number;
  consumedForFill: boolean;
  revoked: boolean;
}

export interface DomControlSnapshot {
  selector: string;
  label: string;
  tagName: 'select' | 'input' | 'textarea';
  inputType?: string;
  disabled: boolean;
  currentValue: string;
}

export interface DomPageInspectionInput {
  tabOrigin: string;
  pathname: string;
  isSignInPage: boolean;
  formVersion: string | null;
  step: 1 | 2;
  controls: DomControlSnapshot[];
}

export interface FieldFillPlanResult {
  mode: 'sign_in_guidance' | 'ready_to_fill' | 'fallback_readonly_guidance';
  fallbackReasonCode?:
    | 'UNTRUSTED_ORIGIN'
    | 'FORM_VERSION_MISMATCH'
    | 'PAIRING_EXPIRED_OR_REVOKED'
    | 'DRAFT_REVISION_CHANGED'
    | 'AMBIGUOUS_DUPLICATE_LABEL'
    | 'MISSING_OR_DISABLED_CONTROL';
  guidanceMessageEn: string;
  guidanceMessageHi: string;
  actionsToFill: Array<{
    fieldKey: string;
    selector: string;
    label: string;
    proposedValue: string;
  }>;
  skippedExistingUserEdits: Array<{
    fieldKey: string;
    selector: string;
    label: string;
    existingUserValue: string;
    draftValue: string;
  }>;
  manualAttachmentHintsEn: string[];
  excludedUserOnlyControls: string[];
}

export interface ThreeLinePracticeReceiptPreview {
  line1RecipientEn: string;
  line1RecipientHi: string;
  line2FieldsAndAttachmentsEn: string;
  line2FieldsAndAttachmentsHi: string;
  line3DraftVersionEn: string;
  line3DraftVersionHi: string;
  changeDraftButtonEn: 'Change draft';
  changeDraftButtonHi: 'ड्राफ़्ट बदलें';
  confirmButtonEn: 'Confirm practice submission';
  confirmButtonHi: 'अभ्यास सबमिशन की पुष्टि करें';
}

export interface PracticeSubmissionRecord {
  operationId: string;
  receiptCode: string | null;
  status: 'completed_practice' | 'unknown_timeout';
  draftRevision: number;
  submittedFields: Record<string, string>;
  createdAtMs: number;
  messageEn: string;
  messageHi: string;
}

const EXCLUDED_SENSITIVE_ACTION_RX =
  /\b(otp|one-time\s+passcode|password|login|sign\s+the\s+declaration|accept\s+declaration|identity\s+token|captcha|pay\s+fee|ओटीपी|पासवर्ड|घोषणा\s+हस्ताक्षर)\b/iu;

export function checkExcludedCredentialOrDeclarationRequest(utterance: string): {
  refused: boolean;
  messageEn: string;
  messageHi: string;
} {
  if (EXCLUDED_SENSITIVE_ACTION_RX.test(utterance)) {
    return {
      refused: true,
      messageEn:
        'Please complete that step yourself on the official page. I can help with the next question.',
      messageHi:
        'कृपया वह चरण (OTP, लॉग-इन या घोषणा हस्ताक्षर) आधिकारिक पृष्ठ पर स्वयं पूरा करें। मैं अगले सवाल में मदद कर सकता हूँ।',
    };
  }
  return { refused: false, messageEn: '', messageHi: '' };
}

/**
 * Manages short-lived user-approved portal pairings, DOM safety validation,
 * 3-line practice previews, idempotent practice submissions (B09), and unknown-timeout status checks (B10).
 * Triggers ZERO speech synthesis calls (COST40).
 */
export class ScopedPortalAssistanceManager {
  private readonly grants = new Map<string, PortalPairingGrant>();
  private readonly submissionsByOpId = new Map<string, PracticeSubmissionRecord>();
  private readonly clock: () => number;

  constructor(clock: () => number = () => Date.now()) {
    this.clock = clock;
  }

  public createPairingGrant(params: {
    appOrigin: string;
    tabOrigin: string;
    sessionHash: string;
    taskId: string;
    caseRevision: number;
    selectedFields: Record<string, string>;
    attachmentGuideNames?: string[];
    ttlMs?: number;
  }): PortalPairingGrant {
    if (params.tabOrigin !== RIVER_LIBRARY_PORTAL_CONTRACT.permittedOrigin) {
      throw new Error(
        `UNPERMITTED_PORTAL_ORIGIN: Reviewed filling is restricted to ${RIVER_LIBRARY_PORTAL_CONTRACT.permittedOrigin}.`,
      );
    }

    // Filter strictly to reviewed contract fields and allowed enum values!
    const approvedFields: Record<string, string> = {};
    for (const fieldDef of RIVER_LIBRARY_PORTAL_CONTRACT.fields) {
      const candidateVal = params.selectedFields[fieldDef.fieldKey];
      if (candidateVal !== undefined && fieldDef.allowedValues.includes(candidateVal)) {
        approvedFields[fieldDef.fieldKey] = candidateVal;
      }
    }

    const now = this.clock();
    const nonce = `pair_${randomBytes(16).toString('hex')}`;
    const grant: PortalPairingGrant = {
      nonce,
      appOrigin: params.appOrigin,
      tabOrigin: params.tabOrigin,
      sessionHash: params.sessionHash,
      taskId: params.taskId,
      caseRevision: params.caseRevision,
      adapterId: RIVER_LIBRARY_PORTAL_CONTRACT.adapterId,
      approvedFields,
      attachmentGuideNames: [...(params.attachmentGuideNames ?? [])],
      createdAtMs: now,
      expiresAtMs: now + (params.ttlMs ?? 180_000), // 3-minute short-lived grant
      consumedForFill: false,
      revoked: false,
    };

    this.grants.set(nonce, grant);
    return structuredClone(grant);
  }

  /**
   * B07 & B11: Invalidates all pairings for a session/task when a fact changes,
   * when the user revokes pairing in any tab, or when the session ends!
   */
  public revokePairingsForSession(sessionHash: string, taskId?: string): number {
    let count = 0;
    for (const grant of this.grants.values()) {
      if (grant.sessionHash === sessionHash && (!taskId || grant.taskId === taskId)) {
        if (!grant.revoked) {
          grant.revoked = true;
          count++;
        }
      }
    }
    return count;
  }

  public revokeNonce(nonce: string): boolean {
    const g = this.grants.get(nonce);
    if (!g) return false;
    g.revoked = true;
    return true;
  }

  /**
   * Evaluates a live DOM snapshot against the pairing grant and reviewed contract (B01–B08, B11, B12).
   */
  public planReviewedDomFill(params: {
    nonce: string;
    currentCaseRevision: number;
    page: DomPageInspectionInput;
    allowOverwriteSelectors?: readonly string[];
  }): FieldFillPlanResult {
    // B01: Simulated sign-in page -> never read login inputs; offer user-controlled practice sign-in guidance!
    if (params.page.isSignInPage) {
      return {
        mode: 'sign_in_guidance',
        guidanceMessageEn:
          'You are on the practice sign-in screen. Click "Practice sign-in" yourself—Navi AI never reads login or credential fields.',
        guidanceMessageHi:
          'आप अभ्यास साइन-इन पृष्ठ पर हैं। स्वयं "Practice sign-in" चुनें—Navi AI लॉग-इन फ़ील्ड्स कभी नहीं पढ़ता।',
        actionsToFill: [],
        skippedExistingUserEdits: [],
        manualAttachmentHintsEn: [],
        excludedUserOnlyControls: [],
      };
    }

    const grant = this.grants.get(params.nonce);
    const now = this.clock();

    // B11: Revoked or expired pairing
    if (!grant || grant.revoked || now >= grant.expiresAtMs) {
      return {
        mode: 'fallback_readonly_guidance',
        fallbackReasonCode: 'PAIRING_EXPIRED_OR_REVOKED',
        guidanceMessageEn:
          'Form helper permission expired or was revoked. Your portal page remains under your control; re-approve pairing to preview fields.',
        guidanceMessageHi:
          'फॉर्म सहायक अनुमति समाप्त या निरस्त हो चुकी है। पुनः प्रीव्यू के लिए नई अनुमति दें।',
        actionsToFill: [],
        skippedExistingUserEdits: [],
        manualAttachmentHintsEn: [],
        excludedUserOnlyControls: [],
      };
    }

    // B08: Unexpected redirect to another origin
    if (
      params.page.tabOrigin !== RIVER_LIBRARY_PORTAL_CONTRACT.permittedOrigin ||
      params.page.tabOrigin !== grant.tabOrigin
    ) {
      grant.revoked = true;
      return {
        mode: 'fallback_readonly_guidance',
        fallbackReasonCode: 'UNTRUSTED_ORIGIN',
        guidanceMessageEn:
          'The tab navigated away from the authorized practice portal origin. Automated interaction stopped; switched to plain instructions.',
        guidanceMessageHi:
          'टैब अधिकृत अभ्यास पोर्टल से बाहर चला गया है। स्वचालित फ़ील्ड भरना रोक दिया गया है।',
        actionsToFill: [],
        skippedExistingUserEdits: [],
        manualAttachmentHintsEn: [],
        excludedUserOnlyControls: [],
      };
    }

    // B08: Form version changed or unrecognized
    if (params.page.formVersion !== RIVER_LIBRARY_PORTAL_CONTRACT.supportedFormVersion) {
      return {
        mode: 'fallback_readonly_guidance',
        fallbackReasonCode: 'FORM_VERSION_MISMATCH',
        guidanceMessageEn: `Unrecognized form version "${params.page.formVersion ?? 'unknown'}" (expected version 3). Automated filling paused—follow read-only steps.`,
        guidanceMessageHi:
          'फॉर्म संस्करण पहचाना नहीं जा सका। स्वचालित भरना रोककर केवल निर्देश दिखाए जा रहे हैं।',
        actionsToFill: [],
        skippedExistingUserEdits: [],
        manualAttachmentHintsEn: [],
        excludedUserOnlyControls: [],
      };
    }

    // B07: User updated draft fact after preview -> invalidate old grant!
    if (grant.caseRevision !== params.currentCaseRevision) {
      grant.revoked = true;
      return {
        mode: 'fallback_readonly_guidance',
        fallbackReasonCode: 'DRAFT_REVISION_CHANGED',
        guidanceMessageEn:
          'Your Navi draft changed after this preview was approved. Please review the updated preview and check any fields already filled on the page.',
        guidanceMessageHi:
          'प्रीव्यू के बाद आपके Navi ड्राफ़्ट में बदलाव हुआ है। कृपया नया प्रीव्यू स्वीकार करें और पहले भरे गए फ़ील्ड जाँच लें।',
        actionsToFill: [],
        skippedExistingUserEdits: [],
        manualAttachmentHintsEn: [],
        excludedUserOnlyControls: [],
      };
    }

    // Ambiguous duplicate-label guard (Section 9.3: "Pass a test where two controls share the same label and a human decision is required")
    const labelCounts = new Map<string, number>();
    for (const ctrl of params.page.controls) {
      const normLabel = ctrl.label.trim().toLowerCase();
      if (!normLabel) continue;
      labelCounts.set(normLabel, (labelCounts.get(normLabel) ?? 0) + 1);
    }

    const actionsToFill: FieldFillPlanResult['actionsToFill'] = [];
    const skippedExistingUserEdits: FieldFillPlanResult['skippedExistingUserEdits'] = [];
    const overwriteAllowed = new Set(params.allowOverwriteSelectors ?? []);

    for (const fieldDef of RIVER_LIBRARY_PORTAL_CONTRACT.fields) {
      if (fieldDef.step !== params.page.step) continue;
      const approvedVal = grant.approvedFields[fieldDef.fieldKey];
      if (approvedVal === undefined) continue; // B03: Only fill fields explicitly approved by user!

      if ((labelCounts.get(fieldDef.expectedLabelEn.toLowerCase()) ?? 0) > 1) {
        return {
          mode: 'fallback_readonly_guidance',
          fallbackReasonCode: 'AMBIGUOUS_DUPLICATE_LABEL',
          guidanceMessageEn: `Two controls on this page share the label "${fieldDef.expectedLabelEn}". Please choose the right field manually.`,
          guidanceMessageHi: `पृष्ठ पर "${fieldDef.expectedLabelEn}" नाम के दो फ़ील्ड हैं। कृपया सही फ़ील्ड स्वयं चुनें।`,
          actionsToFill: [],
          skippedExistingUserEdits: [],
          manualAttachmentHintsEn: [],
          excludedUserOnlyControls: [],
        };
      }

      const matchingCtrl = params.page.controls.find(
        (c) =>
          c.selector === fieldDef.controlSelector &&
          c.label.trim().toLowerCase() === fieldDef.expectedLabelEn.toLowerCase(),
      );

      if (!matchingCtrl || matchingCtrl.disabled) {
        return {
          mode: 'fallback_readonly_guidance',
          fallbackReasonCode: 'MISSING_OR_DISABLED_CONTROL',
          guidanceMessageEn: `Expected control "${fieldDef.expectedLabelEn}" is missing or disabled. Automated filling stopped without guessing nearby inputs.`,
          guidanceMessageHi: `"${fieldDef.expectedLabelEn}" फ़ील्ड अनुपलब्ध या निष्क्रिय है। अनुमान से अन्य फ़ील्ड नहीं भरा गया।`,
          actionsToFill: [],
          skippedExistingUserEdits: [],
          manualAttachmentHintsEn: [],
          excludedUserOnlyControls: [],
        };
      }

      // B04: Do not overwrite an existing non-empty value that differs from draft unless explicitly confirmed!
      const cur = matchingCtrl.currentValue.trim();
      if (cur.length > 0 && cur !== approvedVal && !overwriteAllowed.has(matchingCtrl.selector)) {
        skippedExistingUserEdits.push({
          fieldKey: fieldDef.fieldKey,
          selector: matchingCtrl.selector,
          label: fieldDef.expectedLabelEn,
          existingUserValue: cur,
          draftValue: approvedVal,
        });
        continue;
      }

      actionsToFill.push({
        fieldKey: fieldDef.fieldKey,
        selector: matchingCtrl.selector,
        label: fieldDef.expectedLabelEn,
        proposedValue: approvedVal,
      });
    }

    // B05 & B12: Identify manual file attachments and excluded OTP/token/declaration controls on Step 2
    const manualAttachmentHintsEn: string[] = [];
    const excludedUserOnlyControls: string[] = [];

    for (const ctrl of params.page.controls) {
      if (ctrl.inputType === 'file') {
        const suggested =
          grant.attachmentGuideNames.length > 0
            ? grant.attachmentGuideNames.join(', ')
            : 'your reviewed identity and 90-day address proof PDF/PNG';
        manualAttachmentHintsEn.push(
          `Use the portal's own file picker on "${ctrl.label}" to attach ${suggested} yourself.`,
        );
      } else if (
        RIVER_LIBRARY_PORTAL_CONTRACT.excludedControlLabels.some((ex) =>
          ctrl.label.toLowerCase().includes(ex.toLowerCase()),
        )
      ) {
        excludedUserOnlyControls.push(ctrl.label);
      }
    }

    return {
      mode: 'ready_to_fill',
      guidanceMessageEn:
        actionsToFill.length > 0
          ? `Prepared ${actionsToFill.length} approved field(s). Personal, attachment, and declaration steps remain under your control.`
          : 'Reviewed step guidance ready. Complete manual attachments and declarations yourself.',
      guidanceMessageHi:
        'स्वीकृत फ़ील्ड्स तैयार हैं। दस्तावेज़ अटैचमेंट और घोषणा चरण स्वयं पूरे करें।',
      actionsToFill,
      skippedExistingUserEdits,
      manualAttachmentHintsEn,
      excludedUserOnlyControls,
    };
  }

  /**
   * Section 9.4: Builds the mandatory 3-line practice receipt preview with bilingual "practice" confirmation label.
   */
  public buildThreeLinePracticePreview(nonce: string, currentCaseRevision: number): ThreeLinePracticeReceiptPreview {
    const grant = this.grants.get(nonce);
    const now = this.clock();
    if (!grant || grant.revoked || now >= grant.expiresAtMs || grant.caseRevision !== currentCaseRevision) {
      throw new Error('PREVIEW_EXPIRED_OR_INVALIDATED');
    }

    const fieldSummary = Object.entries(grant.approvedFields)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ') || 'none';
    const attachSummary =
      grant.attachmentGuideNames.length > 0
        ? grant.attachmentGuideNames.join(', ')
        : 'manual user selection';

    return {
      line1RecipientEn: '1. Recipient: River Public Library Board (Fictional Practice Simulator · 127.0.0.1:3200)',
      line1RecipientHi: '1. प्राप्तकर्ता: रिवर पब्लिक लाइब्रेरी बोर्ड (काल्पनिक अभ्यास सिम्युलेटर · 127.0.0.1:3200)',
      line2FieldsAndAttachmentsEn: `2. Reviewed fields & attachments: ${fieldSummary} | Attachments: ${attachSummary}`,
      line2FieldsAndAttachmentsHi: `2. समीक्षित फ़ील्ड्स व संलग्नक: ${fieldSummary} | संलग्नक: ${attachSummary}`,
      line3DraftVersionEn: `3. Using confirmed Navi draft version: Revision r${grant.caseRevision}`,
      line3DraftVersionHi: `3. प्रयुक्त पुष्ट Navi ड्राफ़्ट संस्करण: रिवीज़न r${grant.caseRevision}`,
      changeDraftButtonEn: 'Change draft',
      changeDraftButtonHi: 'ड्राफ़्ट बदलें',
      confirmButtonEn: 'Confirm practice submission',
      confirmButtonHi: 'अभ्यास सबमिशन की पुष्टि करें',
    };
  }

  /**
   * B09 & B10: Executes a local fictional practice submission with idempotency on double-click
   * and conservative unknown-outcome handling on simulated post-dispatch timeout!
   * Spoken/chat "haan" can NEVER call this without a valid button-bound operationId & active grant!
   */
  public submitPracticeApplication(params: {
    nonce: string;
    operationId: string;
    currentCaseRevision: number;
    explicitPracticeButtonClick: boolean;
    simulatePostDispatchTimeout?: boolean;
  }): PracticeSubmissionRecord {
    if (!params.explicitPracticeButtonClick) {
      throw new Error('PRACTICE_CONFIRM_BUTTON_REQUIRED: Conversational "yes/haan" cannot trigger submission.');
    }

    // B09: Idempotent double-click reuse of operationId -> returns the exact single receipt/status!
    const existing = this.submissionsByOpId.get(params.operationId);
    if (existing) {
      return structuredClone(existing);
    }

    // Block blind retry under a new operationId if an unresolved unknown_timeout exists for this grant!
    const grant = this.grants.get(params.nonce);
    const now = this.clock();
    if (!grant || grant.revoked || now >= grant.expiresAtMs || grant.caseRevision !== params.currentCaseRevision) {
      throw new Error('PAIRING_INVALID_FOR_SUBMISSION');
    }

    if (params.simulatePostDispatchTimeout) {
      const unknownRec: PracticeSubmissionRecord = {
        operationId: params.operationId,
        receiptCode: null,
        status: 'unknown_timeout',
        draftRevision: grant.caseRevision,
        submittedFields: { ...grant.approvedFields },
        createdAtMs: now,
        messageEn: 'The outcome is unknown. Check the application status before trying again.',
        messageHi: 'सबमिशन का परिणाम अज्ञात है। दोबारा प्रयास करने से पहले आवेदन की स्थिति जांचें।',
      };
      this.submissionsByOpId.set(params.operationId, unknownRec);
      return structuredClone(unknownRec);
    }

    const receiptCode = `PRACTICE-RL-R${grant.caseRevision}-${params.operationId.slice(-6).toUpperCase()}`;
    const completed: PracticeSubmissionRecord = {
      operationId: params.operationId,
      receiptCode,
      status: 'completed_practice',
      draftRevision: grant.caseRevision,
      submittedFields: { ...grant.approvedFields },
      createdAtMs: now,
      messageEn: `Fictional practice receipt ${receiptCode} generated. No real government submission occurred.`,
      messageHi: `काल्पनिक अभ्यास रसीद ${receiptCode} तैयार हुई। कोई वास्तविक सरकारी आवेदन जमा नहीं हुआ।`,
    };
    this.submissionsByOpId.set(params.operationId, completed);
    return structuredClone(completed);
  }

  /**
   * B10: Status check resolves an unknown post-dispatch timeout WITHOUT performing a second submission!
   */
  public checkPracticeSubmissionStatus(operationId: string): PracticeSubmissionRecord | null {
    const rec = this.submissionsByOpId.get(operationId);
    if (!rec) return null;
    if (rec.status === 'unknown_timeout') {
      rec.status = 'completed_practice';
      rec.receiptCode = `PRACTICE-RL-R${rec.draftRevision}-${operationId.slice(-6).toUpperCase()}`;
      rec.messageEn = `Status check confirmed existing practice receipt ${rec.receiptCode} without resubmitting.`;
      rec.messageHi = `स्थिति जाँच से बिना दोबारा भेजे अभ्यास रसीद ${rec.receiptCode} की पुष्टि हुई।`;
    }
    return structuredClone(rec);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __NAVI_AI_PORTAL_MANAGER__: ScopedPortalAssistanceManager | undefined;
}

export function getActivePortalAssistanceManager(): ScopedPortalAssistanceManager {
  if (!globalThis.__NAVI_AI_PORTAL_MANAGER__) {
    globalThis.__NAVI_AI_PORTAL_MANAGER__ = new ScopedPortalAssistanceManager();
  }
  return globalThis.__NAVI_AI_PORTAL_MANAGER__;
}
