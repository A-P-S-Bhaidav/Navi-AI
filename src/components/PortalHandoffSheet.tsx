'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useNaviSession } from './NaviContext';
import { CloseIcon, ExternalLinkIcon } from './Icons';

export function PortalHandoffSheet() {
  const {
    locale,
    csrfToken,
    capabilities,
    portalSheetOpen,
    setPortalSheetOpen,
    portalGuidance,
  } = useNaviSession();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const isHi = locale === 'hi';

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pairingNonce, setPairingNonce] = useState<string | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (portalSheetOpen && !dialog.open) {
      setPairingNonce(null);
      setPairingError(null);
      dialog.showModal();
    } else if (!portalSheetOpen && dialog.open) {
      dialog.close();
    }
  }, [portalSheetOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onClose = () => setPortalSheetOpen(false);
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, [setPortalSheetOpen]);

  if (!capabilities.allowPortalGuidance || !portalGuidance) {
    return null;
  }

  const isFictional = portalGuidance.isFictionalSimulator;
  const steps = isHi ? portalGuidance.stepsHi : portalGuidance.stepsEn;

  const handleCopyField = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // clipboard blocked
    }
  };

  const handleCreatePracticePairing = async () => {
    if (!csrfToken) return;
    setPairingError(null);
    try {
      const res = await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'create_pairing',
          tabOrigin: 'http://127.0.0.1:3200',
          selectedFields: {
            membershipVariant: 'adult_new',
            preferredBranch: 'central_river',
          },
        }),
      });
      if (!res.ok) {
        setPairingError(
          isHi
            ? 'अभ्यास पेयरिंग कोड नहीं बन सका।'
            : 'Could not generate practice extension pairing code.',
        );
        return;
      }
      const data = (await res.json()) as { grant?: { nonce: string } };
      setPairingNonce(data.grant?.nonce ?? null);
    } catch {
      setPairingError(
        isHi ? 'सर्वर से संपर्क नहीं हो सका।' : 'Could not reach server for pairing.',
      );
    }
  };

  const handleRevokePracticePairing = async () => {
    if (!csrfToken || !pairingNonce) return;
    await fetch('/api/v1/portal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({
        action: 'revoke_pairing',
        nonce: pairingNonce,
      }),
    }).catch(() => {});
    setPairingNonce(null);
  };

  return (
    <dialog ref={dialogRef} className="app-dialog" aria-labelledby={titleId}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '1rem',
          }}
        >
          <div>
            <div className="overline">
              {isFictional
                ? isHi
                  ? 'अभ्यास उदाहरण · काल्पनिक पोर्टल'
                  : 'Practice simulator · Fictional form'
                : isHi
                  ? 'पोर्टल सीमा और मार्गदर्शन'
                  : 'Official portal boundary'}
            </div>
            <h2 id={titleId} style={{ fontSize: '1.35rem', lineHeight: 1.3, marginTop: '0.2rem' }}>
              {isHi ? portalGuidance.handoffHeadlineHi : portalGuidance.handoffHeadlineEn}
            </h2>
          </div>
          <button
            type="button"
            className="btn-ghost"
            aria-label={isHi ? 'बंद करें' : 'Close portal handoff'}
            onClick={() => setPortalSheetOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>

        {/* UX13 Explicit draft notice */}
        <p style={{ fontSize: '0.9rem', fontWeight: 600 }}>
          {isHi
            ? 'यह मसौदा है। अभी कुछ भी भेजा नहीं गया है।'
            : 'This is a draft. Nothing has been sent.'}
        </p>

        {/* UX07 Structured portal boundary summary */}
        <dl className="facts-dl">
          <div className="fact-row">
            <dt>{isHi ? 'गंतव्य (Destination)' : 'Destination'}</dt>
            <dd>{portalGuidance.verifiedHost || (isHi ? 'संबद्ध विभाग' : 'Competent authority')}</dd>
          </div>
          <div className="fact-row">
            <dt>{isHi ? 'Navi किसमें मदद करेगा' : 'Navi will help with'}</dt>
            <dd style={{ maxWidth: '28ch' }}>
              {isHi ? portalGuidance.naviHelpsWithHi : portalGuidance.naviHelpsWithEn}
            </dd>
          </div>
          <div className="fact-row">
            <dt>{isHi ? 'आप स्वयं पूरा करेंगे' : 'You will complete'}</dt>
            <dd style={{ maxWidth: '28ch' }}>
              {isHi ? portalGuidance.userCompletesHi : portalGuidance.userCompletesEn}
            </dd>
          </div>
        </dl>

        {/* Numbered preparation steps */}
        {steps.length > 0 && (
          <div>
            <div className="overline" style={{ marginBottom: '0.4rem' }}>
              {isHi ? 'समीक्षित चरण' : 'Reviewed steps'}
            </div>
            <ol
              style={{
                paddingInlineStart: '1.25rem',
                fontSize: '0.9rem',
                lineHeight: 1.55,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.35rem',
              }}
            >
              {steps.map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ol>
          </div>
        )}

        {/* Copyable non-sensitive fields */}
        {portalGuidance.copyableFields.length > 0 && (
          <div>
            <div className="overline" style={{ marginBottom: '0.4rem' }}>
              {isHi ? 'पुष्ट गैर-संवेदनशील विवरण' : 'Confirmed non-sensitive values'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {portalGuidance.copyableFields.map((f) => (
                <div
                  key={f.key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    padding: '0.5rem 0.75rem',
                    border: '1px solid var(--ink-border)',
                    borderRadius: '0.375rem',
                    background: '#FFFFFF',
                    fontSize: '0.875rem',
                  }}
                >
                  <span>
                    <strong>{isHi ? f.labelHi : f.labelEn}:</strong> {f.value}
                  </span>
                  <button
                    type="button"
                    className="source-link-btn"
                    style={{ minBlockSize: '2rem' }}
                    onClick={() => void handleCopyField(f.key, f.value)}
                  >
                    {copiedKey === f.key
                      ? isHi
                        ? 'कॉपी हो गया'
                        : 'Copied'
                      : isHi
                        ? 'कॉपी करें'
                        : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Optional MV3 Extension single-use pairing in local practice simulation mode */}
        {isFictional && capabilities.allowPracticePortalSimulator && (
          <div
            style={{
              border: '1px solid var(--ink-border)',
              borderRadius: '0.5rem',
              padding: '0.875rem',
              background: '#FFFFFF',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
            }}
          >
            <div className="overline">
              {isHi
                ? 'वैकल्पिक क्रोमियम साइड-पैनल एक्सटेंशन पेयरिंग'
                : 'Optional Chromium side-panel extension pairing'}
            </div>
            {pairingNonce ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <code style={{ fontSize: '0.85rem', fontWeight: 700 }}>{pairingNonce}</code>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void handleRevokePracticePairing()}
                >
                  {isHi ? 'पेयरिंग रद्द करें' : 'Revoke code'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn-outline-ink"
                style={{ width: 'auto', alignSelf: 'flex-start', minBlockSize: '2.5rem', fontSize: '0.875rem' }}
                onClick={() => void handleCreatePracticePairing()}
              >
                {isHi ? 'अल्पकालिक पेयरिंग कोड बनाएँ' : 'Generate 2-minute practice pairing code'}
              </button>
            )}
            {pairingError && <span style={{ fontSize: '0.825rem' }}>{pairingError}</span>}
          </div>
        )}

        <div className="dialog-sticky-actions">
          <button
            type="button"
            className="btn-outline-ink"
            style={{ width: 'auto' }}
            onClick={() => setPortalSheetOpen(false)}
          >
            {isHi ? 'मसौदे की समीक्षा जारी रखें' : 'Keep reviewing my draft'}
          </button>

          {portalGuidance.officialUrl && portalGuidance.verifiedHost && (
            <a
              href={portalGuidance.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-signal"
              style={{
                minInlineSize: '12rem',
                minBlockSize: '3rem',
                textDecoration: 'none',
              }}
            >
              <span>
                {isFictional
                  ? isHi
                    ? 'अभ्यास पोर्टल खोलें'
                    : 'Open local practice portal'
                  : isHi
                    ? 'आधिकारिक साइट खोलें'
                    : 'Open official site'}
              </span>
              <ExternalLinkIcon />
            </a>
          )}
        </div>
      </div>
    </dialog>
  );
}
