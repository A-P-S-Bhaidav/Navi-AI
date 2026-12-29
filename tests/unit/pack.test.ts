import { describe, it, expect, beforeEach } from 'vitest';
import {
  loadActiveServicePack,
  validateAndIndexPack,
  clearPackCacheForTests,
  withdrawPackVersion,
  ServicePackError,
} from '@/services/packLoader';
import { resolveCitation, resolveCitations } from '@/services/sourceResolver';

describe('Service Pack Validation & Mode Isolation', () => {
  beforeEach(() => {
    clearPackCacheForTests();
  });

  it('loads and validates the bundled Delhi demo pack in demo mode', () => {
    const mod = loadActiveServicePack({ packMode: 'demo' });
    expect(mod.pack.id).toBe('delhi-wcd-widow-new');
    expect(mod.pack.mode).toBe('demo');
    expect(mod.pack.approvedForEY).toBe(false);
    expect(mod.pack.documents.length).toBe(3);
    expect(mod.pack.passages.length).toBe(32);
    expect(mod.pack.checklist.length).toBe(9);
    expect(mod.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('resolves exact citations while preserving original excerpt across languages', () => {
    const mod = loadActiveServicePack({ packMode: 'demo' });
    const en = resolveCitation(mod, 'F26', 'en');
    const hi = resolveCitation(mod, 'F26', 'hi');

    expect(en).not.toBeNull();
    expect(hi).not.toBeNull();
    expect(en?.excerpt).toBe('Matriculation/10th Certificate');
    expect(hi?.excerpt).toBe('Matriculation/10th Certificate');
    expect(hi?.locator).toContain('पृष्ठ 2');
    expect(en?.locator).toContain('Page 2');
  });

  it('rejects arbitrary paths or invalid passage IDs in sourceResolver', () => {
    const mod = loadActiveServicePack({ packMode: 'demo' });
    expect(resolveCitation(mod, '../etc/passwd', 'en')).toBeNull();
    expect(resolveCitation(mod, 'https://evil.example', 'en')).toBeNull();
    expect(resolveCitation(mod, 'NONEXISTENT', 'en')).toBeNull();
  });

  it('fails closed in approved mode when APPROVED_PACK_PATH is absent (no demo fallback)', () => {
    expect(() =>
      loadActiveServicePack({ packMode: 'approved', approvedPackPath: '' }),
    ).toThrowError(ServicePackError);

    try {
      loadActiveServicePack({ packMode: 'approved', approvedPackPath: '' });
    } catch (err) {
      expect((err as ServicePackError).code).toBe('APPROVED_PACK_MISSING');
    }
  });

  it('rejects flipping approvedForEY=true on the Delhi demo pack in approved mode', () => {
    const demoMod = loadActiveServicePack({ packMode: 'demo' });
    const tampered = {
      ...demoMod.pack,
      mode: 'approved',
      approvedForEY: true,
      approvedManifest: {
        reviewedBy: 'Reviewer',
        reviewedAt: '2026-12-28',
        deploymentAllowlist: ['https://app.example.org'],
        jurisdiction: 'Delhi',
        serviceNameEn: 'Test',
        serviceNameHi: 'टेस्ट',
      },
    };
    expect(() =>
      validateAndIndexPack(tampered, JSON.stringify(tampered), 'approved', {
        appOrigin: 'https://app.example.org',
      }),
    ).toThrow(/Approved mode rejects demo pack IDs or versions/);
  });

  it('loads a clean independent approved pack with zero Delhi demo leakage and enforces origin allowlist', () => {
    const independentApproved = {
      id: 'maharashtra-scholarship-renewal-v1',
      version: '2026.12.1',
      mode: 'approved',
      approvedForEY: true,
      scope: 'Preparation for an assigned scholarship renewal.',
      sourcePriority: 'Government Resolution 2026 supersedes circular.',
      explicitPrecedenceOrder: ['GR'],
      approvedManifest: {
        reviewedBy: 'EY Organizer Audit',
        reviewedAt: '2026-12-28',
        deploymentAllowlist: ['https://judged.navi-ai.example.org'],
        jurisdiction: 'Maharashtra',
        serviceNameEn: 'State Scholarship Renewal',
        serviceNameHi: 'राज्य छात्रवृत्ति नवीनीकरण',
      },
      documents: [
        {
          id: 'GR',
          title: 'Scholarship GR 2026',
          issuer: 'Department of Higher Education',
          url: 'https://education.example.gov.in/gr-2026.pdf',
          checked: '2026-12-28',
          snapshotSHA256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
          scope: 'approved competition pack',
        },
      ],
      passages: [
        {
          id: 'G1',
          document: 'GR',
          page: 1,
          section: 'Clause 4',
          excerpt: 'Previous year mark sheet is required.',
          plainEnglish: 'Keep previous year mark sheet ready.',
        },
      ],
      checklist: [
        {
          id: 'marksheet',
          en: 'Previous year mark sheet',
          hi: 'पिछले वर्ष की अंकतालिका',
          refs: ['G1'],
          conditional: false,
          initial: 'unchecked',
        },
      ],
      residenceActions: [
        {
          id: 'CHECK_LIST',
          meaning: 'Check required renewal documents.',
          minimumRefs: ['G1'],
        },
      ],
      extraRefs: {
        marksheet: ['G1'],
      },
      guardRefs: {
        process: ['G1'],
      },
    };

    // Wrong origin must fail closed
    expect(() =>
      validateAndIndexPack(
        independentApproved,
        JSON.stringify(independentApproved),
        'approved',
        { appOrigin: 'https://unauthorized.example.org' },
      ),
    ).toThrow(/not authorized in approvedManifest/);

    // Authorized origin succeeds and contains zero Delhi demo strings
    const approvedMod = validateAndIndexPack(
      independentApproved,
      JSON.stringify(independentApproved),
      'approved',
      { appOrigin: 'https://judged.navi-ai.example.org' },
    );
    expect(approvedMod.pack.id).toBe('maharashtra-scholarship-renewal-v1');
    const serialized = JSON.stringify(resolveCitations(approvedMod, ['G1'], 'en'));
    expect(serialized).not.toContain('delhi');
    expect(serialized).not.toContain('widow');
    expect(serialized).not.toContain('wcd.delhi.gov.in');
  });

  it(' rejects executable expressions inside pack excerpts or descriptions', () => {
    const demoMod = loadActiveServicePack({ packMode: 'demo' });
    const malicious = {
      ...demoMod.pack,
      scope: 'Normal text <script>alert(1)</script>',
    };
    expect(() =>
      validateAndIndexPack(malicious, JSON.stringify(malicious), 'demo'),
    ).toThrow(/Executable or script expression is prohibited/);
  });

  it('evicts and blocks a withdrawn pack version', () => {
    const mod = loadActiveServicePack({ packMode: 'demo' });
    withdrawPackVersion(mod.pack.id, mod.pack.version);
    expect(() => loadActiveServicePack({ packMode: 'demo' })).toThrow(/withdrawn/);
  });
});
