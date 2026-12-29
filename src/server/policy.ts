import type { DeploymentPolicyMode, ServerConfig } from './config';

export interface DeploymentCapabilities {
  policy: DeploymentPolicyMode;
  packMode: 'demo' | 'approved';
  isSimulatedSpeech: boolean;
  allowMultiService: boolean;
  allowCitedPublicResearch: boolean;
  allowPublicWebFetch: boolean;
  allowLocalDocumentReview: boolean;
  allowServerPersonalUploads: boolean;
  allowRemoteDocumentAi: boolean;
  allowPortalGuidance: boolean;
  allowExtensionPairing: boolean;
  allowPracticePortalSimulator: boolean;
  allowSyntheticFictionalPacks: boolean;
  failClosedOnMissingPack: boolean;
  idleTtlSeconds: number;
  absoluteTtlSeconds: number;
}

/**
 * Server-enforced deployment capability resolver (Section 2).
 * Untrusted client query strings, headers, localStorage, or model outputs
 * are never accepted as inputs here.
 */
export function resolveDeploymentCapabilities(
  config: ServerConfig,
  packRetentionOverrideSeconds?: { idle?: number; absolute?: number },
): DeploymentCapabilities {
  const isCompetition =
    config.deploymentPolicy === 'competition' || config.packMode === 'approved';
  const isSimulation = !isCompetition && config.deploymentPolicy === 'simulation';

  // Shorter retention policy always wins (Section 2 & 6)
  const idleTtlSeconds = Math.min(
    config.sessionIdleTtlSeconds,
    packRetentionOverrideSeconds?.idle ?? config.sessionIdleTtlSeconds,
    isCompetition ? config.sessionIdleTtlSeconds : 600,
  );
  const absoluteTtlSeconds = Math.min(
    config.sessionAbsoluteTtlSeconds,
    packRetentionOverrideSeconds?.absolute ?? config.sessionAbsoluteTtlSeconds,
  );

  if (isCompetition) {
    return {
      policy: 'competition',
      packMode: config.packMode,
      isSimulatedSpeech:
        config.providerMode === 'fixture' ||
        config.gates.paidProviderKillSwitch ||
        !config.gates.enablePaidSarvam,
      allowMultiService: false,
      allowCitedPublicResearch: false,
      allowPublicWebFetch: false,
      allowLocalDocumentReview: config.gates.allowApprovedUploads,
      allowServerPersonalUploads: config.gates.allowApprovedUploads,
      allowRemoteDocumentAi: false,
      allowPortalGuidance: false,
      allowExtensionPairing: false,
      allowPracticePortalSimulator: false,
      allowSyntheticFictionalPacks: false,
      failClosedOnMissingPack: true,
      idleTtlSeconds,
      absoluteTtlSeconds,
    };
  }

  return {
    policy: isSimulation ? 'simulation' : 'general',
    packMode: config.packMode,
    isSimulatedSpeech:
      config.providerMode === 'fixture' ||
      config.gates.paidProviderKillSwitch ||
      !config.gates.enablePaidSarvam,
    allowMultiService: true,
    allowCitedPublicResearch: config.gates.enablePublicRetrieval,
    allowPublicWebFetch: config.gates.enablePublicRetrieval && !isSimulation,
    // Local on-device/ephemeral document review works on explicit user gesture in general/simulation mode
    allowLocalDocumentReview: true,
    allowServerPersonalUploads: config.gates.enablePersonalUploads,
    allowRemoteDocumentAi:
      config.gates.enableRemoteDocumentAi &&
      !config.gates.paidProviderKillSwitch &&
      config.providerMode === 'live',
    allowPortalGuidance: true,
    allowExtensionPairing: isSimulation || config.gates.enablePortalExtension,
    allowPracticePortalSimulator: isSimulation || config.gates.enablePortalExtension,
    allowSyntheticFictionalPacks: isSimulation || config.gates.enablePortalExtension,
    failClosedOnMissingPack: false,
    idleTtlSeconds,
    absoluteTtlSeconds,
  };
}
