'use client';

import React, { useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useNaviSession } from './NaviContext';
import {
  ArrowLeftIcon,
  DocumentIcon,
  ExternalLinkIcon,
  MicIcon,
  ReplayIcon,
  SpeakerIcon,
  StopIcon,
} from './Icons';

export function WorkspaceView() {
  const {
    initialized,
    serviceUnavailableError,
    hasActiveSession,
    locale,
    projection,
    speechPlan,
    deploymentPolicy,
    capabilities,
    isSimulatedProvider,
    isDemoPack,
    availableServices,
    multiTaskSummary,
    idleRemainingSeconds,
    idleWarningVisible,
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
    activeDocuments,
    liveAnnouncement,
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
    switchActiveService,
    returnToParentServiceTask,
    consentCrossTaskReuse,
    keepSessionWorking,
    openSourcePassage,
    openDocumentReviewSheet,
    openPortalHandoff,
    setAudioExportModalOpen,
    refreshCanonicalSession,
  } = useNaviSession();

  const [typeExpanded, setTypeExpanded] = useState(false);
  const [typedValue, setTypedValue] = useState('');
  const [showEnglishQuestionMeaning, setShowEnglishQuestionMeaning] = useState(false);
  const [editingService, setEditingService] = useState(false);
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const typeInputId = useId();
  const typeHintId = useId();
  const serviceSelectId = useId();

  const isHi = locale === 'hi';
  const hasFacts = projection?.hasFacts ?? false;
  const pending = projection?.pendingConfirmation ?? null;
  const isServiceCommitted =
    Boolean(projection) &&
    (deploymentPolicy === 'competition'
      ? hasActiveSession || hasFacts
      : (projection?.revision ?? 0) > 0 || hasFacts || Boolean(pending));

  // M05 Fail-Closed Unavailable State (zero Delhi fallback, sample data, or uploader!)
  if (initialized && serviceUnavailableError) {
    return (
      <main id="main-content" className="workspace-grid">
        <section
          className="voice-column"
          aria-label={isHi ? 'सेवा अनुपलब्ध' : 'Service unavailable'}
        >
          <div>
            <div className="overline" lang={isHi ? 'hi' : 'en'}>
              {isHi ? 'कॉन्फ़िगरेशन अनुपलब्ध' : 'Service unavailable'}
            </div>
            <h1 className="voice-headline" lang={isHi ? 'hi' : 'en'}>
              {isHi
                ? 'निर्धारित सेवा नियम पैक अभी उपलब्ध नहीं है।'
                : 'The assigned service pack is currently unavailable.'}
            </h1>
            <p className="voice-subtext" lang={isHi ? 'hi' : 'en'}>
              {isHi
                ? 'गलत या अप्रमाणित सलाह देने के बजाय यह सत्र सुरक्षित रूप से बंद रखा गया है। कृपया पुनः प्रयास करें या आयोजक से संपर्क करें।'
                : 'To avoid unverified guidance, Navi AI fails closed when the assigned service manifest cannot be loaded. Retry shortly or contact support.'}
            </p>
          </div>
          <div className="controls-row">
            <button
              type="button"
              className="btn-signal"
              onClick={() => void refreshCanonicalSession()}
            >
              {isHi ? 'पुनः प्रयास करें' : 'Retry'}
            </button>
          </div>
        </section>
        <section className="paper-column surface-paper">
          <div className="overline">{serviceUnavailableError.code}</div>
          <p className="paper-sub">{serviceUnavailableError.message}</p>
        </section>
      </main>
    );
  }

  let voiceOverline = isHi ? 'कागज़ात सहायक' : 'Paperwork guide';
  if (isRecording) {
    voiceOverline = isHi ? 'सुन रहे हैं' : 'Listening';
  } else if (isProcessingTurn) {
    voiceOverline = isHi ? 'आपका जवाब जाँचा जा रहा है' : 'Checking your answer';
  } else if (projection && isServiceCommitted) {
    voiceOverline = isHi ? projection.overlineHi : projection.overlineEn;
  }

  const headline =
    projection && isServiceCommitted
      ? isHi
        ? projection.headlineHi
        : projection.headlineEn
      : isHi
        ? 'आपको किस काम के लिए कागज़ तैयार करने हैं?'
        : 'What paperwork do you need help with?';

  const subtext =
    projection && isServiceCommitted
      ? isHi
        ? projection.subtextHi
        : projection.subtextEn
      : deploymentPolicy === 'competition'
        ? isHi
          ? 'इस निर्धारित सेवा के लिए आपके पास कौन से कागज़ हैं, हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलकर या लिखकर बताएँ।'
          : 'Speak or type in Hindi, Hinglish or English to check your documents for the assigned service.'
        : isHi
          ? 'बताएँ कि आप किस काम के लिए आवेदन करना चाहते हैं, या अपने किसी कागज़ के बारे में पूछें।'
          : 'Tell me what you want to do, or ask about a paper you already have.';

  // UX01: At most two short static examples; clicking prefills draft input without auto-sending!
  const staticExamples =
    deploymentPolicy === 'competition'
      ? [
          {
            en: 'Birth certificate nahi hai, par dasvi ka certificate hai.',
            hi: 'बर्थ सर्टिफिकेट नहीं है, पर दसवीं का सर्टिफिकेट है।',
          },
          {
            en: 'Paanch saal ka address proof nahi hai.',
            hi: 'पाँच साल का एड्रेस प्रूफ नहीं है।',
          },
        ]
      : [
          {
            en: 'I need a passport. Which papers can I use?',
            hi: 'मुझे पासपोर्ट बनवाना है। कौन से कागज़ लगेंगे?',
          },
          {
            en: 'My name is different on two papers.',
            hi: 'मेरे दो कागज़ों में नाम अलग-अलग है।',
          },
        ];

  const openAndFocusTypedBox = (prefillText?: string) => {
    setTypeExpanded(true);
    if (typeof prefillText === 'string') {
      setTypedValue(prefillText);
    }
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 20);
  };

  const handleTypedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!typedValue.trim() || isProcessingTurn || cooldownSeconds > 0) return;
    const val = typedValue;
    const ok = await submitTypedTurn(val);
    if (ok) {
      setTypedValue('');
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Modern Web Guidance: IME-safe Enter check (`!e.nativeEvent.isComposing`)
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleTypedSubmit(e);
    }
  };

  const handleServiceSwitchSubmit = async () => {
    if (!selectedServiceId) return;
    setEditingService(false);
    await switchActiveService(selectedServiceId);
  };

  const primarySourceId = projection?.nextAction.sourceIds[0] ?? 'F1';
  const showHearDetails =
    Boolean(speechPlan?.hasHearDetailsOption) || Boolean(projection?.lowBandwidthMode);

  const previewChecklistRows = projection
    ? projection.checklist
        .filter((r) => r.status === 'reported' || r.status === 'clarify' || r.status === 'missing')
        .slice(0, 4)
    : [];

  return (
    <main id="main-content" className="workspace-grid">
      {/* Centralized polite screen-reader live region (WCAG 4.1.3) */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* LEFT COLUMN: DARK INK VOICE WORK SURFACE (58–59%) */}
      <section
        className="voice-column"
        aria-label={isHi ? 'आवाज़ बातचीत क्षेत्र' : 'Voice conversation workspace'}
      >
        <div>
          {/* UX14: 1-Minute Session Idle Warning with single free Keep Working action */}
          {idleWarningVisible && (
            <div className="status-banner" role="alert" style={{ marginBottom: '1rem' }}>
              <strong>
                {isHi
                  ? 'आपका निजी सत्र एक मिनट में खत्म होगा। जारी रखें?'
                  : 'Your private session ends in one minute. Keep working?'}
              </strong>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-outline-paper"
                  onClick={() => void keepSessionWorking()}
                >
                  {isHi ? 'जारी रखें' : 'Keep working'}
                </button>
                {idleRemainingSeconds !== null && (
                  <span style={{ fontSize: '0.825rem', color: 'var(--paper-subtle)' }}>
                    {idleRemainingSeconds}s
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Editable Service Context Strip & Subordinate Task Return (UX02, UX06) */}
          {hasActiveSession && projection && isServiceCommitted && (
            <div className="service-context-bar">
              <div className="service-context-pill">
                <span>
                  {isHi ? projection.serviceTitleHi : projection.serviceTitleEn}
                  {projection.mode === 'synthetic'
                    ? isHi
                      ? ' · अभ्यास उदाहरण (काल्पनिक नियम)'
                      : ' · Practice example (fictional rules)'
                    : ''}
                </span>
                {capabilities.allowMultiService && availableServices.length > 1 && !editingService && (
                  <button
                    type="button"
                    className="source-link-btn"
                    style={{ minBlockSize: '2.25rem', fontSize: '0.825rem' }}
                    onClick={() => {
                      setSelectedServiceId(projection.packId);
                      setEditingService(true);
                    }}
                  >
                    {isHi ? 'बदलें' : 'Change'}
                  </button>
                )}
              </div>

              {multiTaskSummary?.parentTaskId && (
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ minBlockSize: '2.25rem', padding: '0.25rem 0.5rem', fontSize: '0.85rem' }}
                  onClick={() => void returnToParentServiceTask()}
                >
                  <ArrowLeftIcon />
                  <span>{isHi ? 'मूल आवेदन पर लौटें' : 'Back to previous task'}</span>
                </button>
              )}

              {editingService && (
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', width: '100%', marginTop: '0.35rem' }}>
                  <label htmlFor={serviceSelectId} className="visually-hidden">
                    {isHi ? 'सेवा चुनें' : 'Select paperwork service'}
                  </label>
                  <select
                    id={serviceSelectId}
                    className="service-context-select"
                    value={selectedServiceId}
                    onChange={(e) => setSelectedServiceId(e.target.value)}
                  >
                    {availableServices.map((srv) => (
                      <option key={srv.serviceId} value={srv.serviceId}>
                        {isHi
                          ? `${srv.titleHi} · ${srv.variantLabelHi}`
                          : `${srv.titleEn} · ${srv.variantLabelEn}`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-outline-paper"
                    style={{ minBlockSize: '2.5rem', padding: '0.35rem 0.75rem', fontSize: '0.85rem' }}
                    onClick={() => void handleServiceSwitchSubmit()}
                  >
                    {isHi ? 'लागू करें' : 'Switch'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ minBlockSize: '2.5rem', fontSize: '0.85rem' }}
                    onClick={() => setEditingService(false)}
                  >
                    {isHi ? 'रद्द करें' : 'Cancel'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* UX16: Cross-task shared evidence reuse permission prompt */}
          {multiTaskSummary &&
            multiTaskSummary.pendingCrossTaskConsentItems.length > 0 && (
              <div className="status-banner" role="status" style={{ marginBottom: '1rem' }}>
                <strong>
                  {isHi
                    ? 'पहले बताए गए कागज़ का प्रकार इस सूची में भी इस्तेमाल करें?'
                    : 'Use the document type you confirmed earlier for this checklist too?'}
                </strong>
                <div style={{ display: 'flex', gap: '0.625rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-outline-paper"
                    style={{ minBlockSize: '2.5rem', fontSize: '0.875rem' }}
                    onClick={() =>
                      void consentCrossTaskReuse(multiTaskSummary.pendingCrossTaskConsentItems)
                    }
                  >
                    {isHi ? 'हाँ, इस्तेमाल करें' : 'Use earlier document'}
                  </button>
                </div>
              </div>
            )}

          <div className="overline" lang={isHi ? 'hi' : 'en'}>
            {(isDemoPack || isSimulatedProvider) && (
              <span className="mobile-demo-prefix">
                {isHi ? 'सार्वजनिक उदाहरण  /  ' : 'Public example  /  '}
              </span>
            )}
            {voiceOverline}
          </div>

          <h1
            className="voice-headline"
            lang={isHi ? 'hi' : 'en'}
            tabIndex={-1}
          >
            {headline}
          </h1>

          <p className="voice-subtext" lang={isHi ? 'hi' : 'en'}>
            {subtext}
          </p>

          {/* UX01: At most two static prefill-only examples on initial arrival */}
          {!isServiceCommitted && !hasFacts && (
            <div className="example-prompts-block">
              <div className="overline" style={{ color: 'var(--paper-subtle)' }}>
                {isHi ? 'पूछकर देखें' : 'Try asking'}
              </div>
              {staticExamples.map((ex, idx) => {
                const text = isHi ? ex.hi : ex.en;
                return (
                  <button
                    key={idx}
                    type="button"
                    className="example-prompt-btn"
                    onClick={() => openAndFocusTypedBox(text)}
                  >
                    “{text}”
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Real audio analyser waveform ONLY while actively recording */}
        {isRecording && (
          <div
            className="waveform-strip"
            role="status"
            aria-label={
              isHi
                ? `रिकॉर्डिंग चालू है, ${recordingSeconds} सेकंड`
                : `Recording active, ${recordingSeconds} seconds elapsed`
            }
          >
            <div className="waveform-bars" aria-hidden="true">
              {analyserLevels.map((h, idx) => (
                <span
                  key={idx}
                  className="waveform-bar"
                  style={{ '--bar-h': `${h}px` } as React.CSSProperties}
                />
              ))}
            </div>
            <span className="recording-timer">
              0:{String(recordingSeconds).padStart(2, '0')} / 0:25
            </span>
          </div>
        )}

        {/* Latest relevant masked user utterance */}
        {projection?.lastMaskedUtterance && (
          <div className="transcript-quote">
            <div className="overline">{isHi ? 'आपने कहा' : 'You said'}</div>
            <blockquote>“{projection.lastMaskedUtterance}”</blockquote>
          </div>
        )}

        {/* Plain-language error, cooldown, or C08 reconnect/low-data banners */}
        {errorBanner && (
          <div className="status-banner" role="alert">
            <strong>{errorBanner.title}</strong>
            <span>{errorBanner.remedy}</span>
          </div>
        )}

        {unsentTurn && !isOffline && (
          <div className="status-banner" role="status">
            <strong>
              {isHi
                ? 'कनेक्शन वापस आ गया है। एक अनभेजा जवाब रुका हुआ है।'
                : 'Reconnected. One unsent answer is waiting for your confirmation.'}
            </strong>
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.625rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-signal"
                style={{ minInlineSize: '9rem', minBlockSize: '2.75rem', fontSize: '0.9375rem' }}
                onClick={() => void resendHeldTurn()}
              >
                {isHi ? 'रुका हुआ जवाब भेजें' : 'Send held answer'}
              </button>
              <button
                type="button"
                className="btn-outline-paper"
                onClick={discardHeldTurn}
              >
                {isHi ? 'छोड़ दें' : 'Discard'}
              </button>
            </div>
          </div>
        )}

        {projection?.shouldOfferLowBandwidth && (
          <div className="status-banner" role="status">
            <strong>
              {isHi
                ? 'धीमा कनेक्शन दिखा? आप कम डेटा मोड चालू कर सकते हैं।'
                : 'Slow connection detected. Switch to Use less data?'}
            </strong>
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-outline-paper"
                onClick={() =>
                  void performControlAction({ action: 'set_low_bandwidth', enabled: true })
                }
              >
                {isHi ? 'कम डेटा मोड चालू करें' : 'Use less data'}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() =>
                  void performControlAction({ action: 'set_low_bandwidth', enabled: false })
                }
              >
                {isHi ? 'अभी नहीं' : 'Keep standard audio'}
              </button>
            </div>
          </div>
        )}

        {/* Primary & Secondary Action Area — strictly ONE dominant yellow action per visible state */}
        <div>
          <div className="controls-row">
            {pending ? (
              <>
                <button
                  type="button"
                  className="btn-signal"
                  disabled={isProcessingTurn || cooldownSeconds > 0}
                  onClick={() =>
                    void performControlAction({ action: 'confirm', pendingId: pending.id })
                  }
                >
                  {isHi ? 'हाँ, सही है' : 'Yes, correct'}
                </button>
                <button
                  type="button"
                  className="btn-outline-paper"
                  disabled={isProcessingTurn || cooldownSeconds > 0}
                  onClick={() =>
                    void performControlAction({ action: 'deny', pendingId: pending.id })
                  }
                >
                  {isHi ? 'जवाब बदलें' : 'Change answer'}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={isProcessingTurn || isOffline || cooldownSeconds > 0}
                  onClick={() => void interruptPlaybackAndSpeak()}
                >
                  <MicIcon />
                  <span>{isHi ? 'बोलकर बताएँ' : 'Something else'}</span>
                </button>
              </>
            ) : isRecording ? (
              <>
                <button
                  type="button"
                  className="btn-signal"
                  onClick={finishMicrophoneCapture}
                >
                  <StopIcon />
                  <span>{isHi ? 'बोलना पूरा हुआ' : 'Finish'}</span>
                </button>
                <button
                  type="button"
                  className="btn-outline-paper"
                  onClick={cancelMicrophoneCapture}
                >
                  {isHi ? 'रिकॉर्डिंग रोकें' : 'Stop listening'}
                </button>
              </>
            ) : isPlayingAudio ? (
              <>
                <button
                  type="button"
                  className="btn-signal"
                  disabled={isOffline || cooldownSeconds > 0}
                  onClick={() => void interruptPlaybackAndSpeak()}
                >
                  <MicIcon />
                  <span>{isHi ? 'बीच में बोलकर सुधारें' : 'Interrupt and speak'}</span>
                </button>
                <button
                  type="button"
                  className="btn-outline-paper"
                  onClick={stopPlaybackImmediately}
                >
                  <StopIcon />
                  <span>{isHi ? 'आवाज़ रोकें' : 'Stop audio'}</span>
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  aria-pressed={isMuted}
                  onClick={toggleMute}
                >
                  <SpeakerIcon muted={isMuted} />
                  <span>{isMuted ? (isHi ? 'आवाज़ चालू' : 'Unmute') : isHi ? 'म्यूट' : 'Mute'}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn-signal"
                  disabled={isProcessingTurn || isOffline || cooldownSeconds > 0}
                  title={
                    isOffline
                      ? isHi
                        ? 'ऑफ़लाइन होने के कारण रिकॉर्डिंग बंद है'
                        : 'Recording unavailable while offline'
                      : cooldownSeconds > 0
                        ? `Wait ${cooldownSeconds}s`
                        : undefined
                  }
                  onClick={() => void startMicrophoneCapture()}
                >
                  <MicIcon />
                  <span>
                    {cooldownSeconds > 0
                      ? isHi
                        ? `${cooldownSeconds} सेकंड रुकें`
                        : `Wait ${cooldownSeconds}s`
                      : hasFacts || hasActiveSession
                        ? isHi
                          ? 'आगे बोलें'
                          : 'Speak again'
                        : isHi
                          ? 'बोलें'
                          : 'Speak'}
                  </span>
                </button>

                {hasActiveSession && (
                  <>
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={isProcessingTurn}
                      onClick={() => void replayCurrentAudio()}
                    >
                      <ReplayIcon />
                      <span>{isHi ? 'सुनें' : 'Replay'}</span>
                    </button>

                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={isProcessingTurn}
                      onClick={() => void replayCurrentAudio({ slowPace: true })}
                    >
                      <span>{isHi ? 'धीरे सुनें' : 'Slower'}</span>
                    </button>

                    {showHearDetails && (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={isProcessingTurn}
                        onClick={() => void replayCurrentAudio({ fullDetail: true })}
                      >
                        {isHi ? 'पूरी बात सुनें' : 'Hear details'}
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn-ghost"
                      aria-pressed={isMuted}
                      onClick={toggleMute}
                    >
                      <SpeakerIcon muted={isMuted} />
                      <span>
                        {isMuted
                          ? isHi
                            ? 'आवाज़ चालू'
                            : 'Unmute'
                          : isHi
                            ? 'म्यूट'
                            : 'Mute'}
                      </span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>

          {/* UX01 Subordinate actions: Type instead & Add a document (Add a document omitted in competition mode!) */}
          <div className="subordinate-actions-row">
            <button
              type="button"
              className="btn-ghost"
              aria-expanded={typeExpanded}
              onClick={() => {
                if (typeExpanded) {
                  setTypeExpanded(false);
                } else {
                  openAndFocusTypedBox();
                }
              }}
            >
              {typeExpanded
                ? isHi
                  ? 'टाइप बॉक्स बंद करें'
                  : 'Hide typing'
                : isHi
                  ? 'टाइप करके लिखें'
                  : 'Type instead'}
            </button>

            {capabilities.allowLocalDocumentReview && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void openDocumentReviewSheet()}
              >
                <DocumentIcon />
                <span>
                  {activeDocuments.length > 0
                    ? isHi
                      ? `दस्तावेज़ जांचें (${activeDocuments.length})`
                      : `Review documents (${activeDocuments.length})`
                    : isHi
                      ? 'दस्तावेज़ जोड़ें'
                      : 'Add a document'}
                </span>
              </button>
            )}
          </div>

          {typeExpanded && (
            <form className="type-fallback-form" onSubmit={(e) => void handleTypedSubmit(e)}>
              <label htmlFor={typeInputId}>
                {isHi
                  ? 'अपना सवाल या जवाब लिखें (हिन्दी, हिंग्लिश या अंग्रेज़ी)'
                  : 'Type your question or answer (Hindi, Hinglish, or English)'}
              </label>
              <span id={typeHintId} style={{ fontSize: '0.8125rem', color: 'var(--paper-subtle)' }}>
                {isHi
                  ? 'केवल दस्तावेज़ का प्रकार और अवधि लिखें; कोई पहचान संख्या या ओटीपी न लिखें।'
                  : 'Include only document types and durations — omit personal ID numbers and OTPs.'}
              </span>
              <textarea
                ref={textareaRef}
                id={typeInputId}
                name="utterance"
                rows={2}
                maxLength={1000}
                required
                aria-describedby={typeHintId}
                enterKeyHint="send"
                className="type-fallback-input"
                value={typedValue}
                onChange={(e) => setTypedValue(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
              />
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="submit"
                  className="btn-paper-primary"
                  disabled={isProcessingTurn || cooldownSeconds > 0}
                >
                  {isHi ? 'भेजें' : 'Send'}
                </button>
                {hasActiveSession && (
                  <button
                    type="button"
                    className="btn-outline-paper"
                    disabled={isProcessingTurn}
                    onClick={() => void performControlAction({ action: 'referral' })}
                  >
                    {isHi ? 'मुझे नहीं पता' : "I don't know"}
                  </button>
                )}
              </div>
            </form>
          )}

          {/* Closed "Try a sample conversation" disclosure ONLY in local demo + simulated mode (Section 3.2) */}
          {isDemoPack && isSimulatedProvider && deploymentPolicy !== 'competition' && (
            <div style={{ marginTop: '1rem' }}>
              <details className="sim-drawer">
                <summary>
                  {isHi
                    ? 'नमूना बातचीत आज़माएँ (सिम्युलेटेड स्पीच)'
                    : 'Try a sample conversation (simulated speech)'}
                </summary>
                <div className="sim-clips-list">
                  {(simulatedClips.length > 0
                    ? simulatedClips
                    : [
                        {
                          id: 'sim_t01_class10',
                          labelEn: '1. Opening: Widow pension + Class 10 certificate (no birth cert)',
                          labelHi: '1. शुरुआत: विधवा पेंशन + दसवीं का प्रमाणपत्र',
                        },
                        {
                          id: 'sim_t02_no_5yr_proof',
                          labelEn: '2. Missing paperwork: "No 5-year address proof"',
                          labelHi: '2. कागज़ की कमी: "पाँच साल का एड्रेस प्रूफ नहीं है"',
                        },
                        {
                          id: 'sim_t02b_ambiguous_3_or_8',
                          labelEn: '3a. Noisy audio: Ambiguous 3 years vs 8 years (C02)',
                          labelHi: '3a. अस्पष्ट ऑडियो: 3 साल या 8 साल का संशय (C02)',
                        },
                        {
                          id: 'sim_t03_eight_years',
                          labelEn: '3b. Clear stay: "Living in Delhi for 8 years"',
                          labelHi: '3b. स्पष्ट निवास: "आठ साल से दिल्ली में हूँ"',
                        },
                        {
                          id: 'sim_t04_no_papers',
                          labelEn: '4. No residence documents at all (2-witness route)',
                          labelHi: '4. रहने का कोई भी कागज़ नहीं (दो गवाहों की जानकारी)',
                        },
                        {
                          id: 'sim_t06_interrupt_2yr_bills',
                          labelEn: '5. Live interruption: "Wait, found 2 years of electricity bills!"',
                          labelHi: '5. बीच में सुधार: "रुकिए, दो साल के बिजली के बिल मिल गए!"',
                        },
                        {
                          id: 'sim_t08_teachback_misconception',
                          labelEn: '6. Teach-back check: "So do I need 5 years of new bills?" (C03)',
                          labelHi: '6. समझ की जाँच: "तो मुझे पाँच साल के नए बिल बनवाने हैं?"',
                        },
                        {
                          id: 'sim_conflict_exact_5yr',
                          labelEn: '7. Source conflict: "Completed exactly 5 years today" (C05)',
                          labelHi: '7. नियम सीमा अंतर: "आज ठीक पाँच साल पूरे हुए हैं" (F1 बनाम W1)',
                        },
                      ]
                  ).map((clip) => (
                    <button
                      key={clip.id}
                      type="button"
                      className="sim-clip-btn"
                      disabled={isProcessingTurn || cooldownSeconds > 0}
                      onClick={() => void submitSimulatedClip(clip.id)}
                    >
                      {isHi ? clip.labelHi : clip.labelEn}
                    </button>
                  ))}
                </div>
              </details>
            </div>
          )}

          {/* Footer: PII safeguard reminder */}
          <div className="voice-footer">
            <span>
              {isHi
                ? 'पहचान संख्या, बैंक विवरण और ओटीपी साझा न करें।'
                : 'Please leave out ID numbers, bank details and OTPs.'}
            </span>
          </div>
        </div>
      </section>

      {/* RIGHT COLUMN: WARM PAPER CASE FILE PANEL (41–42%) */}
      <section
        className="paper-column surface-paper"
        aria-label={isHi ? 'आपकी केस फ़ाइल' : 'Your case file'}
      >
        <div className={hasFacts ? 'paper-filehead-compact-hide' : undefined}>
          <div className="overline">
            {projection && isServiceCommitted
              ? multiTaskSummary?.coverageLevel === 'cited_information'
                ? isHi
                  ? 'संदर्भित आधिकारिक जानकारी'
                  : 'Cited official information'
                : isHi
                  ? `${projection.serviceTitleHi} · केवल तैयारी मसौदा`
                  : `${projection.serviceTitleEn} · Preparation only`
              : isHi
                ? 'तैयारी मसौदा'
                : 'Preparation draft'}
          </div>
          <h2 className="paper-heading">{isHi ? 'आपकी केस फ़ाइल' : 'Your case file'}</h2>
          <p className="paper-sub">
            {hasFacts
              ? isHi
                ? 'यह मसौदा है। अभी कुछ भी भेजा नहीं गया है।'
                : 'This is a draft. Nothing has been sent.'
              : isHi
                ? 'आपके बताए गए कागज़ और अगला कदम यहाँ संक्षेप में दिखेंगे।'
                : 'Your reported papers and the single clearest next step will appear here.'}
          </p>
        </div>

        {!hasFacts && !pending ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', borderTop: '1px solid var(--ink-border)', paddingTop: '1.25rem' }}>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 650, marginBottom: '0.35rem' }}>
                {isHi ? 'यहाँ आपको क्या मिलेगा' : 'What you will get'}
              </h3>
              <p className="paper-sub">
                {isHi
                  ? 'आधिकारिक नियमों के उद्धरण के साथ सीधा जवाब, आपके पास मौजूद वैकल्पिक कागज़ों की सूची, और किसी अस्पष्ट नियम पर संबंधित दफ़्तर से पूछने के लिए सटीक सवाल।'
                  : 'A direct answer linked to official rules, a personal checklist of valid alternative papers you already have, and an exact question for the office when a rule leaves a gap.'}
              </p>
            </div>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 650, marginBottom: '0.35rem' }}>
                {isHi ? 'गोपनीयता और सीमाएँ' : 'Limits & privacy'}
              </h3>
              <p className="paper-sub">
                {isHi
                  ? 'यह सहायक पात्रता का निर्णय नहीं करता, कागज़ों की प्रामाणिकता प्रमाणित नहीं करता, और सरकारी पोर्टल पर आवेदन जमा नहीं करता। निष्क्रिय सत्र 10 मिनट में स्वतः मिट जाता है।'
                  : 'Navi AI prepares drafts only — it never decides eligibility, certifies authenticity, or submits an official government form. Inactive sessions clear automatically after 10 minutes.'}
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Confirmed facts list */}
            {projection && projection.reportedFacts.length > 0 && (
              <div>
                <dl className="facts-dl">
                  {projection.reportedFacts.map((fact) => (
                    <div key={fact.key} className="fact-row">
                      <dt>{isHi ? fact.labelHi : fact.labelEn}</dt>
                      <dd>{isHi ? fact.valueHi : fact.valueEn}</dd>
                    </div>
                  ))}
                </dl>

                {projection.correctionBanner && !pending && (
                  <p className="updated-notice" role="status">
                    <mark className="updated-mark">
                      {isHi
                        ? projection.correctionBanner.badgeHi
                        : projection.correctionBanner.badgeEn}
                    </mark>
                    {isHi
                      ? projection.correctionBanner.textHi
                      : projection.correctionBanner.textEn}
                  </p>
                )}
              </div>
            )}

            {/* UX03: During a pending confirmation, show proposed change clearly and hide obsolete active recommendation */}
            {pending ? (
              <div className="teachback-box" role="status">
                <div className="overline">
                  {isHi ? 'पुष्टि की प्रतीक्षा' : 'Awaiting your confirmation'}
                </div>
                <p style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                  {isHi ? pending.summaryHi : pending.summaryEn}
                </p>
              </div>
            ) : (
              projection && (
                <div className="next-step-band surface-signal">
                  <div className="overline">
                    {isHi
                      ? projection.nextAction.overlineHi
                      : projection.nextAction.overlineEn}
                  </div>
                  {projection.nextAction.officeQuestionHi ? (
                    <>
                      <h3 lang="hi">“{projection.nextAction.officeQuestionHi}”</h3>
                      {!isHi && projection.nextAction.officeQuestionEn && (
                        <div style={{ marginBottom: '0.5rem' }}>
                          {showEnglishQuestionMeaning ? (
                            <p style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                              English meaning: “{projection.nextAction.officeQuestionEn}”
                            </p>
                          ) : (
                            <button
                              type="button"
                              className="meaning-toggle-btn"
                              onClick={() => setShowEnglishQuestionMeaning(true)}
                            >
                              Show English meaning
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <h3 lang={isHi ? 'hi' : 'en'}>
                      {isHi ? projection.nextAction.textHi : projection.nextAction.textEn}
                    </h3>
                  )}
                  <p>
                    {isHi
                      ? projection.nextAction.explanationHi
                      : projection.nextAction.explanationEn}
                  </p>
                  {projection.nextAction.sourceIds.length > 0 && (
                    <button
                      type="button"
                      className="source-link-btn"
                      onClick={() => void openSourcePassage(primarySourceId)}
                    >
                      {isHi
                        ? projection.nextAction.sourceLinkLabelHi
                        : projection.nextAction.sourceLinkLabelEn}
                    </button>
                  )}
                </div>
              )
            )}

            {/* Compact live checklist preview (UX02) */}
            {!pending && previewChecklistRows.length > 0 && (
              <div>
                <div className="overline" style={{ marginBottom: '0.35rem' }}>
                  {isHi ? 'कागज़ात की स्थिति' : 'Checklist snapshot'}
                </div>
                <div className="compact-checklist-preview">
                  {previewChecklistRows.map((row) => (
                    <div key={row.id} className="compact-checklist-item">
                      <span>{isHi ? row.labelHi : row.labelEn}</span>
                      <span>{isHi ? row.statusLabelHi : row.statusLabelEn}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* C03 / UX15 Voluntary Spoken Understanding Check */}
            {!pending && projection?.teachBack.available && (
              <div className="teachback-box">
                <div className="overline">
                  {isHi
                    ? 'स्वैच्छिक समझ जाँच (वैकल्पिक)'
                    : 'Optional check of this explanation'}
                </div>
                <p style={{ fontSize: '0.925rem', lineHeight: 1.5 }}>
                  {projection.teachBack.feedbackHi || projection.teachBack.feedbackEn
                    ? isHi
                      ? projection.teachBack.feedbackHi
                      : projection.teachBack.feedbackEn
                    : isHi
                      ? projection.teachBack.promptHi
                      : projection.teachBack.promptEn}
                </p>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-outline-ink"
                    style={{ width: 'auto', minBlockSize: '2.75rem', padding: '0.45rem 0.875rem', fontSize: '0.875rem' }}
                    onClick={() => void startMicrophoneCapture()}
                  >
                    {isHi ? 'अपनी भाषा में दोहराएँ' : 'Say it back'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => void replayCurrentAudio({ slowPace: true })}
                  >
                    {isHi ? 'धीरे से दोबारा सुनें' : 'Hear again slowly'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() =>
                      void performControlAction({ action: 'teach_back_finish' })
                    }
                  >
                    {isHi ? 'आगे बढ़ें' : 'Finish'}
                  </button>
                </div>
              </div>
            )}

            {/* C10 Closed-by-default Visual Reasoning History ("What changed?") */}
            {projection && projection.auditHistory.length > 0 && (
              <details className="disclosure-panel">
                <summary>
                  <span>{isHi ? 'क्या बदला? (कारण इतिहास)' : 'What changed?'}</span>
                  <span style={{ fontSize: '0.8125rem', fontWeight: 500, color: 'var(--ink-muted)' }}>
                    {projection.auditHistory.length}{' '}
                    {isHi ? 'चरण' : projection.auditHistory.length === 1 ? 'entry' : 'entries'}
                  </span>
                </summary>
                <ol className="history-list">
                  {projection.auditHistory.map((evt) => (
                    <li
                      key={`${evt.revision}_${evt.turnId}`}
                      className={`history-item ${
                        evt.statusTag === 'active' ? 'history-item-active' : ''
                      }`}
                    >
                      <div>
                        <strong>
                          {isHi ? evt.stageHi : evt.stageEn} ·{' '}
                          {evt.statusTag === 'superseded'
                            ? isHi
                              ? 'पुराना / हटाया गया (Withdrawn)'
                              : 'Superseded / Withdrawn'
                            : isHi
                              ? 'वर्तमान में लागू (Active)'
                              : 'Active'}
                        </strong>
                      </div>
                      <div>{isHi ? evt.whatChangedHi : evt.whatChangedEn}</div>
                      {evt.passageIds.length > 0 && (
                        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          {evt.passageIds.map((pid) => (
                            <button
                              key={pid}
                              type="button"
                              className="source-link-btn"
                              style={{ minBlockSize: '2.25rem', fontSize: '0.8125rem' }}
                              onClick={() => void openSourcePassage(pid)}
                            >
                              {isHi ? `स्रोत ${pid}` : `Source ${pid}`}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </>
        )}

        {/* Paper Footer: C07 Listen / Save Audio + Portal Handoff + View Case File */}
        <div className="paper-footer">
          {projection && hasFacts && !projection.exportBlocked && (
            <div className="paper-footer-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void replayCurrentAudio()}
              >
                <ReplayIcon />
                <span>{isHi ? 'अगला कदम सुनें' : 'Listen to next step'}</span>
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setAudioExportModalOpen(true)}
              >
                {isHi ? 'ऑडियो सेव करें' : 'Save audio'}
              </button>
              {capabilities.allowPortalGuidance && multiTaskSummary?.portalGuidance && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void openPortalHandoff()}
                >
                  <span>
                    {isHi ? 'आधिकारिक वेबसाइट गाइड' : 'Official website guide'}
                  </span>
                  <ExternalLinkIcon />
                </button>
              )}
            </div>
          )}

          <Link href="/case" className="btn-outline-ink">
            {isHi ? 'पूरी केस फ़ाइल देखें' : 'View case file'}
          </Link>

          <small className="paper-small-note">
            {projection?.exportBlocked && projection.exportBlockedReasonEn
              ? isHi
                ? projection.exportBlockedReasonHi
                : projection.exportBlockedReasonEn
              : isHi
                ? 'बाकी आवश्यकताएँ अभी अनजाँची या शर्त-आधारित हैं। अंतिम निर्णय केवल विभाग करता है।'
                : 'Other requirements remain unchecked or conditional. Only the department can decide.'}
          </small>
        </div>
      </section>
    </main>
  );
}
