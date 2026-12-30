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
import {
  BrowserDocumentError,
  compareBrowserDocumentsOnDevice,
  readDocumentLocallyInBrowser,
  type BrowserLocalDocumentCandidate,
} from '@/documents/browserLocalReader';
import type { PortalGuidanceView } from '@/portal/portalAdapter';
import {
  encodePcm16,
  normalizeCapture,
  startDirectPcmFallbackRecorder,
  type DirectPcmRecorderHandle,
} from '@/providers/pcm';
import { screenAndRedactTranscript } from '@/domain/redaction';
import type {
  ActiveGuideState,
  LivePortalSyncState,
  ThreadChatMessage,
} from '@/server/turnOrchestrator';
import type { PreparationDraftArtifact } from '@/portal/agenticTools';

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
  allowServerPersonalUploads?: boolean;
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
  remainingIdleMs?: number;
  remainingAbsoluteMs?: number;
  remainingSeconds?: number;
  isIdleWarningActive?: boolean;
  shouldShowOneMinuteIdleWarning?: boolean;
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
    assistanceLevel?: string;
  } | null;
}

export interface ClientReviewedDocument {
  documentId: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  pageCount: number;
  processingLocation?: 'on_device_browser_only' | 'ephemeral_server_memory';
  duplicateOfDocumentId: string | null;
  digitalPagesParsed: number[];
  ocrPagesProcessed: number[];
  failedPages: number[];
  paidCallsDispatched: number;
  candidates: Array<Omit<ExtractedDocumentCandidate, 'holderNameComparisonValue'>>;
  discrepancies: NameDiscrepancyWarning[];
}

export type AudioInteractionMode = 'typed_silent' | 'voice_enabled';
export type VoiceReplyPreference = 'auto' | 'on' | 'off';
export type AudioPlaybackState = 'idle' | 'loading' | 'playing' | 'blocked_autoplay' | 'error';

export interface ActiveGoalSummary {
  type: 'pack' | 'research';
  id: string;
  labelEn: string;
  labelHi: string;
  variant?: string | null;
}

interface TurnCaptureInstance {
  captureId: string;
  requestId: string;
  sessionGen: number;
  baseRevision: number;
  locale: Locale;
  maxSeconds: number;
  maxBytes: number;
  startedAtMs: number;
  cancelled: boolean;
  finalized: boolean;
}

interface NaviSessionContextValue {
  initialized: boolean;
  serviceUnavailableError: { code: string; message: string } | null;
  hasActiveSession: boolean;
  locale: Locale;
  csrfToken: string | null;
  projection: CaseProjection | null;
  speechPlan: CompactSpeechPlan | null;
  chatMessages: ThreadChatMessage[];
  activeGoal: ActiveGoalSummary | null;
  pausedGoals: ActiveGoalSummary[];
  guidanceOnlyLock: boolean;
  activeGuide: ActiveGuideState | null;
  activeDraft: PreparationDraftArtifact | null;
  livePortalState: LivePortalSyncState | null;
  updateGuideProgress: (stepIndex: number, closed: boolean) => Promise<void>;
  connectPracticeTab: () => Promise<string | null>;
  stopHelpingPracticeTab: () => Promise<void>;
  deploymentPolicy: 'competition' | 'general' | 'simulation';
  capabilities: ClientCapabilities;
  maxAudioSecondsPerTurn: number;
  maxAudioBytesPerTurn: number;
  isSimulatedProvider: boolean;
  isDemoPack: boolean;
  availableServices: AvailableServiceItem[];
  multiTaskSummary: ClientMultiTaskSummary | null;
  lifecycle: ClientLifecycleInfo | null;
  idleRemainingSeconds: number | null;
  idleWarningVisible: boolean;
  simulatedClips: SimulatedClipOption[];
  audioMode: AudioInteractionMode;
  voicePreference: VoiceReplyPreference;
  setVoicePreference: (pref: VoiceReplyPreference) => void;
  playbackState: AudioPlaybackState;
  playingResponseId: string | null;
  hasTapToHearPending: boolean;
  canUseOnDeviceSpeechFallback: boolean;
  speakWithOnDeviceFallback: (text: string) => void;
  confirmTapToHearPlayback: () => Promise<void>;
  isRecording: boolean;
  recordingSeconds: number;
  analyserLevels: number[];
  isProcessingTurn: boolean;
  processingPhaseLabel: string | null;
  cancelActiveTurnRequest: () => void;
  isPlayingAudio: boolean;
  isMuted: boolean;
  isOffline: boolean;
  cooldownSeconds: number;
  errorBanner: { title: string; remedy: string } | null;
  dismissErrorBanner: () => void;
  unsentTurn: UnsentTurnHold | null;
  consentModalOpen: boolean;
  privacyModalOpen: boolean;
  clearModalOpen: boolean;
  audioExportModalOpen: boolean;
  docSheetOpen: boolean;
  portalSheetOpen: boolean;
  caseDrawerOpen: boolean;
  setCaseDrawerOpen: (v: boolean) => void;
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
  replayCurrentAudio: (opts?: {
    slowPace?: boolean;
    fullDetail?: boolean;
    responseId?: string;
    revision?: number;
  }) => Promise<void>;
  toggleMute: () => void;
  submitTypedTurn: (text: string, correctedMessageId?: string) => Promise<boolean>;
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
  uploadDocumentForReview: (file: File, explicitServerConsent?: boolean) => Promise<boolean>;
  correctDocumentField: (
    documentId: string,
    candidateId: string,
    overrides: Record<string, string>,
  ) => Promise<void>;
  confirmDocumentIntoCase: (
    docKind: ClassifiedDocumentKind,
    issueDate: string | null,
    ownerChoice: 'applicant' | 'other' | 'unclear',
    documentId?: string,
    fileName?: string,
    hasNameDiscrepancy?: boolean,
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
  allowServerPersonalUploads: false,
  allowPortalGuidance: true,
  allowExtensionPairing: false,
  allowPracticePortalSimulator: false,
};

const NaviContext = createContext<NaviSessionContextValue | null>(null);

const BAR_COUNT = 16;
const ZERO_BARS = Array.from({ length: BAR_COUNT }, () => 4);

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `turn_${crypto.randomUUID()}`;
  }
  return `turn_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function makePrivateReplayCacheKey(
  responseId: string,
  revision: number,
  locale: Locale,
  fullDetail: boolean,
): string {
  return `rev:${revision}|resp:${responseId}|loc:${locale}|detail:${fullDetail ? 'full' : 'compact'}`;
}

function isSharedPhoneSilentRequest(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b(?:shared\s+phone|don'?t\s+read(?:\s+(?:it|my\s+details))?\s+out|do\s+not\s+read\s+aloud|keep\s+it\s+silent|mute\s+voice|turn\s+off\s+voice)\b/i.test(
      lower,
    ) ||
    /(?:साझा\s*फ़ोन|आवाज़\s*बंद|बोलकर\s*मत\s*सुनाओ|बोलो\s*मत|मत\s*पढ़ो)/iu.test(text)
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
  const [chatMessages, setChatMessages] = useState<ThreadChatMessage[]>([]);
  const [activeGoal, setActiveGoal] = useState<ActiveGoalSummary | null>(null);
  const [pausedGoals, setPausedGoals] = useState<ActiveGoalSummary[]>([]);
  const [guidanceOnlyLock, setGuidanceOnlyLock] = useState<boolean>(false);
  const [activeGuide, setActiveGuide] = useState<ActiveGuideState | null>(null);
  const [activeDraft, setActiveDraft] = useState<PreparationDraftArtifact | null>(null);
  const [livePortalState, setLivePortalState] = useState<LivePortalSyncState | null>(null);
  const [deploymentPolicy, setDeploymentPolicy] = useState<
    'competition' | 'general' | 'simulation'
  >('general');
  const [capabilities, setCapabilities] = useState<ClientCapabilities>(DEFAULT_CAPABILITIES);
  const [maxAudioSecondsPerTurn, setMaxAudioSecondsPerTurn] = useState<number>(25);
  const [maxAudioBytesPerTurn, setMaxAudioBytesPerTurn] = useState<number>(4 * 1024 * 1024);
  const [isSimulatedProvider, setIsSimulatedProvider] = useState(false);
  const [isDemoPack, setIsDemoPack] = useState(false);
  const [availableServices, setAvailableServices] = useState<AvailableServiceItem[]>([]);
  const [multiTaskSummary, setMultiTaskSummary] = useState<ClientMultiTaskSummary | null>(null);
  const [lifecycle, setLifecycle] = useState<ClientLifecycleInfo | null>(null);
  const [idleRemainingSeconds, setIdleRemainingSeconds] = useState<number | null>(null);
  const [simulatedClips, setSimulatedClips] = useState<SimulatedClipOption[]>([]);

  // Section 4: Explicit Voice replies preference ('auto' | 'on' | 'off'), kept strictly separate from input method!
  const [voicePreference, setVoicePreferenceState] = useState<VoiceReplyPreference>('auto');
  const voicePreferenceRef = useRef<VoiceReplyPreference>('auto');
  const privacyMuteActiveRef = useRef<boolean>(false);

  const [playbackState, setPlaybackState] = useState<AudioPlaybackState>('idle');
  const [playingResponseId, setPlayingResponseId] = useState<string | null>(null);
  const [hasTapToHearPending, setHasTapToHearPending] = useState(false);
  const [canUseOnDeviceSpeechFallback, setCanUseOnDeviceSpeechFallback] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [analyserLevels, setAnalyserLevels] = useState<number[]>(ZERO_BARS);
  const [isProcessingTurn, setIsProcessingTurn] = useState(false);
  const [processingPhaseLabel, setProcessingPhaseLabel] = useState<string | null>(null);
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
  const [caseDrawerOpen, setCaseDrawerOpen] = useState(false);
  const [activeDocuments, setActiveDocuments] = useState<ClientReviewedDocument[]>([]);
  const [isUploadingDocument, setIsUploadingDocument] = useState(false);
  const [portalGuidance, setPortalGuidance] = useState<PortalGuidanceView | null>(null);
  const [activeSourceModal, setActiveSourceModal] = useState<SourceInspectionData | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Volatile in-memory refs
  const sessionGenRef = useRef<number>(1);
  const canonicalRevisionRef = useRef<number>(0);
  const playbackGenRef = useRef<number>(0);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const activeTtsAbortRef = useRef<AbortController | null>(null);
  const activeTurnAbortRef = useRef<AbortController | null>(null);
  const privateAudioCacheRef = useRef<Map<string, Blob>>(new Map());
  const tapToHearBlobRef = useRef<{ blob: Blob; responseId: string; slowPace: boolean } | null>(
    null,
  );
  const localBrowserDocsRef = useRef<BrowserLocalDocumentCandidate[]>([]);
  const preferDirectPcmFallbackRef = useRef<boolean>(false);

  const activeCaptureRef = useRef<TurnCaptureInstance | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const directPcmRecorderRef = useRef<DirectPcmRecorderHandle | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const postConsentIntentRef = useRef<'mic' | 'session_only' | 'document'>('session_only');
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const idleDeadlineMsRef = useRef<number | null>(null);

  // Detect strictly local on-device browser speech voices (localService === true)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const checkVoices = () => {
      try {
        const voices = window.speechSynthesis.getVoices();
        const hasLocal = voices.some(
          (v) => v.localService && (v.lang.startsWith('en') || v.lang.startsWith('hi')),
        );
        setCanUseOnDeviceSpeechFallback(hasLocal);
      } catch {
        setCanUseOnDeviceSpeechFallback(false);
      }
    };
    checkVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', checkVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', checkVoices);
    };
  }, []);

  const clearVolatilePrivateAudioCache = useCallback(() => {
    privateAudioCacheRef.current.clear();
    tapToHearBlobRef.current = null;
    setHasTapToHearPending(false);
  }, []);

  const stopPlaybackImmediately = useCallback(() => {
    playbackGenRef.current += 1;
    if (activeTtsAbortRef.current) {
      activeTtsAbortRef.current.abort();
      activeTtsAbortRef.current = null;
    }
    if (activeAudioElRef.current) {
      const el = activeAudioElRef.current;
      activeAudioElRef.current = null;
      el.onplaying = null;
      el.onended = null;
      el.onerror = null;
      el.pause();
      el.removeAttribute('src');
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setPlaybackState('idle');
    setPlayingResponseId(null);
  }, []);

  const setVoicePreference = useCallback(
    (pref: VoiceReplyPreference) => {
      voicePreferenceRef.current = pref;
      setVoicePreferenceState(pref);
      if (pref === 'off') {
        stopPlaybackImmediately();
      } else {
        privacyMuteActiveRef.current = false;
      }
    },
    [stopPlaybackImmediately],
  );

  const toggleMute = useCallback(() => {
    if (voicePreferenceRef.current === 'off') {
      setVoicePreference('auto');
    } else {
      setVoicePreference('off');
    }
  }, [setVoicePreference]);

  const speakWithOnDeviceFallback = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return;
      stopPlaybackImmediately();
      const voices = window.speechSynthesis.getVoices();
      const match =
        voices.find((v) => v.localService && v.lang.startsWith(locale === 'hi' ? 'hi' : 'en')) ??
        voices.find((v) => v.localService);
      if (!match) return;
      const utter = new SpeechSynthesisUtterance(text);
      utter.voice = match;
      utter.lang = match.lang;
      utter.onstart = () => setPlaybackState('playing');
      utter.onend = () => setPlaybackState('idle');
      utter.onerror = () => setPlaybackState('error');
      window.speechSynthesis.speak(utter);
    },
    [locale, stopPlaybackImmediately],
  );

  const releaseAudioHardwareResources = useCallback(() => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (directPcmRecorderRef.current) {
      directPcmRecorderRef.current.cancelAndRelease();
      directPcmRecorderRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setIsRecording(false);
    setRecordingSeconds(0);
    setAnalyserLevels(ZERO_BARS);
  }, []);

  const wipeClientPrivateState = useCallback(() => {
    sessionGenRef.current += 1;
    if (activeCaptureRef.current) {
      activeCaptureRef.current.cancelled = true;
      activeCaptureRef.current = null;
    }
    releaseAudioHardwareResources();
    stopPlaybackImmediately();
    clearVolatilePrivateAudioCache();
    localBrowserDocsRef.current = [];
    canonicalRevisionRef.current = 0;
    idleDeadlineMsRef.current = null;
    setHasActiveSession(false);
    setCsrfToken(null);
    setProjection(null);
    setSpeechPlan(null);
    setChatMessages([]);
    setActiveGoal(null);
    setPausedGoals([]);
    setGuidanceOnlyLock(false);
    setActiveGuide(null);
    setActiveDraft(null);
    setLivePortalState(null);
    setMultiTaskSummary(null);
    setLifecycle(null);
    setIdleRemainingSeconds(null);
    setUnsentTurn(null);
    setActiveDocuments([]);
    setPortalGuidance(null);
    setActiveSourceModal(null);
    setDocSheetOpen(false);
    setPortalSheetOpen(false);
    setCaseDrawerOpen(false);
  }, [clearVolatilePrivateAudioCache, releaseAudioHardwareResources, stopPlaybackImmediately]);

  const playBlobLocally = useCallback(
    async (
      blob: Blob,
      myGen: number,
      responseId: string,
      cacheKey: string,
      slowPace: boolean,
    ) => {
      const url = URL.createObjectURL(blob);
      activeAudioUrlRef.current = url;
      const audio = new Audio(url);
      if (slowPace) {
        audio.playbackRate = 0.85;
      }
      activeAudioElRef.current = audio;

      audio.onplaying = () => {
        if (myGen === playbackGenRef.current) {
          setPlaybackState('playing');
          setPlayingResponseId(responseId);
          setHasTapToHearPending(false);
          tapToHearBlobRef.current = null;
        }
      };

      audio.onended = () => {
        if (activeAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          activeAudioUrlRef.current = null;
        }
        if (myGen === playbackGenRef.current) {
          setPlaybackState('idle');
          setPlayingResponseId(null);
        }
      };

      audio.onerror = () => {
        // Evict corrupted audio bytes so replay does not stay stuck on a bad buffer (Section 4)
        privateAudioCacheRef.current.delete(cacheKey);
        if (activeAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          activeAudioUrlRef.current = null;
        }
        if (myGen === playbackGenRef.current) {
          setPlaybackState('error');
          setPlayingResponseId(null);
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'ऑडियो चलाया नहीं जा सका।'
                : 'Audio reply could not be decoded by this browser.',
            remedy:
              locale === 'hi'
                ? 'लिखित उत्तर ऊपर उपलब्ध है। आप "सुनें" पर दोबारा टैप कर सकते हैं।'
                : 'The written answer above is complete. Tap Listen to retry or continue reading.',
          });
        }
      };

      try {
        await audio.play();
        if (myGen === playbackGenRef.current) {
          setPlaybackState('playing');
          setPlayingResponseId(responseId);
        }
      } catch (err) {
        // Detach audio listeners BEFORE revoking object URL so media loader never fires false onerror!
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        if (activeAudioElRef.current === audio) {
          activeAudioElRef.current = null;
        }
        if (activeAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          activeAudioUrlRef.current = null;
        }
        if (myGen !== playbackGenRef.current) return;
        const errName = (err as { name?: string })?.name ?? '';
        if (errName === 'NotAllowedError') {
          // Autoplay blocked by browser policy -> expose "Tap to hear" with 0 extra TTS calls!
          tapToHearBlobRef.current = { blob, responseId, slowPace };
          setHasTapToHearPending(true);
          setPlaybackState('blocked_autoplay');
          setPlayingResponseId(null);
        } else if (errName !== 'AbortError') {
          privateAudioCacheRef.current.delete(cacheKey);
          setPlaybackState('error');
          setPlayingResponseId(null);
        }
      }
    },
    [locale],
  );

  const confirmTapToHearPlayback = useCallback(async () => {
    const pending = tapToHearBlobRef.current;
    if (!pending) return;
    stopPlaybackImmediately();
    const myGen = playbackGenRef.current;
    const key = makePrivateReplayCacheKey(
      pending.responseId,
      canonicalRevisionRef.current,
      locale,
      false,
    );
    await playBlobLocally(pending.blob, myGen, pending.responseId, key, pending.slowPace);
  }, [locale, playBlobLocally, stopPlaybackImmediately]);

  const playServerResponseAudio = useCallback(
    async (
      target: { responseId: string; revision: number; locale: Locale },
      token: string,
      opts?: { slowPace?: boolean; fullDetail?: boolean; explicitListenClick?: boolean },
    ) => {
      // Section 4: Respect Off preference for automatic speech; explicit Listen plays once WITHOUT resetting preference!
      if (!opts?.explicitListenClick && voicePreferenceRef.current === 'off') {
        return;
      }

      stopPlaybackImmediately();
      const myGen = playbackGenRef.current;
      const targetRevision = target.revision;
      const fullDetail = opts?.fullDetail ?? false;
      const slowPace = opts?.slowPace ?? false;
      const cacheKey = makePrivateReplayCacheKey(
        target.responseId,
        targetRevision,
        target.locale,
        fullDetail,
      );

      const cachedBlob = privateAudioCacheRef.current.get(cacheKey);
      if (cachedBlob && targetRevision === canonicalRevisionRef.current) {
        await playBlobLocally(cachedBlob, myGen, target.responseId, cacheKey, slowPace);
        return;
      }

      setPlaybackState('loading');
      setPlayingResponseId(target.responseId);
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
            responseId: target.responseId,
            locale: target.locale,
            revision: targetRevision,
            concise: !fullDetail,
            slowPace: false,
          }),
          signal: abortCtrl.signal,
        });

        if (myGen !== playbackGenRef.current || targetRevision !== canonicalRevisionRef.current) {
          return;
        }

        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!res.ok || ct.includes('application/json')) {
          setPlaybackState('error');
          setPlayingResponseId(null);
          let errJson: { error?: { code?: string; message?: string; retryAfterSeconds?: number } } =
            {};
          try {
            errJson = await res.json();
          } catch {
            // ignore
          }
          if (res.status === 429) {
            const wait =
              errJson.error?.retryAfterSeconds ?? Number(res.headers.get('Retry-After') || '8');
            setCooldownSeconds(wait);
          }
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'आवाज़ उत्तर अभी उपलब्ध नहीं है।'
                : 'Voice playback is unavailable right now.',
            remedy:
              errJson.error?.message ??
              (locale === 'hi'
                ? 'आपका लिखित उत्तर सुरक्षित है और कोई अतिरिक्त कॉल नहीं भेजा गया।'
                : 'Your written answer is complete above. No automatic retry was charged.'),
          });
          return;
        }

        const blob = await res.blob();
        if (myGen !== playbackGenRef.current || targetRevision !== canonicalRevisionRef.current) {
          return;
        }
        if (blob.size < 46) {
          setPlaybackState('error');
          setPlayingResponseId(null);
          setErrorBanner({
            title: locale === 'hi' ? 'खाली ऑडियो प्राप्त हुआ।' : 'Received an empty audio clip.',
            remedy:
              locale === 'hi'
                ? 'लिखित उत्तर ऊपर पढ़ें या बाद में "सुनें" दबाएँ।'
                : 'Read the written answer above or try Listen again.',
          });
          return;
        }

        privateAudioCacheRef.current.set(cacheKey, blob);
        await playBlobLocally(blob, myGen, target.responseId, cacheKey, slowPace);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          if (myGen === playbackGenRef.current) {
            setPlaybackState('idle');
            setPlayingResponseId(null);
          }
          return;
        }
        if (myGen === playbackGenRef.current) {
          setPlaybackState('error');
          setPlayingResponseId(null);
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'ऑडियो कनेक्शन समय-सीमा समाप्त हुई।'
                : 'Could not load spoken audio.',
            remedy:
              locale === 'hi'
                ? 'लिखित उत्तर सुरक्षित है। दोबारा "सुनें" दबाकर प्रयास करें।'
                : 'Your written answer remains available above.',
          });
        }
      }
    },
    [locale, playBlobLocally, stopPlaybackImmediately],
  );

  const applyServerPayload = useCallback(
    (
      data: {
        revision: number;
        csrfToken: string;
        projection: CaseProjection;
        speechPlan?: CompactSpeechPlan;
        deploymentPolicy?: 'competition' | 'general' | 'simulation';
        audioLimits?: { maxAudioSecondsPerTurn?: number; maxAudioBytesPerTurn?: number };
        capabilities?: ClientCapabilities;
        availableServices?: AvailableServiceItem[];
        multiTaskSummary?: ClientMultiTaskSummary;
        lifecycle?: ClientLifecycleInfo;
        simulatedClips?: SimulatedClipOption[];
        voiceMutedByCommand?: boolean;
        chatThread?: {
          messages?: ThreadChatMessage[];
          activeGoal?: ActiveGoalSummary | null;
          pausedGoals?: ActiveGoalSummary[];
          voiceMutedByCommand?: boolean;
          guidanceOnlyLock?: boolean;
          activeGuide?: ActiveGuideState | null;
          activeDraft?: PreparationDraftArtifact | null;
          livePortalState?: LivePortalSyncState | null;
        };
      },
      turnInputKind: 'none' | 'typed' | 'voice' = 'none',
    ) => {
      if (hasActiveSession && data.revision < canonicalRevisionRef.current) {
        return;
      }
      if (data.revision !== canonicalRevisionRef.current) {
        stopPlaybackImmediately();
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
      if (data.audioLimits?.maxAudioSecondsPerTurn) {
        setMaxAudioSecondsPerTurn(data.audioLimits.maxAudioSecondsPerTurn);
      }
      if (data.audioLimits?.maxAudioBytesPerTurn) {
        setMaxAudioBytesPerTurn(data.audioLimits.maxAudioBytesPerTurn);
      }
      if (data.capabilities) setCapabilities(data.capabilities);
      if (data.availableServices) setAvailableServices(data.availableServices);
      if (data.multiTaskSummary) setMultiTaskSummary(data.multiTaskSummary);
      if (data.chatThread) {
        if (Array.isArray(data.chatThread.messages)) {
          setChatMessages(data.chatThread.messages);
        }
        setActiveGoal(data.chatThread.activeGoal ?? null);
        setPausedGoals(data.chatThread.pausedGoals ?? []);
        setGuidanceOnlyLock(Boolean(data.chatThread.guidanceOnlyLock));
        setActiveGuide(data.chatThread.activeGuide ?? null);
        setActiveDraft(data.chatThread.activeDraft ?? null);
        setLivePortalState(data.chatThread.livePortalState ?? null);
      }

      if (data.voiceMutedByCommand || data.chatThread?.voiceMutedByCommand) {
        privacyMuteActiveRef.current = true;
        voicePreferenceRef.current = 'off';
        setVoicePreferenceState('off');
      }

      if (data.lifecycle) {
        setLifecycle(data.lifecycle);
        const remSec =
          data.lifecycle.remainingSeconds ??
          Math.ceil(
            Math.min(
              data.lifecycle.remainingIdleMs ?? 600_000,
              data.lifecycle.remainingAbsoluteMs ?? 3_600_000,
            ) / 1000,
          );
        idleDeadlineMsRef.current = Date.now() + remSec * 1000;
        setIdleRemainingSeconds(Math.max(0, remSec));
      }
      setLocale(data.projection.locale);
      setSimulatedClips(data.simulatedClips ?? []);
      setErrorBanner(null);

      const headline =
        data.projection.locale === 'hi'
          ? data.projection.headlineHi
          : data.projection.headlineEn;
      setLiveAnnouncement(headline);

      // Section 4 Voice replies decision table:
      // Auto -> speak ONLY on spoken turns; On -> speak on BOTH typed & spoken turns; Off -> text only!
      const mutedByThisTurn = Boolean(
        data.voiceMutedByCommand || data.chatThread?.voiceMutedByCommand,
      );
      const pref = voicePreferenceRef.current;
      const shouldSpeakNow =
        !mutedByThisTurn &&
        ((pref === 'on' && (turnInputKind === 'typed' || turnInputKind === 'voice')) ||
          (pref === 'auto' && turnInputKind === 'voice'));

      if (shouldSpeakNow) {
        void playServerResponseAudio(
          {
            responseId: data.projection.responseId,
            revision: data.projection.revision,
            locale: data.projection.locale,
          },
          data.csrfToken,
        );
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
    const genAtRequestStart = sessionGenRef.current;
    try {
      const res = await fetch('/api/v1/session', {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      });
      // Ignore stale mount GET if a new session was created or cleared while GET was in flight!
      if (genAtRequestStart !== sessionGenRef.current) {
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (genAtRequestStart !== sessionGenRef.current) {
          return;
        }
        if (data.active === false) {
          wipeClientPrivateState();
          setServiceUnavailableError(null);
          if (data.deploymentPolicy) setDeploymentPolicy(data.deploymentPolicy);
          if (data.capabilities) setCapabilities(data.capabilities);
          if (data.audioLimits?.maxAudioSecondsPerTurn) {
            setMaxAudioSecondsPerTurn(data.audioLimits.maxAudioSecondsPerTurn);
          }
          if (data.audioLimits?.maxAudioBytesPerTurn) {
            setMaxAudioBytesPerTurn(data.audioLimits.maxAudioBytesPerTurn);
          }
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
        applyServerPayload(data, 'none');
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
          ? 'Navi AI — सवाल और सरकारी कागज़ात सहायक'
          : 'Navi AI — Assistant & Paperwork Guide';
    }
  }, [locale, projection?.revision]);

  // 10-minute server-aligned idle countdown (never extended by background timers)
  useEffect(() => {
    if (!hasActiveSession || idleDeadlineMsRef.current === null) return;
    const timer = setInterval(() => {
      if (idleDeadlineMsRef.current === null) return;
      const remSec = Math.max(0, Math.ceil((idleDeadlineMsRef.current - Date.now()) / 1000));
      setIdleRemainingSeconds(remSec);
      if (remSec <= 0) {
        wipeClientPrivateState();
        setErrorBanner({
          title:
            locale === 'hi'
              ? '10 मिनट की निष्क्रियता के बाद आपका निजी सत्र समाप्त हो गया।'
              : 'Your private session ended after 10 minutes of inactivity.',
          remedy:
            locale === 'hi'
              ? 'कोई व्यक्तिगत डेटा सहेजा नहीं गया। नया सवाल पूछकर फिर से शुरू करें।'
              : 'No personal answers were retained. Ask a question to start a fresh session.',
        });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveSession, locale, wipeClientPrivateState]);

  // Read-only live paired-tab step observer in simulation mode (touchIdleOnRead=false on server!)
  useEffect(() => {
    if (
      !hasActiveSession ||
      deploymentPolicy !== 'simulation' ||
      !capabilities.allowExtensionPairing ||
      !livePortalState
    ) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch('/api/v1/portal', {
          method: 'GET',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (cancelled) return;
        if (res.status === 401) {
          wipeClientPrivateState();
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'सत्र समाप्त हो गया है और टैब पेयरिंग हटा दी गई है।'
                : 'Your private session expired and active tab pairing was cleared.',
            remedy:
              locale === 'hi'
                ? 'नया सत्र शुरू करने के लिए नीचे संदेश लिखें।'
                : 'Send a message below to start a fresh session.',
          });
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          livePortalState?: LivePortalSyncState | null;
          guidanceOnlyLock?: boolean;
        };
        if (cancelled) return;
        if (typeof data.guidanceOnlyLock === 'boolean') {
          setGuidanceOnlyLock(data.guidanceOnlyLock);
        }
        setLivePortalState(data.livePortalState ?? null);
      } catch {
        // ignore transient poll failure
      }
    };
    const interval = setInterval(() => {
      void poll();
    }, 750);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    capabilities.allowExtensionPairing,
    deploymentPolicy,
    hasActiveSession,
    livePortalState,
    locale,
    wipeClientPrivateState,
  ]);

  const cancelMicrophoneCapture = useCallback(() => {
    if (activeCaptureRef.current) {
      activeCaptureRef.current.cancelled = true;
      activeCaptureRef.current = null;
    }
    recordedChunksRef.current = [];
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.onstop = null;
      try {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      mediaRecorderRef.current = null;
    }
    releaseAudioHardwareResources();
  }, [releaseAudioHardwareResources]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    cancelMicrophoneCapture();
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cancelMicrophoneCapture, cooldownSeconds]);

  useEffect(() => {
    void refreshCanonicalSession();

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel('navi_ai_session_sync');
      broadcastRef.current = bc;
      bc.onmessage = (ev) => {
        if (ev.data?.type === 'SESSION_CLEARED') {
          wipeClientPrivateState();
        } else if (ev.data?.type === 'REVISION_UPDATED') {
          void refreshCanonicalSession();
        }
      };
    }

    const onOffline = () => {
      setIsOffline(true);
      cancelMicrophoneCapture();
      setErrorBanner({
        title: locale === 'hi' ? 'इंटरनेट कनेक्शन टूट गया है।' : 'Connection lost.',
        remedy:
          locale === 'hi'
            ? 'रिकॉर्डिंग रोक दी गई है और कोई ऑडियो भेजा नहीं गया।'
            : 'Recording stopped with zero uploads. Confirmed answers remain preserved.',
      });
    };

    const onOnline = () => {
      setIsOffline(false);
      setErrorBanner(null);
      void refreshCanonicalSession();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        cancelMicrophoneCapture();
      }
    };

    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        void refreshCanonicalSession();
      }
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelMicrophoneCapture();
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
      const msg = body.error?.message ?? 'Your last message could not be processed. Try again.';

      if (res.status === 429) {
        const wait = body.error?.retryAfterSeconds ?? Number(res.headers.get('Retry-After') || '10');
        setCooldownSeconds(wait);
        setErrorBanner({
          title:
            locale === 'hi'
              ? `कृपया ${wait} सेकंड प्रतीक्षा करें।`
              : `Please wait ${wait} seconds before trying again.`,
          remedy:
            locale === 'hi'
              ? 'आपकी मौजूदा बातचीत सुरक्षित है।'
              : 'Your conversation and confirmed facts remain intact.',
        });
        return;
      }

      if (res.status === 409) {
        await refreshCanonicalSession();
        setErrorBanner({
          title: locale === 'hi' ? 'सत्र अपडेट किया गया।' : 'Conversation updated.',
          remedy:
            locale === 'hi'
              ? 'ताज़ा स्थिति लोड कर ली गई है।'
              : 'Loaded the latest revision. Resend if your last message is still needed.',
        });
        return;
      }

      if (res.status === 401) {
        wipeClientPrivateState();
        setErrorBanner({
          title: locale === 'hi' ? 'सत्र समाप्त हो गया है।' : 'Session expired or cleared.',
          remedy:
            locale === 'hi'
              ? 'नया सत्र शुरू करने के लिए नीचे संदेश लिखें या बोलें।'
              : 'Send a message below to start a fresh session.',
        });
        return;
      }

      if (code === 'AUDIO_DURATION_EXCEEDED' || code === 'DURATION_LIMIT_EXCEEDED') {
        setErrorBanner({
          title:
            locale === 'hi'
              ? `रिकॉर्डिंग ${maxAudioSecondsPerTurn} सेकंड से अधिक थी।`
              : `That recording exceeded ${maxAudioSecondsPerTurn} seconds.`,
          remedy:
            locale === 'hi'
              ? 'कृपया दो छोटे संदेशों में बोलें।'
              : 'Try two shorter messages.',
        });
        return;
      }

      if (code === 'SILENT_OR_EMPTY_AUDIO' || code === 'EMPTY_AUDIO') {
        setErrorBanner({
          title: locale === 'hi' ? 'आवाज़ सुनाई नहीं दी।' : "I couldn't hear speech.",
          remedy:
            locale === 'hi'
              ? 'दोबारा रिकॉर्ड करें या नीचे टाइप करें।'
              : 'Record again or type below.',
        });
        return;
      }

      setErrorBanner({
        title: msg,
        remedy:
          locale === 'hi'
            ? 'आप नीचे टाइप करके जारी रख सकते हैं।'
            : 'You can continue by typing below.',
      });
    },
    [locale, maxAudioSecondsPerTurn, refreshCanonicalSession, wipeClientPrivateState],
  );

  const createNewServerSession = useCallback(async (): Promise<{
    csrf: string;
    rev: number;
  } | null> => {
    sessionGenRef.current += 1;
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
      applyServerPayload(data, 'none');
      broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
      return { csrf: data.csrfToken as string, rev: data.revision as number };
    } catch {
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'सर्वर से संपर्क नहीं हो सका।'
            : 'Could not connect to Navi AI.',
        remedy:
          locale === 'hi'
            ? 'कृपया कनेक्शन जांचें और पुनः प्रयास करें।'
            : 'Check your connection and try again.',
      });
      return null;
    }
  }, [applyServerPayload, handleApiError, locale]);

  const sendCanonicalWavTurn = useCallback(
    async (wavBlob: Blob, token: string, capture: TurnCaptureInstance) => {
      if (capture.cancelled || capture.sessionGen !== sessionGenRef.current) return;
      if (isOffline) {
        setErrorBanner({
          title: locale === 'hi' ? 'आप ऑफ़लाइन हैं।' : 'You are offline.',
          remedy:
            locale === 'hi'
              ? 'कोई ऑडियो भेजा नहीं गया। कनेक्ट होने पर दोबारा प्रयास करें।'
              : 'No audio was queued. Reconnect and try again.',
        });
        return;
      }

      stopPlaybackImmediately();
      setIsProcessingTurn(true);
      setProcessingPhaseLabel(
        locale === 'hi' ? 'आवाज़ को शब्दों में बदला जा रहा है…' : 'Transcribing your voice…',
      );
      const ctrl = new AbortController();
      activeTurnAbortRef.current = ctrl;

      try {
        const fd = new FormData();
        fd.append('requestId', capture.requestId);
        fd.append('baseRevision', String(capture.baseRevision));
        fd.append('languageHint', 'unknown');
        fd.append('audio', wavBlob, 'turn.wav');

        const res = await fetch('/api/v1/turn', {
          method: 'POST',
          headers: { 'X-CSRF-Token': token },
          body: fd,
          signal: ctrl.signal,
        });

        if (capture.sessionGen !== sessionGenRef.current) return;
        if (!res.ok) {
          await handleApiError(res);
          return;
        }
        const data = await res.json();
        applyServerPayload(data, 'voice');
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'आपका ऑडियो संदेश सेव नहीं हो सका।'
                : 'Your voice message could not be sent.',
            remedy:
              locale === 'hi'
                ? 'दोबारा बोलें या नीचे टाइप करें।'
                : 'Try speaking again or type your question below.',
          });
        }
      } finally {
        setIsProcessingTurn(false);
        setProcessingPhaseLabel(null);
        activeTurnAbortRef.current = null;
      }
    },
    [applyServerPayload, handleApiError, isOffline, locale, stopPlaybackImmediately],
  );

  const startMicrophoneHardware = useCallback(
    async (token: string, startingRev?: number) => {
      if (isOffline || cooldownSeconds > 0) return;
      stopPlaybackImmediately();
      setErrorBanner(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'इस ब्राउज़र में माइक्रोफ़ोन समर्थित नहीं है।'
              : 'Microphone capture is unsupported in this browser.',
          remedy:
            locale === 'hi'
              ? 'कृपया नीचे टाइप करके अपना सवाल पूछें।'
              : 'Please type your question in the box below.',
        });
        return;
      }

      const capture: TurnCaptureInstance = {
        captureId: `cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        requestId: makeClientRequestId(),
        sessionGen: sessionGenRef.current,
        baseRevision: startingRev ?? canonicalRevisionRef.current,
        locale,
        maxSeconds: maxAudioSecondsPerTurn,
        maxBytes: maxAudioBytesPerTurn,
        startedAtMs: Date.now(),
        cancelled: false,
        finalized: false,
      };
      activeCaptureRef.current = capture;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        if (capture.cancelled || capture.sessionGen !== sessionGenRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        mediaStreamRef.current = stream;

        // Track-ended listener (hardware unplug or OS revoke) finalizes cleanly without stuck indicator
        const firstTrack = stream.getAudioTracks()[0];
        if (firstTrack) {
          firstTrack.onended = () => {
            if (activeCaptureRef.current?.captureId === capture.captureId && !capture.finalized) {
              if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                try {
                  mediaRecorderRef.current.stop();
                } catch {
                  releaseAudioHardwareResources();
                }
              } else if (directPcmRecorderRef.current) {
                void directPcmRecorderRef.current
                  .stopAndFinalizeWav()
                  .then((wav: Blob) => sendCanonicalWavTurn(wav, token, capture))
                  .catch(() => {})
                  .finally(() => releaseAudioHardwareResources());
              }
            }
          };
        }

        // Direct 16 kHz PCM fallback path when MediaRecorder is absent or browser decode failed earlier
        const useDirectPcm =
          preferDirectPcmFallbackRef.current || typeof MediaRecorder === 'undefined';

        if (useDirectPcm) {
          const AudioContextCtor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const actx = new AudioContextCtor();
          audioCtxRef.current = actx;
          await actx.resume();
          const direct = await startDirectPcmFallbackRecorder(
            stream,
            actx,
            capture.maxSeconds,
          );
          directPcmRecorderRef.current = direct;
        } else {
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

          const recorder = new MediaRecorder(stream, recOptions);
          mediaRecorderRef.current = recorder;
          recordedChunksRef.current = [];

          recorder.ondataavailable = (e) => {
            if (!capture.cancelled && e.data && e.data.size > 0) {
              recordedChunksRef.current.push(e.data);
            }
          };

          recorder.onstop = async () => {
            if (
              capture.cancelled ||
              capture.finalized ||
              capture.sessionGen !== sessionGenRef.current
            ) {
              releaseAudioHardwareResources();
              return;
            }
            capture.finalized = true;
            const elapsedMs = Date.now() - capture.startedAtMs;
            const chunks = recordedChunksRef.current;
            recordedChunksRef.current = [];
            const actualMime = recorder.mimeType || chosenMime || 'audio/webm';
            releaseAudioHardwareResources();

            if (chunks.length === 0 || elapsedMs < 200) {
              setErrorBanner({
                title: locale === 'hi' ? 'आवाज़ सुनाई नहीं दी।' : "I couldn't hear speech.",
                remedy:
                  locale === 'hi'
                    ? 'दोबारा रिकॉर्ड करें या नीचे टाइप करें।'
                    : 'Record again or type below.',
              });
              return;
            }

            const rawBlob = new Blob(chunks, { type: actualMime });
            if (rawBlob.size < 64) {
              setErrorBanner({
                title: locale === 'hi' ? 'आवाज़ सुनाई नहीं दी।' : "I couldn't hear speech.",
                remedy:
                  locale === 'hi'
                    ? 'दोबारा रिकॉर्ड करें या नीचे टाइप करें।'
                    : 'Record again or type below.',
              });
              return;
            }

            // Appendix A1: Normalize browser MediaRecorder container to canonical 16 kHz mono 16-bit LE WAV!
            setIsProcessingTurn(true);
            setProcessingPhaseLabel(
              locale === 'hi' ? 'ऑडियो तैयार किया जा रहा है…' : 'Preparing audio…',
            );
            try {
              // Fast path if rawBlob is already canonical 16kHz WAV (e.g. test injection)
              let wavBlob: Blob;
              if (actualMime === 'audio/wav') {
                wavBlob = rawBlob;
              } else {
                wavBlob = await normalizeCapture(
                  rawBlob,
                  capture.maxSeconds,
                  capture.maxBytes,
                );
              }
              await sendCanonicalWavTurn(wavBlob, token, capture);
            } catch (normErr) {
              setIsProcessingTurn(false);
              setProcessingPhaseLabel(null);
              const errCode = (normErr as { code?: string })?.code ?? '';
              if (errCode === 'DURATION_LIMIT_EXCEEDED') {
                setErrorBanner({
                  title:
                    locale === 'hi'
                      ? `रिकॉर्डिंग ${capture.maxSeconds} सेकंड से अधिक थी।`
                      : `That recording exceeded ${capture.maxSeconds} seconds.`,
                  remedy:
                    locale === 'hi'
                      ? 'दो छोटे संदेशों में प्रयास करें।'
                      : 'Try two shorter messages.',
                });
                return;
              }
              if (errCode === 'EMPTY_AUDIO') {
                setErrorBanner({
                  title: locale === 'hi' ? 'आवाज़ सुनाई नहीं दी।' : "I couldn't hear speech.",
                  remedy:
                    locale === 'hi'
                      ? 'दोबारा रिकॉर्ड करें या नीचे टाइप करें।'
                      : 'Record again or type below.',
                });
                return;
              }
              // Enable direct PCM worklet/processor fallback for next recording!
              preferDirectPcmFallbackRef.current = true;
              setErrorBanner({
                title:
                  locale === 'hi'
                    ? 'यह ब्राउज़र रिकॉर्डिंग डिकोड नहीं कर सका।'
                    : 'This browser couldn’t decode the recording.',
                remedy:
                  locale === 'hi'
                    ? 'संगत रिकॉर्डर सक्रिय कर दिया गया है—दोबारा बोलें या नीचे टाइप करें।'
                    : 'Try the compatible recorder (now active) or type below.',
              });
            }
          };

          recorder.start(250);
        }

        setIsRecording(true);
        setRecordingSeconds(0);

        // Schedule auto-stop slightly before maxSeconds (350 ms margin) so encoder padding never overflows 25s!
        const safeAutoStopMs = Math.max(1000, capture.maxSeconds * 1000 - 350);
        recTimerRef.current = setInterval(() => {
          const elapsed = Date.now() - capture.startedAtMs;
          const sec = Math.min(capture.maxSeconds, Math.floor(elapsed / 1000));
          setRecordingSeconds(sec);
          if (elapsed >= safeAutoStopMs) {
            if (recTimerRef.current) {
              clearInterval(recTimerRef.current);
              recTimerRef.current = null;
            }
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
              try {
                mediaRecorderRef.current.requestData?.();
                mediaRecorderRef.current.stop();
              } catch {
                releaseAudioHardwareResources();
              }
            } else if (directPcmRecorderRef.current && !capture.finalized) {
              capture.finalized = true;
              const handle = directPcmRecorderRef.current;
              directPcmRecorderRef.current = null;
              void handle
                .stopAndFinalizeWav()
                .then((wav: Blob) => sendCanonicalWavTurn(wav, token, capture))
                .catch(() => {})
                .finally(() => releaseAudioHardwareResources());
            }
          }
        }, 250);
      } catch (err) {
        releaseAudioHardwareResources();
        const errName = (err as { name?: string })?.name ?? '';
        if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'इस डिवाइस पर माइक्रोफ़ोन नहीं मिला।'
                : 'No microphone was found on this device.',
            remedy:
              locale === 'hi'
                ? 'कृपया नीचे टाइप करके अपना सवाल पूछें।'
                : 'Type your question in the box below.',
          });
        } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'माइक्रोफ़ोन किसी अन्य ऐप द्वारा उपयोग में है।'
                : 'Microphone is currently in use by another app.',
            remedy:
              locale === 'hi'
                ? 'अन्य ऐप बंद करें या नीचे टाइप करें।'
                : 'Close the other app using the microphone or type below.',
          });
        } else {
          setErrorBanner({
            title:
              locale === 'hi'
                ? 'माइक्रोफ़ोन की अनुमति बंद है।'
                : 'Microphone access is off.',
            remedy:
              locale === 'hi'
                ? 'साइट सेटिंग में अनुमति दें या नीचे टाइप करें।'
                : 'Allow it in site settings or type.',
          });
        }
      }
    },
    [
      cooldownSeconds,
      isOffline,
      locale,
      maxAudioBytesPerTurn,
      maxAudioSecondsPerTurn,
      releaseAudioHardwareResources,
      sendCanonicalWavTurn,
      stopPlaybackImmediately,
    ],
  );

  const finishMicrophoneCapture = useCallback(() => {
    const capture = activeCaptureRef.current;
    if (!capture || capture.cancelled || capture.finalized) return;

    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }

    if (directPcmRecorderRef.current) {
      capture.finalized = true;
      const handle = directPcmRecorderRef.current;
      directPcmRecorderRef.current = null;
      const token = csrfToken;
      if (!token) {
        releaseAudioHardwareResources();
        return;
      }
      void handle
        .stopAndFinalizeWav()
        .then((wav: Blob) => sendCanonicalWavTurn(wav, token, capture))
        .catch(() => {
          setErrorBanner({
            title: locale === 'hi' ? 'आवाज़ सुनाई नहीं दी।' : "I couldn't hear speech.",
            remedy:
              locale === 'hi'
                ? 'दोबारा रिकॉर्ड करें या नीचे टाइप करें।'
                : 'Record again or type below.',
          });
        })
        .finally(() => releaseAudioHardwareResources());
      return;
    }

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.requestData?.();
        recorder.stop();
      } catch {
        releaseAudioHardwareResources();
      }
    } else {
      releaseAudioHardwareResources();
    }
  }, [csrfToken, locale, releaseAudioHardwareResources, sendCanonicalWavTurn]);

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
      await startMicrophoneHardware(created.csrf, created.rev);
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

  const interruptPlaybackAndSpeak = useCallback(async () => {
    stopPlaybackImmediately();
    if (hasActiveSession && csrfToken) {
      await startMicrophoneHardware(csrfToken);
    } else {
      await requestConsentOrRun('mic');
    }
  }, [
    csrfToken,
    hasActiveSession,
    requestConsentOrRun,
    startMicrophoneHardware,
    stopPlaybackImmediately,
  ]);

  const replayCurrentAudio = useCallback(
    async (opts?: {
      slowPace?: boolean;
      fullDetail?: boolean;
      responseId?: string;
      revision?: number;
    }) => {
      if (!projection || !csrfToken) return;
      await playServerResponseAudio(
        {
          responseId: opts?.responseId ?? projection.responseId,
          revision: opts?.revision ?? projection.revision,
          locale: projection.locale,
        },
        csrfToken,
        {
          slowPace: opts?.slowPace,
          fullDetail: opts?.fullDetail,
          explicitListenClick: true,
        },
      );
    },
    [csrfToken, playServerResponseAudio, projection],
  );

  const cancelActiveTurnRequest = useCallback(() => {
    if (activeTurnAbortRef.current) {
      activeTurnAbortRef.current.abort();
      activeTurnAbortRef.current = null;
    }
    setIsProcessingTurn(false);
    setProcessingPhaseLabel(null);
  }, []);

  const executeTextOrFixtureRequest = useCallback(
    async (params: {
      requestId: string;
      baseRevision: number;
      token: string;
      text?: string;
      correctedMessageId?: string;
      fixtureClipId?: string;
    }): Promise<boolean> => {
      stopPlaybackImmediately();
      setIsProcessingTurn(true);
      setProcessingPhaseLabel(
        locale === 'hi' ? 'उत्तर तैयार किया जा रहा है…' : 'Preparing your answer…',
      );
      const ctrl = new AbortController();
      activeTurnAbortRef.current = ctrl;

      // Optimistic safe user bubble for typed turns (Section 5 step 2: preserves exact harmless wording!)
      const optimisticId = `opt_${params.requestId}`;
      if (params.text && !params.correctedMessageId) {
        const screened = screenAndRedactTranscript(params.text);
        setChatMessages((prev) => [
          ...prev,
          {
            id: optimisticId,
            role: 'user',
            revision: params.baseRevision + 1,
            inputMethod: 'typed',
            piiProtected: screened.piiDetected,
            textEn: screened.visibleText,
            textHi: screened.visibleText,
            createdAtMs: Date.now(),
          },
        ]);
      }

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
              ...(params.correctedMessageId
                ? { correctedMessageId: params.correctedMessageId }
                : {}),
            }),
            signal: ctrl.signal,
          });
        }

        if (!res.ok) {
          setChatMessages((prev) => prev.filter((m) => m.id !== optimisticId));
          await handleApiError(res);
          return false;
        }

        const data = await res.json();
        setUnsentTurn(null);
        applyServerPayload(data, params.fixtureClipId ? 'voice' : 'typed');
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
        return true;
      } catch (err) {
        setChatMessages((prev) => prev.filter((m) => m.id !== optimisticId));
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
                ? 'नेटवर्क समस्या के कारण संदेश भेजा नहीं जा सका।'
                : 'Your message could not be sent right now.',
            remedy:
              locale === 'hi'
                ? 'आपका लिखा संदेश सुरक्षित है। कनेक्शन आने पर दोबारा भेजें।'
                : 'Your typed text is preserved in the box below.',
          });
        }
        return false;
      } finally {
        setIsProcessingTurn(false);
        setProcessingPhaseLabel(null);
        activeTurnAbortRef.current = null;
      }
    },
    [applyServerPayload, handleApiError, locale, stopPlaybackImmediately],
  );

  const submitTypedTurn = useCallback(
    async (rawText: string, correctedMessageId?: string): Promise<boolean> => {
      const trimmed = rawText.trim();
      if (!trimmed || cooldownSeconds > 0) return false;
      stopPlaybackImmediately();

      // Immediate mute command honored BEFORE reply returns (Section 4)
      if (isSharedPhoneSilentRequest(trimmed)) {
        privacyMuteActiveRef.current = true;
        setVoicePreference('off');
      }
      // CRITICAL (Section 4 & R10): Typing MUST NOT reset `voicePreference === 'on'`!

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
          title: locale === 'hi' ? 'ऑफ़लाइन — संदेश रोका गया।' : 'Offline — message held locally.',
          remedy:
            locale === 'hi'
              ? 'कनेक्ट होने पर भेजें।'
              : 'Reconnect and send when online.',
        });
        return false;
      }

      return executeTextOrFixtureRequest({
        requestId: reqId,
        baseRevision: baseRev,
        token,
        text: trimmed,
        correctedMessageId,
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
      setVoicePreference,
      stopPlaybackImmediately,
    ],
  );

  const submitSimulatedClip = useCallback(
    async (clipId: string) => {
      if (cooldownSeconds > 0) return;
      stopPlaybackImmediately();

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
      });
    },
    [
      cooldownSeconds,
      createNewServerSession,
      csrfToken,
      executeTextOrFixtureRequest,
      hasActiveSession,
      stopPlaybackImmediately,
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
    });
  }, [csrfToken, executeTextOrFixtureRequest, isOffline, refreshCanonicalSession, unsentTurn]);

  const discardHeldTurn = useCallback(() => {
    setUnsentTurn(null);
    setErrorBanner(null);
  }, []);

  const dismissErrorBanner = useCallback(() => {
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
        const isConfirmOrUndo =
          payload.action === 'confirm' ||
          payload.action === 'deny' ||
          payload.action === 'undo';
        applyServerPayload(data, isConfirmOrUndo && voicePreferenceRef.current === 'on' ? 'typed' : 'none');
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

  const updateGuideProgress = useCallback(
    async (stepIndex: number, closed: boolean) => {
      setActiveGuide((prev) =>
        prev
          ? {
              ...prev,
              stepIndex: Math.min(Math.max(0, stepIndex), Math.max(0, prev.totalSteps - 1)),
              closed,
              updatedAtMs: Date.now(),
            }
          : null,
      );
      if (!hasActiveSession || !csrfToken) return;
      try {
        await fetch('/api/v1/portal', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({
            action: 'save_guide_step',
            stepIndex,
            closed,
          }),
        });
      } catch {
        // local guide state already updated
      }
    },
    [csrfToken, hasActiveSession],
  );

  const connectPracticeTab = useCallback(async (): Promise<string | null> => {
    if (!capabilities.allowExtensionPairing || !capabilities.allowPracticePortalSimulator) {
      return null;
    }
    let token = csrfToken;
    if (!hasActiveSession || !token) {
      const created = await createNewServerSession();
      if (!created) return null;
      token = created.csrf;
    }
    try {
      const res = await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': token,
        },
        body: JSON.stringify({
          action: 'create_pairing',
          tabOrigin: 'http://127.0.0.1:3200',
          selectedFields: {},
        }),
      });
      if (!res.ok) {
        await handleApiError(res);
        return null;
      }
      const data = (await res.json()) as {
        grant?: { nonce: string };
        livePortalState?: LivePortalSyncState | null;
      };
      if (data.livePortalState) {
        setLivePortalState(data.livePortalState);
      }
      return data.grant?.nonce ?? null;
    } catch {
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'टैब पेयरिंग शुरू नहीं हो सकी।'
            : 'Could not create tab pairing code.',
        remedy: locale === 'hi' ? 'पुनः प्रयास करें।' : 'Please try again.',
      });
      return null;
    }
  }, [
    capabilities.allowExtensionPairing,
    capabilities.allowPracticePortalSimulator,
    createNewServerSession,
    csrfToken,
    handleApiError,
    hasActiveSession,
    locale,
  ]);

  const stopHelpingPracticeTab = useCallback(async () => {
    const nonce = livePortalState?.nonce ?? undefined;
    setLivePortalState(null);
    if (!hasActiveSession || !csrfToken) return;
    try {
      await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'revoke_pairing',
          ...(nonce ? { nonce } : {}),
        }),
      });
    } catch {
      // local pairing already cleared
    }
  }, [csrfToken, hasActiveSession, livePortalState?.nonce]);

  const openDocumentReviewSheet = useCallback(async () => {
    if (!capabilities.allowLocalDocumentReview) return;
    // Open sheet right away so the review location & privacy disclosure are visible BEFORE any file selection (Acceptance Demo Step 7)!
    setDocSheetOpen(true);
  }, [capabilities.allowLocalDocumentReview]);

  const syncLocalBrowserDocsToUiState = useCallback((items: BrowserLocalDocumentCandidate[]) => {
    const warnings = compareBrowserDocumentsOnDevice(items);
    const mapParsingMethod = (
      m: BrowserLocalDocumentCandidate['parsingMethod'],
    ): ExtractedDocumentCandidate['parsingMethod'] => {
      switch (m) {
        case 'browser_pdf_text':
          return 'digital_pdf_text';
        case 'browser_scanned_pdf':
          return 'scanned_pdf_no_text';
        case 'browser_local_ocr':
          return 'local_tesseract_ocr';
        case 'browser_local_ocr_unreadable':
          return 'image_ocr_unreadable';
        case 'browser_image_header_only':
          return 'image_header_only';
      }
    };
    const mapQuality = (
      c: BrowserLocalDocumentCandidate,
    ): ExtractedDocumentCandidate['extractionQuality'] => {
      if (c.parsingMethod === 'browser_pdf_text' && c.qualityWarnings.length === 0) {
        return 'high_digital';
      }
      if (c.parsingMethod === 'browser_local_ocr' && c.documentKind !== 'unknown_document') {
        return 'local_ocr_usable';
      }
      return 'needs_retake_or_manual';
    };

    const mapped: ClientReviewedDocument[] = items.map((c) => ({
      documentId: c.documentId,
      fileName: `Paper ${c.localDisplayIndex}`,
      mimeType: c.mimeType,
      pageCount: 1,
      processingLocation: 'on_device_browser_only',
      duplicateOfDocumentId: null,
      digitalPagesParsed: c.parsingMethod === 'browser_pdf_text' ? [1] : [],
      ocrPagesProcessed:
        c.parsingMethod === 'browser_local_ocr' ||
        c.parsingMethod === 'browser_local_ocr_unreadable'
          ? [1]
          : [],
      failedPages:
        c.parsingMethod === 'browser_scanned_pdf' ||
        c.parsingMethod === 'browser_local_ocr_unreadable'
          ? [1]
          : [],
      paidCallsDispatched: 0,
      candidates: [
        {
          candidateId: c.candidateId,
          pageStart: 1,
          pageEnd: 1,
          parsingMethod: mapParsingMethod(c.parsingMethod),
          extractionQuality: mapQuality(c),
          lifecycleStatus: c.lifecycleStatus,
          observedSummaryEn: c.observedSummaryEn,
          observedSummaryHi: c.observedSummaryHi,
          documentKind: c.documentKind,
          alternativeKinds: [],
          holderNameMasked: c.holderNameMasked,
          issueDate: c.issueDate,
          billingPeriod: null,
          dobPresent: c.dobPresent,
          ambiguousDateNotice: null,
          qualityWarnings: c.qualityWarnings,
          containsUntrustedText: c.containsUntrustedPromptText,
          userConfirmed: c.userConfirmed,
          userOverrides: {},
        },
      ],
      discrepancies: warnings
        .filter((w) => w.leftDocumentId === c.documentId || w.rightDocumentId === c.documentId)
        .map((w) => ({
          leftCandidateId: w.leftDocumentId,
          rightCandidateId: w.rightDocumentId,
          leftMasked: w.leftMasked,
          rightMasked: w.rightMasked,
          relationship:
            w.category === 'initial_vs_full_name'
              ? ('initial_vs_expanded_review' as const)
              : ('different_names_review' as const),
          reviewQuestionEn: w.promptEn,
          reviewQuestionHi: w.promptHi,
        })),
    }));
    setActiveDocuments(mapped);
  }, []);

  const uploadDocumentForReview = useCallback(
    async (file: File, explicitServerConsent = false): Promise<boolean> => {
      if (!capabilities.allowLocalDocumentReview) return false;
      setIsUploadingDocument(true);
      setErrorBanner(null);

      try {
        // Default local-only mode (R18): ZERO original file bytes leave the browser!
        if (!capabilities.allowServerPersonalUploads || !explicitServerConsent) {
          const localCand = await readDocumentLocallyInBrowser(file, {
            lang: locale === 'hi' ? 'hin' : 'eng',
          });
          localBrowserDocsRef.current = [...localBrowserDocsRef.current, localCand];
          syncLocalBrowserDocsToUiState(localBrowserDocsRef.current);
          return true;
        }

        // Explicitly consented server review when ENABLE_PERSONAL_UPLOADS=true
        let token = csrfToken;
        if (!hasActiveSession || !token) {
          const created = await createNewServerSession();
          if (!created) return false;
          token = created.csrf;
        }
        const fd = new FormData();
        fd.append('serverUploadConsent', 'true');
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
      } catch (err) {
        if (err instanceof BrowserDocumentError) {
          setErrorBanner({
            title: err.message,
            remedy:
              locale === 'hi'
                ? 'आप दस्तावेज़ का विवरण नीचे चैट में टाइप कर सकते हैं।'
                : 'You can describe the document type in chat instead.',
          });
          return false;
        }
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'दस्तावेज़ पढ़ा नहीं जा सका।'
              : 'Could not read that file.',
          remedy:
            locale === 'hi'
              ? 'दस्तावेज़ का प्रकार चैट में लिखें।'
              : 'Describe the document in chat instead.',
        });
        return false;
      } finally {
        setIsUploadingDocument(false);
      }
    },
    [
      capabilities.allowLocalDocumentReview,
      capabilities.allowServerPersonalUploads,
      createNewServerSession,
      csrfToken,
      handleApiError,
      hasActiveSession,
      locale,
      syncLocalBrowserDocsToUiState,
    ],
  );

  const correctDocumentField = useCallback(
    async (
      documentId: string,
      candidateId: string,
      overrides: Record<string, string>,
    ) => {
      if (documentId.startsWith('local_doc_')) {
        localBrowserDocsRef.current = localBrowserDocsRef.current.map((item) =>
          item.documentId === documentId
            ? {
                ...item,
                documentKind:
                  (overrides.documentKind as ClassifiedDocumentKind | undefined) ??
                  item.documentKind,
                issueDate: overrides.issueDate || item.issueDate,
                ownership:
                  (overrides.ownerChoice as BrowserLocalDocumentCandidate['ownership'] | undefined) ??
                  item.ownership,
                lifecycleStatus:
                  overrides.lifecycleStatus === 'selected_for_form'
                    ? 'selected_for_form'
                    : item.lifecycleStatus,
                userConfirmed: true,
              }
            : item,
        );
        syncLocalBrowserDocsToUiState(localBrowserDocsRef.current);
        return;
      }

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
    [csrfToken, syncLocalBrowserDocsToUiState],
  );

  const confirmDocumentIntoCase = useCallback(
    async (
      docKind: ClassifiedDocumentKind,
      issueDate: string | null,
      ownerChoice: 'applicant' | 'other' | 'unclear',
      documentId?: string,
      _ignoredFileName?: string,
      hasNameDiscrepancy?: boolean,
    ) => {
      void _ignoredFileName;
      let token = csrfToken;
      if (!hasActiveSession || !token) {
        const created = await createNewServerSession();
        if (!created) return;
        token = created.csrf;
      }

      if (documentId) {
        if (documentId.startsWith('local_doc_')) {
          localBrowserDocsRef.current = localBrowserDocsRef.current.map((item) =>
            item.documentId === documentId
              ? { ...item, lifecycleStatus: 'selected_for_form', userConfirmed: true }
              : item,
          );
          syncLocalBrowserDocsToUiState(localBrowserDocsRef.current);
        }
        // Never transmit raw original filename to server session or logs!
        await fetch('/api/v1/documents', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': token,
          },
          body: JSON.stringify({
            action: 'register_confirmed_local_fact',
            documentId,
            documentKind: docKind,
            issueDate,
            ownership: ownerChoice,
            hasNameDiscrepancy: Boolean(hasNameDiscrepancy),
          }),
        }).catch(() => {});
      }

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
        unknown_document: 'supporting document (type not sure yet)',
      };
      const ownerPhrase =
        ownerChoice === 'other'
          ? "in someone else's name"
          : ownerChoice === 'applicant'
            ? 'in my name'
            : 'with owner not yet confirmed';
      const datePhrase = issueDate ? ` dated ${issueDate}` : '';
      const statement = `I reviewed a ${labelMap[docKind]} on my device ${ownerPhrase}${datePhrase}.`;
      setDocSheetOpen(false);
      await submitTypedTurn(statement);
    },
    [createNewServerSession, csrfToken, hasActiveSession, submitTypedTurn, syncLocalBrowserDocsToUiState],
  );

  const removeReviewedDocument = useCallback(
    async (documentId: string) => {
      if (documentId.startsWith('local_doc_')) {
        localBrowserDocsRef.current = localBrowserDocsRef.current.filter(
          (d) => d.documentId !== documentId,
        );
        syncLocalBrowserDocsToUiState(localBrowserDocsRef.current);
      }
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
      if (res.ok && !documentId.startsWith('local_doc_')) {
        const data = (await res.json()) as {
          activeDocuments?: ClientReviewedDocument[];
        };
        setActiveDocuments(data.activeDocuments ?? []);
      }
    },
    [csrfToken, syncLocalBrowserDocsToUiState],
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
            ? 'पोर्टल विवरण लोड नहीं हो सका।'
            : 'Could not load official portal details.',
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
              : 'Cleared in this browser; server confirmation pending.',
          remedy:
            locale === 'hi'
              ? 'सत्र स्वतः 10 मिनट में मिट जाएगा।'
              : 'Server session expires automatically after 10 minutes of inactivity.',
        });
      } else {
        setErrorBanner(null);
      }
    } catch {
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'ब्राउज़र मेमोरी साफ़ कर दी गई है।'
            : 'Browser memory cleared; server unreachable.',
        remedy:
          locale === 'hi'
            ? 'सर्वर पर अस्थायी सत्र 10 मिनट बाद स्वतः मिट जाता है।'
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
      if (reqRev !== canonicalRevisionRef.current) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'navi-ai-preparation-draft.pdf';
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
        if (reqRev !== canonicalRevisionRef.current) return false;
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
              ? 'आपकी लिखित सलाह सुरक्षित है।'
              : 'Your written advice remains intact.',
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

  const isPlayingAudio = playbackState === 'playing';
  const isMuted = voicePreference === 'off';
  const audioMode: AudioInteractionMode =
    voicePreference === 'on' ? 'voice_enabled' : 'typed_silent';

  // Ensure Unused encodePcm16 import is retained & available on window in non-prod test diagnostics if needed
  void encodePcm16;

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
        chatMessages,
        activeGoal,
        pausedGoals,
        guidanceOnlyLock,
        activeGuide,
        activeDraft,
        livePortalState,
        updateGuideProgress,
        connectPracticeTab,
        stopHelpingPracticeTab,
        deploymentPolicy,
        capabilities,
        maxAudioSecondsPerTurn,
        maxAudioBytesPerTurn,
        isSimulatedProvider,
        isDemoPack,
        availableServices,
        multiTaskSummary,
        lifecycle,
        idleRemainingSeconds,
        idleWarningVisible,
        simulatedClips,
        audioMode,
        voicePreference,
        setVoicePreference,
        playbackState,
        playingResponseId,
        hasTapToHearPending,
        canUseOnDeviceSpeechFallback,
        speakWithOnDeviceFallback,
        confirmTapToHearPlayback,
        isRecording,
        recordingSeconds,
        analyserLevels,
        isProcessingTurn,
        processingPhaseLabel,
        cancelActiveTurnRequest,
        isPlayingAudio,
        isMuted,
        isOffline,
        cooldownSeconds,
        errorBanner,
        dismissErrorBanner,
        unsentTurn,
        consentModalOpen,
        privacyModalOpen,
        clearModalOpen,
        audioExportModalOpen,
        docSheetOpen,
        portalSheetOpen,
        caseDrawerOpen,
        setCaseDrawerOpen,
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
