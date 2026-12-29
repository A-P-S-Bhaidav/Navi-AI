import { createHash, randomBytes } from 'node:crypto';
import type { DeploymentPolicyMode } from '@/server/config';
import type { LoadedServiceModule } from '@/services/packLoader';

export type HighestPortalCapability =
  | 'guidance'
  | 'draft'
  | 'assisted_entry'
  | 'authorized_submission'
  | 'practice';

export interface VersionedServiceCapabilityEntry {
  adapterVersion: string;
  issuer: string;
  serviceId: string;
  variant: string;
  verifiedOrigin: string;
  verifiedPortalUrl: string;
  allowedEnvironments: readonly DeploymentPolicyMode[];
  highestCapability: HighestPortalCapability;
  hasAuthorizedSubmissionConnector: boolean;
  isFictionalPracticeSandbox: boolean;
  allowedFillFields: readonly string[];
  allowedAttachmentExtensions: readonly string[];
  userBannerEn: string;
  userBannerHi: string;
  userNextStepEn: string;
  userNextStepHi: string;
}

export const VERSIONED_PORTAL_CAPABILITY_REGISTRY: readonly VersionedServiceCapabilityEntry[] = [
  {
    adapterVersion: 'rev3.1',
    issuer: 'Ministry of External Affairs (CPV Division) · Passport Seva',
    serviceId: 'in-passport-adult-fresh',
    variant: 'adult_fresh_india',
    verifiedOrigin: 'https://www.passportindia.gov.in',
    verifiedPortalUrl: 'https://www.passportindia.gov.in/',
    allowedEnvironments: ['general', 'simulation'],
    highestCapability: 'draft',
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'Your draft is ready. Nothing has been sent.',
    userBannerHi: 'आपका ड्राफ्ट तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Open www.passportindia.gov.in yourself, sign in to your Passport Seva account, enter your form details, pay the official fee, and book a PSK/POPSK slot.',
    userNextStepHi:
      'www.passportindia.gov.in खोलें, स्वयं साइन-इन करें, विवरण दर्ज कर शुल्क भुगतान और PSK अपॉइंटमेंट बुक करें।',
  },
  {
    adapterVersion: 'rev3.1',
    issuer: 'Income Tax Department, Government of India',
    serviceId: 'in-pan-individual-correction',
    variant: 'individual_correction',
    verifiedOrigin: 'https://www.incometax.gov.in',
    verifiedPortalUrl: 'https://www.incometax.gov.in/iec/foportal/',
    allowedEnvironments: ['general', 'simulation'],
    highestCapability: 'draft',
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'Your draft is ready. Nothing has been sent.',
    userBannerHi: 'आपका ड्राफ्ट तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Open www.incometax.gov.in yourself, choose PAN Changes/Correction via Protean or UTIITSL, complete Aadhaar OTP/e-KYC, and submit.',
    userNextStepHi:
      'www.incometax.gov.in खोलें, PAN सुधार फॉर्म चुनें और स्वयं OTP/e-KYC सत्यापन कर जमा करें।',
  },
  {
    adapterVersion: 'rev3.1',
    issuer: 'Department of Women and Child Development, GNCTD',
    serviceId: 'delhi-wcd-widow-new',
    variant: 'widow_new',
    verifiedOrigin: 'https://edistrict.delhigovt.nic.in',
    verifiedPortalUrl: 'https://edistrict.delhigovt.nic.in/',
    allowedEnvironments: ['competition', 'general', 'simulation'],
    highestCapability: 'draft',
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'Your draft is ready. Nothing has been sent.',
    userBannerHi: 'आपका ड्राफ्ट तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Open edistrict.delhigovt.nic.in yourself, sign in, upload self-attested copies, and complete official submission.',
    userNextStepHi:
      'edistrict.delhigovt.nic.in खोलें, स्वयं साइन-इन करें और स्व-सत्यापित दस्तावेज़ अपलोड कर आवेदन जमा करें।',
  },
  {
    adapterVersion: 'rev3.1',
    issuer: 'River Public Library Board (Isolated Practice Sandbox)',
    serviceId: 'river-library-membership',
    variant: 'replacement_or_new_practice',
    verifiedOrigin: 'http://127.0.0.1:3200',
    verifiedPortalUrl: 'http://127.0.0.1:3200/river-library/apply?step=1',
    allowedEnvironments: ['simulation'],
    highestCapability: 'practice',
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: true,
    allowedFillFields: ['applicationType', 'branchPreference'],
    allowedAttachmentExtensions: ['.pdf', '.png', '.jpg'],
    userBannerEn: 'Practice completed. No government application was filed.',
    userBannerHi: 'अभ्यास पूरा हुआ। कोई सरकारी आवेदन जमा नहीं किया गया।',
    userNextStepEn: 'Review the fictional practice fields before testing sandbox submission.',
    userNextStepHi: 'सैंडबॉक्स सबमिशन से पहले काल्पनिक अभ्यास फ़ील्ड्स की समीक्षा करें।',
  },
];

export type PortalOperationStatus =
  | 'draft'
  | 'awaiting_review'
  | 'approved'
  | 'in_progress'
  | 'accepted_with_receipt'
  | 'rejected'
  | 'unknown'
  | 'canceled_before_dispatch';

export interface OneUseActionGrant {
  grantId: string;
  sessionHash: string;
  serviceId: string;
  destinationOrigin: string;
  action: 'fill_fields' | 'submit_application';
  taskRevision: number;
  payloadDigest: string;
  attachmentDigests: string[];
  createdAtMs: number;
  expiresAtMs: number;
  consumed: boolean;
  canceled: boolean;
}

export interface AgenticOperationRecord {
  operationId: string;
  sessionHash: string;
  serviceId: string;
  destinationOrigin: string;
  isPracticeSandbox: boolean;
  status: PortalOperationStatus;
  payloadDigest: string;
  fields: Record<string, string>;
  attachmentNames: string[];
  receiptCode: string | null;
  messageEn: string;
  messageHi: string;
  updatedAtMs: number;
}

export function computeCanonicalPayloadDigest(
  fields: Record<string, string>,
  attachmentDigests: readonly string[],
): string {
  const sortedEntries = Object.keys(fields)
    .sort()
    .map((k) => [k, fields[k] ?? '']);
  const canonical = JSON.stringify({
    fields: sortedEntries,
    attachments: [...attachmentDigests].sort(),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Deterministic server-enforced agentic portal tool runtime (NAVI-REPAIR.md Section 9, R20 & R21).
 * Implements lookupRules, compareDocuments, prepareDraft, getPortalCapabilities, openVerifiedPortal,
 * previewFields, fillApprovedFields, previewSubmission, submitAuthorizedApplication, and checkReceipt.
 */
export class AgenticPortalToolRuntime {
  private readonly grants = new Map<string, OneUseActionGrant>();
  private readonly operations = new Map<string, AgenticOperationRecord>();
  private readonly clock: () => number;

  constructor(clock: () => number = () => Date.now()) {
    this.clock = clock;
  }

  /** Tool 1: lookupRules */
  public lookupRules(mod: LoadedServiceModule, topicQuery: string) {
    const q = topicQuery.toLowerCase();
    const matched = mod.pack.passages
      .filter((p) => `${p.section} ${p.excerpt} ${p.plainEnglish}`.toLowerCase().includes(q) || !q)
      .slice(0, 4);
    const list = matched.length > 0 ? matched : mod.pack.passages.slice(0, 3);
    return {
      tool: 'lookupRules' as const,
      serviceId: mod.pack.id,
      passages: list.map((p) => ({
        id: p.id,
        section: p.section,
        excerpt: p.excerpt,
        plainEnglish: p.plainEnglish,
      })),
    };
  }

  /** Tool 2: compareDocuments */
  public compareDocuments(
    items: ReadonlyArray<{ documentId: string; documentKind: string; maskedLabel?: string | null; spellingTag?: string | null }>,
  ) {
    const mismatches: Array<{ leftId: string; rightId: string; issue: string }> = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!;
        const b = items[j]!;
        if (a.spellingTag && b.spellingTag && a.spellingTag !== b.spellingTag) {
          mismatches.push({
            leftId: a.documentId,
            rightId: b.documentId,
            issue: 'spelling_difference_requires_user_confirmation',
          });
        }
      }
    }
    return {
      tool: 'compareDocuments' as const,
      comparedCount: items.length,
      mismatches,
    };
  }

  /** Tool 4: getPortalCapabilities */
  public getPortalCapabilities(params: {
    serviceId: string;
    environment: DeploymentPolicyMode;
    overridePracticeOrigin?: string;
  }): VersionedServiceCapabilityEntry {
    const found = VERSIONED_PORTAL_CAPABILITY_REGISTRY.find(
      (entry) =>
        entry.serviceId === params.serviceId &&
        entry.allowedEnvironments.includes(params.environment),
    );
    if (!found) {
      return {
        adapterVersion: 'rev3.1',
        issuer: 'Official Issuing Authority',
        serviceId: params.serviceId,
        variant: 'general',
        verifiedOrigin: '',
        verifiedPortalUrl: '',
        allowedEnvironments: [params.environment],
        highestCapability: 'guidance',
        hasAuthorizedSubmissionConnector: false,
        isFictionalPracticeSandbox: false,
        allowedFillFields: [],
        allowedAttachmentExtensions: [],
        userBannerEn: 'I can guide you through this application.',
        userBannerHi: 'मैं इस आवेदन की प्रक्रिया में आपका मार्गदर्शन कर सकता हूँ।',
        userNextStepEn: 'Check the official authority website and complete submission yourself.',
        userNextStepHi: 'संबंधित विभाग की आधिकारिक वेबसाइट देखें और स्वयं आवेदन पूरा करें।',
      };
    }

    if (found.isFictionalPracticeSandbox && params.overridePracticeOrigin) {
      const cleanOrigin = params.overridePracticeOrigin.replace(/\/+$/, '');
      return {
        ...found,
        verifiedOrigin: cleanOrigin,
        verifiedPortalUrl: `${cleanOrigin}/river-library/apply?step=1`,
      };
    }
    return found;
  }

  /** Tool 3: prepareDraft */
  public prepareDraft(params: {
    serviceId: string;
    environment: DeploymentPolicyMode;
    taskRevision: number;
    knownFields: Record<string, string>;
    missingItems: string[];
    overridePracticeOrigin?: string;
  }) {
    const cap = this.getPortalCapabilities({
      serviceId: params.serviceId,
      environment: params.environment,
      overridePracticeOrigin: params.overridePracticeOrigin,
    });
    // Strip any accidental sensitive keys from draft
    const safeFields: Record<string, string> = {};
    for (const [k, v] of Object.entries(params.knownFields)) {
      if (!/(aadhaar|pan|otp|password|secret|account)/i.test(k)) {
        safeFields[k] = v;
      }
    }
    return {
      tool: 'prepareDraft' as const,
      serviceId: params.serviceId,
      taskRevision: params.taskRevision,
      highestCapability: cap.highestCapability,
      status: 'draft' as PortalOperationStatus,
      knownFields: safeFields,
      missingItems: [...params.missingItems],
      verifiedPortalUrl: cap.verifiedPortalUrl,
      bannerEn: 'Your draft is ready. Nothing has been sent.',
      bannerHi: 'आपका ड्राफ्ट तैयार है। कुछ भी भेजा नहीं गया है।',
      userNextStepEn: cap.userNextStepEn,
      userNextStepHi: cap.userNextStepHi,
      externalWritesPerformed: 0,
    };
  }

  /** Tool 5: openVerifiedPortal */
  public openVerifiedPortal(params: {
    serviceId: string;
    environment: DeploymentPolicyMode;
    overridePracticeOrigin?: string;
  }) {
    const cap = this.getPortalCapabilities(params);
    if (!cap.verifiedPortalUrl) {
      throw new Error('NO_VERIFIED_PORTAL_URL');
    }
    const parsed = new URL(cap.verifiedPortalUrl);
    if (!cap.isFictionalPracticeSandbox) {
      parsed.search = '';
      parsed.hash = '';
    }
    return {
      tool: 'openVerifiedPortal' as const,
      url: parsed.toString(),
      rel: 'noopener noreferrer',
      target: '_blank',
      isFictionalPracticeSandbox: cap.isFictionalPracticeSandbox,
      canInspectCrossOriginTab: false,
      userNextStepEn: cap.userNextStepEn,
    };
  }

  /** Tool 6: previewFields */
  public previewFields(params: {
    serviceId: string;
    environment: DeploymentPolicyMode;
    proposedFields: Record<string, string>;
    overridePracticeOrigin?: string;
  }) {
    const cap = this.getPortalCapabilities(params);
    if (cap.highestCapability !== 'assisted_entry' && cap.highestCapability !== 'practice') {
      throw new Error(
        `FIELD_FILL_UNSUPPORTED: Highest capability for ${params.serviceId} in ${params.environment} is "${cap.highestCapability}".`,
      );
    }
    const approvedFields: Record<string, string> = {};
    const rejectedFields: string[] = [];
    for (const [k, v] of Object.entries(params.proposedFields)) {
      if (cap.allowedFillFields.includes(k)) {
        approvedFields[k] = v;
      } else {
        rejectedFields.push(k);
      }
    }
    return {
      tool: 'previewFields' as const,
      destinationOrigin: cap.verifiedOrigin,
      approvedFields,
      rejectedFields,
      bannerEn: 'Review these fields before I fill them.',
      bannerHi: 'फॉर्म में भरने से पहले इन फ़ील्ड्स की समीक्षा करें।',
    };
  }

  /** Issues a short-lived one-use grant bound to session, service, exact payload digest, attachment digests, revision & destination */
  public issueOneUseGrant(params: {
    sessionHash: string;
    serviceId: string;
    environment: DeploymentPolicyMode;
    action: 'fill_fields' | 'submit_application';
    taskRevision: number;
    fields: Record<string, string>;
    attachmentDigests: string[];
    ttlMs?: number;
    overridePracticeOrigin?: string;
  }): OneUseActionGrant {
    const cap = this.getPortalCapabilities({
      serviceId: params.serviceId,
      environment: params.environment,
      overridePracticeOrigin: params.overridePracticeOrigin,
    });
    if (
      params.action === 'submit_application' &&
      cap.highestCapability !== 'authorized_submission' &&
      cap.highestCapability !== 'practice'
    ) {
      throw new Error(
        `SUBMISSION_NOT_PERMITTED: ${params.serviceId} supports "${cap.highestCapability}" only (0 external writes).`,
      );
    }
    if (
      params.action === 'fill_fields' &&
      cap.highestCapability !== 'assisted_entry' &&
      cap.highestCapability !== 'practice'
    ) {
      throw new Error(`FILL_NOT_PERMITTED: ${params.serviceId} does not allow automated field entry.`);
    }

    const filteredFields: Record<string, string> = {};
    for (const k of cap.allowedFillFields) {
      if (params.fields[k] !== undefined) {
        filteredFields[k] = params.fields[k]!;
      }
    }

    const now = this.clock();
    const grantId = `grant_${randomBytes(16).toString('hex')}`;
    const grant: OneUseActionGrant = {
      grantId,
      sessionHash: params.sessionHash,
      serviceId: params.serviceId,
      destinationOrigin: cap.verifiedOrigin,
      action: params.action,
      taskRevision: params.taskRevision,
      payloadDigest: computeCanonicalPayloadDigest(filteredFields, params.attachmentDigests),
      attachmentDigests: [...params.attachmentDigests],
      createdAtMs: now,
      expiresAtMs: now + (params.ttlMs ?? 180_000),
      consumed: false,
      canceled: false,
    };
    this.grants.set(grantId, grant);
    return structuredClone(grant);
  }

  public cancelGrant(grantId: string, sessionHash: string): { status: PortalOperationStatus; writesPerformed: 0 } {
    const grant = this.grants.get(grantId);
    if (grant && grant.sessionHash === sessionHash) {
      grant.canceled = true;
    }
    return {
      status: 'canceled_before_dispatch',
      writesPerformed: 0,
    };
  }

  private verifyAndConsumeOneUseGrant(params: {
    grantId: string;
    sessionHash: string;
    serviceId: string;
    expectedAction: 'fill_fields' | 'submit_application';
    currentTaskRevision: number;
    destinationOrigin: string;
    fields: Record<string, string>;
    attachmentDigests: string[];
  }): OneUseActionGrant {
    const grant = this.grants.get(params.grantId);
    if (!grant) {
      throw new Error('GRANT_NOT_FOUND');
    }
    if (grant.sessionHash !== params.sessionHash) {
      throw new Error('CROSS_SESSION_GRANT_FORBIDDEN');
    }
    if (grant.canceled) {
      throw new Error('GRANT_CANCELED');
    }
    if (grant.consumed) {
      throw new Error('GRANT_ALREADY_CONSUMED');
    }
    if (this.clock() >= grant.expiresAtMs) {
      throw new Error('GRANT_EXPIRED');
    }
    if (grant.action !== params.expectedAction || grant.serviceId !== params.serviceId) {
      throw new Error('GRANT_ACTION_OR_SERVICE_MISMATCH');
    }
    if (grant.destinationOrigin !== params.destinationOrigin) {
      throw new Error('GRANT_DESTINATION_CHANGED');
    }
    if (grant.taskRevision !== params.currentTaskRevision) {
      throw new Error('GRANT_REVISION_STALE');
    }
    const actualDigest = computeCanonicalPayloadDigest(params.fields, params.attachmentDigests);
    if (actualDigest !== grant.payloadDigest) {
      throw new Error('GRANT_PAYLOAD_DIGEST_MISMATCH');
    }
    grant.consumed = true;
    return grant;
  }

  /** Tool 7: fillApprovedFields */
  public fillApprovedFields(params: {
    grantId: string;
    sessionHash: string;
    serviceId: string;
    environment: DeploymentPolicyMode;
    currentTaskRevision: number;
    fields: Record<string, string>;
    attachmentDigests: string[];
    overridePracticeOrigin?: string;
  }) {
    const cap = this.getPortalCapabilities({
      serviceId: params.serviceId,
      environment: params.environment,
      overridePracticeOrigin: params.overridePracticeOrigin,
    });
    const allowedOnly: Record<string, string> = {};
    for (const k of cap.allowedFillFields) {
      if (params.fields[k] !== undefined) allowedOnly[k] = params.fields[k]!;
    }
    this.verifyAndConsumeOneUseGrant({
      grantId: params.grantId,
      sessionHash: params.sessionHash,
      serviceId: params.serviceId,
      expectedAction: 'fill_fields',
      currentTaskRevision: params.currentTaskRevision,
      destinationOrigin: cap.verifiedOrigin,
      fields: allowedOnly,
      attachmentDigests: params.attachmentDigests,
    });

    return {
      tool: 'fillApprovedFields' as const,
      filledFields: allowedOnly,
      destinationOrigin: cap.verifiedOrigin,
      submitted: false,
      writesPerformed: 0,
    };
  }

  /** Tool 8: previewSubmission */
  public previewSubmission(params: {
    serviceId: string;
    environment: DeploymentPolicyMode;
    taskRevision: number;
    fields: Record<string, string>;
    attachmentNames: string[];
    attachmentDigests: string[];
    overridePracticeOrigin?: string;
  }) {
    const cap = this.getPortalCapabilities({
      serviceId: params.serviceId,
      environment: params.environment,
      overridePracticeOrigin: params.overridePracticeOrigin,
    });
    if (cap.highestCapability !== 'authorized_submission' && cap.highestCapability !== 'practice') {
      return {
        tool: 'previewSubmission' as const,
        canSubmit: false,
        highestCapability: cap.highestCapability,
        authority: cap.issuer,
        destinationOrigin: cap.verifiedOrigin,
        verifiedPortalUrl: cap.verifiedPortalUrl,
        bannerEn: cap.userBannerEn,
        userNextStepEn: cap.userNextStepEn,
        externalWritesPerformed: 0,
      };
    }

    const allowedFields: Record<string, string> = {};
    for (const k of cap.allowedFillFields) {
      if (params.fields[k] !== undefined) allowedFields[k] = params.fields[k]!;
    }

    return {
      tool: 'previewSubmission' as const,
      canSubmit: true,
      isPracticeSandbox: cap.isFictionalPracticeSandbox,
      highestCapability: cap.highestCapability,
      authority: cap.issuer,
      destinationOrigin: cap.verifiedOrigin,
      applicationType: allowedFields.applicationType ?? 'standard',
      fieldsToSend: allowedFields,
      attachmentNames: [...params.attachmentNames],
      payloadDigest: computeCanonicalPayloadDigest(allowedFields, params.attachmentDigests),
      chargeInr: 0,
      mandatoryDeclarationNoteEn: cap.isFictionalPracticeSandbox
        ? 'Fictional practice sandbox only — no real government application will be filed.'
        : 'Confirm official submission details carefully; a local reset cannot recall a sent application.',
      confirmLabelEn: cap.isFictionalPracticeSandbox
        ? 'Submit to River Public Library Sandbox (Practice)'
        : `Submit to ${cap.issuer}`,
    };
  }

  /** Tool 9: submitAuthorizedApplication — real HTTP POST against controlled endpoint with idempotency & post-dispatch timeout guard */
  public async submitAuthorizedApplication(params: {
    operationId: string;
    grantId: string;
    sessionHash: string;
    serviceId: string;
    environment: DeploymentPolicyMode;
    currentTaskRevision: number;
    fields: Record<string, string>;
    attachmentNames: string[];
    attachmentDigests: string[];
    explicitFinalConfirmationClick: boolean;
    simulatePostSendTimeout?: boolean;
    overridePracticeOrigin?: string;
  }): Promise<AgenticOperationRecord> {
    if (!params.explicitFinalConfirmationClick) {
      throw new Error('DELIBERATE_FINAL_CONFIRMATION_REQUIRED');
    }

    // Idempotent double-click check BEFORE consuming a second grant or sending a duplicate write!
    const existingOp = this.operations.get(params.operationId);
    if (existingOp) {
      if (existingOp.sessionHash !== params.sessionHash) {
        throw new Error('CROSS_SESSION_OPERATION_FORBIDDEN');
      }
      return structuredClone(existingOp);
    }

    const cap = this.getPortalCapabilities({
      serviceId: params.serviceId,
      environment: params.environment,
      overridePracticeOrigin: params.overridePracticeOrigin,
    });

    if (cap.highestCapability !== 'authorized_submission' && cap.highestCapability !== 'practice') {
      throw new Error(
        `SUBMISSION_UNSUPPORTED_FOR_SERVICE: ${params.serviceId} supports "${cap.highestCapability}" only (0 writes).`,
      );
    }

    const allowedFields: Record<string, string> = {};
    for (const k of cap.allowedFillFields) {
      if (params.fields[k] !== undefined) allowedFields[k] = params.fields[k]!;
    }

    const grant = this.verifyAndConsumeOneUseGrant({
      grantId: params.grantId,
      sessionHash: params.sessionHash,
      serviceId: params.serviceId,
      expectedAction: 'submit_application',
      currentTaskRevision: params.currentTaskRevision,
      destinationOrigin: cap.verifiedOrigin,
      fields: allowedFields,
      attachmentDigests: params.attachmentDigests,
    });

    const inProgress: AgenticOperationRecord = {
      operationId: params.operationId,
      sessionHash: params.sessionHash,
      serviceId: params.serviceId,
      destinationOrigin: cap.verifiedOrigin,
      isPracticeSandbox: cap.isFictionalPracticeSandbox,
      status: 'in_progress',
      payloadDigest: grant.payloadDigest,
      fields: allowedFields,
      attachmentNames: [...params.attachmentNames],
      receiptCode: null,
      messageEn: 'Submitting request...',
      messageHi: 'अनुरोध भेजा जा रहा है...',
      updatedAtMs: this.clock(),
    };
    this.operations.set(params.operationId, inProgress);

    // Dispatch actual HTTP POST to the controlled sandbox server (/river-library/submit)
    const submitUrl = `${cap.verifiedOrigin}/river-library/submit`;
    const formBody = new URLSearchParams({
      operationId: params.operationId,
      applicationType: allowedFields.applicationType ?? 'adult_new',
      branchPreference: allowedFields.branchPreference ?? 'central_river',
      attachmentName: params.attachmentNames[0] ?? 'none',
    });

    try {
      const res = await fetch(submitUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody.toString(),
      });

      if (params.simulatePostSendTimeout) {
        const unknownRec: AgenticOperationRecord = {
          ...inProgress,
          status: 'unknown',
          receiptCode: null,
          messageEn:
            'I couldn’t confirm whether the portal received it. Please check the status before submitting again.',
          messageHi:
            'पोर्टल को आवेदन मिला या नहीं, इसकी पुष्टि नहीं हो सकी। दोबारा भेजने से पहले कृपया स्थिति जांचें।',
          updatedAtMs: this.clock(),
        };
        this.operations.set(params.operationId, unknownRec);
        return structuredClone(unknownRec);
      }

      const html = await res.text();
      // Never confuse a login screen or missing receipt marker with acceptance!
      const receiptMatch = html.match(/Practice Receipt ID:<\/strong>\s*([A-Z0-9-]+)/i);
      if (!res.ok || !receiptMatch?.[1] || /data-navi-signin-page="true"/i.test(html)) {
        const rejectedRec: AgenticOperationRecord = {
          ...inProgress,
          status: 'rejected',
          receiptCode: null,
          messageEn: 'Portal did not return a valid receipt confirmation.',
          messageHi: 'पोर्टल से वैध पावती प्राप्त नहीं हुई।',
          updatedAtMs: this.clock(),
        };
        this.operations.set(params.operationId, rejectedRec);
        return structuredClone(rejectedRec);
      }

      const receiptCode = receiptMatch[1];
      const acceptedRec: AgenticOperationRecord = {
        ...inProgress,
        status: 'accepted_with_receipt',
        receiptCode,
        messageEn: cap.isFictionalPracticeSandbox
          ? `Practice completed (${receiptCode}). No government application was filed.`
          : `Submitted to ${cap.issuer}. Official receipt reference: ${receiptCode}.`,
        messageHi: cap.isFictionalPracticeSandbox
          ? `अभ्यास पूरा हुआ (${receiptCode})। कोई सरकारी आवेदन जमा नहीं किया गया।`
          : `${cap.issuer} को जमा किया गया। पावती संदर्भ: ${receiptCode}।`,
        updatedAtMs: this.clock(),
      };
      this.operations.set(params.operationId, acceptedRec);
      return structuredClone(acceptedRec);
    } catch {
      const unknownRec: AgenticOperationRecord = {
        ...inProgress,
        status: 'unknown',
        receiptCode: null,
        messageEn:
          'I couldn’t confirm whether the portal received it. Please check the status before submitting again.',
        messageHi:
          'पोर्टल को आवेदन मिला या नहीं, इसकी पुष्टि नहीं हो सकी। दोबारा भेजने से पहले कृपया स्थिति जांचें।',
        updatedAtMs: this.clock(),
      };
      this.operations.set(params.operationId, unknownRec);
      return structuredClone(unknownRec);
    }
  }

  /** Tool 10: checkReceipt — reconciles unknown status via safe GET lookup without resubmitting */
  public async checkReceipt(params: {
    operationId: string;
    sessionHash: string;
  }): Promise<AgenticOperationRecord | null> {
    const existing = this.operations.get(params.operationId);
    if (!existing) return null;
    if (existing.sessionHash !== params.sessionHash) {
      throw new Error('CROSS_SESSION_RECEIPT_FORBIDDEN');
    }

    if (existing.status === 'unknown') {
      const statusUrl = `${existing.destinationOrigin}/river-library/status?operationId=${encodeURIComponent(
        params.operationId,
      )}`;
      const res = await fetch(statusUrl, { method: 'GET' });
      if (res.ok) {
        const data = (await res.json()) as {
          found?: boolean;
          receipt?: { receiptCode?: string };
        };
        if (data.found && data.receipt?.receiptCode) {
          existing.status = 'accepted_with_receipt';
          existing.receiptCode = data.receipt.receiptCode;
          existing.messageEn = existing.isPracticeSandbox
            ? `Practice completed (${data.receipt.receiptCode} confirmed via status lookup). No government application was filed.`
            : `Receipt ${data.receipt.receiptCode} confirmed via status lookup.`;
          existing.messageHi = existing.isPracticeSandbox
            ? `स्थिति जाँच से अभ्यास रसीद (${data.receipt.receiptCode}) की पुष्टि हुई। कोई सरकारी आवेदन जमा नहीं हुआ।`
            : `स्थिति जाँच से रसीद ${data.receipt.receiptCode} की पुष्टि हुई।`;
          existing.updatedAtMs = this.clock();
        }
      }
    }
    return structuredClone(existing);
  }

  public purgeSessionOperations(sessionHash: string): void {
    for (const [k, g] of this.grants.entries()) {
      if (g.sessionHash === sessionHash) this.grants.delete(k);
    }
    for (const [k, op] of this.operations.entries()) {
      if (op.sessionHash === sessionHash) this.operations.delete(k);
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __NAVI_AI_AGENTIC_PORTAL_RUNTIME__: AgenticPortalToolRuntime | undefined;
}

export function getActiveAgenticPortalRuntime(): AgenticPortalToolRuntime {
  if (!globalThis.__NAVI_AI_AGENTIC_PORTAL_RUNTIME__) {
    globalThis.__NAVI_AI_AGENTIC_PORTAL_RUNTIME__ = new AgenticPortalToolRuntime();
  }
  return globalThis.__NAVI_AI_AGENTIC_PORTAL_RUNTIME__;
}
