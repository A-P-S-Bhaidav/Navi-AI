'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useNaviSession } from './NaviContext';
import { CloseIcon } from './Icons';
import { DocumentReviewSheet } from './DocumentReviewSheet';
import { PortalHandoffSheet } from './PortalHandoffSheet';
import { CaseDrawerSheet } from './CaseDrawerSheet';

function useSyncedModalDialog(open: boolean, onDismiss: () => void) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onDismiss();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onDismiss]);

  return ref;
}

function renderExcerptWithYellowHighlight(excerpt: string, highlightSub?: string | null) {
  if (!highlightSub) return <>“{excerpt}”</>;
  const idx = excerpt.toLowerCase().indexOf(highlightSub.toLowerCase());
  if (idx === -1) return <>“{excerpt}”</>;
  const before = excerpt.slice(0, idx);
  const match = excerpt.slice(idx, idx + highlightSub.length);
  const after = excerpt.slice(idx + highlightSub.length);
  return (
    <>
      “{before}
      <mark>{match}</mark>
      {after}”
    </>
  );
}

export function GlobalDialogs() {
  const {
    locale,
    projection,
    hasActiveSession,
    consentModalOpen,
    privacyModalOpen,
    clearModalOpen,
    audioExportModalOpen,
    activeSourceModal,
    acceptConsentAndStart,
    cancelConsentModal,
    setPrivacyModalOpen,
    setClearModalOpen,
    setAudioExportModalOpen,
    closeSourceModal,
    clearCaseEverywhere,
    performControlAction,
    downloadNeutralAudio,
  } = useNaviSession();

  const isHi = locale === 'hi';
  const [audioConsentChecked, setAudioConsentChecked] = useState(false);

  useEffect(() => {
    if (audioExportModalOpen) {
      setAudioConsentChecked(false);
    }
  }, [audioExportModalOpen]);

  const consentTitleId = useId();
  const privacyTitleId = useId();
  const clearTitleId = useId();
  const sourceTitleId = useId();
  const audioTitleId = useId();
  const lowDataInputId = useId();
  const audioOptInId = useId();

  const consentRef = useSyncedModalDialog(consentModalOpen, cancelConsentModal);
  const privacyRef = useSyncedModalDialog(privacyModalOpen, () => setPrivacyModalOpen(false));
  const clearRef = useSyncedModalDialog(clearModalOpen, () => setClearModalOpen(false));
  const sourceRef = useSyncedModalDialog(Boolean(activeSourceModal), closeSourceModal);
  const audioRef = useSyncedModalDialog(audioExportModalOpen, () =>
    setAudioExportModalOpen(false),
  );

  return (
    <>
      {/* 1. First-use Consent & Audio Processing Disclosure */}
      <dialog ref={consentRef} className="app-dialog" aria-labelledby={consentTitleId}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <h2 id={consentTitleId} style={{ fontSize: '1.375rem', lineHeight: 1.3 }}>
            {isHi ? 'बोलना शुरू करने से पहले गोपनीयता सूचना' : 'Before you speak: privacy & limits'}
          </h2>
          <p style={{ fontSize: '0.95rem', lineHeight: 1.55 }}>
            {isHi
              ? 'नवी एआई (Navi AI) केवल आवेदन की तैयारी सूची और कार्यालय से पूछने वाले सवाल तैयार करने में मदद करता है। यह कोई सरकारी निर्णय या ऑनलाइन आवेदन जमा नहीं करता।'
              : 'Navi AI helps you prepare a document checklist and questions for the designated office. It cannot decide eligibility or submit an application.'}
          </p>
          <ul style={{ paddingInlineStart: '1.25rem', fontSize: '0.9rem', lineHeight: 1.55, display: 'flex', flexDirection: 'column', gap: '0.375rem' }}>
            <li>
              {isHi
                ? 'कृपया आधार नंबर, बैंक खाता संख्या, जन्मतिथि या ओटीपी न बोलें।'
                : 'Do not speak ID numbers, bank account numbers, dates of birth, or OTPs.'}
            </li>
            <li>
              {isHi
                ? 'कच्ची ऑडियो क्लिप और दस्तावेज़ बाइट्स प्रोसेस होते ही तुरंत हटा दिए जाते हैं। अस्थायी सत्र 10 मिनट की निष्क्रियता (अधिकतम 60 मिनट) में समाप्त हो जाता है।'
                : 'Raw audio clips and file bytes are discarded immediately after processing. Your temporary session expires after 10 minutes idle (60 minutes max).'}
            </li>
            <li>
              {isHi
                ? 'आप किसी भी समय "फिर से शुरू करें" चुनकर सत्र की सारी जानकारी तुरंत मिटा सकते हैं।'
                : 'You can stop recording or erase your session at any time using "Start over".'}
            </li>
          </ul>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: '0.5rem' }}>
            <button
              type="button"
              className="btn-outline-ink"
              style={{ width: 'auto' }}
              onClick={cancelConsentModal}
            >
              {isHi ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              className="btn-signal"
              style={{ minInlineSize: '10rem', minBlockSize: '3rem' }}
              autoFocus
              onClick={() => void acceptConsentAndStart()}
            >
              {isHi ? 'सहमति दें और आगे बढ़ें' : 'Agree and continue'}
            </button>
          </div>
        </div>
      </dialog>

      {/* 2. Privacy, Retention Table & C08 Low-Bandwidth Speech Settings */}
      <dialog ref={privacyRef} className="app-dialog" aria-labelledby={privacyTitleId}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
            <h2 id={privacyTitleId} style={{ fontSize: '1.375rem', lineHeight: 1.3 }}>
              {isHi ? 'गोपनीयता और स्पीच सेटिंग्स' : 'Privacy & speech settings'}
            </h2>
            <button
              type="button"
              className="btn-ghost"
              aria-label={isHi ? 'बंद करें' : 'Close privacy dialog'}
              onClick={() => setPrivacyModalOpen(false)}
            >
              <CloseIcon />
            </button>
          </div>

          <p style={{ fontSize: '0.925rem', lineHeight: 1.55 }}>
            {projection?.isSimulatedProvider ?? true
              ? isHi
                ? 'वर्तमान मोड: सार्वजनिक उदाहरण · सिम्युलेटेड स्पीच (कोई बाहरी क्लाउड एपीआई कॉल नहीं)।'
                : 'Current mode: Public example · Simulated speech (no external paid speech vendor calls).'
              : isHi
                ? 'वर्तमान मोड: कॉन्फ़िगर किए गए सर्वर स्पीच और संरचित तथ्य एक्सट्रैक्टर एडाप्टर।'
                : 'Current mode: Configured server speech and constrained fact-extraction adapters.'}
          </p>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <caption className="visually-hidden">
              {isHi ? 'डेटा प्रतिधारण तालिका' : 'Data retention policy'}
            </caption>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--ink-border)' }}>
                <th scope="col" style={{ textAlign: 'start', padding: '0.4rem 0' }}>
                  {isHi ? 'डेटा प्रकार' : 'Item'}
                </th>
                <th scope="col" style={{ textAlign: 'start', padding: '0.4rem 0' }}>
                  {isHi ? 'अवधि' : 'Retention'}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: '1px solid var(--ink-border)' }}>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'कच्ची ऑडियो क्लिप' : 'Raw audio clips'}</td>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'तुरंत नष्ट (0 सेकंड)' : 'Discarded immediately after turn'}</td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--ink-border)' }}>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'सत्र की तैयारी स्थिति' : 'Session checklist state'}</td>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? '10 मिनट निष्क्रिय / 60 मिनट अधिकतम' : '10m idle / 60m max TTL'}</td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--ink-border)' }}>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'ब्राउज़र स्टोरेज' : 'Browser localStorage'}</td>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'कुछ भी सहेजा नहीं जाता' : 'None (volatile memory only)'}</td>
              </tr>
              <tr>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'डाउनलोड की गई PDF/ऑडियो' : 'Downloaded PDF / audio'}</td>
                <td style={{ padding: '0.45rem 0' }}>{isHi ? 'आपके डिवाइस पर रहती है' : 'Stays on your device after clearing'}</td>
              </tr>
            </tbody>
          </table>

          {/* C08 Low-bandwidth mode control */}
          <div style={{ borderTop: '1px solid var(--ink-border)', paddingTop: '0.875rem', display: 'flex', alignItems: 'flex-start', gap: '0.625rem' }}>
            <input
              type="checkbox"
              id={lowDataInputId}
              checked={projection?.lowBandwidthMode ?? false}
              disabled={!hasActiveSession}
              onChange={(e) =>
                void performControlAction({
                  action: 'set_low_bandwidth',
                  enabled: e.target.checked,
                })
              }
              style={{ width: '1.25rem', height: '1.25rem', marginTop: '0.15rem', accentColor: '#101010' }}
            />
            <label htmlFor={lowDataInputId} style={{ fontSize: '0.925rem', lineHeight: 1.45, cursor: 'pointer' }}>
              <strong>{isHi ? 'कम डेटा का उपयोग करें (Low-data speech mode)' : 'Use less data'}</strong>
              <span style={{ display: 'block', fontSize: '0.825rem', color: 'var(--ink-muted)' }}>
                {isHi
                  ? 'कम बिटरेट मोनो ऑडियो और संक्षिप्त बोले गए जवाब। नियम और स्रोत उद्धरण समान रहते हैं।'
                  : 'Compact mono audio and concise spoken replies with full text & citations preserved.'}
              </span>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn-outline-ink"
              style={{ width: 'auto' }}
              autoFocus
              onClick={() => setPrivacyModalOpen(false)}
            >
              {isHi ? 'बंद करें' : 'Done'}
            </button>
          </div>
        </div>
      </dialog>

      {/* 3. Start Over / Clear Case Confirmation Dialog */}
      <dialog ref={clearRef} className="app-dialog" aria-labelledby={clearTitleId}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <h2 id={clearTitleId} style={{ fontSize: '1.375rem', lineHeight: 1.3 }}>
            {isHi ? 'क्या इस केस की सारी जानकारी हटाएँ?' : 'Clear this case?'}
          </h2>
          <p style={{ fontSize: '0.95rem', lineHeight: 1.55 }}>
            {isHi
              ? 'यह माइक्रोफ़ोन, ऑडियो और सर्वर सत्र की सारी जानकारी तुरंत मिटा देगा। पहले से डाउनलोड की गई PDF या ऑडियो फ़ाइल आपके फ़ोन पर ही रहेगी।'
              : 'This stops any active audio, deletes your current server session, and clears all answers in open tabs. Previously downloaded PDF or audio snapshots stay on your device.'}
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-signal"
              style={{ minInlineSize: '8.5rem', minBlockSize: '3rem' }}
              autoFocus
              onClick={() => setClearModalOpen(false)}
            >
              {isHi ? 'केस बनाए रखें' : 'Keep case'}
            </button>
            <button
              type="button"
              className="btn-outline-ink"
              style={{ width: 'auto' }}
              onClick={() => void clearCaseEverywhere()}
            >
              {isHi ? 'जानकारी हटाएँ' : 'Clear case'}
            </button>
          </div>
        </div>
      </dialog>

      {/* 4. C07 Downloadable Audio Instructions Review Sheet */}
      <dialog ref={audioRef} className="app-dialog" aria-labelledby={audioTitleId}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 id={audioTitleId} style={{ fontSize: '1.325rem', lineHeight: 1.3 }}>
              {isHi ? 'अगले कदम का ऑडियो सेव करें' : 'Save spoken reminder'}
            </h2>
            <button
              type="button"
              className="btn-ghost"
              aria-label={isHi ? 'बंद करें' : 'Close'}
              onClick={() => setAudioExportModalOpen(false)}
            >
              <CloseIcon />
            </button>
          </div>

          <div className="overline">
            {isHi
              ? `तटस्थ स्क्रिप्ट · अनुमानित अवधि ~${projection?.c07AudioSummary.estimatedDurationSeconds ?? 18} सेकंड`
              : `Neutral reminder · Estimated ~${projection?.c07AudioSummary.estimatedDurationSeconds ?? 18} seconds`}
          </div>
          <blockquote
            lang={isHi ? 'hi' : 'en'}
            style={{
              padding: '0.875rem 1rem',
              borderInlineStart: '4px solid var(--signal)',
              background: '#FFFFFF',
              fontSize: '0.95rem',
              lineHeight: 1.55,
            }}
          >
            “
            {isHi
              ? projection?.c07AudioSummary.neutralScriptHi
              : projection?.c07AudioSummary.neutralScriptEn}
            ”
          </blockquote>

          <p style={{ fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
            {isHi
              ? 'साझा फ़ोन सूचना: इस ऑडियो में योजना की संवेदनशील श्रेणी, नाम या पहचान संख्या शामिल नहीं है। सेव करने के बाद यह फ़ाइल वेब सत्र मिटाने पर भी आपके फ़ोन में रहेगी।'
              : 'Shared-phone notice: This neutral recording omits scheme category names, personal identifiers, and your own voice. Once downloaded, the file stays on your phone even after you clear this web session.'}
          </p>

          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.625rem' }}>
            <input
              type="checkbox"
              id={audioOptInId}
              checked={audioConsentChecked}
              onChange={(e) => setAudioConsentChecked(e.target.checked)}
              style={{ width: '1.25rem', height: '1.25rem', marginTop: '0.15rem', accentColor: '#101010' }}
            />
            <label htmlFor={audioOptInId} style={{ fontSize: '0.9rem', lineHeight: 1.45, cursor: 'pointer' }}>
              {isHi
                ? 'मैं इस डिवाइस पर यह तैयारी ऑडियो फ़ाइल डाउनलोड करने की सहमति देती हूँ।'
                : 'I want to save this preparation audio reminder to this device.'}
            </label>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-outline-ink"
              style={{ width: 'auto' }}
              onClick={() => setAudioExportModalOpen(false)}
            >
              {isHi ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="button"
              className="btn-signal"
              style={{ minInlineSize: '10rem', minBlockSize: '3rem' }}
              disabled={!audioConsentChecked}
              onClick={() => void downloadNeutralAudio(audioConsentChecked)}
            >
              {isHi ? 'ऑडियो डाउनलोड करें' : 'Save audio (.wav)'}
            </button>
          </div>
        </div>
      </dialog>

      {/* 5. Source Reader Sheet (Right sheet on desktop, bottom sheet on mobile, with C05 two-passage comparison) */}
      <dialog
        ref={sourceRef}
        className="app-dialog source-sheet-dialog"
        aria-labelledby={sourceTitleId}
      >
        {activeSourceModal && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
              <div>
                <div className="overline">
                  {activeSourceModal.citation.packId} · {activeSourceModal.citation.version}
                </div>
                <h2 id={sourceTitleId} style={{ fontSize: '1.35rem', lineHeight: 1.3, marginTop: '0.25rem' }}>
                  {activeSourceModal.conflict
                    ? isHi
                      ? activeSourceModal.conflict.titleHi
                      : activeSourceModal.conflict.titleEn
                    : `${activeSourceModal.citation.passageId} — ${activeSourceModal.citation.documentTitle}`}
                </h2>
              </div>
              <button
                type="button"
                className="btn-ghost"
                autoFocus
                aria-label={isHi ? 'स्रोत बंद करें' : 'Close source reader'}
                onClick={closeSourceModal}
              >
                <CloseIcon />
                <span>{isHi ? 'बंद करें' : 'Close'}</span>
              </button>
            </div>

            {activeSourceModal.conflict && activeSourceModal.conflictPartner ? (
              <>
                <p style={{ fontSize: '0.925rem', lineHeight: 1.55 }}>
                  {isHi
                    ? activeSourceModal.conflict.summaryHi
                    : activeSourceModal.conflict.summaryEn}
                </p>
                <div className="conflict-compare-grid">
                  {[activeSourceModal.citation, activeSourceModal.conflictPartner].map((cit) => {
                    const hl =
                      cit.passageId === activeSourceModal.conflict?.leftPassageId
                        ? activeSourceModal.conflict.leftHighlightSubstring
                        : activeSourceModal.conflict?.rightHighlightSubstring;
                    return (
                      <div key={cit.passageId} className="passage-card">
                        <div className="overline">
                          {cit.passageId} · {cit.locator}
                        </div>
                        <div style={{ fontWeight: 650, fontSize: '0.925rem' }}>
                          {cit.documentTitle}
                        </div>
                        <blockquote className="passage-excerpt" lang="en">
                          {renderExcerptWithYellowHighlight(cit.excerpt, hl)}
                        </blockquote>
                        <p style={{ fontSize: '0.85rem', color: 'var(--ink-muted)' }}>
                          {cit.explanation}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <div
                  style={{
                    background: 'var(--signal)',
                    color: 'var(--ink)',
                    padding: '1rem',
                    borderRadius: '0.5rem',
                  }}
                >
                  <div className="overline">
                    {isHi ? 'कार्यालय से पूछने का सटीक सवाल' : 'Question to resolve with the office'}
                  </div>
                  <p style={{ fontWeight: 650, fontSize: '1.05rem', marginTop: '0.35rem' }} lang="hi">
                    “{activeSourceModal.conflict.officeQuestionHi}”
                  </p>
                  {!isHi && (
                    <p style={{ fontSize: '0.875rem', marginTop: '0.25rem' }}>
                      {activeSourceModal.conflict.officeQuestionEn}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ fontSize: '0.875rem', color: 'var(--ink-muted)' }}>
                  <div>
                    <strong>{isHi ? 'जारीकर्ता:' : 'Issuer:'}</strong>{' '}
                    {activeSourceModal.citation.issuer}
                  </div>
                  <div>
                    <strong>{isHi ? 'स्थान:' : 'Section / Page:'}</strong>{' '}
                    {activeSourceModal.citation.locator}
                  </div>
                </div>

                <div>
                  <div className="overline" style={{ marginBottom: '0.35rem' }}>
                    {isHi ? 'मूल उद्धरण (Original Excerpt)' : 'Verbatim source excerpt'}
                  </div>
                  <blockquote className="passage-excerpt" lang="en">
                    “{activeSourceModal.citation.excerpt}”
                  </blockquote>
                </div>

                <div>
                  <div className="overline" style={{ marginBottom: '0.35rem' }}>
                    {isHi ? 'सरल व्याख्या' : 'Plain-language explanation'}
                  </div>
                  <p style={{ fontSize: '0.95rem', lineHeight: 1.55 }}>
                    {activeSourceModal.citation.explanation}
                  </p>
                </div>

                <div>
                  <div className="overline" style={{ marginBottom: '0.35rem' }}>
                    {isHi ? 'यह यहाँ क्यों लागू होता है' : 'Why it applies'}
                  </div>
                  <p style={{ fontSize: '0.925rem', lineHeight: 1.55, color: 'var(--ink-muted)' }}>
                    {activeSourceModal.citation.whyItApplies}
                  </p>
                </div>

                {activeSourceModal.citation.safeUrl && (
                  <div>
                    <a
                      href={activeSourceModal.citation.safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        color: 'var(--ink)',
                        fontWeight: 600,
                        fontSize: '0.875rem',
                        textUnderlineOffset: '4px',
                      }}
                    >
                      {isHi
                        ? 'सार्वजनिक संदर्भ दस्तावेज़ खोलें (नया टैब)'
                        : 'Open public reference document (new tab)'}
                    </a>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </dialog>
      <CaseDrawerSheet />
      <DocumentReviewSheet />
      <PortalHandoffSheet />
    </>
  );
}
