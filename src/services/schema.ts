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
  supersedesDocumentIds: z.array(z.string()).optional(),
});

export const PassageSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9_-]*$/),
  document: z.string().min(1),
  page: z.number().int().positive().nullable(),
  section: SafeString,
  excerpt: SafeString,
  plainEnglish: SafeString,
  plainHindi: z.string().superRefine(assertNoExecutableText).optional(),
  operator: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']).optional(),
  thresholdValue: z.number().optional(),
  unit: z.enum(['months', 'years', 'inr']).optional(),
  supersedesPassageIds: z.array(z.string()).optional(),
});

export const EvidenceOptionDefSchema = z.object({
  optionId: z.string().min(1),
  labelEn: SafeString,
  labelHi: SafeString,
  passageIds: z.array(z.string().min(1)).min(1),
  ownership: z.enum(['applicant', 'deceased_spouse', 'household']).default('applicant'),
  requiresCoverageMonths: z.number().int().positive().optional(),
  allowReuseAcrossRequirements: z.boolean().default(false),
});

export const ChecklistRowSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  en: SafeString,
  hi: SafeString,
  refs: z.array(z.string().min(1)).min(1),
  conditional: z.boolean(),
  initial: z.enum(['unchecked', 'conditional']),
  alternativeBundles: z.array(z.array(EvidenceOptionDefSchema).min(1)).optional(),
});

export const ResidenceActionSchema = z.object({
  id: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  meaning: SafeString,
  minimumRefs: z.array(z.string().min(1)).min(1),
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
    mode: z.enum(['demo', 'approved']),
    approvedForEY: z.boolean(),
    scope: SafeString,
    sourcePriority: SafeString,
    explicitPrecedenceOrder: z.array(z.string()).optional(),
    approvedManifest: ApprovedManifestMetadataSchema.optional(),
    documents: z.array(SourceDocumentSchema).min(1),
    passages: z.array(PassageSchema).min(1),
    checklist: z.array(ChecklistRowSchema).min(1),
    residenceActions: z.array(ResidenceActionSchema).min(1),
    extraRefs: z.record(z.string(), z.array(z.string().min(1)).min(1)),
    guardRefs: z.record(z.string(), z.array(z.string().min(1)).min(1)),
  })
  .superRefine((pack, ctx) => {
    const docIds = new Set<string>();
    for (const doc of pack.documents) {
      if (docIds.has(doc.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate document ID: ${doc.id}`,
        });
      }
      docIds.add(doc.id);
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
          }
        }
      }
    }

    for (const act of pack.residenceActions) {
      checkRefs(`residenceActions.${act.id}`, act.minimumRefs);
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

    if (pack.mode === 'demo' && pack.approvedForEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A demo pack cannot set approvedForEY=true.',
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
        pack.version.toLowerCase().includes('demo')
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Approved mode rejects demo pack IDs or versions. Supply an independent organizer pack.',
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
export type ServicePack = z.infer<typeof ServicePackSchema>;
