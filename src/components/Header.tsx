'use client';

import React, { useId, useRef } from 'react';
import Link from 'next/link';
import { useNaviSession, type VoiceReplyPreference } from './NaviContext';

export function Header() {
  const {
    initialized,
    locale,
    hasActiveSession,
    projection,
    chatMessages,
    deploymentPolicy,
    capabilities,
    voicePreference,
    setVoicePreference,
    switchLanguage,
    setPrivacyModalOpen,
    setClearModalOpen,
    setCaseDrawerOpen,
    openDocumentReviewSheet,
    openPortalHandoff,
  } = useNaviSession();

  const moreDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const voiceSelectId = useId();
  const isHi = locale === 'hi';

  // Neutral pending state before /api/v1/session resolves; zero guessed "Simulated speech" clutter in general mode (Section 2 & 6)
  const modePillText = !initialized
    ? null
    : deploymentPolicy === 'competition'
      ? isHi
        ? 'EY प्रतियोगिता'
        : 'EY Competition'
      : deploymentPolicy === 'simulation'
        ? isHi
          ? 'अभ्यास सैंडबॉक्स'
          : 'Practice sandbox'
        : null;

  const hasChecklistAvailable =
    hasActiveSession && Boolean(projection && projection.checklist.length > 0);
  const hasConversationToClear =
    hasActiveSession || chatMessages.length > 0 || Boolean(projection?.hasFacts);

  const closeMoreMenu = () => {
    if (moreDetailsRef.current) {
      moreDetailsRef.current.open = false;
    }
  };

  return (
    <>
      <a href="#main-content" className="skip-link visually-hidden">
        {isHi ? 'मुख्य सामग्री पर जाएँ' : 'Skip to main content'}
      </a>
      <header className="site-header">
        <div className="brand-group">
          <span aria-hidden="true" className="voice-mark">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <Link href="/" className="brand-wordmark">
            Navi AI
          </Link>
          {modePillText && <span className="mode-pill">{modePillText}</span>}
        </div>

        <nav
          aria-label={isHi ? 'मुख्य नियंत्रण' : 'Session controls'}
          className="header-actions"
        >
          <button
            type="button"
            className="header-btn lang-btn"
            aria-label={
              isHi
                ? 'भाषा बदलें: अभी हिन्दी सक्रिय है, English चुनें'
                : 'Switch language: English active, switch to Hindi'
            }
            onClick={() => void switchLanguage(isHi ? 'en' : 'hi')}
          >
            <span lang="hi" className={isHi ? 'lang-active' : undefined}>
              हिं
            </span>
            <span className="lang-sep" aria-hidden="true">
              /
            </span>
            <span lang="en" className={!isHi ? 'lang-active' : undefined}>
              EN
            </span>
          </button>

          <div className="voice-pref-control">
            <label htmlFor={voiceSelectId} className="voice-pref-label">
              {isHi ? 'आवाज़ उत्तर' : 'Voice replies'}
            </label>
            <span className={`voice-pref-box ${voicePreference === 'on' ? 'voice-pref-select-on' : ''}`}>
              <span className="voice-pref-content" aria-hidden="true">
                <span>{voicePreference === 'auto' ? (isHi ? 'ऑटो' : 'Auto')
                  : voicePreference === 'on' ? (isHi ? 'चालू' : 'On') : (isHi ? 'बंद' : 'Off')}</span>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" focusable="false">
                  <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5"
                    strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <select
                id={voiceSelectId}
                aria-label={isHi ? 'आवाज़ उत्तर' : 'Voice replies'}
                className="voice-pref-select"
                value={voicePreference}
                onChange={(e) => setVoicePreference(e.target.value as VoiceReplyPreference)}
              >
                <option value="auto">{isHi ? 'ऑटो' : 'Auto'}</option>
                <option value="on">{isHi ? 'चालू' : 'On'}</option>
                <option value="off">{isHi ? 'बंद' : 'Off'}</option>
              </select>
            </span>
          </div>

          <details ref={moreDetailsRef} className="overflow-menu-details">
            <summary
              className="header-btn"
              aria-label={isHi ? 'अधिक विकल्प' : 'More options'}
            >
              {isHi ? 'अधिक' : 'More'}
            </summary>
            <div className="mobile-more-menu" role="menu">
              {hasChecklistAvailable && (
                <button
                  type="button"
                  role="menuitem"
                  className="mobile-more-item"
                  onClick={() => {
                    closeMoreMenu();
                    setCaseDrawerOpen(true);
                  }}
                >
                  {isHi ? 'चेकलिस्ट देखें' : 'View checklist'}
                </button>
              )}

              {capabilities.allowLocalDocumentReview && (
                <button
                  type="button"
                  role="menuitem"
                  className="mobile-more-item"
                  onClick={() => {
                    closeMoreMenu();
                    void openDocumentReviewSheet();
                  }}
                >
                  {isHi ? 'दस्तावेज़ जांचें' : 'Review files'}
                </button>
              )}

              {hasActiveSession &&
                capabilities.allowPortalGuidance &&
                projection &&
                projection.packId !== 'general-assistant' && (
                  <button
                    type="button"
                    role="menuitem"
                    className="mobile-more-item"
                    onClick={() => {
                      closeMoreMenu();
                      void openPortalHandoff();
                    }}
                  >
                    {isHi ? 'आधिकारिक पोर्टल गाइड' : 'Official portal guide'}
                  </button>
                )}

              <button
                type="button"
                role="menuitem"
                className="mobile-more-item"
                onClick={() => {
                  closeMoreMenu();
                  setPrivacyModalOpen(true);
                }}
              >
                {isHi ? 'गोपनीयता और कम डेटा' : 'Privacy & low-data'}
              </button>

              {hasConversationToClear && (
                <button
                  type="button"
                  role="menuitem"
                  className="mobile-more-item"
                  onClick={() => {
                    closeMoreMenu();
                    setClearModalOpen(true);
                  }}
                >
                  {isHi ? 'बातचीत मिटाएँ' : 'Clear conversation'}
                </button>
              )}
            </div>
          </details>
        </nav>
      </header>
    </>
  );
}
