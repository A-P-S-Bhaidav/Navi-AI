'use client';

import React, { useRef } from 'react';
import Link from 'next/link';
import { useNaviSession } from './NaviContext';

export function Header() {
  const {
    locale,
    hasActiveSession,
    projection,
    deploymentPolicy,
    capabilities,
    isSimulatedProvider,
    isDemoPack,
    switchLanguage,
    setPrivacyModalOpen,
    setClearModalOpen,
    openDocumentReviewSheet,
    openPortalHandoff,
  } = useNaviSession();

  const moreDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const isHi = locale === 'hi';
  const showSimIndicator = isDemoPack || isSimulatedProvider || deploymentPolicy === 'simulation';

  const demoTagText =
    deploymentPolicy === 'simulation'
      ? isHi
        ? 'अभ्यास सिमुलेशन · सिम्युलेटेड स्पीच'
        : 'Practice simulation · Simulated speech'
      : showSimIndicator
        ? isSimulatedProvider
          ? isHi
            ? 'सार्वजनिक उदाहरण · सिम्युलेटेड स्पीच'
            : 'Public example · Simulated speech'
          : isHi
            ? 'सार्वजनिक उदाहरण'
            : 'Public example'
        : null;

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
          {demoTagText && <span className="demo-tag">{demoTagText}</span>}
        </div>

        <nav
          aria-label={isHi ? 'मुख्य नियंत्रण' : 'Session controls'}
          className="header-actions"
        >
          {hasActiveSession && projection?.hasFacts && (
            <Link href="/case" className="header-btn desktop-only-action" style={{ textDecoration: 'none' }}>
              {isHi ? 'केस फ़ाइल' : 'Case file'}
            </Link>
          )}

          <button
            type="button"
            className="header-btn"
            aria-label={
              isHi
                ? 'भाषा बदलें: अभी हिन्दी सक्रिय है, English चुनें'
                : 'Switch language: English active, switch to Hindi'
            }
            onClick={() => void switchLanguage(isHi ? 'en' : 'hi')}
          >
            <span lang="hi" className={isHi ? 'lang-active' : undefined}>
              हिन्दी
            </span>
            <span className="lang-sep" aria-hidden="true">
              /
            </span>
            <span lang="en" className={!isHi ? 'lang-active' : undefined}>
              English
            </span>
          </button>

          <button
            type="button"
            className="header-btn desktop-only-action"
            onClick={() => setPrivacyModalOpen(true)}
          >
            {isHi ? 'गोपनीयता' : 'Privacy'}
          </button>

          <button
            type="button"
            className="header-btn desktop-only-action"
            onClick={() => setClearModalOpen(true)}
          >
            {isHi ? 'फिर से शुरू करें' : 'Start over'}
          </button>

          <details ref={moreDetailsRef} className="mobile-more-details">
            <summary className="header-btn">
              {isHi ? 'अधिक' : 'More'}
            </summary>
            <div className="mobile-more-menu">
              {hasActiveSession && projection?.hasFacts && (
                <Link
                  href="/case"
                  className="mobile-more-item"
                  style={{ textDecoration: 'none', display: 'flex', alignItems: 'center' }}
                  onClick={closeMoreMenu}
                >
                  {isHi ? 'केस फ़ाइल खोलें' : 'View case file'}
                </Link>
              )}

              {capabilities.allowLocalDocumentReview && (
                <button
                  type="button"
                  className="mobile-more-item"
                  onClick={() => {
                    closeMoreMenu();
                    void openDocumentReviewSheet();
                  }}
                >
                  {isHi ? 'दस्तावेज़ जोड़ें / जांचें' : 'Add or review document'}
                </button>
              )}

              {hasActiveSession && capabilities.allowPortalGuidance && (
                <button
                  type="button"
                  className="mobile-more-item"
                  onClick={() => {
                    closeMoreMenu();
                    void openPortalHandoff();
                  }}
                >
                  {isHi ? 'आधिकारिक वेबसाइट गाइड' : 'Official website guide'}
                </button>
              )}

              <button
                type="button"
                className="mobile-more-item"
                onClick={() => {
                  closeMoreMenu();
                  setPrivacyModalOpen(true);
                }}
              >
                {isHi ? 'गोपनीयता और कम डेटा' : 'Privacy & data settings'}
              </button>

              <button
                type="button"
                className="mobile-more-item"
                onClick={() => {
                  closeMoreMenu();
                  setClearModalOpen(true);
                }}
              >
                {isHi ? 'फिर से शुरू करें' : 'Start over'}
              </button>
            </div>
          </details>
        </nav>
      </header>
    </>
  );
}
