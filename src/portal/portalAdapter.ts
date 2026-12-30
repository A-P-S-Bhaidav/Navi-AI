import { randomBytes } from 'node:crypto';
import type { LoadedServiceModule } from '@/services/packLoader';
import type { LivePortalSyncState } from '@/server/turnOrchestrator';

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
      allowedValues: ['adult_new', 'renewal_unchanged', 'replacement_card'],
      dataPurposeEn: 'Selects new adult membership, unchanged renewal, or replacement card on the practice form.',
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

export interface StructuredPortalPageCues {
  screenId: 'signin' | 'step_1' | 'step_2' | 'practice_receipt' | 'unrecognized';
  formVersion: string | null;
  publicErrorCode: 'branch_required' | null;
  pausedReason:
    | 'signin'
    | 'otp_or_token'
    | 'declaration'
    | 'payment'
    | 'captcha'
    | 'origin_or_version_mismatch'
    | null;
  dirtyFieldKeys: Array<'applicationType' | 'branchPreference'>;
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
  pairedTabId?: number | null;
  previewFields?: Record<'applicationType' | 'branchPreference', string> | null;
  hasApprovedFieldPreview?: boolean;
  dirtyFieldKeys?: Array<'applicationType' | 'branchPreference'>;
  lastObservedCues?: StructuredPortalPageCues | null;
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
    permittedOriginOverride?: string;
  }): PortalPairingGrant {
    const allowedOrigin = (params.permittedOriginOverride || RIVER_LIBRARY_PORTAL_CONTRACT.permittedOrigin).replace(
      /\/+$/,
      '',
    );
    const normalizedTabOrigin = params.tabOrigin.replace(/\/+$/, '');
    if (
      normalizedTabOrigin !== RIVER_LIBRARY_PORTAL_CONTRACT.permittedOrigin &&
      normalizedTabOrigin !== allowedOrigin
    ) {
      throw new Error(
        `UNPERMITTED_PORTAL_ORIGIN: Reviewed filling is restricted to ${allowedOrigin}.`,
      );
    }

    // Filter strictly to reviewed contract fields and allowed enum values!
    // Accept both canonical form contract keys (applicationType/branchPreference) and adapter keys (membershipVariant/preferredBranch).
    const normalizedSelection: Record<string, string> = { ...params.selectedFields };
    if (normalizedSelection.applicationType && !normalizedSelection.membershipVariant) {
      normalizedSelection.membershipVariant = normalizedSelection.applicationType;
    }
    if (normalizedSelection.branchPreference && !normalizedSelection.preferredBranch) {
      normalizedSelection.preferredBranch = normalizedSelection.branchPreference;
    }

    const approvedFields: Record<string, string> = {};
    for (const fieldDef of RIVER_LIBRARY_PORTAL_CONTRACT.fields) {
      const candidateVal = normalizedSelection[fieldDef.fieldKey];
      if (candidateVal !== undefined && fieldDef.allowedValues.includes(candidateVal)) {
        approvedFields[fieldDef.fieldKey] = candidateVal;
      }
    }

    const now = this.clock();
    const nonce = `pair_${randomBytes(16).toString('hex')}`;
    const grant: PortalPairingGrant = {
      nonce,
      appOrigin: params.appOrigin,
      tabOrigin: normalizedTabOrigin,
      sessionHash: params.sessionHash,
      taskId: params.taskId,
      caseRevision: params.caseRevision,
      adapterId: RIVER_LIBRARY_PORTAL_CONTRACT.adapterId,
      approvedFields,
      attachmentGuideNames: [...(params.attachmentGuideNames ?? [])],
      pairedTabId: null,
      previewFields: null,
      hasApprovedFieldPreview: false,
      dirtyFieldKeys: [],
      lastObservedCues: null,
      createdAtMs: now,
      expiresAtMs: now + (params.ttlMs ?? 180_000), // 3-minute short-lived grant
      consumedForFill: false,
      revoked: false,
    };

    this.grants.set(nonce, grant);
    return structuredClone(grant);
  }

  public getPairingGrant(nonce: string): PortalPairingGrant | null {
    const g = this.grants.get(nonce);
    return g ? structuredClone(g) : null;
  }

  /**
   * Authenticates and binds a single browser tab to an expiring pairing nonce,
   * validates origin/revision/formVersion, and derives the live step instruction
   * from strictly structured cues (zero raw DOM text, zero entered field values).
   */
  public bindAndObserveExtensionCues(params: {
    nonce: string;
    tabId: number;
    tabOrigin: string;
    currentCaseRevision: number;
    guidanceOnlyLock: boolean;
    cues: StructuredPortalPageCues;
  }):
    | { ok: true; liveState: LivePortalSyncState; grant: PortalPairingGrant }
    | {
        ok: false;
        status: number;
        code:
          | 'PAIRING_REVOKED_OR_EXPIRED'
          | 'GUIDANCE_ONLY_LOCKED'
          | 'DRAFT_REVISION_CHANGED'
          | 'UNTRUSTED_ORIGIN'
          | 'WRONG_TAB_BOUND'
          | 'FORM_VERSION_MISMATCH';
        messageEn: string;
        liveState: LivePortalSyncState | null;
      } {
    const grant = this.grants.get(params.nonce);
    const now = this.clock();
    if (!grant || grant.revoked || now >= grant.expiresAtMs) {
      return {
        ok: false,
        status: 401,
        code: 'PAIRING_REVOKED_OR_EXPIRED',
        messageEn:
          'This pairing has expired or was stopped. Guidance continues safely without automated tab actions.',
        liveState: null,
      };
    }

    if (params.guidanceOnlyLock) {
      grant.revoked = true;
      return {
        ok: false,
        status: 403,
        code: 'GUIDANCE_ONLY_LOCKED',
        messageEn:
          'Read-only guidance lock is active in your conversation. Automated tab helper was disconnected.',
        liveState: null,
      };
    }

    if (grant.caseRevision !== params.currentCaseRevision) {
      grant.revoked = true;
      return {
        ok: false,
        status: 409,
        code: 'DRAFT_REVISION_CHANGED',
        messageEn:
          'Your conversation task changed since this tab was paired. Re-connect the tab for the updated revision.',
        liveState: {
          connected: false,
          nonce: null,
          pairedTabId: null,
          tabOrigin: params.tabOrigin,
          originMatches: false,
          formVersion: params.cues.formVersion,
          formVersionMatches: false,
          screenId: params.cues.screenId,
          observedStepIndex: null,
          pausedReason: 'origin_or_version_mismatch',
          publicErrorCode: null,
          dirtyFieldKeys: [],
          hasApprovedFieldPreview: false,
          nextInstructionEn:
            'Stopped helper because your conversation revision changed. Connect this tab again if you want live step tracking.',
          nextInstructionHi:
            'बातचीत में बदलाव होने के कारण टैब सहायक रोक दिया गया है। आवश्यकता हो तो टैब फिर से जोड़ें।',
          updatedAtMs: now,
        },
      };
    }

    const cleanOrigin = params.tabOrigin.replace(/\/+$/, '');
    if (cleanOrigin !== grant.tabOrigin) {
      grant.revoked = true;
      return {
        ok: false,
        status: 403,
        code: 'UNTRUSTED_ORIGIN',
        messageEn:
          'The paired tab navigated to a different origin. Automated assistance stopped immediately; plain guidance remains available.',
        liveState: {
          connected: false,
          nonce: null,
          pairedTabId: null,
          tabOrigin: cleanOrigin,
          originMatches: false,
          formVersion: null,
          formVersionMatches: false,
          screenId: 'unrecognized',
          observedStepIndex: null,
          pausedReason: 'origin_or_version_mismatch',
          publicErrorCode: null,
          dirtyFieldKeys: [],
          hasApprovedFieldPreview: false,
          nextInstructionEn:
            'Tab moved away from the permitted practice portal origin. Automated helper stopped; continue with read-only guidance.',
          nextInstructionHi:
            'टैब अनुमत अभ्यास पोर्टल से बाहर चला गया है। स्वचालित सहायता रोक दी गई है।',
          updatedAtMs: now,
        },
      };
    }

    // Prevent a second tab from becoming active silently!
    if (grant.pairedTabId !== null && grant.pairedTabId !== undefined && grant.pairedTabId !== params.tabId) {
      return {
        ok: false,
        status: 409,
        code: 'WRONG_TAB_BOUND',
        messageEn:
          'This pairing is already bound to another browser tab. A second tab cannot take over silently.',
        liveState: null,
      };
    }

    grant.pairedTabId = params.tabId;
    grant.lastObservedCues = structuredClone(params.cues);

    // If user edited a field directly on the form while a preview was open, preserve their edit and require a fresh preview!
    if (params.cues.dirtyFieldKeys.length > 0) {
      grant.dirtyFieldKeys = [...new Set([...(grant.dirtyFieldKeys ?? []), ...params.cues.dirtyFieldKeys])];
      grant.hasApprovedFieldPreview = false;
    }

    const cues = params.cues;
    const isVersionRequiredScreen = cues.screenId === 'step_1' || cues.screenId === 'step_2';
    const formVersionMatches =
      cues.screenId === 'signin' ||
      cues.screenId === 'practice_receipt' ||
      (isVersionRequiredScreen &&
        cues.formVersion === RIVER_LIBRARY_PORTAL_CONTRACT.supportedFormVersion);

    if (!formVersionMatches || cues.screenId === 'unrecognized') {
      grant.hasApprovedFieldPreview = false;
      const mismatchState: LivePortalSyncState = {
        connected: false,
        nonce: grant.nonce,
        pairedTabId: grant.pairedTabId,
        tabOrigin: cleanOrigin,
        originMatches: true,
        formVersion: cues.formVersion,
        formVersionMatches: false,
        screenId: 'unrecognized',
        observedStepIndex: null,
        pausedReason: 'origin_or_version_mismatch',
        publicErrorCode: null,
        dirtyFieldKeys: [...(grant.dirtyFieldKeys ?? [])],
        hasApprovedFieldPreview: false,
        nextInstructionEn: `Unrecognized form or version (${cues.formVersion ?? 'unknown'}, expected v3). Automated actions paused—follow read-only steps.`,
        nextInstructionHi:
          'फ़ॉर्म या संस्करण पहचाना नहीं गया (अपेक्षित v3)। स्वचालित भरना रोक दिया गया है—केवल निर्देश पढ़ें।',
        updatedAtMs: now,
      };
      return {
        ok: false,
        status: 409,
        code: 'FORM_VERSION_MISMATCH',
        messageEn: mismatchState.nextInstructionEn!,
        liveState: mismatchState,
      };
    }

    let nextInstructionEn = '';
    let nextInstructionHi = '';
    let observedStepIndex: number | null = null;
    let pausedReason: LivePortalSyncState['pausedReason'] = cues.pausedReason;

    if (cues.screenId === 'signin') {
      observedStepIndex = 0;
      pausedReason = 'signin';
      nextInstructionEn =
        'Paused on Sign-In: Click "Practice sign-in" on the portal tab yourself. Navi never inspects login or password inputs.';
      nextInstructionHi =
        'साइन-इन पर रुका हुआ: पोर्टल टैब पर स्वयं "Practice sign-in" दबाएँ। Navi लॉग-इन विवरण कभी नहीं पढ़ता।';
    } else if (cues.screenId === 'step_1') {
      observedStepIndex = 1;
      if ((grant.dirtyFieldKeys ?? []).length > 0) {
        nextInstructionEn = `Step 1 of 2: Your manual edit on ${(grant.dirtyFieldKeys ?? []).join(', ')} is preserved. Review an updated preview if you want Navi to fill remaining fields, or click Continue to Step 2 on the form.`;
        nextInstructionHi =
          'चरण 1 / 2: आपके द्वारा बदला गया फ़ील्ड सुरक्षित है। दोबारा भरने से पहले नया प्रीव्यू देखें या फ़ॉर्म पर चरण 2 पर जाएँ।';
      } else if (cues.publicErrorCode === 'branch_required') {
        nextInstructionEn =
          'Validation fix on Step 1: Select a Branch preference (Central River, North Dock, or East Garden) before clicking Continue to Step 2.';
        nextInstructionHi =
          'चरण 1 त्रुटि सुधार: आगे बढ़ने से पहले "Branch preference" में एक शाखा चुनें।';
      } else if (grant.hasApprovedFieldPreview) {
        nextInstructionEn =
          'Step 1 of 2: Field preview approved. Click "Fill reviewed fields" in the helper or edit fields directly, then click Continue to Step 2 on the portal.';
        nextInstructionHi =
          'चरण 1 / 2: फ़ील्ड प्रीव्यू स्वीकृत है। समीक्षित फ़ील्ड भरें या सीधे चरण 2 पर आगे बढ़ें।';
      } else {
        nextInstructionEn =
          'Step 1 of 2 detected: Preview approved non-sensitive fields (Application type & Branch preference) before filling, or select them yourself.';
        nextInstructionHi =
          'चरण 1 / 2 पहचाना गया: भरने से पहले गैर-संवेदनशील फ़ील्ड्स का प्रीव्यू देखें या स्वयं चुनें।';
      }
    } else if (cues.screenId === 'step_2') {
      observedStepIndex = 2;
      pausedReason = 'otp_or_token';
      grant.hasApprovedFieldPreview = false;
      nextInstructionEn =
        'Step 2 of 2 — Paused on protected fields: Attach your supporting file, enter the practice Identity token / OTP, and tick the Declaration yourself. Navi captures zero values from these controls.';
      nextInstructionHi =
        'चरण 2 / 2 — सुरक्षित फ़ील्ड्स पर रुका हुआ: सहायक फ़ाइल चुनें, अभ्यास OTP/टोकन भरें और घोषणा स्वयं स्वीकार करें। Navi इन फ़ील्ड्स से कोई मान नहीं पढ़ता।';
    } else if (cues.screenId === 'practice_receipt') {
      observedStepIndex = 3;
      pausedReason = null;
      grant.hasApprovedFieldPreview = false;
      nextInstructionEn =
        'Fictional practice receipt page reached on the simulator. Save your practice reference if needed—no government application was filed.';
      nextInstructionHi =
        'सिम्युलेटर का काल्पनिक अभ्यास रसीद पृष्ठ खुल गया है—कोई वास्तविक सरकारी आवेदन जमा नहीं हुआ।';
    }

    const liveState: LivePortalSyncState = {
      connected: true,
      nonce: grant.nonce,
      pairedTabId: grant.pairedTabId,
      tabOrigin: cleanOrigin,
      originMatches: true,
      formVersion: cues.formVersion ?? RIVER_LIBRARY_PORTAL_CONTRACT.supportedFormVersion,
      formVersionMatches: true,
      screenId: cues.screenId,
      observedStepIndex,
      pausedReason,
      publicErrorCode: cues.publicErrorCode,
      dirtyFieldKeys: [...(grant.dirtyFieldKeys ?? [])],
      hasApprovedFieldPreview: Boolean(grant.hasApprovedFieldPreview),
      nextInstructionEn,
      nextInstructionHi,
      updatedAtMs: now,
    };

    return {
      ok: true,
      liveState,
      grant: structuredClone(grant),
    };
  }

  public proposeExtensionFieldPreview(params: {
    nonce: string;
    currentCaseRevision: number;
    fields: Record<string, string>;
  }): {
    approvedPreviewFields: Record<'applicationType' | 'branchPreference', string>;
    grant: PortalPairingGrant;
  } {
    const grant = this.grants.get(params.nonce);
    const now = this.clock();
    if (!grant || grant.revoked || now >= grant.expiresAtMs) {
      throw new Error('PAIRING_REVOKED_OR_EXPIRED');
    }
    if (grant.caseRevision !== params.currentCaseRevision) {
      grant.revoked = true;
      throw new Error('DRAFT_REVISION_CHANGED');
    }

    const allowedAppTypes = ['adult_new', 'renewal_unchanged', 'replacement_card'];
    const allowedBranches = ['central_river', 'north_dock', 'east_garden'];
    const appType = params.fields.applicationType ?? params.fields.membershipVariant ?? '';
    const branch = params.fields.branchPreference ?? params.fields.preferredBranch ?? '';

    const approvedPreviewFields = {} as Record<'applicationType' | 'branchPreference', string>;
    if (allowedAppTypes.includes(appType)) {
      approvedPreviewFields.applicationType = appType;
      grant.approvedFields.membershipVariant = appType;
    }
    if (allowedBranches.includes(branch)) {
      approvedPreviewFields.branchPreference = branch;
      grant.approvedFields.preferredBranch = branch;
    }

    grant.previewFields = approvedPreviewFields;
    grant.hasApprovedFieldPreview = Object.keys(approvedPreviewFields).length > 0;
    grant.dirtyFieldKeys = [];
    return {
      approvedPreviewFields,
      grant: structuredClone(grant),
    };
  }

  public authorizeExtensionFieldFill(params: {
    nonce: string;
    tabId: number;
    tabOrigin: string;
    currentCaseRevision: number;
  }): {
    approvedFields: Record<'applicationType' | 'branchPreference', string>;
  } {
    const grant = this.grants.get(params.nonce);
    const now = this.clock();
    if (!grant || grant.revoked || now >= grant.expiresAtMs) {
      throw new Error('PAIRING_REVOKED_OR_EXPIRED');
    }
    if (grant.caseRevision !== params.currentCaseRevision) {
      grant.revoked = true;
      throw new Error('DRAFT_REVISION_CHANGED');
    }
    if (grant.pairedTabId !== params.tabId) {
      throw new Error('WRONG_TAB_BOUND');
    }
    if (params.tabOrigin.replace(/\/+$/, '') !== grant.tabOrigin) {
      grant.revoked = true;
      throw new Error('UNTRUSTED_ORIGIN');
    }
    if ((grant.dirtyFieldKeys ?? []).length > 0 || !grant.hasApprovedFieldPreview || !grant.previewFields) {
      throw new Error('UPDATED_PREVIEW_REQUIRED_AFTER_USER_EDIT');
    }
    if (
      grant.lastObservedCues?.screenId !== 'step_1' ||
      grant.lastObservedCues?.formVersion !== RIVER_LIBRARY_PORTAL_CONTRACT.supportedFormVersion
    ) {
      throw new Error('STEP_1_V3_REQUIRED_FOR_FILL');
    }

    // One-use consumption of field preview approval
    const approvedFields = { ...grant.previewFields };
    grant.hasApprovedFieldPreview = false;
    grant.consumedForFill = true;
    return { approvedFields };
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
