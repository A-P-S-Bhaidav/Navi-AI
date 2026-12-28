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
import type { ResolvedCitation } from '@/services/sourceResolver';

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

interface NaviSessionContextValue {
  initialized: boolean;
  hasActiveSession: boolean;
  locale: Locale;
  csrfToken: string | null;
  projection: CaseProjection | null;
  simulatedClips: SimulatedClipOption[];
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
  activeSourceModal: SourceInspectionData | null;
  liveAnnouncement: string;
  setPrivacyModalOpen: (v: boolean) => void;
  setClearModalOpen: (v: boolean) => void;
  setAudioExportModalOpen: (v: boolean) => void;
  closeSourceModal: () => void;
  requestConsentOrRun: (intentAfterConsent?: 'mic' | 'session_only') => Promise<void>;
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
      | { action: 'set_low_bandwidth'; enabled: boolean },
  ) => Promise<void>;
  switchLanguage: (nextLocale: Locale) => Promise<void>;
  openSourcePassage: (passageId: string) => Promise<void>;
  clearCaseEverywhere: () => Promise<void>;
  downloadCasePdf: () => Promise<void>;
  downloadNeutralAudio: (consented: boolean) => Promise<boolean>;
  refreshCanonicalSession: () => Promise<void>;
}

const NaviContext = createContext<NaviSessionContextValue | null>(null);

const BAR_COUNT = 28;
const ZERO_BARS = Array.from({ length: BAR_COUNT }, () => 4);

function makeClientRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `turn_${crypto.randomUUID()}`;
  }
  return `turn_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function NaviSessionProvider({ children }: { children: React.ReactNode }) {
  const [initialized, setInitialized] = useState(false);
  const [hasActiveSession, setHasActiveSession] = useState(false);
  const [locale, setLocale] = useState<Locale>('hi');
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [projection, setProjection] = useState<CaseProjection | null>(null);
  const [simulatedClips, setSimulatedClips] = useState<SimulatedClipOption[]>([]);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [analyserLevels, setAnalyserLevels] = useState<number[]>(ZERO_BARS);
  const [isProcessingTurn, setIsProcessingTurn] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [errorBanner, setErrorBanner] = useState<{ title: string; remedy: string } | null>(null);
  const [unsentTurn, setUnsentTurn] = useState<UnsentTurnHold | null>(null);

  const [consentModalOpen, setConsentModalOpen] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [audioExportModalOpen, setAudioExportModalOpen] = useState(false);
  const [activeSourceModal, setActiveSourceModal] = useState<SourceInspectionData | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Volatile in-memory refs for C04/C06 instant cancellation & generation fencing
  const canonicalRevisionRef = useRef<number>(0);
  const playbackGenRef = useRef<number>(0);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const activeTtsAbortRef = useRef<AbortController | null>(null);
  const activeTurnAbortRef = useRef<AbortController | null>(null);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const postConsentIntentRef = useRef<'mic' | 'session_only'>('session_only');
  const broadcastRef = useRef<BroadcastChannel | null>(null);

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

  const playServerResponseAudio = useCallback(
    async (
      proj: CaseProjection,
      token: string,
      opts?: { slowPace?: boolean; fullDetail?: boolean },
    ) => {
      if (isMuted) return;
      stopPlaybackImmediately();
      const myGen = playbackGenRef.current;
      const targetRevision = proj.revision;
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
            concise: opts?.fullDetail ? false : proj.lowBandwidthMode,
            slowPace: opts?.slowPace ?? false,
          }),
          signal: abortCtrl.signal,
        });

        // C06 Client guard: discard if generation or canonical revision moved on!
        if (
          myGen !== playbackGenRef.current ||
          targetRevision !== canonicalRevisionRef.current ||
          !res.ok
        ) {
          return;
        }

        const blob = await res.blob();
        if (myGen !== playbackGenRef.current || targetRevision !== canonicalRevisionRef.current) {
          return;
        }

        const url = URL.createObjectURL(blob);
        activeAudioUrlRef.current = url;
        const audio = new Audio(url);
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
      } catch {
        // Aborted or TTS unavailable — written answer remains visible on screen
        if (myGen === playbackGenRef.current) {
          setIsPlayingAudio(false);
        }
      }
    },
    [isMuted, stopPlaybackImmediately],
  );

  const applyServerPayload = useCallback(
    (
      data: {
        revision: number;
        csrfToken: string;
        projection: CaseProjection;
        simulatedClips?: SimulatedClipOption[];
      },
      shouldSpeak = false,
    ) => {
      // C06: Never allow an older revision response to overwrite newer state!
      if (hasActiveSession && data.revision < canonicalRevisionRef.current) {
        return;
      }
      if (data.revision > canonicalRevisionRef.current) {
        stopPlaybackImmediately();
      }
      canonicalRevisionRef.current = data.revision;
      setHasActiveSession(true);
      setCsrfToken(data.csrfToken);
      setProjection(data.projection);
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

      if (shouldSpeak) {
        void playServerResponseAudio(data.projection, data.csrfToken);
      }
    },
    [hasActiveSession, playServerResponseAudio, stopPlaybackImmediately],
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
          stopPlaybackImmediately();
          canonicalRevisionRef.current = 0;
          setHasActiveSession(false);
          setCsrfToken(null);
          setProjection(null);
          return;
        }
        canonicalRevisionRef.current = 0; // allow fresh authoritative load
        applyServerPayload(data, false);
      } else if (res.status === 401) {
        stopPlaybackImmediately();
        canonicalRevisionRef.current = 0;
        setHasActiveSession(false);
        setCsrfToken(null);
        setProjection(null);
      }
    } catch {
      // network offline
    } finally {
      setInitialized(true);
    }
  }, [applyServerPayload, stopPlaybackImmediately]);

  // Update <html lang="..."> and tab <title> dynamically whenever UI locale changes (WCAG 3.1.1)
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      const isCaseRoute =
        typeof window !== 'undefined' && window.location.pathname.startsWith('/case');
      document.title = isCaseRoute
        ? locale === 'hi'
          ? 'आपकी केस फ़ाइल — Navi AI'
          : 'Your Case File — Navi AI'
        : locale === 'hi'
          ? 'Navi AI — नागरिक सेवा वॉइस सहायक'
          : 'Navi AI — Voice Citizen Service Guide';
    }
  }, [locale, projection?.revision]);

  // Cooldown countdown timer for 429 Retry-After (Section 6.2)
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
          stopPlaybackImmediately();
          canonicalRevisionRef.current = 0;
          setHasActiveSession(false);
          setCsrfToken(null);
          setProjection(null);
          setUnsentTurn(null);
        } else if (ev.data?.type === 'REVISION_UPDATED') {
          void refreshCanonicalSession();
        }
      };
    }

    const onOffline = () => {
      setIsOffline(true);
      stopMicrophoneHardware();
      setErrorBanner({
        title:
          locale === 'hi'
            ? 'इंटरनेट कनेक्शन टूट गया है।'
            : 'Connection lost.',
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
        // Section 5.1: Never record hidden audio when tab goes to background!
        stopMicrophoneHardware();
      } else {
        void refreshCanonicalSession();
      }
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopMicrophoneHardware();
      stopPlaybackImmediately();
      broadcastRef.current?.close();
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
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
        stopPlaybackImmediately();
        canonicalRevisionRef.current = 0;
        setHasActiveSession(false);
        setCsrfToken(null);
        setProjection(null);
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'सत्र समाप्त हो गया है।'
              : 'Session expired or cleared.',
          remedy:
            locale === 'hi'
              ? 'नया सत्र शुरू करने के लिए "बोलना शुरू करें" दबाएँ।'
              : 'Select Start speaking or Type instead to start a fresh session.',
        });
        return;
      }

      const isSimulatedMode = projection?.isSimulatedProvider ?? false;
      setErrorBanner({
        title:
          code === 'FIXTURE_MODE_LIVE_MIC_UNCONFIGURED'
            ? locale === 'hi'
              ? 'सिम्युलेटेड डेमो मोड सक्रिय है (लाइव STT कुंजी कॉन्फ़िगर नहीं है)।'
              : 'Simulated demo mode is active (live STT key not configured).'
            : code === 'UNUSABLE_SPEECH'
              ? locale === 'hi'
                ? 'उस रिकॉर्डिंग में स्पष्ट शब्द सुनाई नहीं दिए।'
                : 'I could not hear clear words in that clip.'
              : msg,
        remedy:
          isSimulatedMode || code === 'FIXTURE_MODE_LIVE_MIC_UNCONFIGURED'
            ? locale === 'hi'
              ? 'नीचे "सिम्युलेटेड स्पीच" क्लिप चुनें या "टाइप करके लिखें" का उपयोग करें।'
              : 'Use a "Simulated speech" clip below or select "Type instead".'
            : locale === 'hi'
              ? 'कृपया माइक के पास थोड़ा स्पष्ट बोलें या नीचे "टाइप करके लिखें" का उपयोग करें।'
              : 'Please try speaking again clearly or select "Type instead" below.',
      });
    },
    [locale, projection?.isSimulatedProvider, refreshCanonicalSession, stopPlaybackImmediately],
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
    [applyServerPayload, handleApiError, isOffline, locale, stopPlaybackImmediately],
  );

  const startMicrophoneHardware = useCallback(
    async (token: string, baseRev: number) => {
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

        // Negotiate supported MediaRecorder format (Section 5.1 & C08 low-bandwidth bitrate)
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

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = () => {
          const chunks = recordedChunksRef.current;
          recordedChunksRef.current = [];
          const mime = recorder.mimeType || chosenMime || 'audio/webm';
          releaseAudioHardwareResources();
          if (chunks.length > 0) {
            const blob = new Blob(chunks, { type: mime });
            if (blob.size > 0) {
              void sendUploadedAudioBlob(blob, token, canonicalRevisionRef.current);
            }
          }
        };

        // Web Audio Analyser for authentic real-time 28-bar waveform (Section 4.3: never faked!)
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

        // Enforce 25-second per-turn recording ceiling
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
        // Test 18: Microphone denied -> accessible fallback without permission loop!
        stopMicrophoneHardware();
        setErrorBanner({
          title:
            locale === 'hi'
              ? 'माइक्रोफ़ोन की अनुमति बंद है।'
              : 'Microphone access is off.',
          remedy:
            locale === 'hi'
              ? 'अपने ब्राउज़र में माइक्रोफ़ोन की अनुमति दें या नीचे "टाइप करके लिखें" में अपना जवाब लिखें।'
              : 'Allow it in your browser settings or type your answer below.',
        });
      }
    },
    [
      cooldownSeconds,
      isOffline,
      locale,
      projection?.lowBandwidthMode,
      sendUploadedAudioBlob,
      stopMicrophoneHardware,
      stopPlaybackImmediately,
    ],
  );

  const requestConsentOrRun = useCallback(
    async (intentAfterConsent: 'mic' | 'session_only' = 'mic') => {
      if (!hasActiveSession || !csrfToken) {
        postConsentIntentRef.current = intentAfterConsent;
        setConsentModalOpen(true);
        return;
      }
      if (intentAfterConsent === 'mic') {
        await startMicrophoneHardware(csrfToken, canonicalRevisionRef.current);
      }
    },
    [csrfToken, hasActiveSession, startMicrophoneHardware],
  );

  const acceptConsentAndStart = useCallback(async () => {
    setConsentModalOpen(false);
    const created = await createNewServerSession();
    if (created && postConsentIntentRef.current === 'mic') {
      await startMicrophoneHardware(created.csrf, created.rev);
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
    recordedChunksRef.current = [];
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.onstop = null;
    }
    stopMicrophoneHardware(true);
  }, [stopMicrophoneHardware]);

  // C04 Live Interruption: silences local playback synchronously (< 15ms) before starting speech capture!
  const interruptPlaybackAndSpeak = useCallback(async () => {
    stopPlaybackImmediately();
    if (hasActiveSession && csrfToken) {
      await startMicrophoneHardware(csrfToken, canonicalRevisionRef.current);
    } else {
      await requestConsentOrRun('mic');
    }
  }, [csrfToken, hasActiveSession, requestConsentOrRun, startMicrophoneHardware, stopPlaybackImmediately]);

  const replayCurrentAudio = useCallback(
    async (opts?: { slowPace?: boolean; fullDetail?: boolean }) => {
      if (!projection || !csrfToken) return;
      await playServerResponseAudio(projection, csrfToken, opts);
    },
    [csrfToken, playServerResponseAudio, projection],
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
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
        applyServerPayload(data, true);
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
        return true;
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          // C08: Hold unsent answer visibly for user-confirmed retry — NEVER auto-submit in background!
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
                ? 'कनेक्शन ठीक होने पर आप इसे नीचे से पुष्टि करके दोबारा भेज सकती हैं।'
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
          title: locale === 'hi' ? 'ऑफ़लाइन होने के कारण जवाब रोका गया।' : 'Offline — answer held locally.',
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
        | { action: 'set_low_bandwidth'; enabled: boolean },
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
          canonicalRevisionRef.current = 0;
          setHasActiveSession(false);
          setCsrfToken(null);
          setProjection(null);
          broadcastRef.current?.postMessage({ type: 'SESSION_CLEARED' });
          return;
        }
        const shouldSpeak =
          payload.action === 'confirm' ||
          payload.action === 'deny' ||
          payload.action === 'undo';
        applyServerPayload(data, shouldSpeak);
        broadcastRef.current?.postMessage({ type: 'REVISION_UPDATED' });
      } finally {
        setIsProcessingTurn(false);
      }
    },
    [applyServerPayload, csrfToken, handleApiError, hasActiveSession, stopPlaybackImmediately],
  );

  const switchLanguage = useCallback(
    async (nextLocale: Locale) => {
      setLocale(nextLocale);
      if (hasActiveSession && csrfToken) {
        await performControlAction({ action: 'language', locale: nextLocale });
      }
    },
    [csrfToken, hasActiveSession, performControlAction],
  );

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
    stopPlaybackImmediately();
    if (activeTurnAbortRef.current) {
      activeTurnAbortRef.current.abort();
      activeTurnAbortRef.current = null;
    }

    const token = csrfToken;
    // Clear local volatile memory immediately
    canonicalRevisionRef.current = 0;
    setHasActiveSession(false);
    setCsrfToken(null);
    setProjection(null);
    setUnsentTurn(null);
    setActiveSourceModal(null);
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
              ? 'सत्र स्वतः 20 मिनट में समाप्त हो जाएगा या कनेक्ट होने पर दोबारा हटाएँ।'
              : 'Server session expires automatically after 20 minutes of inactivity.',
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
            ? 'सर्वर पर अस्थायी सत्र समय-सीमा के बाद स्वतः मिट जाता है।'
            : 'Temporary server state expires automatically at TTL.',
      });
    }
  }, [cancelMicrophoneCapture, csrfToken, locale, stopPlaybackImmediately]);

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
      // C06 check before offering download to user!
      if (reqRev !== canonicalRevisionRef.current) {
        return;
      }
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
        // C06 check: suppress download if revision changed!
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

  return (
    <NaviContext.Provider
      value={{
        initialized,
        hasActiveSession,
        locale,
        csrfToken,
        projection,
        simulatedClips,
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
        activeSourceModal,
        liveAnnouncement,
        setPrivacyModalOpen,
        setClearModalOpen,
        setAudioExportModalOpen,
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
        openSourcePassage,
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
