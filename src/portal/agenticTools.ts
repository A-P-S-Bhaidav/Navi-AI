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
  secondaryOfficialUrl?: string;
  allowedEnvironments: readonly DeploymentPolicyMode[];
  highestCapability: HighestPortalCapability;
  hasSelfPacedGuide?: boolean;
  hasAuthorizedSubmissionConnector: boolean;
  isFictionalPracticeSandbox: boolean;
  allowedFillFields: readonly string[];
  allowedAttachmentExtensions: readonly string[];
  userBannerEn: string;
  userBannerHi: string;
  userNextStepEn: string;
  userNextStepHi: string;
}

export interface PreparationDraftArtifact {
  draftId: string;
  serviceId: string;
  serviceTitleEn: string;
  serviceTitleHi: string;
  taskRevision: number;
  status: 'active' | 'withdrawn';
  assumptionsEn: string[];
  assumptionsHi: string[];
  confirmedFactsEn: string[];
  confirmedFactsHi: string[];
  documentsAvailableEn: string[];
  documentsAvailableHi: string[];
  documentsMissingOrToVerifyEn: string[];
  documentsMissingOrToVerifyHi: string[];
  unresolvedItemsEn: string[];
  unresolvedItemsHi: string[];
  userEnteredPrivateFieldsEn: string[];
  userEnteredPrivateFieldsHi: string[];
  officialDestinationLabelEn: string;
  officialDestinationLabelHi: string;
  officialDestinationUrl: string | null;
  nextActionEn: string;
  nextActionHi: string;
}

export interface AuthoritativeActionAvailability {
  guidance: boolean;
  reviewDraft: boolean;
  guideBesideForm: boolean;
  followCurrentPage: boolean;
  fillReviewedFields: boolean;
  attachSelectedFile: boolean;
  submitForReview: boolean;
  practiceSubmission: boolean;
  guidanceOnlyLocked: boolean;
  activeServiceId: string | null;
  activeServiceLabelEn: string | null;
  activeServiceLabelHi: string | null;
  officialEntryUrl: string | null;
  summaryEn: string;
  summaryHi: string;
  conciseSpeechEn: string;
  conciseSpeechHi: string;
}

export const VERSIONED_PORTAL_CAPABILITY_REGISTRY: readonly VersionedServiceCapabilityEntry[] = [
  {
    adapterVersion: 'rev4.0',
    issuer: 'Ministry of External Affairs (CPV Division) · Passport Seva',
    serviceId: 'in-passport-adult-fresh',
    variant: 'adult_fresh_india',
    verifiedOrigin: 'https://www.passportindia.gov.in',
    verifiedPortalUrl: 'https://www.passportindia.gov.in/',
    allowedEnvironments: ['general', 'simulation'],
    highestCapability: 'draft',
    hasSelfPacedGuide: false,
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'Private preparation draft ready. Nothing has been sent.',
    userBannerHi: 'निजी तैयारी मसौदा तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Open www.passportindia.gov.in yourself, sign in to your Passport Seva account, enter your form details, pay the official fee, and book a PSK/POPSK slot.',
    userNextStepHi:
      'www.passportindia.gov.in खोलें, स्वयं साइन-इन करें, विवरण दर्ज कर शुल्क भुगतान और PSK अपॉइंटमेंट बुक करें।',
  },
  {
    adapterVersion: 'rev4.0',
    issuer: 'Income Tax Department · UTIITSL / Protean PAN Services',
    serviceId: 'in-pan-individual-correction',
    variant: 'individual_correction',
    verifiedOrigin: 'https://www.pan.utiitsl.com',
    verifiedPortalUrl: 'https://www.pan.utiitsl.com/csf.html',
    secondaryOfficialUrl: 'https://www.incometax.gov.in/iec/foportal/',
    allowedEnvironments: ['general', 'simulation'],
    highestCapability: 'draft',
    hasSelfPacedGuide: true,
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'Private preparation draft ready. Nothing has been sent.',
    userBannerHi: 'निजी तैयारी मसौदा तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Open UTIITSL PAN correction services (www.pan.utiitsl.com/csf.html) or www.incometax.gov.in yourself, sign in, enter private IDs/OTPs, attach supporting documents, and submit.',
    userNextStepHi:
      'UTIITSL पैन सुधार पृष्ठ (www.pan.utiitsl.com/csf.html) या www.incometax.gov.in स्वयं खोलें, निजी विवरण व OTP दर्ज करें और दस्तावेज़ अपलोड कर जमा करें।',
  },
  {
    adapterVersion: 'rev4.0',
    issuer: 'Unique Identification Authority of India (UIDAI)',
    serviceId: 'uidai-aadhaar-name-update',
    variant: 'name_update_route_verification',
    verifiedOrigin: 'https://uidai.gov.in',
    verifiedPortalUrl: 'https://uidai.gov.in/',
    allowedEnvironments: ['general', 'simulation'],
    highestCapability: 'guidance',
    hasSelfPacedGuide: true,
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'UIDAI update route guidance ready. Nothing has been sent.',
    userBannerHi: 'UIDAI अपडेट मार्ग तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Check uidai.gov.in for current online vs Aadhaar Seva Kendra in-person name update rules before sharing documents, and complete verification directly with UIDAI.',
    userNextStepHi:
      'दस्तावेज़ साझा करने से पहले uidai.gov.in पर वर्तमान नाम अपडेट नियम और आधार केंद्र आवश्यकता जांचें।',
  },
  {
    adapterVersion: 'rev4.0',
    issuer: 'Department of Women and Child Development, GNCTD',
    serviceId: 'delhi-wcd-widow-new',
    variant: 'widow_new',
    verifiedOrigin: 'https://edistrict.delhigovt.nic.in',
    verifiedPortalUrl: 'https://edistrict.delhigovt.nic.in/',
    allowedEnvironments: ['competition', 'general', 'simulation'],
    highestCapability: 'draft',
    hasSelfPacedGuide: false,
    hasAuthorizedSubmissionConnector: false,
    isFictionalPracticeSandbox: false,
    allowedFillFields: [],
    allowedAttachmentExtensions: [],
    userBannerEn: 'Private preparation draft ready. Nothing has been sent.',
    userBannerHi: 'निजी तैयारी मसौदा तैयार है। कुछ भी भेजा नहीं गया है।',
    userNextStepEn:
      'Open edistrict.delhigovt.nic.in yourself, sign in, upload self-attested copies, and complete official submission.',
    userNextStepHi:
      'edistrict.delhigovt.nic.in खोलें, स्वयं साइन-इन करें और स्व-सत्यापित दस्तावेज़ अपलोड कर आवेदन जमा करें।',
  },
  {
    adapterVersion: 'rev4.0',
    issuer: 'River Public Library Board (Isolated Practice Sandbox)',
    serviceId: 'river-library-membership',
    variant: 'replacement_or_new_practice',
    verifiedOrigin: 'http://127.0.0.1:3200',
    verifiedPortalUrl: 'http://127.0.0.1:3200/river-library/apply?step=1',
    allowedEnvironments: ['simulation'],
    highestCapability: 'practice',
    hasSelfPacedGuide: true,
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

  public cancelActiveGrantsForSession(sessionHash: string): number {
    let canceledCount = 0;
    for (const g of this.grants.values()) {
      if (g.sessionHash === sessionHash && !g.consumed && !g.canceled) {
        g.canceled = true;
        canceledCount += 1;
      }
    }
    return canceledCount;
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

/**
 * Single authoritative capability resolver used across chat replies, "What all can you do?",
 * voice summaries, action buttons, and server dispatches (ANTIGRAVITY-NEXT.md Section 4).
 */
export function resolveAuthoritativeSessionCapabilities(params: {
  environment: DeploymentPolicyMode;
  allowLocalDocumentReview: boolean;
  allowPortalGuidance: boolean;
  allowExtensionPairing: boolean;
  allowPracticePortalSimulator: boolean;
  activeServiceId?: string | null;
  activeServiceLabelEn?: string | null;
  activeServiceLabelHi?: string | null;
  hasActivePreparationDraft?: boolean;
  guidanceOnlyLocked?: boolean;
  pairedTabConnected?: boolean;
  pairedTabOriginMatches?: boolean;
  pairedFormVersionMatches?: boolean;
  hasApprovedFieldPreview?: boolean;
  overridePracticeOrigin?: string;
}): AuthoritativeActionAvailability {
  const runtime = getActiveAgenticPortalRuntime();
  const svcId = params.activeServiceId ?? null;
  const entry = svcId
    ? runtime.getPortalCapabilities({
        serviceId: svcId,
        environment: params.environment,
        overridePracticeOrigin: params.overridePracticeOrigin,
      })
    : null;

  const locked = Boolean(params.guidanceOnlyLocked);
  const reviewDraft = Boolean(params.hasActivePreparationDraft);
  const guideBesideForm = Boolean(
    params.allowPortalGuidance &&
      (entry?.hasSelfPacedGuide ||
        svcId === 'in-pan-individual-correction' ||
        svcId === 'uidai-aadhaar-name-update' ||
        (params.environment === 'simulation' && svcId === 'river-library-membership')),
  );
  const tabLiveValid = Boolean(
    !locked &&
      params.allowExtensionPairing &&
      params.pairedTabConnected &&
      params.pairedTabOriginMatches &&
      params.pairedFormVersionMatches,
  );
  const followCurrentPage = tabLiveValid;
  const fillReviewedFields = Boolean(
    tabLiveValid &&
      entry &&
      entry.allowedFillFields.length > 0 &&
      params.hasApprovedFieldPreview,
  );
  const attachSelectedFile = false;
  const submitForReview = Boolean(
    !locked && entry?.hasAuthorizedSubmissionConnector === true,
  );
  const practiceSubmission = Boolean(
    !locked &&
      params.environment === 'simulation' &&
      params.allowPracticePortalSimulator &&
      entry?.isFictionalPracticeSandbox === true,
  );

  let en =
    'I can answer questions, translate, draft letters and help compare paperwork or prepare a document checklist.';
  let hi =
    'मैं सवालों के जवाब दे सकता हूँ, अनुवाद कर सकता हूँ, पत्र लिखने और दस्तावेज़ों की तुलना या सूची बनाने में मदद कर सकता हूँ।';

  if (params.allowLocalDocumentReview) {
    en += ' You can review a file locally on this device.';
    hi += ' आप इसी डिवाइस पर फ़ाइल की जाँच कर सकते हैं।';
  }

  if (locked) {
    en +=
      ' Per your instruction, I am locked to read-only guidance—no automated form actions or pairing grants are active.';
    hi +=
      ' आपके निर्देश के अनुसार मैं केवल मार्गदर्शन मोड में हूँ—कोई स्वचालित फ़ॉर्म क्रिया सक्रिय नहीं है।';
  } else if (followCurrentPage && entry?.isFictionalPracticeSandbox) {
    en +=
      ' Your controlled practice tab is connected: I can follow approved step changes and fill reviewed non-sensitive fields after your preview, while you control sign-in, attachments, tokens and practice confirmation.';
    hi +=
      ' आपका अभ्यास टैब जुड़ा हुआ है: मैं स्वीकृत चरण बदलाव देख सकता हूँ और आपकी समीक्षा के बाद गैर-संवेदनशील फ़ील्ड भर सकता हूँ, जबकि साइन-इन, फ़ाइल और अंतिम पुष्टि आप नियंत्रित करते हैं।';
  } else if (params.allowPortalGuidance) {
    if (svcId === 'in-pan-individual-correction') {
      en +=
        ' For this PAN correction, I can stay beside you with a step-by-step guide while you fill out the official form. You control the official site, including sign-in, uploads and submission.';
      hi +=
        ' इस पैन सुधार के लिए मैं चरण-दर-चरण गाइड के साथ आपके साथ रह सकता हूँ। आधिकारिक साइट पर लॉग इन, दस्तावेज़ अपलोड और आवेदन जमा आप खुद करेंगे।';
    } else if (svcId === 'uidai-aadhaar-name-update') {
      en +=
        ' For Aadhaar name updates, I can help you check UIDAI’s current online and centre options. You control the official site, verification and documents.';
      hi +=
        ' आधार नाम अपडेट के लिए मैं UIDAI के वर्तमान विकल्प समझने में मदद कर सकता हूँ। आधिकारिक साइट और सत्यापन आप खुद नियंत्रित करेंगे।';
    } else if (params.environment === 'simulation' && params.allowPracticePortalSimulator) {
      en +=
        ' On the local practice simulator, you can connect the practice tab to test live step tracking and reviewed field entry. On real government sites, you control sign-in, uploads and submission.';
      hi +=
        ' स्थानीय अभ्यास सिम्युलेटर पर आप टैब जोड़कर लाइव चरण और समीक्षित फ़ील्ड भरने का अभ्यास कर सकते हैं। वास्तविक सरकारी साइटों पर साइन-इन और सबमिशन आप खुद करते हैं।';
    } else {
      en +=
        ' I can walk you through a PAN correction or help you find the Aadhaar update route. You control the official site, including sign-in, uploads and submission.';
      hi +=
        ' मैं पैन सुधार के चरण या आधार अपडेट का रास्ता बता सकता हूँ। आधिकारिक साइट पर लॉग इन, दस्तावेज़ अपलोड और आवेदन जमा आप खुद करेंगे।';
    }
  }

  return {
    guidance: true,
    reviewDraft,
    guideBesideForm,
    followCurrentPage,
    fillReviewedFields,
    attachSelectedFile,
    submitForReview,
    practiceSubmission,
    guidanceOnlyLocked: locked,
    activeServiceId: svcId,
    activeServiceLabelEn: params.activeServiceLabelEn ?? null,
    activeServiceLabelHi: params.activeServiceLabelHi ?? null,
    officialEntryUrl: entry?.verifiedPortalUrl ?? null,
    summaryEn: en,
    summaryHi: hi,
    conciseSpeechEn: en,
    conciseSpeechHi: hi,
  };
}

/**
 * Builds a truthful, task-scoped private preparation draft artifact (ANTIGRAVITY-NEXT.md Section 6).
 */
export function buildCorrectionPreparationDraft(params: {
  target: 'pan' | 'aadhaar';
  taskRevision: number;
  referenceDocConfirmed?: 'aadhaar' | 'pan' | 'school_certificate' | null;
  confirmedDocs?: readonly string[];
}): PreparationDraftArtifact {
  if (params.target === 'pan') {
    const hasAadhaarRef = params.referenceDocConfirmed === 'aadhaar';
    const availEn = [
      ...(hasAadhaarRef ? ['Aadhaar card reported as carrying the intended spelling'] : []),
      ...(params.confirmedDocs ?? []),
    ];
    const availHi = [
      ...(hasAadhaarRef ? ['सही नाम की वर्तनी के लिए आधार कार्ड बताया गया'] : []),
      ...(params.confirmedDocs ?? []),
    ];
    return {
      draftId: `draft_pan_r${params.taskRevision}`,
      serviceId: 'in-pan-individual-correction',
      serviceTitleEn: 'PAN Name Correction — Private Preparation Draft',
      serviceTitleHi: 'पैन नाम सुधार — निजी तैयारी मसौदा',
      taskRevision: params.taskRevision,
      status: 'active',
      assumptionsEn: [
        'Existing PAN holder requesting name correction under Income-tax Rule 114(4) (not a first-time Form 49A application).',
      ],
      assumptionsHi: [
        'आयकर नियम 114(4) के तहत मौजूदा पैन में नाम सुधार (नया Form 49A आवंटन नहीं)।',
      ],
      confirmedFactsEn: [
        'Record to correct: PAN card',
        ...(hasAadhaarRef ? ['Reference record reported right by user: Aadhaar card'] : []),
      ],
      confirmedFactsHi: [
        'सुधार वाला दस्तावेज़: पैन कार्ड',
        ...(hasAadhaarRef ? ['उपयोगकर्ता द्वारा सही बताया गया संदर्भ दस्तावेज़: आधार कार्ड'] : []),
      ],
      documentsAvailableEn: availEn,
      documentsAvailableHi: availHi,
      documentsMissingOrToVerifyEn: [
        'Copy of existing PAN card or PAN allotment letter (Proof of PAN)',
        ...(hasAadhaarRef
          ? []
          : ['Listed Proof of Identity carrying your exact corrected name (e.g., Aadhaar, Voter ID, Passport, or Driving Licence)']),
        'Proof of Address (<= 90 days if utility bill/bank statement) & Proof of Date of Birth',
        'Marriage certificate / Official Gazette if changing a full or post-marriage name',
      ],
      documentsMissingOrToVerifyHi: [
        'मौजूदा पैन कार्ड की कॉपी या आवंटन पत्र (Proof of PAN)',
        ...(hasAadhaarRef
          ? []
          : ['सही नाम दर्शाने वाला मान्य पहचान प्रमाण (जैसे आधार, वोटर आईडी, पासपोर्ट या ड्राइविंग लाइसेंस)']),
        'पते का प्रमाण और जन्मतिथि का प्रमाण',
        'पूर्ण या विवाह उपरांत नाम बदलाव होने पर विवाह प्रमाणपत्र / गजट अधिसूचना',
      ],
      unresolvedItemsEn: [
        'Whether your correction is a minor spelling fix or a substantial name change, and whether Aadhaar mobile OTP / e-KYC is active.',
      ],
      unresolvedItemsHi: [
        'क्या यह मामूली वर्तनी सुधार है या पूर्ण नाम परिवर्तन, और क्या आधार मोबाइल OTP / e-KYC चालू है।',
      ],
      userEnteredPrivateFieldsEn: [
        'Existing 10-character PAN number',
        'Exact corrected name spelling & Date of Birth',
        'Aadhaar number / OTP / e-KYC authentication',
        'Supporting file upload, fee payment, and final signature/submission',
      ],
      userEnteredPrivateFieldsHi: [
        'मौजूदा 10-अंकीय पैन संख्या',
        'सही नाम की वर्तनी और जन्मतिथि',
        'आधार संख्या / OTP / e-KYC सत्यापन',
        'दस्तावेज़ अपलोड, शुल्क भुगतान और अंतिम सबमिशन',
      ],
      officialDestinationLabelEn: 'UTIITSL PAN Correction Services (or Income Tax e-Filing portal)',
      officialDestinationLabelHi: 'UTIITSL पैन सुधार पोर्टल (या आयकर ई-फाइलिंग पोर्टल)',
      officialDestinationUrl: 'https://www.pan.utiitsl.com/csf.html',
      nextActionEn:
        'Review required documents or open UTIITSL’s PAN correction page while keeping the 6-step guide beside you.',
      nextActionHi:
        'आवश्यक दस्तावेज़ जांचें या 6-चरणीय गाइड के साथ UTIITSL पैन सुधार पृष्ठ खोलें।',
    };
  }

  return {
    draftId: `draft_aadhaar_r${params.taskRevision}`,
    serviceId: 'uidai-aadhaar-name-update',
    serviceTitleEn: 'Aadhaar Name Update Route — Private Preparation Draft',
    serviceTitleHi: 'आधार नाम अपडेट विकल्प — निजी तैयारी मसौदा',
    taskRevision: params.taskRevision,
    status: 'active',
    assumptionsEn: [
      'Existing Aadhaar holder checking UIDAI name update rules (distinct from a simple document refresh or address update).',
    ],
    assumptionsHi: [
      'मौजूदा आधार धारक द्वारा नाम सुधार नियमों की जाँच (साधारण दस्तावेज़ अपडेट या पता बदलाव से अलग)।',
    ],
    confirmedFactsEn: [
      'Record to check/update: Aadhaar',
      ...(params.referenceDocConfirmed === 'pan'
        ? ['User reported PAN spelling is right']
        : []),
    ],
    confirmedFactsHi: [
      'जाँच/सुधार वाला दस्तावेज़: आधार',
      ...(params.referenceDocConfirmed === 'pan'
        ? ['उपयोगकर्ता द्वारा पैन की वर्तनी सही बताई गई']
        : []),
    ],
    documentsAvailableEn: [...(params.confirmedDocs ?? [])],
    documentsAvailableHi: [...(params.confirmedDocs ?? [])],
    documentsMissingOrToVerifyEn: [
      'UIDAI-accepted Proof of Identity (POI) carrying the exact target name and photograph',
    ],
    documentsMissingOrToVerifyHi: [
      'UIDAI की वर्तमान सूची के अनुसार सही नाम व फोटो वाला मान्य पहचान प्रमाण (POI)',
    ],
    unresolvedItemsEn: [
      'Whether UIDAI currently requires an in-person Aadhaar Seva Kendra visit for your name update.',
    ],
    unresolvedItemsHi: [
      'क्या वर्तमान UIDAI नियमों के तहत आपके नाम सुधार के लिए आधार सेवा केंद्र जाना आवश्यक है।',
    ],
    userEnteredPrivateFieldsEn: [
      '12-digit Aadhaar number / Virtual ID',
      'Registered mobile OTP or in-person biometric verification at Aadhaar Seva Kendra',
      'Original supporting POI upload or centre verification',
    ],
    userEnteredPrivateFieldsHi: [
      '12-अंकीय आधार संख्या / वर्चुअल आईडी',
      'पंजीकृत मोबाइल OTP या आधार केंद्र पर बायोमेट्रिक सत्यापन',
      'मूल पहचान प्रमाण की प्रस्तुति या अपलोड',
    ],
    officialDestinationLabelEn: 'Unique Identification Authority of India (uidai.gov.in)',
    officialDestinationLabelHi: 'भारतीय विशिष्ट पहचान प्राधिकरण (uidai.gov.in)',
    officialDestinationUrl: 'https://uidai.gov.in/',
    nextActionEn:
      'Open UIDAI (uidai.gov.in) to confirm current online vs Aadhaar Seva Kendra name update availability before travelling or uploading.',
    nextActionHi:
      'दस्तावेज़ अपलोड करने या जाने से पहले uidai.gov.in पर वर्तमान ऑनलाइन बनाम आधार केंद्र नियम जांचें।',
  };
}

/**
 * Builds a truthful, reviewable private preparation draft artifact for general/built-in services
 * (e.g., Passport Fresh/Re-issue, Delhi Widow Pension, River Library practice) so Navi never says
 * "draft ready" without an actual reviewable artifact.
 */
export function buildServicePreparationDraft(params: {
  serviceId: string;
  serviceTitleEn: string;
  serviceTitleHi: string;
  environment: DeploymentPolicyMode;
  taskRevision: number;
  confirmedFactsEn?: readonly string[];
  confirmedFactsHi?: readonly string[];
  documentsAvailableEn?: readonly string[];
  documentsAvailableHi?: readonly string[];
  documentsMissingEn?: readonly string[];
  documentsMissingHi?: readonly string[];
  overridePracticeOrigin?: string;
}): PreparationDraftArtifact {
  if (params.serviceId === 'in-pan-individual-correction') {
    return buildCorrectionPreparationDraft({
      target: 'pan',
      taskRevision: params.taskRevision,
      confirmedDocs: params.documentsAvailableEn,
    });
  }
  if (params.serviceId === 'uidai-aadhaar-name-update') {
    return buildCorrectionPreparationDraft({
      target: 'aadhaar',
      taskRevision: params.taskRevision,
      confirmedDocs: params.documentsAvailableEn,
    });
  }

  const cap = getActiveAgenticPortalRuntime().getPortalCapabilities({
    serviceId: params.serviceId.includes('passport') ? 'in-passport-adult-fresh' : params.serviceId,
    environment: params.environment,
    overridePracticeOrigin: params.overridePracticeOrigin,
  });

  const isPassport = params.serviceId.includes('passport');
  const isReissue = params.serviceId === 'passport_reissue_india';

  return {
    draftId: `draft_${params.serviceId.replace(/[^a-z0-9]/gi, '_')}_r${params.taskRevision}`,
    serviceId: params.serviceId,
    serviceTitleEn: `${params.serviceTitleEn} — Private Preparation Draft`,
    serviceTitleHi: `${params.serviceTitleHi} — निजी तैयारी मसौदा`,
    taskRevision: params.taskRevision,
    status: 'active',
    assumptionsEn: [
      isReissue
        ? 'Passport Re-issue applicant preparing documents before signing in on Passport Seva.'
        : isPassport
          ? 'First-time Adult Indian Passport applicant preparing documents before signing in on Passport Seva.'
          : `Private preparation summary for ${params.serviceTitleEn} (0 official writes performed).`,
    ],
    assumptionsHi: [
      isReissue
        ? 'पासपोर्ट सेवा पर साइन-इन से पहले पासपोर्ट री-इश्यू दस्तावेज़ों की निजी तैयारी।'
        : isPassport
          ? 'पासपोर्ट सेवा पर साइन-इन से पहले नए वयस्क भारतीय पासपोर्ट की निजी तैयारी।'
          : `${params.serviceTitleHi} के लिए निजी तैयारी सारांश (0 बाहरी सबमिशन)।`,
    ],
    confirmedFactsEn:
      params.confirmedFactsEn && params.confirmedFactsEn.length > 0
        ? [...params.confirmedFactsEn]
        : [`Selected application: ${params.serviceTitleEn}`],
    confirmedFactsHi:
      params.confirmedFactsHi && params.confirmedFactsHi.length > 0
        ? [...params.confirmedFactsHi]
        : [`चयनित आवेदन: ${params.serviceTitleHi}`],
    documentsAvailableEn: [...(params.documentsAvailableEn ?? [])],
    documentsAvailableHi: [...(params.documentsAvailableHi ?? [])],
    documentsMissingOrToVerifyEn:
      params.documentsMissingEn && params.documentsMissingEn.length > 0
        ? [...params.documentsMissingEn]
        : isPassport
          ? [
              isReissue
                ? 'Original existing passport (or police report / particulars if lost/damaged)'
                : 'Proof of Date of Birth carrying your exact legal name',
              'Current Proof of Present Address carrying matching particulars',
              'Originals required in person at Passport Seva Kendra (PSK / POPSK)',
            ]
          : ['Check required original and self-attested supporting documents on the official portal.'],
    documentsMissingOrToVerifyHi:
      params.documentsMissingHi && params.documentsMissingHi.length > 0
        ? [...params.documentsMissingHi]
        : isPassport
          ? [
              isReissue
                ? 'मौजूदा मूल पासपोर्ट (या खोने/क्षतिग्रस्त होने पर पुलिस रिपोर्ट)'
                : 'सही नाम दर्शाने वाला जन्मतिथि का प्रमाण',
              'वर्तमान पते का मान्य प्रमाण',
              'पासपोर्ट सेवा केंद्र (PSK / POPSK) पर मूल दस्तावेज़ों का सत्यापन',
            ]
          : ['आधिकारिक पोर्टल पर आवश्यक मूल एवं स्व-सत्यापित दस्तावेज़ों की सूची जांचें।'],
    unresolvedItemsEn: isPassport
      ? ['Online fee payment and PSK / POPSK appointment slot selection on Passport Seva.']
      : ['Final eligibility and document verification by the issuing authority.'],
    unresolvedItemsHi: isPassport
      ? ['पासपोर्ट सेवा पर ऑनलाइन शुल्क भुगतान और PSK / POPSK अपॉइंटमेंट स्लॉट चयन।']
      : ['संबंधित प्राधिकरण द्वारा अंतिम पात्रता और दस्तावेज़ सत्यापन।'],
    userEnteredPrivateFieldsEn: [
      'Official portal sign-in credentials, password, CAPTCHA, and OTP',
      'Full legal name, ID numbers, address, fee payment, and final submission',
    ],
    userEnteredPrivateFieldsHi: [
      'आधिकारिक पोर्टल साइन-इन, पासवर्ड, CAPTCHA और OTP',
      'पूरा नाम, पहचान संख्या, पता, शुल्क भुगतान और अंतिम सबमिशन',
    ],
    officialDestinationLabelEn: cap.issuer,
    officialDestinationLabelHi: cap.issuer,
    officialDestinationUrl: cap.verifiedPortalUrl || null,
    nextActionEn: cap.userNextStepEn,
    nextActionHi: cap.userNextStepHi,
  };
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
