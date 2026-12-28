'use client';

import React, { useId, useState } from 'react';
import Link from 'next/link';
import { useNaviSession } from './NaviContext';
import { MicIcon, ReplayIcon, SpeakerIcon, StopIcon } from './Icons';

export function WorkspaceView() {
  const {
    hasActiveSession,
    locale,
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
    openSourcePassage,
    setAudioExportModalOpen,
  } = useNaviSession();

  const [typeExpanded, setTypeExpanded] = useState(false);
  const [typedValue, setTypedValue] = useState('');
  const [showEnglishQuestionMeaning, setShowEnglishQuestionMeaning] = useState(false);
  const typeInputId = useId();
  const typeHintId = useId();

  const isHi = locale === 'hi';
  const isDemo = (projection?.mode ?? 'demo') === 'demo';
  const isSim = projection?.isSimulatedProvider ?? true;
  const hasFacts = projection?.hasFacts ?? false;
  const pending = projection?.pendingConfirmation ?? null;

  // Dynamic top overline matching Section 4.3 states
  let voiceOverline = isHi ? 'यहाँ से शुरू करें' : 'Your question';
  if (isRecording) {
    voiceOverline = isHi ? 'सुन रहे हैं' : 'Listening';
  } else if (isProcessingTurn) {
    voiceOverline = isHi ? 'आपका जवाब जाँचा जा रहा है' : 'Checking your answer';
  } else if (projection) {
    voiceOverline = isHi ? projection.overlineHi : projection.overlineEn;
  }

  const headline = projection
    ? isHi
      ? projection.headlineHi
      : projection.headlineEn
    : isHi
      ? 'आप किस काम में मदद चाहती हैं?'
      : 'What can I help you prepare?';

  const subtext = projection
    ? isHi
      ? projection.subtextHi
      : projection.subtextEn
    : isHi
      ? 'दिल्ली विधवा पेंशन के नए आवेदन की तैयारी के लिए हिन्दी, हिंग्लिश या अंग्रेज़ी में बोलें। हम देखेंगे कि आपके पास कौन से कागज़ पहले से मौजूद हैं।'
      : 'Speak in Hindi, Hinglish or English to check which documents you already have for a new Delhi widow pension application.';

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

  const primarySourceId = projection?.nextAction.sourceIds[0] ?? 'F1';

  return (
    <main id="main-content" className="workspace-grid">
      {/* Centralized polite screen-reader live region (WCAG 4.1.3) */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* LEFT COLUMN: DARK INK VOICE WORK SURFACE (59%) */}
      <section
        className="voice-column"
        aria-label={isHi ? 'आवाज़ बातचीत क्षेत्र' : 'Voice conversation workspace'}
      >
        <div>
          <div className="overline" lang={isHi ? 'hi' : 'en'}>
            {isDemo && (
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

          {/* Single sample utterance on initial idle screen (never pre-filled as user input!) */}
          {!hasActiveSession && !hasFacts && (
            <p
              style={{
                marginTop: '1rem',
                fontSize: '0.9375rem',
                color: 'var(--paper-subtle)',
                maxWidth: '48ch',
              }}
            >
              {isHi
                ? 'उदाहरण: “दिल्ली में विधवा पेंशन के लिए अप्लाई करना है। बर्थ सर्टिफिकेट नहीं है, पर दसवीं का सर्टिफिकेट है।”'
                : 'Sample utterance: “Delhi mein widow pension ke liye apply karna hai. Birth certificate nahi hai, par dasvi ka certificate hai.”'}
            </p>
          )}
        </div>

        {/* Real audio analyser waveform ONLY while actively recording (Section 4.3) */}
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
                ? 'धीमा कनेक्शन दिखा? आप कम डेटा मोड चालू कर सकती हैं।'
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

        {/* Primary & Secondary Action Area */}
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
                          ? 'बोलना शुरू करें'
                          : 'Start speaking'}
                  </span>
                </button>

                {hasActiveSession && (
                  <>
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={isProcessingTurn || isMuted}
                      onClick={() => void replayCurrentAudio()}
                    >
                      <ReplayIcon />
                      <span>{isHi ? 'फिर से सुनें' : 'Replay'}</span>
                    </button>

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
                            ? 'आवाज़ चालू (कैप्शन सक्रिय)'
                            : 'Unmute'
                          : isHi
                            ? 'म्यूट'
                            : 'Mute'}
                      </span>
                    </button>

                    {projection?.lowBandwidthMode && (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={isMuted}
                        onClick={() => void replayCurrentAudio({ fullDetail: true })}
                      >
                        {isHi ? 'पूरी बात सुनें' : 'Hear details'}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Credential-free simulated speech drawer ONLY in demo + fixture mode (Section 0.1 & 5.4) */}
          {isDemo && isSim && (
            <div style={{ marginTop: '1rem' }}>
              <details className="sim-drawer">
                <summary>
                  {isHi
                    ? 'सार्वजनिक उदाहरण · सिम्युलेटेड स्पीच क्लिप चलाएँ'
                    : 'Public example · Try simulated speech turns'}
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

          {/* Footer: PII warning + quiet "Type instead" disclosure */}
          <div className="voice-footer">
            <span>
              {isHi
                ? 'पहचान संख्या, बैंक विवरण और ओटीपी साझा न करें।'
                : 'Please leave out ID numbers, bank details and OTPs.'}
            </span>
            <button
              type="button"
              className="btn-ghost"
              aria-expanded={typeExpanded}
              onClick={() => setTypeExpanded((prev) => !prev)}
            >
              {typeExpanded
                ? isHi
                  ? 'टाइप बॉक्स बंद करें'
                  : 'Hide typing'
                : isHi
                  ? 'टाइप करके लिखें'
                  : 'Type instead'}
            </button>
          </div>

          {typeExpanded && (
            <form className="type-fallback-form" onSubmit={(e) => void handleTypedSubmit(e)}>
              <label htmlFor={typeInputId}>
                {isHi
                  ? 'अपना जवाब लिखें (हिन्दी, हिंग्लिश या अंग्रेज़ी)'
                  : 'Type your answer (Hindi, Hinglish, or English)'}
              </label>
              <span id={typeHintId} style={{ fontSize: '0.8125rem', color: 'var(--paper-subtle)' }}>
                {isHi
                  ? 'केवल दस्तावेज़ का प्रकार और अवधि लिखें; कोई नंबर या पता न लिखें।'
                  : 'Include only document types and durations — omit personal ID numbers.'}
              </span>
              <textarea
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
                  className="btn-signal"
                  style={{ minInlineSize: '9.5rem', minBlockSize: '2.875rem', fontSize: '0.95rem' }}
                  disabled={isProcessingTurn || cooldownSeconds > 0}
                >
                  {isHi ? 'जवाब भेजें' : 'Send answer'}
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
        </div>
      </section>

      {/* RIGHT COLUMN: WARM PAPER CASE FILE PANEL (41%) */}
      <section
        className="paper-column surface-paper"
        aria-label={isHi ? 'आपकी केस फ़ाइल' : 'Your case file'}
      >
        <div className={hasFacts ? 'paper-filehead-compact-hide' : undefined}>
          <div className="overline">
            {projection
              ? isHi
                ? projection.serviceTitleHi
                : projection.serviceTitleEn
              : isHi
                ? 'तैयारी ड्राफ़्ट'
                : 'Preparation draft'}
          </div>
          <h2 className="paper-heading">{isHi ? 'आपकी केस फ़ाइल' : 'Your case file'}</h2>
          <p className="paper-sub">
            {hasFacts
              ? isHi
                ? 'ज़िला कार्यालय के लिए तैयारी ड्राफ़्ट'
                : 'Draft for the district office'
              : isHi
                ? 'आपके जवाब और आवश्यक कागज़ों की सूची यहाँ दिखाई देगी।'
                : 'Your answers and the papers you may need will appear here.'}
          </p>
        </div>

        {!hasFacts && !pending ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', borderTop: '1px solid var(--ink-border)', paddingTop: '1.25rem' }}>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 650, marginBottom: '0.35rem' }}>
                {isHi ? 'यह सहायक क्या करता है' : 'What Navi AI can do'}
              </h3>
              <p className="paper-sub">
                {isHi
                  ? 'यह आपके पास मौजूद वैकल्पिक कागज़ों को पहचानता है, केवल ज़रूरी सवाल पूछता है, और किसी अस्पष्ट नियम पर कार्यालय से पूछने के लिए सटीक सवाल तैयार करता है।'
                  : 'Checks which listed alternative documents you already have, asks only questions that change your next step, and writes an exact question for an officer when rules leave a gap.'}
              </p>
            </div>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 650, marginBottom: '0.35rem' }}>
                {isHi ? 'यह सहायक क्या नहीं करता' : 'What Navi AI cannot do'}
              </h3>
              <p className="paper-sub">
                {isHi
                  ? 'यह पात्रता का अंतिम निर्णय नहीं करता, कागज़ों को प्रमाणित या अपलोड नहीं करता, और सरकारी पोर्टल पर आवेदन जमा नहीं करता।'
                  : 'Does not decide eligibility, certify or upload documents, promise payment, or submit an official government application.'}
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Confirmed facts list keeping Time in Delhi and Residence evidence/period distinct */}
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

            {/* Full-bleed yellow emphasis area for the office question / next action */}
            {projection && (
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
                <button
                  type="button"
                  className="source-link-btn"
                  onClick={() => void openSourcePassage(primarySourceId)}
                >
                  {isHi
                    ? projection.nextAction.sourceLinkLabelHi
                    : projection.nextAction.sourceLinkLabelEn}
                </button>
              </div>
            )}

            {/* C03 Voluntary Spoken Understanding Check (always optional, never grades or blocks!) */}
            {projection?.teachBack.available && (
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

        {/* Paper Footer: C07 Listen / Save Audio + View Case File */}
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
