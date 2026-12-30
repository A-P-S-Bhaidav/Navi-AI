'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useNaviSession } from './NaviContext';
import { FilingGuide } from './FilingGuide';
import { LivePracticeCompanionCard } from './LivePracticeCompanionCard';
import {
  CloseIcon,
  DocumentIcon,
  ExternalLinkIcon,
  MicIcon,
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
    chatMessages,
    activeGoal,
    activeGuide,
    activeDraft,
    updateGuideProgress,
    deploymentPolicy,
    capabilities,
    maxAudioSecondsPerTurn,
    multiTaskSummary,
    idleRemainingSeconds,
    idleWarningVisible,
    simulatedClips,
    playbackState,
    playingResponseId,
    hasTapToHearPending,
    canUseOnDeviceSpeechFallback,
    speakWithOnDeviceFallback,
    confirmTapToHearPlayback,
    isRecording,
    recordingSeconds,
    isProcessingTurn,
    processingPhaseLabel,
    cancelActiveTurnRequest,
    isOffline,
    cooldownSeconds,
    errorBanner,
    dismissErrorBanner,
    unsentTurn,
    activeDocuments,
    liveAnnouncement,
    setCaseDrawerOpen,
    startMicrophoneCapture,
    finishMicrophoneCapture,
    cancelMicrophoneCapture,
    stopPlaybackImmediately,
    replayCurrentAudio,
    submitTypedTurn,
    submitSimulatedClip,
    resendHeldTurn,
    discardHeldTurn,
    performControlAction,
    returnToParentServiceTask,
    consentCrossTaskReuse,
    keepSessionWorking,
    openSourcePassage,
    openDocumentReviewSheet,
    openPortalHandoff,
    refreshCanonicalSession,
  } = useNaviSession();

  const [typedValue, setTypedValue] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [expandedWhyIds, setExpandedWhyIds] = useState<Record<string, boolean>>({});
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const latestGuideRef = useRef<HTMLElement | null>(null);
  const lastCompositionEndAtRef = useRef<number | null>(null);
  const userScrolledUpRef = useRef<boolean>(false);
  const prevMsgCountRef = useRef<number>(0);

  const composerId = useId();
  const isHi = locale === 'hi';

  // Track whether user scrolled up to read an earlier answer so new messages never steal scroll position (Section 6 line 145)
  useEffect(() => {
    const onScroll = () => {
      const distFromBottom =
        document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
      userScrolledUpRef.current = distFromBottom > 160;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const count = chatMessages.length;
    if (count > prevMsgCountRef.current && !userScrolledUpRef.current) {
      threadEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
      // On short screens the guide can be taller than the area between header and composer.
      if (latestGuideRef.current) {
        const top = latestGuideRef.current.getBoundingClientRect().top;
        const inset = (document.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 12;
        if (top < inset) window.scrollBy({ top: top - inset, behavior: 'instant' });
      }
    }
    prevMsgCountRef.current = count;
  }, [chatMessages.length]);

  // Fail-closed competition unavailable screen (R23)
  if (initialized && serviceUnavailableError) {
    return (
      <main id="main-content" className="chat-shell surface-paper">
        <div className="chat-column">
          <div className="empty-stage">
            <div className="overline">{serviceUnavailableError.code}</div>
            <h1 className="empty-title" lang={isHi ? 'hi' : 'en'}>
              {isHi
                ? 'निर्धारित सेवा नियम पैक अभी उपलब्ध नहीं है।'
                : 'The assigned service pack is currently unavailable.'}
            </h1>
            <p className="thread-prose" style={{ color: 'var(--ink-muted)' }}>
              {serviceUnavailableError.message}
            </p>
            <div style={{ marginTop: '1.25rem' }}>
              <button
                type="button"
                className="btn-signal"
                onClick={() => void refreshCanonicalSession()}
              >
                {isHi ? 'पुनः प्रयास करें' : 'Retry'}
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const hasCompetitionFallbackTurn =
    deploymentPolicy === 'competition' &&
    chatMessages.length === 0 &&
    Boolean(projection && (projection.revision > 0 || projection.hasFacts));

  const isEmptyState = chatMessages.length === 0 && !hasCompetitionFallbackTurn;
  const pending = projection?.pendingConfirmation ?? null;
  const hasChecklist = Boolean(projection && projection.checklist.length > 0);
  const secondsLeft = Math.max(0, maxAudioSecondsPerTurn - recordingSeconds);

  // At most ONE understated optional example in empty state (populated only on click, editable before sending — Section 6 line 144)
  const singleExampleText =
    deploymentPolicy === 'competition'
      ? isHi
        ? 'बर्थ सर्टिफिकेट नहीं है, पर दसवीं का सर्टिफिकेट है।'
        : 'Birth certificate nahi hai, par dasvi ka certificate hai.'
      : isHi
        ? 'मेरे दो कागज़ों में नाम अलग-अलग है।'
        : 'My name is different on two papers.';

  const handlePrefillExample = () => {
    setTypedValue(singleExampleText);
    setEditingMessageId(null);
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 10);
  };

  const handleStartEditSpeech = (msgId: string, currentText: string) => {
    const clean = currentText.replace(/\s*\((?:Edited|संशोधित)\)\s*$/u, '');
    setTypedValue(clean);
    setEditingMessageId(msgId);
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 10);
  };

  const handleComposerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = typedValue.trim();
    if (!trimmed || isProcessingTurn || cooldownSeconds > 0) return;

    const editTarget = editingMessageId ?? undefined;
    userScrolledUpRef.current = false;
    const ok = await submitTypedTurn(trimmed, editTarget);
    if (ok) {
      setTypedValue((draft) => draft === typedValue ? '' : draft);
      setEditingMessageId(null);
    }
    // Note: If submitTypedTurn returns false (temporary error/offline), typedValue remains intact in the composer!
  };

  // Modern Web Guidance IME-safe Enter-to-submit (handles Chromium/Firefox isComposing + Safari keyCode 229 & 50ms compositionend window)
  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
        return;
      }
      if (
        lastCompositionEndAtRef.current !== null &&
        Math.abs(e.nativeEvent.timeStamp - lastCompositionEndAtRef.current) < 50
      ) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  };

  const toggleWhy = (msgId: string) => {
    setExpandedWhyIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`chat-shell surface-paper ${isEmptyState ? 'chat-shell-empty' : 'chat-shell-active'}`}
    >
      {/* Brief polite screen-reader announcement region */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <div className="chat-column">
        {/* 1-minute idle expiry warning */}
        {idleWarningVisible && (
          <div className="thread-notice-bar" role="alert">
            <div>
              <strong>
                {isHi
                  ? 'आपका निजी सत्र एक मिनट में समाप्त होगा।'
                  : 'Your private session ends in under a minute.'}
              </strong>
              {idleRemainingSeconds !== null && (
                <span className="thread-notice-sub"> ({idleRemainingSeconds}s)</span>
              )}
            </div>
            <button
              type="button"
              className="thread-action-btn"
              onClick={() => void keepSessionWorking()}
            >
              {isHi ? 'जारी रखें' : 'Keep working'}
            </button>
          </div>
        )}

        {/* Active goal pill when a paperwork checklist is open or paused */}
        {!isEmptyState && activeGoal && (
          <div className="active-topic-strip">
            <span className="active-topic-label">
              {isHi ? `सक्रिय विषय: ${activeGoal.labelHi}` : `Active topic: ${activeGoal.labelEn}`}
            </span>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {hasChecklist && (
                <button
                  type="button"
                  className="thread-chip-btn"
                  onClick={() => setCaseDrawerOpen(true)}
                >
                  {isHi ? 'चेकलिस्ट देखें' : 'View checklist'}
                </button>
              )}
              {multiTaskSummary?.parentTaskId && (
                <button
                  type="button"
                  className="thread-chip-btn"
                  onClick={() => void returnToParentServiceTask()}
                >
                  {isHi ? 'मुख्य आवेदन पर लौटें' : 'Return to parent task'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Cross-application document reuse consent bar when pending */}
        {multiTaskSummary && multiTaskSummary.pendingCrossTaskConsentItems.length > 0 && (
          <div className="thread-notice-bar" role="region" aria-label="Cross-task document reuse">
            <span>
              {isHi
                ? 'क्या पहले बताए गए दस्तावेज़ों को इस दूसरे आवेदन में भी उपयोग करें?'
                : 'Reuse your confirmed document facts from your previous task here?'}
            </span>
            <button
              type="button"
              className="thread-action-btn thread-action-primary"
              onClick={() =>
                void consentCrossTaskReuse(multiTaskSummary.pendingCrossTaskConsentItems)
              }
            >
              {isHi ? 'हाँ, उपयोग करें' : 'Allow reuse'}
            </button>
          </div>
        )}

        {/* EMPTY STATE */}
        {isEmptyState ? (
          <section className="empty-stage" aria-label={isHi ? 'स्वागत' : 'Welcome'}>
            <h1 className="empty-title" lang={isHi ? 'hi' : 'en'}>
              {deploymentPolicy === 'competition' && projection
                ? isHi
                  ? projection.serviceTitleHi
                  : projection.serviceTitleEn
                : isHi
                  ? 'मैं आपकी क्या मदद करूँ?'
                  : 'What can I help you with?'}
            </h1>
            {deploymentPolicy === 'competition' && projection && (
              <p className="empty-subtitle" lang={isHi ? 'hi' : 'en'}>
                {isHi ? projection.headlineHi : projection.headlineEn}
              </p>
            )}
          </section>
        ) : (
          /* CHRONOLOGICAL SINGLE CONVERSATION THREAD */
          <section
            className="thread-stream"
            aria-label={isHi ? 'बातचीत' : 'Conversation'}
          >
            {hasCompetitionFallbackTurn && projection && (
              <article className="turn-assistant">
                <div className="thread-prose">
                  <p className="assistant-lead">
                    {isHi ? projection.headlineHi : projection.headlineEn}
                  </p>
                  <p>{isHi ? projection.subtextHi : projection.subtextEn}</p>
                </div>
                <div className="turn-actions-row">
                  <button
                    type="button"
                    className="thread-action-btn"
                    onClick={() =>
                      playbackState === 'playing'
                        ? stopPlaybackImmediately()
                        : void replayCurrentAudio()
                    }
                  >
                    <SpeakerIcon />
                    <span>
                      {playbackState === 'playing'
                        ? isHi
                          ? 'रोकें'
                          : 'Stop'
                        : isHi
                          ? 'सुनें'
                          : 'Listen'}
                    </span>
                  </button>
                  {hasChecklist && (
                    <button
                      type="button"
                      className="thread-action-btn"
                      onClick={() => setCaseDrawerOpen(true)}
                    >
                      {isHi ? 'चेकलिस्ट देखें' : 'View checklist'}
                    </button>
                  )}
                </div>
              </article>
            )}

            {chatMessages.map((msg, index) => {
              const isLatest = index === chatMessages.length - 1;

              if (msg.role === 'user') {
                return (
                  <article key={msg.id} className="turn-user">
                    <div className="user-bubble">
                      <p className="user-bubble-text">{isHi ? msg.textHi : msg.textEn}</p>
                    </div>
                    <div className="user-meta-row">
                      {msg.piiProtected && (
                        <span className="pii-protected-note">
                          {isHi
                            ? 'निजी पहचान विवरण सुरक्षित रूप से छिपाया गया'
                            : 'Personal details hidden for privacy'}
                        </span>
                      )}
                      {msg.inputMethod === 'voice' && (
                        <button
                          type="button"
                          className="inline-link-btn"
                          onClick={() =>
                            handleStartEditSpeech(msg.id, isHi ? msg.textHi : msg.textEn)
                          }
                        >
                          {isHi ? 'मेरे शब्द सुधारें' : 'Edit what I said'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              }

              const msgRespId = msg.responseId ?? (isLatest ? projection?.responseId : undefined);
              const isPlayingThis =
                playbackState === 'playing' && Boolean(msgRespId && playingResponseId === msgRespId);
              const isLoadingThis =
                playbackState === 'loading' && Boolean(msgRespId && playingResponseId === msgRespId);
              const showTapToHearOnThis = isLatest && hasTapToHearPending;
              const hasExtraDetailsToHear = Boolean(
                (isHi ? msg.detailSpeechHi : msg.detailSpeechEn) ||
                  (isLatest && speechPlan?.hasHearDetailsOption),
              );
              const showChecklistBtn = msg.hasChecklist ?? (isLatest && hasChecklist);
              const whyOpen = Boolean(expandedWhyIds[msg.id]);
              const displayText = isHi ? msg.textHi : msg.textEn;

              return (
                <article key={msg.id} className="turn-assistant"
                  ref={isLatest && (msg.helpControl || (activeGuide && !activeGuide.closed)) ? latestGuideRef : undefined}>
                  {isLatest && projection?.correctionBanner && (
                    <div className="correction-callout" role="status">
                      <strong>
                        {isHi
                          ? projection.correctionBanner.badgeHi
                          : projection.correctionBanner.badgeEn}
                      </strong>
                      <span>
                        {' — '}
                        {isHi
                          ? projection.correctionBanner.textHi
                          : projection.correctionBanner.textEn}
                      </span>
                    </div>
                  )}

                  <div className="thread-prose">
                    {displayText.split('\n\n').map((para, pIdx) => (
                      <p key={pIdx} className="assistant-para">
                        {para}
                      </p>
                    ))}
                  </div>

                  {isLatest &&
                    msg.helpControl &&
                    msg.helpControl !== 'pan' &&
                    msg.helpControl !== 'aadhaar' &&
                    deploymentPolicy === 'general' &&
                    capabilities.allowPortalGuidance && (
                      <FilingGuide
                        control={msg.helpControl}
                        hi={isHi}
                        busy={isProcessingTurn}
                        reply={(text) => void submitTypedTurn(text)}
                      />
                    )}

                  {/* Inline official citations directly beside claims (Section 6 line 147) */}
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="inline-citations-row" aria-label={isHi ? 'आधिकारिक स्रोत' : 'Sources'}>
                      {msg.citations.map((cit) =>
                        cit.url && msg.decisionKind === 'paperwork_research' ? (
                          <a
                            key={`${cit.id}_${cit.section}`}
                            href={cit.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="citation-pill"
                          >
                            <span>
                              {cit.issuer} · {cit.section} ({cit.checkedDate})
                            </span>
                            <ExternalLinkIcon />
                          </a>
                        ) : (
                          <button
                            key={cit.id}
                            type="button"
                            className="citation-pill"
                            onClick={() => void openSourcePassage(cit.id)}
                          >
                            <span>
                              {cit.label} ({cit.checkedDate})
                            </span>
                          </button>
                        ),
                      )}
                    </div>
                  )}

                  {/* Pending decision confirmation controls when active on latest turn */}
                  {isLatest && pending && (
                    <div className="pending-confirm-card" role="region" aria-label="Confirm detail">
                      <p className="pending-confirm-q">
                        {isHi ? pending.questionHi : pending.questionEn}
                      </p>
                      <div className="pending-confirm-actions">
                        <button
                          type="button"
                          className="thread-action-btn thread-action-primary"
                          disabled={isProcessingTurn}
                          onClick={() =>
                            void performControlAction({
                              action: 'confirm',
                              pendingId: pending.id,
                            })
                          }
                        >
                          {isHi ? 'हाँ, सही है' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          className="thread-action-btn"
                          disabled={isProcessingTurn}
                          onClick={() =>
                            void performControlAction({
                              action: 'deny',
                              pendingId: pending.id,
                            })
                          }
                        >
                          {isHi ? 'नहीं, बदलें' : 'No, change it'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Contextual reply actions — compact, relevant only (Section 4 & Section 6 line 147) */}
                  <div className="turn-actions-row">
                    {showTapToHearOnThis && (
                      <button
                        type="button"
                        className="thread-action-btn thread-action-primary"
                        onClick={() => void confirmTapToHearPlayback()}
                      >
                        <SpeakerIcon />
                        <span>{isHi ? 'सुनने के लिए टैप करें' : 'Tap to hear'}</span>
                      </button>
                    )}

                    {msgRespId && isLatest && (
                      <button
                        type="button"
                        className="thread-action-btn"
                        disabled={isLoadingThis}
                        onClick={() =>
                          isPlayingThis
                            ? stopPlaybackImmediately()
                            : void replayCurrentAudio({
                                responseId: msgRespId,
                                revision: msg.revision,
                              })
                        }
                      >
                        {isPlayingThis ? <StopIcon /> : <SpeakerIcon />}
                        <span>
                          {isLoadingThis
                            ? isHi
                              ? 'ऑडियो लोड हो रहा है…'
                              : 'Loading audio…'
                            : isPlayingThis
                              ? isHi
                                ? 'रोकें'
                                : 'Stop'
                              : isHi
                                ? 'सुनें'
                                : 'Listen'}
                        </span>
                      </button>
                    )}

                    {isLatest && hasExtraDetailsToHear && msgRespId && !isPlayingThis && (
                      <button
                        type="button"
                        className="thread-action-btn"
                        onClick={() =>
                          void replayCurrentAudio({
                            responseId: msgRespId,
                            revision: msg.revision,
                            fullDetail: true,
                          })
                        }
                      >
                        <span>{isHi ? 'विस्तार से सुनें' : 'Hear details'}</span>
                      </button>
                    )}

                    {isLatest &&
                      playbackState === 'error' &&
                      canUseOnDeviceSpeechFallback && (
                        <button
                          type="button"
                          className="thread-action-btn"
                          onClick={() => speakWithOnDeviceFallback(displayText)}
                        >
                          <span>
                            {isHi ? 'डिवाइस आवाज़ से सुनें (ऑफ़लाइन)' : 'Read with on-device voice'}
                          </span>
                        </button>
                      )}

                    {showChecklistBtn && (
                      <button
                        type="button"
                        className="thread-action-btn"
                        onClick={() => setCaseDrawerOpen(true)}
                      >
                        <span>{isHi ? 'चेकलिस्ट देखें' : 'View checklist'}</span>
                      </button>
                    )}

                    {capabilities.allowLocalDocumentReview &&
                      (msg.decisionKind === 'case_update' ||
                        msg.decisionKind === 'paperwork_research' ||
                        activeDocuments.length > 0) &&
                      isLatest && (
                        <button
                          type="button"
                          className="thread-action-btn"
                          onClick={() => void openDocumentReviewSheet()}
                        >
                          <DocumentIcon />
                          <span>
                            {activeDocuments.length > 0
                              ? isHi
                                ? `फ़ाइलें जांचें (${activeDocuments.length})`
                                : `Review files (${activeDocuments.length})`
                              : isHi
                                ? 'फ़ाइल जांचें'
                                : 'Review files'}
                          </span>
                        </button>
                      )}

                    {msg.officialPortalUrl && (
                      <a
                        href={msg.officialPortalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="thread-action-btn"
                      >
                        <span>{isHi ? 'आधिकारिक साइट खोलें' : 'Open official site'}</span>
                        <ExternalLinkIcon />
                      </a>
                    )}

                    {(isHi ? msg.canResumeGoalLabelHi : msg.canResumeGoalLabelEn) && (
                      <button
                        type="button"
                        className="thread-action-btn"
                        onClick={() => void submitTypedTurn('Continue my previous case')}
                      >
                        <span>
                          {isHi ? msg.canResumeGoalLabelHi : msg.canResumeGoalLabelEn}
                        </span>
                      </button>
                    )}

                    {(isHi ? msg.whySummaryHi : msg.whySummaryEn) && (
                      <button
                        type="button"
                        className="inline-link-btn"
                        aria-expanded={whyOpen}
                        onClick={() => toggleWhy(msg.id)}
                      >
                        {isHi ? 'यह उत्तर क्यों?' : 'Why this answer'}
                      </button>
                    )}
                  </div>

                  {whyOpen && (isHi ? msg.whySummaryHi : msg.whySummaryEn) && (
                    <div className="why-disclosure-box">
                      <p>{isHi ? msg.whySummaryHi : msg.whySummaryEn}</p>
                    </div>
                  )}
                </article>
              );
            })}

            {/* Truthful reviewable Private Preparation Draft artifact (withdrawn immediately on target change) */}
            {activeDraft && activeDraft.status === 'active' && deploymentPolicy !== 'competition' && (
              <details className="prep-draft-card" data-testid="private-preparation-draft">
                <summary className="prep-draft-summary">
                  <span>
                    {isHi ? activeDraft.serviceTitleHi : activeDraft.serviceTitleEn}
                  </span>
                  <span className="prep-draft-badge">
                    {isHi ? 'केवल निजी तैयारी · कुछ नहीं भेजा गया' : 'Private preparation · Nothing sent'}
                  </span>
                </summary>
                <div className="prep-draft-body">
                  <div>
                    <strong>{isHi ? 'पुष्ट विवरण:' : 'Confirmed so far:'}</strong>
                    <ul>
                      {(isHi ? activeDraft.confirmedFactsHi : activeDraft.confirmedFactsEn).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  {(isHi ? activeDraft.documentsAvailableHi : activeDraft.documentsAvailableEn).length > 0 && (
                    <div>
                      <strong>{isHi ? 'बताए गए कागज़:' : 'Documents reported:'}</strong>
                      <ul>
                        {(isHi ? activeDraft.documentsAvailableHi : activeDraft.documentsAvailableEn).map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div>
                    <strong>{isHi ? 'अभी जाँचने/तैयार रखने योग्य दस्तावेज़:' : 'Still needed or to verify:'}</strong>
                    <ul>
                      {(isHi
                        ? activeDraft.documentsMissingOrToVerifyHi
                        : activeDraft.documentsMissingOrToVerifyEn
                      ).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <strong>{isHi ? 'आधिकारिक साइट पर आप स्वयं भरेंगे (निजी रखें):' : 'Private fields you enter only on the official site:'}</strong>
                    <ul>
                      {(isHi
                        ? activeDraft.userEnteredPrivateFieldsHi
                        : activeDraft.userEnteredPrivateFieldsEn
                      ).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <p className="prep-draft-dest">
                    <strong>{isHi ? 'आधिकारिक गंतव्य:' : 'Official destination:'}</strong>{' '}
                    {activeDraft.officialDestinationUrl ? (
                      <a
                        href={activeDraft.officialDestinationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {isHi
                          ? activeDraft.officialDestinationLabelHi
                          : activeDraft.officialDestinationLabelEn}
                      </a>
                    ) : isHi ? (
                      activeDraft.officialDestinationLabelHi
                    ) : (
                      activeDraft.officialDestinationLabelEn
                    )}
                  </p>
                </div>
              </details>
            )}

            {/* Persistent task-scoped self-paced companion guide (survives follow-up questions, language switches, voice turns & pop-outs) */}
            {activeGuide &&
              deploymentPolicy === 'general' &&
              capabilities.allowPortalGuidance && (
                <FilingGuide
                  key={`${activeGuide.guideKey}_${activeGuide.taskRevision}`}
                  control={activeGuide.guideKey}
                  hi={isHi}
                  busy={isProcessingTurn}
                  reply={(text) => void submitTypedTurn(text)}
                  initialStepIndex={activeGuide.stepIndex}
                  initialClosed={activeGuide.closed}
                  onProgressChange={(stepIdx, isClosed) =>
                    void updateGuideProgress(stepIdx, isClosed)
                  }
                  onSpeakStep={
                    projection
                      ? (stepIdx) =>
                          void replayCurrentAudio({
                            responseId: `resp_guide_${activeGuide.guideKey}_step_${stepIdx + 1}`,
                            revision: projection.revision,
                          })
                      : undefined
                  }
                  isSpeakingStep={
                    playbackState === 'playing' &&
                    Boolean(playingResponseId?.startsWith(`resp_guide_${activeGuide.guideKey}_step_`))
                  }
                  onStopSpeaking={stopPlaybackImmediately}
                />
              )}

            <div ref={threadEndRef} />
          </section>
        )}

        {/* Competition-only simulated clips (never shown in general mode!) */}
        {deploymentPolicy === 'simulation' && capabilities.allowPracticePortalSimulator && (
          <LivePracticeCompanionCard />
        )}

        {deploymentPolicy !== 'general' && simulatedClips.length > 0 && (
          <details className="competition-sim-details">
            <summary>
              {isHi ? 'डेमो ऑडियो क्लिप चुनें' : 'Try a demo speech clip'}
            </summary>
            <div className="competition-sim-list">
              {simulatedClips.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="thread-action-btn"
                  disabled={isProcessingTurn}
                  onClick={() => void submitSimulatedClip(c.id)}
                >
                  {isHi ? c.labelHi : c.labelEn}
                </button>
              ))}
            </div>
          </details>
        )}

        {/* PERSISTENT COMPOSER DOCK */}
        <div className="composer-dock">
          {/* Error or offline held-message recovery banner */}
          {errorBanner && (
            <div className="composer-alert" role="alert">
              <div className="composer-alert-body">
                <strong>{errorBanner.title}</strong>
                <span> {errorBanner.remedy}</span>
              </div>
              <button
                type="button"
                className="btn-ghost composer-alert-close"
                aria-label={isHi ? 'सूचना बंद करें' : 'Dismiss notice'}
                onClick={dismissErrorBanner}
              >
                <CloseIcon />
              </button>
            </div>
          )}

          {unsentTurn && (
            <div className="composer-alert" role="status">
              <div className="composer-alert-body">
                <strong>
                  {isHi ? 'अधूरा संदेश सुरक्षित है:' : 'Unsent message preserved:'}
                </strong>{' '}
                <span>{unsentTurn.text}</span>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="thread-action-btn thread-action-primary"
                  disabled={isOffline}
                  onClick={() => void resendHeldTurn()}
                >
                  {isHi ? 'दोबारा भेजें' : 'Retry send'}
                </button>
                <button
                  type="button"
                  className="thread-action-btn"
                  onClick={discardHeldTurn}
                >
                  {isHi ? 'हटाएँ' : 'Discard'}
                </button>
              </div>
            </div>
          )}

          {/* Real live work status bar with Cancel action */}
          {isProcessingTurn && (
            <div className="composer-status-row" role="status" aria-live="polite">
              <span>
                {processingPhaseLabel ??
                  (isHi ? 'उत्तर तैयार किया जा रहा है…' : 'Preparing your answer…')}
              </span>
              <button
                type="button"
                className="inline-link-btn"
                onClick={cancelActiveTurnRequest}
              >
                {isHi ? 'रद्द करें' : 'Cancel'}
              </button>
            </div>
          )}

          {editingMessageId && (
            <div className="composer-status-row">
              <span>
                {isHi
                  ? 'पहचाने गए शब्दों में सुधार कर रहे हैं'
                  : 'Editing recognized speech transcript'}
              </span>
              <button
                type="button"
                className="inline-link-btn"
                onClick={() => {
                  setEditingMessageId(null);
                  setTypedValue('');
                }}
              >
                {isHi ? 'संपादन रद्द करें' : 'Cancel edit'}
              </button>
            </div>
          )}

          {isRecording ? (
            <div className="recording-bar" role="region" aria-label={isHi ? 'रिकॉर्डिंग चालू' : 'Recording active'}>
              <div className="recording-status-text">
                <span className="recording-dot" aria-hidden="true" />
                <strong>{isHi ? 'सुन रहे हैं' : 'Listening'}</strong>
                <span className="recording-clock">
                  {recordingSeconds}s / {maxAudioSecondsPerTurn}s
                  {secondsLeft <= 7
                    ? isHi
                      ? ` (${secondsLeft}s शेष)`
                      : ` (${secondsLeft}s left)`
                    : ''}
                </span>
              </div>
              <div className="recording-actions">
                <button
                  type="button"
                  className="thread-action-btn"
                  onClick={cancelMicrophoneCapture}
                >
                  {isHi ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="button"
                  className="composer-send-btn"
                  onClick={finishMicrophoneCapture}
                >
                  <StopIcon />
                  <span>{isHi ? 'रोकें और भेजें' : 'Stop & send'}</span>
                </button>
              </div>
            </div>
          ) : (
            <form
              ref={formRef}
              className="composer-form"
              onSubmit={(e) => void handleComposerSubmit(e)}
            >
              <label htmlFor={composerId} className="visually-hidden">
                {isHi ? 'अपना सवाल लिखें' : 'Ask Navi AI a question'}
              </label>
              <textarea
                ref={textareaRef}
                id={composerId}
                rows={1}
                maxLength={1000}
                className="composer-textarea"
                placeholder={
                  isHi
                    ? 'कोई भी सवाल पूछें या दस्तावेज़ के बारे में लिखें…'
                    : 'Ask a question or describe your paperwork…'
                }
                value={typedValue}
                disabled={cooldownSeconds > 0}
                onCompositionEnd={(e) => {
                  lastCompositionEndAtRef.current = e.nativeEvent.timeStamp;
                }}
                onKeyDown={handleTextareaKeyDown}
                onChange={(e) => setTypedValue(e.target.value)}
              />

              <div className="composer-toolbar">
                <div className="composer-tools-left">
                  {capabilities.allowLocalDocumentReview && (
                    <button
                      type="button"
                      className="composer-icon-btn"
                      aria-label={isHi ? 'दस्तावेज़ जोड़ें या जांचें' : 'Attach or review file'}
                      title={isHi ? 'दस्तावेज़ जांचें' : 'Review file'}
                      disabled={isProcessingTurn}
                      onClick={() => void openDocumentReviewSheet()}
                    >
                      <DocumentIcon />
                      <span className="composer-tool-text">
                        {isHi ? 'फ़ाइल' : 'Attach'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="composer-icon-btn"
                    aria-label={isHi ? 'बोलकर पूछें' : 'Speak with microphone'}
                    title={isHi ? 'बोलकर पूछें' : 'Speak'}
                    disabled={isProcessingTurn || cooldownSeconds > 0}
                    onClick={() => void startMicrophoneCapture()}
                  >
                    <MicIcon />
                    <span className="composer-tool-text">
                      {isHi ? 'बोलें' : 'Speak'}
                    </span>
                  </button>
                </div>

                <button
                  type="submit"
                  className="composer-send-btn"
                  disabled={!typedValue.trim() || isProcessingTurn || cooldownSeconds > 0}
                >
                  <span>
                    {cooldownSeconds > 0
                      ? `${cooldownSeconds}s`
                      : editingMessageId
                        ? isHi
                          ? 'अपडेट करें'
                          : 'Update'
                        : isHi
                          ? 'भेजें'
                          : 'Send'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* One optional understated example in empty state only (populated on click, never auto-sent) */}
          {isEmptyState && (
            <div className="empty-example-row">
              <button
                type="button"
                className="understated-example-btn"
                onClick={handlePrefillExample}
              >
                {isHi ? `उदाहरण आज़माएँ: “${singleExampleText}”` : `Example: “${singleExampleText}”`}
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
