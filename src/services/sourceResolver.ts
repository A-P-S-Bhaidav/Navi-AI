import {
  isPackVersionWithdrawn,
  ServicePackError,
  type LoadedServiceModule,
} from './packLoader';
import type { DeploymentPolicyMode } from '@/server/config';

export interface ResolvedCitation {
  scopeKey: string;
  passageId: string;
  documentId: string;
  documentTitle: string;
  issuer: string;
  authority: string;
  packId: string;
  version: string;
  checkedDate: string;
  effectivePeriod: string | null;
  locator: string;
  page: number | null;
  section: string;
  excerpt: string;
  explanation: string;
  whyItApplies: string;
  safeUrl: string | null;
  isSyntheticFictional: boolean;
}

export function resolveCitation(
  mod: LoadedServiceModule,
  passageId: string,
  locale: 'hi' | 'en' = 'en',
  whyOverride?: string,
  policyScope: DeploymentPolicyMode = 'general',
): ResolvedCitation | null {
  if (!/^[A-Z][A-Z0-9_-]*$/.test(passageId)) {
    return null;
  }

  // Enforce immediate withdrawal fencing on citation lookup (Section 5.3 & A02)
  if (isPackVersionWithdrawn(mod.pack.id, mod.pack.version)) {
    throw new ServicePackError(
      'PACK_VERSION_WITHDRAWN',
      `Source ${passageId} belongs to withdrawn pack ${mod.pack.id}@${mod.pack.version}. Affected guidance is paused pending re-evaluation.`,
    );
  }

  const passage = mod.passageMap.get(passageId);
  if (!passage) {
    return null;
  }
  const doc = mod.documentMap.get(passage.document);
  if (!doc) {
    return null;
  }

  const pagePart =
    passage.page !== null
      ? locale === 'hi'
        ? `पृष्ठ ${passage.page}`
        : `Page ${passage.page}`
      : null;
  const locator = pagePart ? `${pagePart}, ${passage.section}` : passage.section;

  const packHindiNotes = mod.metadata.passageHindiNotes ?? {};
  const explanation =
    locale === 'hi'
      ? passage.plainHindi ?? packHindiNotes[passage.id] ?? passage.plainEnglish
      : passage.plainEnglish;

  const defaultWhy = mod.metadata.isSyntheticFictional
    ? locale === 'hi'
      ? 'यह काल्पनिक अभ्यास नियम केवल परीक्षण उदाहरण के लिए लागू है।'
      : 'This synthetic practice rule applies only inside this fictional exercise.'
    : locale === 'hi'
      ? 'यह उद्धरण आपकी वर्तमान तैयारी सूची या अगले कदम के आधार को स्पष्ट करता है।'
      : 'This excerpt grounds the current checklist status or next step in the reviewed pack.';

  // External links are exposed only when non-approved, non-synthetic, and matching the pack's allowlisted prefixes
  const allowedPrefixes = mod.metadata.allowedPublicUrlPrefixes ?? [];
  const isAllowedPublicUrl =
    mod.pack.mode !== 'approved' &&
    !mod.metadata.isSyntheticFictional &&
    !doc.url.includes('.invalid') &&
    allowedPrefixes.some((prefix) => doc.url.startsWith(prefix));
  const safeUrl = isAllowedPublicUrl ? doc.url : null;

  const authority = locale === 'hi' ? mod.metadata.authorityHi : mod.metadata.authorityEn;

  return {
    scopeKey: `${policyScope}:${mod.pack.id}@${mod.pack.version}:${passage.id}`,
    passageId: passage.id,
    documentId: doc.id,
    documentTitle: doc.title,
    issuer: doc.issuer,
    authority,
    packId: mod.pack.id,
    version: mod.pack.version,
    checkedDate: doc.checked,
    effectivePeriod: doc.effectivePeriod ?? null,
    locator,
    page: passage.page,
    section: passage.section,
    excerpt: passage.excerpt, // Always preserve exact original excerpt regardless of UI language!
    explanation,
    whyItApplies: whyOverride ?? defaultWhy,
    safeUrl,
    isSyntheticFictional: mod.metadata.isSyntheticFictional,
  };
}

export function resolveCitations(
  mod: LoadedServiceModule,
  passageIds: readonly string[],
  locale: 'hi' | 'en' = 'en',
  policyScope: DeploymentPolicyMode = 'general',
): ResolvedCitation[] {
  const seen = new Set<string>();
  const out: ResolvedCitation[] = [];
  for (const id of passageIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const resolved = resolveCitation(mod, id, locale, undefined, policyScope);
    if (resolved) {
      out.push(resolved);
    }
  }
  return out;
}
