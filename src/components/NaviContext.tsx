'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { CaseProjection, Locale } from '@/domain/types';
import type { CompactSpeechPlan } from '@/domain/speechPlan';
import type { ResolvedCitation } from '@/services/sourceResolver';
import type {
  ClassifiedDocumentKind,
  ExtractedDocumentCandidate,
  NameDiscrepancyWarning,
} from '@/documents/documentReader';
import type { PortalGuidanceView } from '@/portal/portalAdapter';

export interface SimulatedClipOption {
  id: string;
  labelEn: string;
  labelHi: string;
}

export interface UnsentTurnHold {
  requestId: string;
  baseRevision: number;
  kind: 'text' | 'fixture';
  text?: string;
  fixtureClipId?: string;
}

export interface SourceInspectionData {
  citation: ResolvedCitation;
  conflict: CaseProjection['activeConflict'];
  conflictPartner: ResolvedCitation | null;
}

export interface ClientCapabilities {
  allowMultiService: boolean;
  allowLocalDocumentReview: boolean;
  allowPortalGuidance: boolean;
  allowExtensionPairing: boolean;
  allowPracticePortalSimulator: boolean;
}

export interface AvailableServiceItem {
  serviceId: string;
  version: string;
  titleEn: string;
  titleHi: string;
  variantLabelEn: string;
  variantLabelHi: string;
  isSyntheticFictional: boolean;
}

export interface ClientLifecycleInfo {
  remainingIdleMs: number;
  remainingAbsoluteMs: number;
  shouldShowOneMinuteIdleWarning: boolean;
}

export interface ClientMultiTaskSummary {
  activeTaskId: string;
  parentTaskId: string | null;
  coverageLevel: 'supported_preparation' | 'cited_information';
  intent: string;
  pendingCrossTaskConsentItems: string[];
  portalGuidance: {
    verifiedHost: string;
    officialUrl: string;
    assistanceLevel: string;
  } | null;
}

export interface ClientReviewedDocument {
  documentId: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  pageCount: number;
  duplicateOfDocumentId: string | null;
  digitalPagesParsed: number[];
  ocrPagesProcessed: number[];
  failedPages: number[];
  paidCallsDispatched: number;
  candidates: Array<Omit<ExtractedDocumentCandidate, 'holderNameComparisonValue'>>;
  discrepancies: NameDiscrepancyWarning[];
}

export type AudioInteractionMode = 'typed_silent' | 'voice_enabled';

interface NaviSessionContextValue {
  initialized: boolean;
  serviceUnavailableError: { code: string; message: string } | null;
  hasActiveSession: boolean;
  locale: Locale;
  csrfToken: string | null;
  projection: CaseProjection | null;
  speechPlan: CompactSpeechPlan | null;
  deploymentPolicy: 'competition' | 'general' | 'simulation';
  capabilities: ClientCapabilities;
  isSimulatedProvider: boolean;
  isDemoPack: boolean;
  availableServices: AvailableServiceItem[];
  multiTaskSummary: ClientMultiTaskSummary | null;
  lifecycle: ClientLifecycleInfo | null;
  idleRemainingSeconds: number | null;
  idleWarningVisible: boolean;
  simulatedClips: SimulatedClipOption[];
  audioMode: AudioInteractionMode;
  isRecording: boolean;
  recordingSeconds: number;
  analyserLevels: number[];
  isProcessingTurn: boolean;
  isPlayingAudio: boolean;
  isMuted: boolean;
  isOffline: boolean;
  cooldownSeconds: number;
  errorBanner: { title: string; remedy: string } | null;
  unsentTurn: UnsentTurnHold | null;
  consentModalOpen: boolean;
  privacyModalOpen: boolean;
  clearModalOpen: boolean;
  audioExportModalOpen: boolean;
  docSheetOpen: boolean;
  portalSheetOpen: boolean;
  activeDocuments: ClientReviewedDocument[];
  isUploadingDocument: boolean;
  portalGuidance: PortalGuidanceView | null;
  activeSourceModal: SourceInspectionData | null;
  liveAnnouncement: string;
  setPrivacyModalOpen: (v: boolean) => void;
  setClearModalOpen: (v: boolean) => void;
  setAudioExportModalOpen: (v: boolean) => void;
  setDocSheetOpen: (v: boolean) => void;
  setPortalSheetOpen: (v: boolean) => void;
  closeSourceModal: () => void;
  requestConsentOrRun: (intentAfterConsent?: 'mic' | 'session_only' | 'document') => Promise<void>;
  acceptConsentAndStart: () => Promise<void>;
  cancelConsentModal: () => void;
  startMicrophoneCapture: () => Promise<void>;
  finishMicrophoneCapture: () => void;
  cancelMicrophoneCapture: () => void;
  interruptPlaybackAndSpeak: () => Promise<void>;
  stopPlaybackImmediately: () => void;
  replayCurrentAudio: (opts?: { slowPace?: boolean; fullDetail?: boolean }) => Promise<void>;
  toggleMute: () => void;
  submitTypedTurn: (text: string) => Promise<boolean>;
  submitSimulatedClip: (clipId: string) => Promise<void>;
  resendHeldTurn: () => Promise<void>;
  discardHeldTurn: () => void;
  performControlAction: (
    payload:
      | { action: 'confirm'; pendingId: string }
      | { action: 'deny'; pendingId: string }
      | { action: 'undo' }
      | { action: 'language'; locale: Locale }
      | { action: 'referral' }
      | { action: 'teach_back_skip' }
      | { action: 'teach_back_finish' }
      | { action: 'set_low_bandwidth'; enabled: boolean }
      | { action: 'keep_working' }
      | { action: 'switch_service'; serviceId: string }
      | { action: 'return_parent_task' }
      | { action: 'consent_cross_task_reuse'; itemIds: string[] },
  ) => Promise<void>;
  switchLanguage: (nextLocale: Locale) => Promise<void>;
  switchActiveService: (serviceId: string) => Promise<void>;
  returnToParentServiceTask: () => Promise<void>;
  consentCrossTaskReuse: (itemIds: string[]) => Promise<void>;
  keepSessionWorking: () => Promise<void>;
  openSourcePassage: (passageId: string) => Promise<void>;
  openDocumentReviewSheet: () => Promise<void>;
  uploadDocumentForReview: (file: File) => Promise<boolean>;
  correctDocumentField: (
    documentId: string,
    candidateId: string,
    overrides: Record<string, string>,
  ) => Promise<void>;
  confirmDocumentIntoCase: (
    docKind: ClassifiedDocumentKind,
    issueDate: string | null,
    ownerChoice: 'applicant' | 'other' | 'unclear',
  ) => Promise<void>;
  removeReviewedDocument: (documentId: string) => Promise<void>;
  openPortalHandoff: () => Promise<void>;
  clearCaseEverywhere: () => Promise<void>;
  downloadCasePdf: () => Promise<void>;
  downloadNeutralAudio: (consented: boolean) => Promise<boolean>;
  refreshCanonicalSession: () => Promise<void>;
}

const DEFAULT_CAPABILITIES: ClientCapabilities = {
  allowMultiService: true,
  allowLocalDocumentReview: true,
  allowPortalGuidance: true,
  allowExtensionPairing: false,
  allowPracticePortalSimulator: false,
};

const NaviContext = createContext<NaviSessionContextValue | null>(null);

const BAR_COUNT = 28;
const ZERO_BARS = Array.from({ length: BAR_COUNT }, () => 4);

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `turn_${crypto.randomUUID()}`;
  }
  return `turn_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function makePrivateReplayCacheKey(
  proj: CaseProjection,
  fullDetail: boolean,
): string {
  return `${proj.packId}|${proj.packVersion}|rev:${proj.revision}|resp:${proj.responseId}|loc:${proj.locale}|detail:${fullDetail ? 'full' : 'compact'}`;
}

function isSharedPhoneSilentRequest(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b(?:shared\s+phone|don'?t\s+read(?:\s+my\s+details)?\s+out|do\s+not\s+read\s+aloud|keep\s+it\s+silent|mute\s+voice)\b/i.test(
      lower,
    ) ||
    /(?:साझा\s*फ़ोन|आवाज़\s*बंद|बोलकर\s*मत\s*सुनाओ)/i.test(text)
  );
}

export function NaviSessionProvider({ children }: { children: React.ReactNode }) {
  const [initialized, setInitialized] = useState(false);
  const [serviceUnavailableError, setServiceUnavailableError] = useState<{
    code: string;
    message: string;
  } | null>(null);
  const [hasActiveSession, setHasActiveSession] = useState(false);
  const [locale, setLocale] = useState<Locale>('en');
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [projection, setProjection] = useState<CaseProjection | null>(null);
  const [speechPlan, setSpeechPlan] = useState<CompactSpeechPlan | null>(null);
  const [deploymentPolicy, setDeploymentPolicy] = useState<
    'competition' | 'general' | 'simulation'
  >('general');
  const [capabilities, setCapabilities] = useState<ClientCapabilities>(DEFAULT_CAPABILITIES);
  const [isSimulatedProvider, setIsSimulatedProvider] = useState(true);
  const [isDemoPack, setIsDemoPack] = useState(true);
  const [availableServices, setAvailableServices] = useState<AvailableServiceItem[]>([]);
  const [multiTaskSummary, setMultiTaskSummary] = useState<ClientMultiTaskSummary | null>(null);
  const [lifecycle, setLifecycle] = useState<ClientLifecycleInfo | null>(null);
  const [idleRemainingSeconds, setIdleRemainingSeconds] = useState<number | null>(null);
  const [simulatedClips, setSimulatedClips] = useState<SimulatedClipOption[]>([]);

  // Section 10.4.A Landmark 2: Typed-only mode defaults to silent (`typed_silent`) so typed turns,
  // confirmations, language switches, and navigation trigger ZERO TTS synthesis requests!
  const [audioMode, setAudioMode] = useState<AudioInteractionMode>('typed_silent');
  const audioModeRef = useRef<AudioInteractionMode>('typed_silent');

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [analyserLevels, setAnalyserLevels] = useState<number[]>(ZERO_BARS);
  const [isProcessingTurn, setIsProcessingTurn] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(false);
  const [isOffline, setIsOffline] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [errorBanner, setErrorBanner] = useState<{ title: string; remedy: string } | null>(null);
  const [unsentTurn, setUnsentTurn] = useState<UnsentTurnHold | null>(null);

  const [consentModalOpen, setConsentModalOpen] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [audioExportModalOpen, setAudioExportModalOpen] = useState(false);
  const [docSheetOpen, setDocSheetOpen] = useState(false);
  const [portalSheetOpen, setPortalSheetOpen] = useState(false);
  const [activeDocuments, setActiveDocuments] = useState<ClientReviewedDocument[]>([]);
  const [isUploadingDocument, setIsUploadingDocument] = useState(false);
  const [portalGuidance, setPortalGuidance] = useState<PortalGuidanceView | null>(null);
  const [activeSourceModal, setActiveSourceModal] = useState<SourceInspectionData | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Volatile in-memory refs for C04/C06 instant cancellation, generation fencing & COST04 private replay
  const canonicalRevisionRef = useRef<number>(0);
  const playbackGenRef = useRef<number>(0);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const activeTtsAbortRef = useRef<AbortController | null>(null);
  const activeTurnAbortRef = useRef<AbortController | null>(null);
  // Section 10.4.D Path 1: Volatile tab-only current response Blob cache (never written to Web Storage!)
  const privateAudioCacheRef = useRef<Map<string, Blob>>(new Map());
  const micDispatchLockRef = useRef<boolean>(false);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtMsRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const postConsentIntentRef = useRef<'mic' | 'session_only' | 'document'>('session_only');
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const idleDeadlineMsRef = useRef<number | null>(null);

  const updateAudioMode = useCallback((mode: AudioInteractionMode) => {
    audioModeRef.current = mode;
    setAudioMode(mode);
  }, []);

  const clearVolatilePrivateAudioCache = useCallback(() => {
    privateAudioCacheRef.current.clear();
  }, []);

  const stopPlaybackImmediately = useCallback(() => {
    playbackGenRef.current += 1;
    if (activeTtsAbortRef.current) {
      activeTtsAbortRef.current.abort();
      activeTtsAbortRef.current = null;
    }
    if (activeAudioElRef.current) {
      activeAudioElRef.current.pause();
      activeAudioElRef.current.src = '';
      activeAudioElRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    setIsPlayingAudio(false);
  }, []);

  const wipeClientPrivateState = useCallback(() => {
    stopPlaybackImmediately();
    clearVolatilePrivateAudioCache();
    canonicalRevisionRef.current = 0;
    idleDeadlineMsRef.current = null;
    setHasActiveSession(false);
    setCsrfToken(null);
    setProjection(null);
    setSpeechPlan(null);
    setMultiTaskSummary(null);
    setLifecycle(null);
    setIdleRemainingSeconds(null);
    setUnsentTurn(null);
    setActiveDocuments([]);
    setPortalGuidance(null);
    setActiveSourceModal(null);
    setDocSheetOpen(false);
    setPortalSheetOpen(false);
  }, [clearVolatilePrivateAudioCache, stopPlaybackImmediately]);

  const releaseAudioHardwareResources = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const stopMicrophoneHardware = useCallback(
    (forceReleaseImmediately = false) => {
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (recorder && recorder.state !== 'inactive') {
        try {
          if (typeof recorder.requestData === 'function') {
            recorder.requestData();
          }
          recorder.stop();
        } catch {
          releaseAudioHardwareResources();
        }
      } else {
        releaseAudioHardwareResources();
      }
      if (forceReleaseImmediately) {
        releaseAudioHardwareResources();
      }
      setIsRecording(false);
      setRecordingSeconds(0);
      setAnalyserLevels(ZERO_BARS);
    },
    [releaseAudioHardwareResources],
  );

  const playBlobLocally = useCallback(
    async (blob: Blob, myGen: number, slowPace: boolean) => {
      const url = URL.createObjectURL(blob);
      activeAudioUrlRef.current = url;
      const audio = new Audio(url);
      if (slowPace) {
        // COST05: Adjust playbackRate locally with 0 additional TTS calls!
        audio.playbackRate = 0.85;
      }
      activeAudioElRef.current = audio;

      audio.onended = () => {
        if (activeAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          activeAudioUrlRef.current = null;
        }
        if (myGen === playbackGenRef.current) {
          setIsPlayingAudio(false);
        }
      };
      audio.onerror = () => {
        if (activeAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          activeAudioUrlRef.current = null;
        }
        setIsPlayingAudio(false);
      };

      setIsPlayingAudio(true);
      await audio.play().catch(() => {
        setIsPlayingAudio(false);
      });
    },
    [],
  );

  const playServerResponseAudio = useCallback(
    async (
      proj: CaseProjection,
      token: string,
      opts?: { slowPace?: boolean; fullDetail?: boolean; explicitListenClick?: boolean },
    ) => {
      if (isMutedRef.current && !opts?.explicitListenClick) return;
      if (isMutedRef.current && opts?.explicitListenClick) {
        isMutedRef.current = false;
        setIsMuted(false);
      }

      stopPlaybackImmediately();
      const myGen = playbackGenRef.current;
      const targetRevision = proj.revision;
      const fullDetail = opts?.fullDetail ?? false;
      const slowPace = opts?.slowPace ?? false;
      const cacheKey = makePrivateReplayCacheKey(proj, fullDetail);

      // COST04 & COST05: Free in-memory replay of current valid revision bytes (0 server/TTS calls!)
      const cachedBlob = privateAudioCacheRef.current.get(cacheKey);
      if (cachedBlob && targetRevision === canonicalRevisionRef.current) {
        await playBlobLocally(cachedBlob, myGen, slowPace);
        return;
      }

      const abortCtrl = new AbortController();
      activeTtsAbortRef.current = abortCtrl;

      try {
        const res = await fetch('/api/v1/voice', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': token,
          },
          body: JSON.stringify({
            responseId: proj.responseId,
            locale: proj.locale,
            revision: targetRevision,
            concise: !fullDetail,
            slowPace: false,
          }),
          signal: abortCtrl.signal,
        });

        // C06 & COST11 Client guard: discard if generation or canonical revision moved on!
        if (
          myGen !== playbackGenRef.current ||
          targetRevision !== canonicalRevisionRef.current ||
          !res.ok
        ) {
          return;
        }

        const blob = await res.blob();
        if (
          myGen !== playbackGenRef.current ||
          targetRevision !== canonicalRevisionRef.current ||
          blob.size === 0
        ) {
          return;
        }

        privateAudioCacheRef.current.set(cacheKey, blob);
        await playBlobLocally(blob, myGen, slowPace);
      } catch {
        // Aborted or TTS unavailable — written answer remains visible on screen (UX08)
        if (myGen === playbackGenRef.current) {
          setIsPlayingAudio(false);
        }
      }
    },
    [playBlobLocally, stopPlaybackImmediately],
  );

  const applyServerPayload = useCallback(
    (
      data: {
        revision: number;
        csrfToken: string;
        projection: CaseProjection;
        speechPlan?: CompactSpeechPlan;
        deploymentPolicy?: 'competition' | 'general' | 'simulation';
        capabilities?: ClientCapabilities;
        availableServices?: AvailableServiceItem[];
        multiTaskSummary?: ClientMultiTaskSummary;
        lifecycle?: ClientLifecycleInfo;
        simulatedClips?: SimulatedClipOption[];
      },
      shouldAutoSpeak = false,
    ) => {
      if (hasActiveSession && data.revision < canonicalRevisionRef.current) {
        return;
      }
      if (data.revision !== canonicalRevisionRef.current) {
        stopPlaybackImmediately();
        // Section 10.4.D: Any new revision invalidates previous private replay bytes immediately!
        clearVolatilePrivateAudioCache();
      }
      canonicalRevisionRef.current = data.revision;
      setServiceUnavailableError(null);
      setHasActiveSession(true);
      setCsrfToken(data.csrfToken);
      setProjection(data.projection);
      setIsSimulatedProvider(data.projection.isSimulatedProvider);
      setIsDemoPack(data.projection.mode === 'demo');
      if (data.speechPlan) setSpeechPlan(data.speechPlan);
      if (data.deploymentPolicy) setDeploymentPolicy(data.deploymentPolicy);
      if (data.capabilities) setCapabilities(data.capabilities);
      if (data.availableServices) setAvailableServices(data.availableServices);
      if (data.multiTaskSummary) setMultiTaskSummary(data.multiTaskSummary);
      if (data.lifecycle) {
        setLifecycle(data.lifecycle);
        const remMs = Math.min(
          data.lifecycle.remainingIdleMs,
          data.lifecycle.remainingAbsoluteMs,
        );
        idleDeadlineMsRef.current = Date.now() + remMs;
        setIdleRemainingSeconds(Math.max(0, Math.ceil(remMs / 1000)));
      }
      setLocale(data.projection.locale);
      if (data.simulatedClips) {
        setSimulatedClips(data.simulatedClips);
      }
      setErrorBanner(null);

      const headline =
        data.projection.locale === 'hi'
          ? data.projection.headlineHi
          : data.projection.headlineEn;
      setLiveAnnouncement(headline);

      if (shouldAutoSpeak && audioModeRef.current === 'voice_enabled' && !isMutedRef.current) {
        void playServerResponseAudio(data.projection, data.csrfToken);
      }
    },
    [
      clearVolatilePrivateAudioCache,
      hasActiveSession,
      playServerResponseAudio,
      stopPlaybackImmediately,
    ],
  );

  const refreshCanonicalSession = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/session', {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.active === false) {
          wipeClientPrivateState();
          setServiceUnavailableError(null);
          if (data.deploymentPolicy) setDeploymentPolicy(data.deploymentPolicy);
          if (data.capabilities) setCapabilities(data.capabilities);
          if (typeof data.isSimulatedProvider === 'boolean') {
            setIsSimulatedProvider(data.isSimulatedProvider);
          }
          if (typeof data.isDemoPack === 'boolean') {
            setIsDemoPack(data.isDemoPack);
          }
          if (data.deploymentPolicy === 'competition') {
            setLocale('hi');
          }
          return;
        }
        canonicalRevisionRef.current = 0;
        applyServerPayload(data, false);
      } else if (res.status === 401 || res.status === 409) {
        wipeClientPrivateState();
      } else if (res.status === 503) {
        let errBody: { error?: { code?: string; message?: string } } = {};
        try {
          errBody = await res.json();
        } catch {
          // ignore
        }
        wipeClientPrivateState();
        setServiceUnavailableError({
          code: errBody.error?.code ?? 'SERVICE_UNAVAILABLE',
          message:
            errBody.error?.message ??
            'The assigned service configuration is currently unavailable.',
        });
      }
    } catch {
      // network offline
    } finally {
      setInitialized(true);
    }
  }, [applyServerPayload, wipeClientPrivateState]);

  // Update <html lang="..."> and tab <title> dynamically whenever UI locale changes (WCAG 3.1.1)
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      const isCaseRoute =
        typeof window !== 'undefined' && window.location.pathname.startsWith('/case');
      document.title = isCaseRoute
        ? locale === 'hi'
          ? 'आपका केस मसौदा — Navi AI'
          : 'Your Case Draft — Navi AI'
        : locale === 'hi'
          ? 'Navi AI — नागरिक कागज़ात सहायक'
          : 'Navi AI — Paperwork Preparation Assistant';
    }
  }, [locale, projection?.revision]);

  // L01–L04 & UX14: Client countdown for 1-minute idle warning and automatic local wipe on 10-minute expiry
  useEffect(() => {
    if (!hasActiveSession || idleDeadlineMsRef.current === null) return;
    const timer = setInterval(() => {
      if (idleDeadlineMsRef.current === null) return;
      const remSec = Math.max(0, Math.ceil((idleDeadlineMsRef.current - Date.now()) / 1000));
      setIdleRemainingSeconds(remSec);
      if (remSec <= 0) {
        // COST39 & L02: Expire local private audio & fields immediately without paid network calls
        wipeClientPrivateState();
        setErrorBanner({
          title:
            locale === 'hi'
              ? '10 मिनट की निष्क्रियता के बाद आपका निजी सत्र समाप्त हो गया।'
              : 'Your private session ended after 10 minutes of inactivity.',
          remedy:
            locale === 'hi'
              ? 'कोई व्यक्तिगत डेटा सहेजा नहीं गया। नया सवाल पूछकर फिर से शुरू करें।'
              : 'No personal answers were retained. Ask a question to begin a fresh session.',
        });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveSession, locale, wipeClientPrivateState]);

  // Cooldown countdown timer for 429 Retry-After
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    stopMicrophoneHardware();
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds, stopMicrophoneHardware]);

  // Bootstrap check + BroadcastChannel multi-tab sync + network online/offline + tab background safety
  useEffect(() => {
    void refreshCanonicalSession();

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel('navi_ai_session_sync');
      broadcastRef.current = bc;
      bc.onmessage = (ev) => {
        if (ev.data?.type === 'SESSION_CLEARED') {
          stopMicrophoneHardware();
          wipeClientPrivateState();
        } else if (ev.data?.type === 'REVISION_UPDATED') {
          void refreshCanonicalSession();
        }
      };
    }

    const onOffline = () => {
      setIsOffline(true);
      stopMicrophoneHardware();
      setErrorBanner({
        title: locale === 'hi' ? 'इंटरनेट कनेक्शन टूट गया है।' : 'Connection lost.',
        remedy:
          locale === 'hi'
            ? 'रिकॉर्डिंग रोक दी गई है। आपकी पिछली पक्की जानकारी सुरक्षित है।'
            : 'Recording stopped. Your last saved answers are preserved until you reconnect.',
      });
    };

    const onOnline = () => {
      setIsOffline(false);
      setErrorBanner(null);
      void refreshCanonicalSession();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopMicrophoneHardware();
      } else {
        void refreshCanonicalSession();
      }
    };

    const onPageShow = (ev: PageTransitionEvent) => {
      // L08: BFCache back-button navigation re-validates canonical server session so cleared cases never reappear!
      if (ev.persisted) {
        void refreshCanonicalSession();
      }
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopMicrophoneHardware();
      stopPlaybackImmediately();
      clearVolatilePrivateAudioCache();
      broadcastRef.current?.close();
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleApiError = useCallback(
    async (res: Response) => {
      let body: { error?: { code?: string; message?: string; retryAfterSeconds?: number } } = {};
      try {
        body = await res.json();
      } catch {
        // ignore
      }
      const code = body.error?.code ?? 'REQUEST_FAILED';
      const msg = body.error?.message ?? 'Your last answer hasn’t been saved. Try again.';

      if (res.status === 429) {
        const wait = body.error?.retryAfterSeconds ?? Number(res.headers.get('Retry-After') || '10');
        setCooldownSeconds(wait);
        setErrorBanner({
          title:
            locale === 'hi'
              ? `कृपया दोबारा कोशिश करने से पहले ${wait} सेकंड प्रतीक्षा करें।`
              : `Please wait ${wait} seconds before trying again.`,
          remedy:
            locale === 'hi'
              ? 'आपकी मौजूदा फ़ाइल सुरक्षित है।'
              : 'Your confirmed answers remain preserved.',
        });
        return;
      }

      if (res.status === 409) {
        await refreshCanonicalSession();
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'फ़ाइल किसी दूसरे चरण में अपडेट हो चुकी है।'
              : 'Your case was updated.',
          remedy:
            locale === 'hi'
              ? 'ताज़ा स्थिति लोड कर ली गई है। यदि कोई बदलाव बाकी है तो अब बताएँ।'
              : 'Showing the latest saved revision. Repeat any unsaved change if still needed.',
        });
        return;
      }

      if (res.status === 401) {
        wipeClientPrivateState();
        setErrorBanner({
          title: locale === 'hi' ? 'सत्र समाप्त हो गया है।' : 'Session expired or cleared.',
          remedy:
            locale === 'hi'
              ? 'नया सत्र शुरू करने के लिए बोलें या टाइप करें।'
              : 'Select Speak or Type instead to start a fresh session.',
        });
        return;
      }

      const isSim = projection?.isSimulatedProvider ?? isSimulatedProvider;
      setErrorBanner({
        title:
          code === 'FIXTURE_MODE_LIVE_MIC_UNCONFIGURED' || code === 'SPEECH_BUDGET_OR_GATE_BLOCKED'
            ? locale === 'hi'
              ? 'आवाज़ अभी उपलब्ध नहीं है। आपकी सूची सुरक्षित है।'
              : 'Voice is unavailable right now. Your checklist is still here.'
            : code === 'UNUSABLE_SPEECH'
              ? locale === 'hi'
                ? 'उस रिकॉर्डिंग में स्पष्ट शब्द सुनाई नहीं दिए।'
                : 'I could not hear clear words in that clip.'
              : msg,
        remedy:
          isSim || code === 'FIXTURE_MODE_LIVE_MIC_UNCONFIGURED'
            ? locale === 'hi'
              ? 'नीचे अपना जवाब टाइप करें या "नमूना बातचीत आज़माएँ" खोलें।'
              : 'Type an answer below or open "Try a sample conversation".'
            : locale === 'hi'
              ? 'कृपया माइक के पास स्पष्ट बोलें या नीचे टाइप करें।'
              : 'Please speak clearly or type an answer below.',
      });
    },
    [
      isSimulatedProvider,
      locale,
      projection?.isSimulatedProvider,
      refreshCanonicalSession,
      wipeClientPrivateState,
    ],
  );

  const createNewServerSession = useCallback(async (): Promise<{
    csrf: string;
    rev: number;
  } | null> => {
    try {
      const res = await fetch('/api/v1/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consent: true, locale }),
      });
      if (!res.ok) {
        await handleApiError(res);
        return null;
      }
      const data = await res.json();
      canonicalRevisionRef.current = 0;
      applyServerPayload(data, false);
      broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
      return { csrf: data.csrfToken as string, rev: data.revision as number };
    } catch {
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'सर्वर से संपर्क नहीं हो सका।'
            : 'Could not connect to Navi AI server.',
        remedy:
          locale === 'hi'
            ? 'कृपया अपना कनेक्शन जांचें और पुनः प्रयास करें।'
            : 'Check your connection and try again.',
      });
      return null;
    }
  }, [applyServerPayload, handleApiError, locale]);

  const sendUploadedAudioBlob = useCallback(
    async (blob: Blob, token: string, baseRev: number) => {
      if (isOffline) {
        setErrorBanner({
          title: locale === 'hi' ? 'कनेक्शन उपलब्ध नहीं है।' : 'You are offline.',
          remedy:
            locale === 'hi'
              ? 'कोई ऑडियो कतार में नहीं रखा गया। कनेक्ट होने पर दोबारा बोलें या टाइप करें।'
              : 'No personal audio was queued in the background. Reconnect and try again.',
        });
        return;
      }

      stopPlaybackImmediately();
      setIsProcessingTurn(true);
      updateAudioMode('voice_enabled');
      const reqId = makeClientRequestId();
      const ctrl = new AbortController();
      activeTurnAbortRef.current = ctrl;

      try {
        const fd = new FormData();
        fd.append('requestId', reqId);
        fd.append('baseRevision', String(baseRev));
        const ext = blob.type.includes('mp4')
          ? 'm4a'
          : blob.type.includes('ogg')
            ? 'ogg'
            : blob.type.includes('wav')
              ? 'wav'
              : 'webm';
        fd.append('audio', blob, `turn.${ext}`);

        const res = await fetch('/api/v1/turn', {
          method: 'POST',
          headers: { 'X-CSRF-Token': token },
          body: fd,
          signal: ctrl.signal,
        });

        if (!res.ok) {
          await handleApiError(res);
          return;
        }
        const data = await res.json();
        applyServerPayload(data, true);
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'आपका पिछला जवाब सेव नहीं हो सका।'
                : 'Your last answer hasn’t been saved.',
            remedy:
              locale === 'hi'
                ? 'आपकी पहले की जानकारी सुरक्षित है। दोबारा कोशिश करें या टाइप करें।'
                : 'Confirmed facts are preserved. Try again or type your answer.',
          });
        }
      } finally {
        setIsProcessingTurn(false);
        activeTurnAbortRef.current = null;
      }
    },
    [
      applyServerPayload,
      handleApiError,
      isOffline,
      locale,
      stopPlaybackImmediately,
      updateAudioMode,
    ],
  );

  const startMicrophoneHardware = useCallback(
    async (token: string) => {
      if (isOffline || cooldownSeconds > 0) return;
      stopPlaybackImmediately();
      setErrorBanner(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है।'
              : 'Microphone capture is unavailable in this browser.',
          remedy:
            locale === 'hi'
              ? 'नीचे "टाइप करके लिखें" का उपयोग करें।'
              : 'Use "Type instead" below to enter your answer.',
        });
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        mediaStreamRef.current = stream;

        const candidates = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg;codecs=opus',
        ];
        const chosenMime =
          candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

        const recOptions: MediaRecorderOptions = {};
        if (chosenMime) recOptions.mimeType = chosenMime;
        if (projection?.lowBandwidthMode) {
          recOptions.audioBitsPerSecond = 16000;
        }

        const recorder = new MediaRecorder(stream, recOptions);
        mediaRecorderRef.current = recorder;
        recordedChunksRef.current = [];
        micDispatchLockRef.current = false;
        recordingStartedAtMsRef.current = Date.now();

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = () => {
          // COST20: Prevent duplicate STT dispatch on overlapping stop / track-ended events!
          if (micDispatchLockRef.current) {
            releaseAudioHardwareResources();
            return;
          }
          micDispatchLockRef.current = true;
          const elapsedMs = Date.now() - recordingStartedAtMsRef.current;
          const chunks = recordedChunksRef.current;
          recordedChunksRef.current = [];
          const mime = recorder.mimeType || chosenMime || 'audio/webm';
          releaseAudioHardwareResources();

          if (chunks.length === 0 || elapsedMs < 180) {
            setErrorBanner({
              title:
                locale === 'hi'
                  ? 'रिकॉर्डिंग बहुत छोटी या खाली थी।'
                  : 'That recording was empty or too short.',
              remedy:
                locale === 'hi'
                  ? 'कोई शुल्क नहीं लगा। दोबारा बोलें या अपना जवाब टाइप करें।'
                  : 'No speech request was sent. Speak again or type your answer.',
            });
            return;
          }

          const blob = new Blob(chunks, { type: mime });
          if (blob.size < 64) {
            return;
          }
          void sendUploadedAudioBlob(blob, token, canonicalRevisionRef.current);
        };

        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextCtor) {
          const actx = new AudioContextCtor();
          audioCtxRef.current = actx;
          const src = actx.createMediaStreamSource(stream);
          const analyser = actx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const freqData = new Uint8Array(analyser.frequencyBinCount);

          const updateBars = () => {
            if (!mediaStreamRef.current) return;
            analyser.getByteFrequencyData(freqData);
            const nextBars: number[] = [];
            for (let i = 0; i < BAR_COUNT; i++) {
              const val = freqData[i % freqData.length] ?? 0;
              const px = Math.max(4, Math.min(30, Math.round((val / 255) * 30)));
              nextBars.push(px);
            }
            setAnalyserLevels(nextBars);
            animFrameRef.current = requestAnimationFrame(updateBars);
          };
          animFrameRef.current = requestAnimationFrame(updateBars);
        }

        recorder.start(250);
        setIsRecording(true);
        setRecordingSeconds(0);

        recTimerRef.current = setInterval(() => {
          setRecordingSeconds((prev) => {
            if (prev + 1 >= 25) {
              stopMicrophoneHardware();
              return 25;
            }
            return prev + 1;
          });
        }, 1000);
      } catch {
        stopMicrophoneHardware();
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'माइक्रोफ़ोन की अनुमति बंद है।'
              : 'Microphone access is off.',
          remedy:
            locale === 'hi'
              ? 'ब्राउज़र सेटिंग में अनुमति दें या नीचे टाइप करके अपना सवाल पूछें।'
              : 'Allow microphone access in your browser settings or type your question below.',
        });
      }
    },
    [
      cooldownSeconds,
      isOffline,
      locale,
      projection?.lowBandwidthMode,
      releaseAudioHardwareResources,
      sendUploadedAudioBlob,
      stopMicrophoneHardware,
      stopPlaybackImmediately,
    ],
  );

  const requestConsentOrRun = useCallback(
    async (intentAfterConsent: 'mic' | 'session_only' | 'document' = 'mic') => {
      if (!hasActiveSession || !csrfToken) {
        postConsentIntentRef.current = intentAfterConsent;
        setConsentModalOpen(true);
        return;
      }
      if (intentAfterConsent === 'mic') {
        await startMicrophoneHardware(csrfToken);
      } else if (intentAfterConsent === 'document') {
        setDocSheetOpen(true);
      }
    },
    [csrfToken, hasActiveSession, startMicrophoneHardware],
  );

  const acceptConsentAndStart = useCallback(async () => {
    setConsentModalOpen(false);
    const created = await createNewServerSession();
    if (!created) return;
    if (postConsentIntentRef.current === 'mic') {
      await startMicrophoneHardware(created.csrf);
    } else if (postConsentIntentRef.current === 'document') {
      setDocSheetOpen(true);
    }
  }, [createNewServerSession, startMicrophoneHardware]);

  const cancelConsentModal = useCallback(() => {
    setConsentModalOpen(false);
  }, []);

  const startMicrophoneCapture = useCallback(async () => {
    await requestConsentOrRun('mic');
  }, [requestConsentOrRun]);

  const finishMicrophoneCapture = useCallback(() => {
    stopMicrophoneHardware();
  }, [stopMicrophoneHardware]);

  const cancelMicrophoneCapture = useCallback(() => {
    micDispatchLockRef.current = true;
    recordedChunksRef.current = [];
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.onstop = null;
    }
    stopMicrophoneHardware(true);
  }, [stopMicrophoneHardware]);

  const interruptPlaybackAndSpeak = useCallback(async () => {
    stopPlaybackImmediately();
    if (hasActiveSession && csrfToken) {
      await startMicrophoneHardware(csrfToken);
    } else {
      await requestConsentOrRun('mic');
    }
  }, [csrfToken, hasActiveSession, requestConsentOrRun, startMicrophoneHardware, stopPlaybackImmediately]);

  // COST03, COST04, COST05, COST08: Explicit Listen / Replay / Slow / Hear Details
  // Deliberately plays current response WITHOUT switching typed_silent mode to auto-speak on future typed turns!
  const replayCurrentAudio = useCallback(
    async (opts?: { slowPace?: boolean; fullDetail?: boolean }) => {
      if (!projection || !csrfToken) return;
      await playServerResponseAudio(projection, csrfToken, {
        ...opts,
        explicitListenClick: true,
      });
    },
    [csrfToken, playServerResponseAudio, projection],
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      if (next) {
        stopPlaybackImmediately();
      }
      return next;
    });
  }, [stopPlaybackImmediately]);

  const executeTextOrFixtureRequest = useCallback(
    async (params: {
      requestId: string;
      baseRevision: number;
      token: string;
      text?: string;
      fixtureClipId?: string;
      autoSpeakResponse: boolean;
    }): Promise<boolean> => {
      stopPlaybackImmediately();
      setIsProcessingTurn(true);
      const ctrl = new AbortController();
      activeTurnAbortRef.current = ctrl;

      try {
        let res: Response;
        if (params.fixtureClipId) {
          const fd = new FormData();
          fd.append('requestId', params.requestId);
          fd.append('baseRevision', String(params.baseRevision));
          fd.append('fixtureClipId', params.fixtureClipId);
          res = await fetch('/api/v1/turn', {
            method: 'POST',
            headers: { 'X-CSRF-Token': params.token },
            body: fd,
            signal: ctrl.signal,
          });
        } else {
          res = await fetch('/api/v1/turn', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': params.token,
            },
            body: JSON.stringify({
              requestId: params.requestId,
              baseRevision: params.baseRevision,
              text: params.text ?? '',
            }),
            signal: ctrl.signal,
          });
        }

        if (!res.ok) {
          await handleApiError(res);
          return false;
        }

        const data = await res.json();
        setUnsentTurn(null);
        applyServerPayload(data, params.autoSpeakResponse);
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
        return true;
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setUnsentTurn({
            requestId: params.requestId,
            baseRevision: canonicalRevisionRef.current,
            kind: params.fixtureClipId ? 'fixture' : 'text',
            text: params.text,
            fixtureClipId: params.fixtureClipId,
          });
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'नेटवर्क समस्या के कारण आपका जवाब भेजा नहीं जा सका।'
                : 'Your last answer hasn’t been saved.',
            remedy:
              locale === 'hi'
                ? 'कनेक्शन ठीक होने पर नीचे से पुष्टि करके दोबारा भेजें।'
                : 'Confirm below when reconnected to send your held answer without duplicates.',
          });
        }
        return false;
      } finally {
        setIsProcessingTurn(false);
        activeTurnAbortRef.current = null;
      }
    },
    [applyServerPayload, handleApiError, locale, stopPlaybackImmediately],
  );

  const submitTypedTurn = useCallback(
    async (rawText: string): Promise<boolean> => {
      const trimmed = rawText.trim();
      if (!trimmed || cooldownSeconds > 0) return false;
      stopPlaybackImmediately();

      // Story L: Shared-phone / silent request immediately mutes and enforces typed_silent mode!
      if (isSharedPhoneSilentRequest(trimmed)) {
        isMutedRef.current = true;
        setIsMuted(true);
        updateAudioMode('typed_silent');
      }

      // COST02 & COST19: Typing keeps session in typed_silent mode (0 automatic TTS calls)!
      updateAudioMode('typed_silent');

      let token = csrfToken;
      let baseRev = canonicalRevisionRef.current;

      if (!hasActiveSession || !token) {
        const created = await createNewServerSession();
        if (!created) return false;
        token = created.csrf;
        baseRev = created.rev;
      }

      const reqId = makeClientRequestId();
      if (isOffline) {
        setUnsentTurn({
          requestId: reqId,
          baseRevision: baseRev,
          kind: 'text',
          text: trimmed,
        });
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'ऑफ़लाइन होने के कारण जवाब रोका गया।'
              : 'Offline — answer held locally.',
          remedy:
            locale === 'hi'
              ? 'कनेक्शन आने पर पुष्टि करके भेजें।'
              : 'Reconnect and confirm to send this answer.',
        });
        return false;
      }

      return executeTextOrFixtureRequest({
        requestId: reqId,
        baseRevision: baseRev,
        token,
        text: trimmed,
        autoSpeakResponse: false,
      });
    },
    [
      cooldownSeconds,
      createNewServerSession,
      csrfToken,
      executeTextOrFixtureRequest,
      hasActiveSession,
      isOffline,
      locale,
      stopPlaybackImmediately,
      updateAudioMode,
    ],
  );

  const submitSimulatedClip = useCallback(
    async (clipId: string) => {
      if (cooldownSeconds > 0) return;
      stopPlaybackImmediately();
      updateAudioMode('voice_enabled');

      let token = csrfToken;
      let baseRev = canonicalRevisionRef.current;

      if (!hasActiveSession || !token) {
        const created = await createNewServerSession();
        if (!created) return;
        token = created.csrf;
        baseRev = created.rev;
      }

      const reqId = makeClientRequestId();
      await executeTextOrFixtureRequest({
        requestId: reqId,
        baseRevision: baseRev,
        token,
        fixtureClipId: clipId,
        autoSpeakResponse: !isMutedRef.current,
      });
    },
    [
      cooldownSeconds,
      createNewServerSession,
      csrfToken,
      executeTextOrFixtureRequest,
      hasActiveSession,
      stopPlaybackImmediately,
      updateAudioMode,
    ],
  );

  const resendHeldTurn = useCallback(async () => {
    if (!unsentTurn || !csrfToken || isOffline) return;
    await refreshCanonicalSession();
    await executeTextOrFixtureRequest({
      requestId: unsentTurn.requestId,
      baseRevision: canonicalRevisionRef.current,
      token: csrfToken,
      text: unsentTurn.text,
      fixtureClipId: unsentTurn.fixtureClipId,
      autoSpeakResponse:
        unsentTurn.kind === 'fixture' &&
        audioModeRef.current === 'voice_enabled' &&
        !isMutedRef.current,
    });
  }, [csrfToken, executeTextOrFixtureRequest, isOffline, refreshCanonicalSession, unsentTurn]);

  const discardHeldTurn = useCallback(() => {
    setUnsentTurn(null);
    setErrorBanner(null);
  }, []);

  const performControlAction = useCallback(
    async (
      payload:
        | { action: 'confirm'; pendingId: string }
        | { action: 'deny'; pendingId: string }
        | { action: 'undo' }
        | { action: 'language'; locale: Locale }
        | { action: 'referral' }
        | { action: 'teach_back_skip' }
        | { action: 'teach_back_finish' }
        | { action: 'set_low_bandwidth'; enabled: boolean }
        | { action: 'keep_working' }
        | { action: 'switch_service'; serviceId: string }
        | { action: 'return_parent_task' }
        | { action: 'consent_cross_task_reuse'; itemIds: string[] },
    ) => {
      if (!hasActiveSession || !csrfToken) return;
      stopPlaybackImmediately();
      setIsProcessingTurn(true);
      try {
        const res = await fetch('/api/v1/action', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({
            ...payload,
            baseRevision: canonicalRevisionRef.current,
          }),
        });
        if (!res.ok) {
          await handleApiError(res);
          return;
        }
        const data = await res.json();
        if (data.cleared) {
          wipeClientPrivateState();
          broadcastRef.current?.postMessage({ type: 'SESSION_CLEARED' });
          return;
        }
        // COST02, COST06 & Section 10.4.E: Language change, keep_working, low_bandwidth, and typed-mode
        // confirmations NEVER trigger automatic TTS! Only voice_enabled mode speaks after confirm/deny/undo.
        const isSpokenStateTransition =
          payload.action === 'confirm' ||
          payload.action === 'deny' ||
          payload.action === 'undo';
        const shouldAutoSpeak =
          isSpokenStateTransition &&
          audioModeRef.current === 'voice_enabled' &&
          !isMutedRef.current;
        applyServerPayload(data, shouldAutoSpeak);
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
      } finally {
        setIsProcessingTurn(false);
      }
    },
    [
      applyServerPayload,
      csrfToken,
      handleApiError,
      hasActiveSession,
      stopPlaybackImmediately,
      wipeClientPrivateState,
    ],
  );

  const switchLanguage = useCallback(
    async (nextLocale: Locale) => {
      stopPlaybackImmediately();
      setLocale(nextLocale);
      if (hasActiveSession && csrfToken) {
        await performControlAction({ action: 'language', locale: nextLocale });
      }
    },
    [csrfToken, hasActiveSession, performControlAction, stopPlaybackImmediately],
  );

  const switchActiveService = useCallback(
    async (serviceId: string) => {
      if (!hasActiveSession || !csrfToken) {
        const created = await createNewServerSession();
        if (!created) return;
      }
      await performControlAction({ action: 'switch_service', serviceId });
    },
    [createNewServerSession, csrfToken, hasActiveSession, performControlAction],
  );

  const returnToParentServiceTask = useCallback(async () => {
    await performControlAction({ action: 'return_parent_task' });
  }, [performControlAction]);

  const consentCrossTaskReuse = useCallback(
    async (itemIds: string[]) => {
      if (itemIds.length === 0) return;
      await performControlAction({ action: 'consent_cross_task_reuse', itemIds });
    },
    [performControlAction],
  );

  const keepSessionWorking = useCallback(async () => {
    await performControlAction({ action: 'keep_working' });
  }, [performControlAction]);

  const openDocumentReviewSheet = useCallback(async () => {
    if (!capabilities.allowLocalDocumentReview) return;
    if (!hasActiveSession || !csrfToken) {
      await requestConsentOrRun('document');
      return;
    }
    setDocSheetOpen(true);
  }, [capabilities.allowLocalDocumentReview, csrfToken, hasActiveSession, requestConsentOrRun]);

  const uploadDocumentForReview = useCallback(
    async (file: File): Promise<boolean> => {
      if (!capabilities.allowLocalDocumentReview) return false;
      let token = csrfToken;
      if (!hasActiveSession || !token) {
        const created = await createNewServerSession();
        if (!created) return false;
        token = created.csrf;
      }
      setIsUploadingDocument(true);
      setErrorBanner(null);
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('lang', locale === 'hi' ? 'hin' : 'eng');
        const res = await fetch('/api/v1/documents', {
          method: 'POST',
          headers: { 'X-CSRF-Token': token },
          body: fd,
        });
        if (!res.ok) {
          await handleApiError(res);
          return false;
        }
        const data = (await res.json()) as {
          activeDocuments?: ClientReviewedDocument[];
        };
        if (data.activeDocuments) {
          setActiveDocuments(data.activeDocuments);
        }
        return true;
      } catch {
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'दस्तावेज़ पढ़ा नहीं जा सका।'
              : 'Could not inspect that document locally.',
          remedy:
            locale === 'hi'
              ? 'आप कागज़ का प्रकार बोलकर या टाइप करके जारी रख सकते हैं।'
              : 'You can describe the document by voice or typing instead.',
        });
        return false;
      } finally {
        setIsUploadingDocument(false);
      }
    },
    [
      capabilities.allowLocalDocumentReview,
      createNewServerSession,
      csrfToken,
      handleApiError,
      hasActiveSession,
      locale,
    ],
  );

  const correctDocumentField = useCallback(
    async (
      documentId: string,
      candidateId: string,
      overrides: Record<string, string>,
    ) => {
      if (!csrfToken) return;
      const res = await fetch('/api/v1/documents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'manual_correct',
          documentId,
          candidateId,
          overrides,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          activeDocuments?: ClientReviewedDocument[];
        };
        if (data.activeDocuments) {
          setActiveDocuments(data.activeDocuments);
        }
      }
    },
    [csrfToken],
  );

  const confirmDocumentIntoCase = useCallback(
    async (
      docKind: ClassifiedDocumentKind,
      issueDate: string | null,
      ownerChoice: 'applicant' | 'other' | 'unclear',
    ) => {
      const labelMap: Record<ClassifiedDocumentKind, string> = {
        utility_bill: 'electricity bill',
        rent_agreement: 'registered rent agreement',
        school_completion_certificate: 'school completion certificate',
        class10_certificate: 'Class 10 certificate',
        attendance_note: 'school attendance note',
        birth_certificate: 'birth certificate',
        death_certificate: 'death certificate',
        marriage_certificate: 'marriage certificate',
        pan_card: 'PAN card',
        aadhaar_card: 'Aadhaar card',
        library_partner_card: 'partner library card',
        signed_residence_note: 'signed residence note',
        unknown_document: 'supporting document',
      };
      const ownerPhrase =
        ownerChoice === 'other'
          ? "in someone else's name"
          : ownerChoice === 'applicant'
            ? 'in my name'
            : 'with unclear owner';
      const datePhrase = issueDate ? ` dated ${issueDate}` : '';
      const statement = `I have a ${labelMap[docKind]} ${ownerPhrase}${datePhrase}.`;
      setDocSheetOpen(false);
      await submitTypedTurn(statement);
    },
    [submitTypedTurn],
  );

  const removeReviewedDocument = useCallback(
    async (documentId: string) => {
      if (!csrfToken) return;
      const res = await fetch('/api/v1/documents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'remove',
          documentId,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          activeDocuments?: ClientReviewedDocument[];
        };
        setActiveDocuments(data.activeDocuments ?? []);
      }
    },
    [csrfToken],
  );

  const openPortalHandoff = useCallback(async () => {
    if (!capabilities.allowPortalGuidance) return;
    let token = csrfToken;
    if (!hasActiveSession || !token) {
      const created = await createNewServerSession();
      if (!created) return;
      token = created.csrf;
    }
    try {
      const res = await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': token,
        },
        body: JSON.stringify({ action: 'guidance' }),
      });
      if (!res.ok) {
        await handleApiError(res);
        return;
      }
      const data = (await res.json()) as { guidance?: PortalGuidanceView };
      if (data.guidance) {
        setPortalGuidance(data.guidance);
        setPortalSheetOpen(true);
      }
    } catch {
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'आधिकारिक वेबसाइट विवरण लोड नहीं हो सका।'
            : 'Could not load official portal handoff details.',
        remedy: locale === 'hi' ? 'कृपया पुनः प्रयास करें।' : 'Please try again.',
      });
    }
  }, [
    capabilities.allowPortalGuidance,
    createNewServerSession,
    csrfToken,
    handleApiError,
    hasActiveSession,
    locale,
  ]);

  const openSourcePassage = useCallback(
    async (passageId: string) => {
      let token = csrfToken;
      if (!hasActiveSession || !token) {
        const created = await createNewServerSession();
        if (!created) return;
        token = created.csrf;
      }
      try {
        const res = await fetch(
          `/api/v1/sources/${encodeURIComponent(passageId)}?locale=${encodeURIComponent(locale)}`,
          {
            method: 'GET',
            headers: { 'Cache-Control': 'no-cache' },
          },
        );
        if (!res.ok) {
          await handleApiError(res);
          return;
        }
        const data = (await res.json()) as SourceInspectionData;
        setActiveSourceModal(data);
      } catch {
        setErrorBanner({
          title: locale === 'hi' ? 'स्रोत लोड नहीं हो सका।' : 'Could not load source excerpt.',
          remedy: locale === 'hi' ? 'कृपया दोबारा प्रयास करें।' : 'Please try again.',
        });
      }
    },
    [createNewServerSession, csrfToken, handleApiError, hasActiveSession, locale],
  );

  const closeSourceModal = useCallback(() => {
    setActiveSourceModal(null);
  }, []);

  const clearCaseEverywhere = useCallback(async () => {
    setClearModalOpen(false);
    cancelMicrophoneCapture();
    if (activeTurnAbortRef.current) {
      activeTurnAbortRef.current.abort();
      activeTurnAbortRef.current = null;
    }

    const token = csrfToken;
    wipeClientPrivateState();
    broadcastRef.current?.postMessage({ type: 'SESSION_CLEARED' });

    try {
      const res = await fetch('/api/v1/session', {
        method: 'DELETE',
        headers: token ? { 'X-CSRF-Token': token } : {},
      });
      if (!res.ok) {
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'इस ब्राउज़र की जानकारी हटा दी गई है, पर सर्वर से पुष्टि अभी बाकी है।'
              : 'Cleared locally in this browser, but server deletion could not be confirmed.',
          remedy:
            locale === 'hi'
              ? 'सत्र स्वतः 10 मिनट में समाप्त हो जाएगा या कनेक्ट होने पर दोबारा हटाएँ।'
              : 'Server session expires automatically after 10 minutes of inactivity.',
        });
      } else {
        setErrorBanner(null);
      }
    } catch {
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'ब्राउज़र मेमोरी साफ़ कर दी गई है; सर्वर अभी ऑफ़लाइन है।'
            : 'Browser memory cleared; server was unreachable.',
        remedy:
          locale === 'hi'
            ? 'सर्वर पर अस्थायी सत्र 10 मिनट की समय-सीमा के बाद स्वतः मिट जाता है।'
            : 'Temporary server state expires automatically after 10 minutes idle.',
      });
    }
  }, [cancelMicrophoneCapture, csrfToken, locale, wipeClientPrivateState]);

  const downloadCasePdf = useCallback(async () => {
    if (!projection || !csrfToken || projection.exportBlocked) return;
    const reqRev = projection.revision;
    try {
      const res = await fetch('/api/v1/case/pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          revision: reqRev,
          outputType: projection.currentOutput,
          locale,
        }),
      });
      if (!res.ok) {
        await handleApiError(res);
        return;
      }
      if (reqRev !== canonicalRevisionRef.current) {
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `navi-ai-${projection.packId}-rev${reqRev}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2500);
    } catch {
      setErrorBanner({
        title: locale === 'hi' ? 'पीडीएफ़ डाउनलोड नहीं हो सकी।' : 'Could not download PDF.',
        remedy: locale === 'hi' ? 'कृपया पुनः प्रयास करें।' : 'Please try again.',
      });
    }
  }, [csrfToken, handleApiError, locale, projection]);

  const downloadNeutralAudio = useCallback(
    async (consented: boolean): Promise<boolean> => {
      if (!projection || !csrfToken || !consented) return false;
      const reqRev = projection.revision;
      try {
        const res = await fetch('/api/v1/case/audio', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({
            revision: reqRev,
            locale,
            consent: true,
            template: 'neutral_next_step',
          }),
        });
        if (!res.ok) {
          await handleApiError(res);
          return false;
        }
        if (reqRev !== canonicalRevisionRef.current) {
          return false;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'preparation-next-step.wav';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2500);
        setAudioExportModalOpen(false);
        return true;
      } catch {
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'ऑडियो फ़ाइल सेव नहीं हो सकी।'
              : 'Could not save audio file.',
          remedy:
            locale === 'hi'
              ? 'आपकी लिखित सलाह और फ़ाइल सुरक्षित हैं।'
              : 'Your current written advice and transcript remain intact.',
        });
        return false;
      }
    },
    [csrfToken, handleApiError, locale, projection],
  );

  const idleWarningVisible =
    hasActiveSession &&
    idleRemainingSeconds !== null &&
    idleRemainingSeconds > 0 &&
    idleRemainingSeconds <= 60;

  return (
    <NaviContext.Provider
      value={{
        initialized,
        serviceUnavailableError,
        hasActiveSession,
        locale,
        csrfToken,
        projection,
        speechPlan,
        deploymentPolicy,
        capabilities,
        isSimulatedProvider,
        isDemoPack,
        availableServices,
        multiTaskSummary,
        lifecycle,
        idleRemainingSeconds,
        idleWarningVisible,
        simulatedClips,
        audioMode,
        isRecording,
        recordingSeconds,
        analyserLevels,
        isProcessingTurn,
        isPlayingAudio,
        isMuted,
        isOffline,
        cooldownSeconds,
        errorBanner,
        unsentTurn,
        consentModalOpen,
        privacyModalOpen,
        clearModalOpen,
        audioExportModalOpen,
        docSheetOpen,
        portalSheetOpen,
        activeDocuments,
        isUploadingDocument,
        portalGuidance,
        activeSourceModal,
        liveAnnouncement,
        setPrivacyModalOpen,
        setClearModalOpen,
        setAudioExportModalOpen,
        setDocSheetOpen,
        setPortalSheetOpen,
        closeSourceModal,
        requestConsentOrRun,
        acceptConsentAndStart,
        cancelConsentModal,
        startMicrophoneCapture,
        finishMicrophoneCapture,
        cancelMicrophoneCapture,
        interruptPlaybackAndSpeak,
        stopPlaybackImmediately,
        replayCurrentAudio,
        toggleMute,
        submitTypedTurn,
        submitSimulatedClip,
        resendHeldTurn,
        discardHeldTurn,
        performControlAction,
        switchLanguage,
        switchActiveService,
        returnToParentServiceTask,
        consentCrossTaskReuse,
        keepSessionWorking,
        openSourcePassage,
        openDocumentReviewSheet,
        uploadDocumentForReview,
        correctDocumentField,
        confirmDocumentIntoCase,
        removeReviewedDocument,
        openPortalHandoff,
        clearCaseEverywhere,
        downloadCasePdf,
        downloadNeutralAudio,
        refreshCanonicalSession,
      }}
    >
      {children}
    </NaviContext.Provider>
  );
}

export function useNaviSession(): NaviSessionContextValue {
  const ctx = useContext(NaviContext);
  if (!ctx) {
    throw new Error('useNaviSession must be used inside NaviSessionProvider');
  }
  return ctx;
}
