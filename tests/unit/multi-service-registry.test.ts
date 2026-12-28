import { afterEach, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/server/config';
import {
  clearPackCacheForTests,
  loadActiveServicePack,
  ServicePackError,
  withdrawPackVersion,
} from '@/services/packLoader';
import { ServiceRegistry } from '@/services/registry';

describe('Universal Service Schema, ServiceRegistry & Mode Boundaries (U2)', () => {
  afterEach(() => {
    clearPackCacheForTests();
  });

  it('preserves delhi-demo.json byte-for-byte SHA-256 checksum while importing normalized ServiceMetadata', () => {
    const delhi = loadActiveServicePack({ packMode: 'demo' });
    expect(delhi.pack.id).toBe('delhi-wcd-widow-new');
    expect(delhi.checksum).toBe(
      '0d399eb35ad1444e1a8a54fb0e930a2c076ae6c7824d1d8f103860cf3987b843',
    );
    expect(delhi.metadata.country).toBe('IN');
    expect(delhi.metadata.jurisdiction).toBe('Delhi');
    expect(delhi.metadata.allowCombiningDocumentIntervals).toBe(true);
    expect(delhi.pack.passages.length).toBe(32);
    expect(delhi.pack.residenceActions.length).toBe(10);
  });

  it('loads reviewed Indian journeys (Passport, PAN, Delhi) in general mode and excludes synthetic River Library by default', () => {
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'general',
      PACK_MODE: 'demo',
      ENABLE_PORTAL_EXTENSION: 'false',
    });
    const registry = new ServiceRegistry(cfg);
    const ids = registry.listAvailableServices().map((m) => m.pack.id);
    expect(ids).toContain('delhi-wcd-widow-new');
    expect(ids).toContain('in-passport-adult-fresh');
    expect(ids).toContain('in-pan-individual-correction');
    expect(ids).not.toContain('river-library-membership');
  });

  it('includes synthetic fictional River Library pack in simulation mode (or when practice portal is enabled)', () => {
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'simulation',
      PACK_MODE: 'demo',
    });
    const registry = new ServiceRegistry(cfg);
    const river = registry.resolve({ serviceId: 'river-library-membership' });
    expect(river).not.toBeNull();
    expect(river?.metadata.isSyntheticFictional).toBe(true);
    expect(river?.passageMap.get('RL2')?.footnotePassageIds).toEqual(['RL3']);
    expect(river?.passageMap.get('RL3')?.parentPassageId).toBe('RL2');
  });

  it('registers a 4th/5th synthetic service pack dynamically without modifying shared engine code', () => {
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'simulation',
      PACK_MODE: 'demo',
    });
    const registry = new ServiceRegistry(cfg);

    const fifthPack = {
      id: 'metro-student-pass-practice',
      version: 'sim.2026-12-28.1',
      mode: 'synthetic',
      approvedForEY: false,
      scope: 'Fictional student transit pass used to verify 5th-service registration without code changes.',
      sourcePriority: 'Fictional Transit Notice 1',
      serviceMetadata: {
        country: 'SYNTHETIC',
        jurisdiction: 'Metro Practice Zone',
        authorityEn: 'Metro Practice Board (Fictional)',
        authorityHi: 'मेट्रो अभ्यास बोर्ड (काल्पनिक)',
        serviceTitleEn: 'Student Transit Pass (Practice)',
        serviceTitleHi: 'छात्र ट्रांजिट पास (अभ्यास)',
        officeNameEn: 'Metro Pass Counter (Fictional)',
        officeNameHi: 'मेट्रो पास काउंटर (काल्पनिक)',
        variant: 'student_monthly',
        variantLabelEn: 'Monthly student pass',
        variantLabelHi: 'मासिक छात्र पास',
        isSyntheticFictional: true,
        allowCombiningDocumentIntervals: false,
        detectionKeywords: ['student transit pass', 'metro student pass', 'छात्र ट्रांजिट पास'],
        allowedPublicUrlPrefixes: [],
        unsupportedVariants: [],
        discriminatingQuestions: [],
      },
      documents: [
        {
          id: 'MP_DOC_1',
          title: 'Fictional Transit Pass Rules',
          issuer: 'Metro Practice Board',
          url: 'https://metro-pass.invalid/rules',
          checked: '2026-12-28',
          snapshotSHA256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          scope: 'Synthetic test document',
        },
      ],
      passages: [
        {
          id: 'F1',
          document: 'MP_DOC_1',
          page: 1,
          section: 'Section 1',
          excerpt: 'Bring a valid college enrolment card stamped for the current semester.',
          plainEnglish: 'Fictional rule: Current-semester stamped college enrolment card required.',
        },
      ],
      checklist: [
        {
          id: 'enrolment_card',
          en: 'Current-semester college enrolment card',
          hi: 'वर्तमान सेमेस्टर का कॉलेज नामांकन कार्ड',
          refs: ['F1'],
          conditional: false,
          initial: 'unchecked',
        },
      ],
    };

    const registered = registry.registerCustomPack(fifthPack);
    expect(registered.pack.id).toBe('metro-student-pass-practice');

    const detected = registry.detectServiceFromUtterance(
      'I need help applying for a student transit pass',
    );
    expect(detected?.serviceKey.serviceId).toBe('metro-student-pass-practice');
    expect(detected?.serviceKey.variant).toBe('student_monthly');
  });

  it('A02: scopes source passages strictly by (policyScope, serviceId, packVersion, passageId) and blocks withdrawn versions immediately', () => {
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'simulation',
      PACK_MODE: 'demo',
    });
    const registry = new ServiceRegistry(cfg);

    // Register another synthetic pack that ALSO uses passage ID "F1" (colliding with delhi-wcd-widow-new F1!)
    registry.registerCustomPack({
      id: 'collision-test-service',
      version: 'sim.1.0',
      mode: 'synthetic',
      approvedForEY: false,
      scope: 'Synthetic passage ID collision test',
      sourcePriority: 'Synthetic doc',
      serviceMetadata: {
        country: 'SYNTHETIC',
        jurisdiction: 'Test',
        authorityEn: 'Collision Test Authority',
        authorityHi: 'कोलिजन टेस्ट प्राधिकरण',
        serviceTitleEn: 'Collision Service',
        serviceTitleHi: 'कोलिजन सेवा',
        officeNameEn: 'Test Desk',
        officeNameHi: 'टेस्ट डेस्क',
        variant: 'v1',
        variantLabelEn: 'V1',
        variantLabelHi: 'V1',
        isSyntheticFictional: true,
        detectionKeywords: ['collision test service'],
      },
      documents: [
        {
          id: 'COL_DOC',
          title: 'Collision Guide',
          issuer: 'Collision Test Authority',
          url: 'https://collision.invalid/guide',
          checked: '2026-12-28',
          snapshotSHA256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          scope: 'Synthetic',
        },
      ],
      passages: [
        {
          id: 'F1',
          document: 'COL_DOC',
          page: 9,
          section: 'Collision Section 9',
          excerpt: 'UNIQUE_COLLISION_PACK_EXCERPT_99',
          plainEnglish: 'Unique excerpt belonging only to collision-test-service.',
        },
      ],
      checklist: [
        {
          id: 'col_item',
          en: 'Collision item',
          hi: 'कोलिजन आइटम',
          refs: ['F1'],
          conditional: false,
          initial: 'unchecked',
        },
      ],
    });

    const delhiMod = registry.resolve({ serviceId: 'delhi-wcd-widow-new' })!;
    const delhiF1 = registry.resolveScopedPassage({
      policyScope: 'simulation',
      serviceId: 'delhi-wcd-widow-new',
      packVersion: delhiMod.pack.version,
      passageId: 'F1',
    });
    const collisionF1 = registry.resolveScopedPassage({
      policyScope: 'simulation',
      serviceId: 'collision-test-service',
      packVersion: 'sim.1.0',
      passageId: 'F1',
    });

    expect(delhiF1).not.toBeNull();
    expect(collisionF1).not.toBeNull();
    expect(delhiF1?.excerpt).not.toBe(collisionF1?.excerpt);
    expect(collisionF1?.excerpt).toBe('UNIQUE_COLLISION_PACK_EXCERPT_99');
    expect(collisionF1?.safeUrl).toBeNull(); // .invalid synthetic URLs are never exposed as clickable public links

    // Policy scope mismatch must throw
    expect(() =>
      registry.resolveScopedPassage({
        policyScope: 'competition',
        serviceId: 'collision-test-service',
        packVersion: 'sim.1.0',
        passageId: 'F1',
      }),
    ).toThrowError(ServicePackError);

    // Withdraw collision-test-service@sim.1.0 and verify immediate fencing
    withdrawPackVersion('collision-test-service', 'sim.1.0');
    expect(() =>
      registry.resolveScopedPassage({
        policyScope: 'simulation',
        serviceId: 'collision-test-service',
        packVersion: 'sim.1.0',
        passageId: 'F1',
      }),
    ).toThrow(/withdrawn/i);
  });

  it('M04 & M05: competition mode fails closed when approved pack is missing and forbids multi-service lookup', () => {
    const approvedBaseEnv = {
      DEPLOYMENT_POLICY: 'competition',
      PACK_MODE: 'approved',
      STORE_MODE: 'redis',
      REDIS_URL: 'redis://127.0.0.1:6379',
      PROVIDER_MODE: 'live',
      PAID_PROVIDER_KILL_SWITCH: 'true',
      ENABLE_PAID_SARVAM: 'false',
      SESSION_SECRET: 'approved-test-only-ephemeral-secret-32chars!!',
      APP_ORIGIN: 'http://127.0.0.1:3000',
    };

    const missingCfg = getServerConfig({
      ...approvedBaseEnv,
      APPROVED_PACK_PATH: '',
    });
    expect(() => new ServiceRegistry(missingCfg)).toThrowError(ServicePackError);

    // Valid independent organizer approved pack override
    const validApprovedOverride = {
      id: 'state-scholarship-2027',
      version: 'approved.2027.1',
      mode: 'approved',
      approvedForEY: true,
      scope: 'Approved competition pack',
      sourcePriority: 'Official notification',
      approvedManifest: {
        reviewedBy: 'EY Organizer Panel',
        reviewedAt: '2026-12-28',
        deploymentAllowlist: ['http://127.0.0.1:3000'],
        jurisdiction: 'Karnataka',
        serviceNameEn: 'Post-Matric Scholarship',
        serviceNameHi: 'पोस्ट-मैट्रिक छात्रवृत्ति',
      },
      documents: [
        {
          id: 'SCH_DOC',
          title: 'Official Scholarship Circular',
          issuer: 'Department of Higher Education',
          url: 'https://scholarships.gov.in/circular.pdf',
          checked: '2026-12-28',
          snapshotSHA256: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
          scope: 'Official rules',
        },
      ],
      passages: [
        {
          id: 'S1',
          document: 'SCH_DOC',
          page: 1,
          section: 'Clause 1',
          excerpt: 'Applicants must submit an active enrolment certificate.',
          plainEnglish: 'Submit an active enrolment certificate.',
        },
      ],
      checklist: [
        {
          id: 'enrolment_cert',
          en: 'Active enrolment certificate',
          hi: 'सक्रिय नामांकन प्रमाणपत्र',
          refs: ['S1'],
          conditional: false,
          initial: 'unchecked',
        },
      ],
    };

    const compCfg = getServerConfig(approvedBaseEnv);
    const compRegistry = new ServiceRegistry(compCfg, {
      rawApprovedOverride: validApprovedOverride,
    });

    expect(compRegistry.listAvailableServices().map((m) => m.pack.id)).toEqual([
      'state-scholarship-2027',
    ]);
    // Other packs (Passport, PAN, Delhi demo, River Library) are unreachable in competition mode!
    expect(compRegistry.resolve({ serviceId: 'in-passport-adult-fresh' })).toBeNull();
    expect(compRegistry.resolve({ serviceId: 'in-pan-individual-correction' })).toBeNull();
    expect(compRegistry.resolve({ serviceId: 'river-library-membership' })).toBeNull();
    expect(() => compRegistry.registerCustomPack(validApprovedOverride)).toThrow(
      /Cannot register additional services in competition mode/i,
    );
  });

  it('detects supported journeys and flags unsupported variants declaratively (Passport minor/reissue, PAN live status)', () => {
    const cfg = getServerConfig({
      DEPLOYMENT_POLICY: 'general',
      PACK_MODE: 'demo',
    });
    const registry = new ServiceRegistry(cfg);

    const minorPassport = registry.detectServiceFromUtterance(
      'I need a minor passport for my 6 year old child',
    );
    expect(minorPassport?.serviceKey.serviceId).toBe('in-passport-adult-fresh');
    expect(minorPassport?.unsupportedVariantId).toBe('minor_passport');

    const freshPassport = registry.detectServiceFromUtterance(
      'What documents do I need for a fresh passport in India?',
    );
    expect(freshPassport?.serviceKey.serviceId).toBe('in-passport-adult-fresh');
    expect(freshPassport?.unsupportedVariantId).toBeNull();

    const panStatus = registry.detectServiceFromUtterance(
      'Has my PAN correction been processed yet? Track my PAN status',
    );
    expect(panStatus?.serviceKey.serviceId).toBe('in-pan-individual-correction');
    expect(panStatus?.unsupportedVariantId).toBe('pan_live_status');
  });
});
