import type { ServerConfig, DeploymentPolicyMode } from '@/server/config';
import { resolveDeploymentCapabilities, type DeploymentCapabilities } from '@/server/policy';
import {
  isPackVersionWithdrawn,
  loadActiveServicePack,
  loadBundledPackFile,
  ServicePackError,
  validateAndIndexPack,
  type LoadedServiceModule,
} from './packLoader';
import { resolveCitation, type ResolvedCitation } from './sourceResolver';

export interface ServiceKey {
  country: 'IN' | 'SYNTHETIC';
  jurisdiction: string;
  authority: string;
  serviceId: string;
  variant: string;
  packVersion: string;
}

export interface DetectedServiceMatch {
  module: LoadedServiceModule;
  serviceKey: ServiceKey;
  unsupportedVariantId: string | null;
}

export class ServiceRegistry {
  public readonly capabilities: DeploymentCapabilities;
  private readonly modulesByKey = new Map<string, LoadedServiceModule>();
  private readonly latestByServiceId = new Map<string, LoadedServiceModule>();
  private readonly competitionAssignedPackId: string | null;

  constructor(
    config: ServerConfig,
    opts?: {
      approvedPackPath?: string;
      approvedExpectedId?: string;
      rawApprovedOverride?: unknown;
      additionalPacks?: unknown[];
    },
  ) {
    this.capabilities = resolveDeploymentCapabilities(config);

    if (this.capabilities.policy === 'competition') {
      // Strictly load ONLY the single pinned organizer/competition pack — fail closed if missing!
      const single = loadActiveServicePack({
        packMode: config.packMode,
        approvedPackPath: opts?.approvedPackPath,
        approvedExpectedId: opts?.approvedExpectedId,
        appOrigin: config.appOrigin,
        rawPackOverride: opts?.rawApprovedOverride,
      });
      this.registerLoadedModule(single);
      this.competitionAssignedPackId = single.pack.id;
      return;
    }

    this.competitionAssignedPackId = null;

    // General & Simulation modes: load reviewed Indian packs + Delhi public demo
    const delhi = loadBundledPackFile('delhi-demo.json', ['demo', 'reviewed']);
    const passport = loadBundledPackFile('in-passport-adult-fresh.json', ['reviewed']);
    const pan = loadBundledPackFile('in-pan-individual-correction.json', ['reviewed']);

    this.registerLoadedModule(delhi);
    this.registerLoadedModule(passport);
    this.registerLoadedModule(pan);

    if (this.capabilities.allowSyntheticFictionalPacks) {
      const river = loadBundledPackFile('river-library-synthetic.json', ['synthetic']);
      this.registerLoadedModule(river);
    }

    if (opts?.additionalPacks) {
      for (const raw of opts.additionalPacks) {
        this.registerCustomPack(raw);
      }
    }
  }

  private makeVersionKey(serviceId: string, version: string): string {
    return `${serviceId}@${version}`;
  }

  private registerLoadedModule(mod: LoadedServiceModule): void {
    if (mod.metadata.isSyntheticFictional && !this.capabilities.allowSyntheticFictionalPacks) {
      throw new ServicePackError(
        'SYNTHETIC_PACK_FORBIDDEN',
        `Synthetic fictional pack "${mod.pack.id}" is forbidden in this deployment policy.`,
      );
    }
    this.modulesByKey.set(this.makeVersionKey(mod.pack.id, mod.pack.version), mod);
    this.latestByServiceId.set(mod.pack.id, mod);
  }

  /**
   * Registers an additional reviewed or synthetic service pack without modifying shared engine code (Section 2.1).
   */
  public registerCustomPack(rawPack: unknown): LoadedServiceModule {
    if (this.capabilities.policy === 'competition') {
      throw new ServicePackError(
        'MULTI_SERVICE_FORBIDDEN_IN_COMPETITION',
        'Cannot register additional services in competition mode.',
      );
    }
    const allowedModes = this.capabilities.allowSyntheticFictionalPacks
      ? (['demo', 'reviewed', 'synthetic'] as const)
      : (['demo', 'reviewed'] as const);
    const loaded = validateAndIndexPack(rawPack, JSON.stringify(rawPack), [...allowedModes]);
    this.registerLoadedModule(loaded);
    return loaded;
  }

  public listAvailableServices(): LoadedServiceModule[] {
    return [...this.latestByServiceId.values()].filter(
      (m) => !isPackVersionWithdrawn(m.pack.id, m.pack.version),
    );
  }

  public getCompetitionAssignedModule(): LoadedServiceModule | null {
    if (!this.competitionAssignedPackId) return null;
    const mod = this.latestByServiceId.get(this.competitionAssignedPackId) ?? null;
    if (mod && isPackVersionWithdrawn(mod.pack.id, mod.pack.version)) {
      throw new ServicePackError(
        'PACK_VERSION_WITHDRAWN',
        `Assigned competition pack ${mod.pack.id}@${mod.pack.version} has been withdrawn.`,
      );
    }
    return mod;
  }

  public resolve(params: {
    serviceId: string;
    variant?: string;
    version?: string;
  }): LoadedServiceModule | null {
    if (
      this.capabilities.policy === 'competition' &&
      this.competitionAssignedPackId &&
      params.serviceId !== this.competitionAssignedPackId
    ) {
      return null;
    }

    const mod = params.version
      ? this.modulesByKey.get(this.makeVersionKey(params.serviceId, params.version)) ?? null
      : this.latestByServiceId.get(params.serviceId) ?? null;

    if (!mod) return null;

    if (isPackVersionWithdrawn(mod.pack.id, mod.pack.version)) {
      throw new ServicePackError(
        'PACK_VERSION_WITHDRAWN',
        `Service pack ${mod.pack.id}@${mod.pack.version} has been withdrawn.`,
      );
    }

    if (params.variant && mod.metadata.variant !== params.variant) {
      return null;
    }

    return mod;
  }

  public toServiceKey(mod: LoadedServiceModule): ServiceKey {
    return {
      country: mod.metadata.country,
      jurisdiction: mod.metadata.jurisdiction,
      authority: mod.metadata.authorityEn,
      serviceId: mod.pack.id,
      variant: mod.metadata.variant,
      packVersion: mod.pack.version,
    };
  }

  /**
   * Scoped source passage resolver (Example A02):
   * Keyed strictly by (policyScope, serviceId, packVersion, passageId).
   * Never resolves passage F1 from Pack A when queried under Pack B!
   */
  public resolveScopedPassage(params: {
    policyScope: DeploymentPolicyMode;
    serviceId: string;
    packVersion: string;
    passageId: string;
    locale?: 'hi' | 'en';
  }): ResolvedCitation | null {
    if (params.policyScope !== this.capabilities.policy) {
      throw new ServicePackError(
        'POLICY_SCOPE_MISMATCH',
        `Requested scope "${params.policyScope}" does not match active deployment policy "${this.capabilities.policy}".`,
      );
    }
    const exact = this.modulesByKey.get(this.makeVersionKey(params.serviceId, params.packVersion));
    if (!exact) {
      if (isPackVersionWithdrawn(params.serviceId, params.packVersion)) {
        throw new ServicePackError(
          'PACK_VERSION_WITHDRAWN',
          `Pack ${params.serviceId}@${params.packVersion} has been withdrawn.`,
        );
      }
      return null;
    }
    return resolveCitation(
      exact,
      params.passageId,
      params.locale ?? 'en',
      undefined,
      this.capabilities.policy,
    );
  }

  /**
   * Declarative keyword + variant detector across all registered packs.
   * Zero hardcoded service branches — adding a 4th or 5th pack with detectionKeywords works automatically!
   */
  public detectServiceFromUtterance(
    sanitizedText: string,
    excludeServiceId?: string,
  ): DetectedServiceMatch | null {
    const lower = sanitizedText.toLowerCase();
    let bestMod: LoadedServiceModule | null = null;
    let bestScore = 0;

    for (const mod of this.listAvailableServices()) {
      if (excludeServiceId && mod.pack.id === excludeServiceId) continue;
      let score = 0;
      for (const kw of mod.metadata.detectionKeywords) {
        const kwLower = kw.toLowerCase();
        if (lower.includes(kwLower)) {
          // Prefer longer, more specific multi-word matches (e.g. "pan correction" over "pan")
          score += kwLower.length;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestMod = mod;
      }
    }

    if (!bestMod) return null;

    let unsupportedVariantId: string | null = null;
    for (const uv of bestMod.metadata.unsupportedVariants) {
      if (uv.keywords.some((k) => lower.includes(k.toLowerCase()))) {
        unsupportedVariantId = uv.variantId;
        break;
      }
    }

    return {
      module: bestMod,
      serviceKey: this.toServiceKey(bestMod),
      unsupportedVariantId,
    };
  }
}
