import { z } from 'zod';

// Reject executable expressions or script injection patterns inside pack data
const FORBIDDEN_CODE_PATTERN = /(\beval\s*\(|\bnew\s+Function\s*\(|<script\b|javascript:|=>|\$\{)/i;

function assertNoExecutableText(val: string, ctx: z.RefinementCtx) {
  if (FORBIDDEN_CODE_PATTERN.test(val)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Executable or script expression is prohibited in service pack data.',
    });
  }
}

const SafeString = z.string().min(1).superRefine(assertNoExecutableText);

export const SourceDocumentSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9_-]*$/),
  title: SafeString,
  issuer: SafeString,
  url: z.string().url().refine((u) => u.startsWith('https://'), {
    message: 'Source document URL must use HTTPS.',
  }),
  checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  snapshotSHA256: z.string().regex(/^[a-f0-9]{64}$/i),
  scope: SafeString,
  effectivePeriod: z.string().optional(),
  publishedDate: z.string().optional(),
  supersedesDocumentIds: z.array(z.string()).optional(),
  isArchived: z.boolean().optional(),
  isAuthoritative: z.boolean().default(true),
});

export const PassageSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9_-]*$/),
  document: z.string().min(1),
  page: z.number().int().positive().nullable(),
  section: SafeString,
  excerpt: SafeString,
  plainEnglish: SafeString,
  plainHindi: z.string().superRefine(assertNoExecutableText).optional(),
  parentPassageId: z.string().optional(),
  footnotePassageIds: z.array(z.string()).optional(),
  appliesToVariants: z.array(z.string()).optional(),
  operator: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']).optional(),
  thresholdValue: z.number().optional(),
  unit: z.enum(['months', 'years', 'days', 'inr']).optional(),
  supersedesPassageIds: z.array(z.string()).optional(),
});

export const EvidenceOptionDefSchema = z.object({
  optionId: z.string().min(1),
  documentKind: z.string().optional(),
  labelEn: SafeString,
  labelHi: SafeString,
  passageIds: z.array(z.string().min(1)).min(1),
  ownership: z
    .enum(['applicant', 'deceased_spouse', 'household', 'named_holder_with_note', 'spouse'])
    .default('applicant'),
  requiresCoverageMonths: z.number().int().positive().optional(),
  maxAgeDays: z.number().int().positive().optional(),
  requiredCopies: z.number().int().positive().default(1),
  formatPreference: z.enum(['digital_or_physical', 'physical_original', 'digital_allowed']).optional(),
  allowReuseAcrossRequirements: z.boolean().default(false),
  exemptWhenOwnNamePassageId: z.string().optional(),
});

export const ChecklistRowSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  en: SafeString,
  hi: SafeString,
  refs: z.array(z.string().min(1)).min(1),
  conditional: z.boolean(),
  initial: z.enum(['unchecked', 'conditional']),
  appliesWhenFactEquals: z
    .object({
      factKey: SafeString,
      allowedValues: z.array(SafeString).min(1),
    })
    .optional(),
  alternativeBundles: z.array(z.array(EvidenceOptionDefSchema).min(1)).optional(),
  disallowedDocuments: z
    .array(
      z.object({
        documentKind: SafeString,
        labelEn: SafeString,
        labelHi: SafeString,
        reasonEn: SafeString,
        reasonHi: SafeString,
        passageIds: z.array(z.string().min(1)).min(1),
      }),
    )
    .optional(),
  acquisitionDependencies: z
    .array(
      z.object({
        missingOptionId: SafeString,
        requiresOptionIds: z.array(SafeString).min(1),
        authorityEn: SafeString,
        passageIds: z.array(z.string().min(1)).min(1),
      }),
    )
    .optional(),
});

export const ResidenceActionSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  meaning: SafeString,
  minimumRefs: z.array(z.string().min(1)).min(1),
});

export const UnsupportedVariantRouteSchema = z.object({
  variantId: SafeString,
  keywords: z.array(SafeString).min(1),
  labelEn: SafeString,
  labelHi: SafeString,
  guidanceEn: SafeString,
  guidanceHi: SafeString,
  officeQuestionEn: SafeString,
  officeQuestionHi: SafeString,
  passageIds: z.array(z.string().min(1)).min(1),
});

export const DiscriminatingQuestionDefSchema = z.object({
  questionId: SafeString,
  factKey: SafeString,
  triggerKeywords: z.array(SafeString).optional(),
  promptEn: SafeString,
  promptHi: SafeString,
  concisePromptEn: SafeString,
  concisePromptHi: SafeString,
  options: z
    .array(
      z.object({
        value: SafeString,
        labelEn: SafeString,
        labelHi: SafeString,
        keywords: z.array(SafeString).min(1),
      }),
    )
    .min(1),
  passageIds: z.array(z.string().min(1)).min(1),
});

export const OfficialPortalGuidanceSchema = z.object({
  verifiedHost: SafeString,
  url: z.string().url().refine((u) => u.startsWith('https://') || u.startsWith('http://127.0.0.1:'), {
    message: 'Portal URL must use HTTPS (or loopback for local practice simulator).',
  }),
  isFictionalSimulator: z.boolean().default(false),
  naviHelpsWithEn: SafeString,
  naviHelpsWithHi: SafeString,
  userCompletesEn: SafeString,
  userCompletesHi: SafeString,
  stepsEn: z.array(SafeString).min(1),
  stepsHi: z.array(SafeString).min(1),
});

export const ServiceMetadataSchema = z.object({
  country: z.enum(['IN', 'SYNTHETIC']),
  jurisdiction: SafeString,
  authorityEn: SafeString,
  authorityHi: SafeString,
  serviceTitleEn: SafeString,
  serviceTitleHi: SafeString,
  officeNameEn: SafeString,
  officeNameHi: SafeString,
  variant: SafeString,
  variantLabelEn: SafeString,
  variantLabelHi: SafeString,
  isSyntheticFictional: z.boolean().default(false),
  allowCombiningDocumentIntervals: z.boolean().default(false),
  detectionKeywords: z.array(SafeString).min(1),
  allowedPublicUrlPrefixes: z.array(z.string()).default([]),
  passageHindiNotes: z.record(z.string(), SafeString).optional(),
  unsupportedVariants: z.array(UnsupportedVariantRouteSchema).default([]),
  discriminatingQuestions: z.array(DiscriminatingQuestionDefSchema).default([]),
  officialPortal: OfficialPortalGuidanceSchema.optional(),
});

export const ApprovedManifestMetadataSchema = z.object({
  reviewedBy: SafeString,
  reviewedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  deploymentAllowlist: z.array(z.string().url()).min(1),
  jurisdiction: SafeString,
  serviceNameEn: SafeString,
  serviceNameHi: SafeString,
});

export const ServicePackSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    version: SafeString,
    mode: z.enum(['demo', 'approved', 'reviewed', 'synthetic']),
    approvedForEY: z.boolean(),
    scope: SafeString,
    sourcePriority: SafeString,
    explicitPrecedenceOrder: z.array(z.string()).optional(),
    serviceMetadata: ServiceMetadataSchema.optional(),
    approvedManifest: ApprovedManifestMetadataSchema.optional(),
    documents: z.array(SourceDocumentSchema).min(1),
    passages: z.array(PassageSchema).min(1),
    checklist: z.array(ChecklistRowSchema).min(1),
    // Defaults to [] in universal packs; retained for full backward compatibility with delhi-demo.json
    residenceActions: z.array(ResidenceActionSchema).default([]),
    extraRefs: z.record(z.string(), z.array(z.string().min(1)).min(1)).default({}),
    guardRefs: z.record(z.string(), z.array(z.string().min(1)).min(1)).default({}),
  })
  .superRefine((pack, ctx) => {
    const docIds = new Set<string>();
    const isSyntheticPack =
      pack.mode === 'synthetic' || pack.serviceMetadata?.isSyntheticFictional === true;

    for (const doc of pack.documents) {
      if (docIds.has(doc.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate document ID: ${doc.id}`,
        });
      }
      docIds.add(doc.id);

      const host = new URL(doc.url).hostname.toLowerCase();
      if (host.endsWith('.invalid') && !isSyntheticPack) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Reserved .invalid host in ${doc.id} is permitted only on synthetic fictional packs.`,
        });
      }
    }

    const passageIds = new Set<string>();
    for (const p of pack.passages) {
      if (passageIds.has(p.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate passage ID: ${p.id}`,
        });
      }
      passageIds.add(p.id);

      if (!docIds.has(p.document)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Passage ${p.id} references unknown document ${p.document}`,
        });
      }
      if (p.supersedesPassageIds) {
        for (const supId of p.supersedesPassageIds) {
          if (supId === p.id) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Passage ${p.id} cannot supersede itself`,
            });
          }
        }
      }
    }

    const checkRefs = (owner: string, refs: string[]) => {
      for (const ref of refs) {
        if (!passageIds.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${owner} references unknown passage ID: ${ref}`,
          });
        }
      }
    };

    for (const row of pack.checklist) {
      checkRefs(`checklist.${row.id}`, row.refs);
      if (row.alternativeBundles) {
        for (const bundle of row.alternativeBundles) {
          for (const opt of bundle) {
            checkRefs(`checklist.${row.id}.${opt.optionId}`, opt.passageIds);
            if (opt.exemptWhenOwnNamePassageId) {
              checkRefs(`checklist.${row.id}.${opt.optionId}.exempt`, [
                opt.exemptWhenOwnNamePassageId,
              ]);
            }
          }
        }
      }
      if (row.disallowedDocuments) {
        for (const d of row.disallowedDocuments) {
          checkRefs(`checklist.${row.id}.disallowed.${d.documentKind}`, d.passageIds);
        }
      }
      if (row.acquisitionDependencies) {
        for (const dep of row.acquisitionDependencies) {
          checkRefs(`checklist.${row.id}.dep.${dep.missingOptionId}`, dep.passageIds);
        }
      }
    }

    for (const act of pack.residenceActions) {
      checkRefs(`residenceActions.${act.id}`, act.minimumRefs);
    }

    if (pack.serviceMetadata) {
      for (const uv of pack.serviceMetadata.unsupportedVariants) {
        checkRefs(`unsupportedVariants.${uv.variantId}`, uv.passageIds);
      }
      for (const dq of pack.serviceMetadata.discriminatingQuestions) {
        checkRefs(`discriminatingQuestions.${dq.questionId}`, dq.passageIds);
      }
    }

    for (const [k, refs] of Object.entries(pack.extraRefs)) {
      checkRefs(`extraRefs.${k}`, refs);
    }

    for (const [k, refs] of Object.entries(pack.guardRefs)) {
      checkRefs(`guardRefs.${k}`, refs);
    }

    if (pack.explicitPrecedenceOrder) {
      for (const docId of pack.explicitPrecedenceOrder) {
        if (!docIds.has(docId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `explicitPrecedenceOrder references unknown document ${docId}`,
          });
        }
      }
    }

    if (pack.mode !== 'approved' && pack.approvedForEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Non-approved packs cannot set approvedForEY=true.',
      });
    }

    if (pack.mode === 'approved') {
      if (!pack.approvedForEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'An approved pack must set approvedForEY=true.',
        });
      }
      if (
        pack.id === 'delhi-wcd-widow-new' ||
        pack.id.includes('demo') ||
        pack.id.includes('river-library') ||
        pack.version.toLowerCase().includes('demo') ||
        isSyntheticPack
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Approved mode rejects demo pack IDs or versions (and synthetic packs). Supply an independent organizer pack.',
        });
      }
      if (!pack.approvedManifest) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Approved pack requires approvedManifest metadata and deploymentAllowlist.',
        });
      }
    }
  });

export type SourceDocument = z.infer<typeof SourceDocumentSchema>;
export type Passage = z.infer<typeof PassageSchema>;
export type EvidenceOptionDef = z.infer<typeof EvidenceOptionDefSchema>;
export type ChecklistRowDef = z.infer<typeof ChecklistRowSchema>;
export type ResidenceActionDef = z.infer<typeof ResidenceActionSchema>;
export type ServiceMetadata = z.infer<typeof ServiceMetadataSchema>;
export type UnsupportedVariantRoute = z.infer<typeof UnsupportedVariantRouteSchema>;
export type DiscriminatingQuestionDef = z.infer<typeof DiscriminatingQuestionDefSchema>;
export type OfficialPortalGuidance = z.infer<typeof OfficialPortalGuidanceSchema>;
export type ServicePack = z.infer<typeof ServicePackSchema>;
