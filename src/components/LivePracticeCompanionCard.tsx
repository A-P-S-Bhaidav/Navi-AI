'use client';

import React, { useState } from 'react';
import { useNaviSession } from './NaviContext';
import { ExternalLinkIcon } from './Icons';

interface SubmissionReviewState {
  grantId: string;
  destinationOrigin: string;
  authority: string;
  fieldsToSend: Record<string, string>;
  attachmentNames: string[];
  chargeInr: number;
  mandatoryDeclarationNoteEn: string;
  confirmLabelEn: string;
}

interface OperationOutcomeState {
  operationId: string;
  status: string;
  receiptCode: string | null;
  messageEn: string;
  messageHi: string;
}

export function LivePracticeCompanionCard() {
  const {
    locale,
    csrfToken,
    hasActiveSession,
    capabilities,
    deploymentPolicy,
    guidanceOnlyLock,
    livePortalState,
    connectPracticeTab,
    stopHelpingPracticeTab,
  } = useNaviSession();

  const [appType, setAppType] = useState('replacement_card');
  const [branch, setBranch] = useState('central_river');
  const [simulateLostResponse, setSimulateLostResponse] = useState(false);
  const [reviewState, setReviewState] = useState<SubmissionReviewState | null>(null);
  const [pendingOpId, setPendingOpId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<OperationOutcomeState | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (
    deploymentPolicy !== 'simulation' ||
    !capabilities.allowPracticePortalSimulator ||
    !capabilities.allowExtensionPairing
  ) {
    return null;
  }

  const isHi = locale === 'hi';

  const handleOpenReview = async () => {
    if (!hasActiveSession || !csrfToken) {
      await connectPracticeTab();
      return;
    }
    setBusy(true);
    setActionNotice(null);
    setOutcome(null);
    try {
      const res = await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'agentic_preview_submission',
          fields: {
            applicationType: appType,
            branchPreference: branch,
          },
          attachmentNames: ['fictional-library-proof.pdf'],
          attachmentDigests: ['sha256_fictional_library_proof_v1'],
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        preview?: {
          destinationOrigin: string;
          authority: string;
          fieldsToSend: Record<string, string>;
          attachmentNames: string[];
          chargeInr: number;
          mandatoryDeclarationNoteEn: string;
          confirmLabelEn: string;
        };
        grant?: { grantId: string } | null;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok || !data.preview || !data.grant) {
        setActionNotice(data.error?.message ?? 'Could not prepare practice review.');
        return;
      }
      setPendingOpId(
        `op_ui_${Date.now().toString(36)}${Math.random().toString(36).replace(/[^a-z0-9]/gi, '').slice(0, 6)}`,
      );
      setReviewState({
        grantId: data.grant.grantId,
        destinationOrigin: data.preview.destinationOrigin,
        authority: data.preview.authority,
        fieldsToSend: data.preview.fieldsToSend,
        attachmentNames: data.preview.attachmentNames,
        chargeInr: data.preview.chargeInr,
        mandatoryDeclarationNoteEn: data.preview.mandatoryDeclarationNoteEn,
        confirmLabelEn: data.preview.confirmLabelEn,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelReview = async () => {
    if (!reviewState || !csrfToken) {
      setReviewState(null);
      return;
    }
    setBusy(true);
    try {
      await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'agentic_cancel_grant',
          grantId: reviewState.grantId,
        }),
      });
      setReviewState(null);
      setActionNotice(
        isHi
          ? 'समीक्षा रद्द कर दी गई। पोर्टल पर कोई डेटा नहीं भेजा गया (0 राइट्स)।'
          : 'Canceled before dispatch. Nothing was sent to the practice portal (0 writes).',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPracticeSubmit = async () => {
    if (!reviewState || !csrfToken || !pendingOpId) return;
    setBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'agentic_submit',
          grantId: reviewState.grantId,
          operationId: pendingOpId,
          fields: {
            applicationType: appType,
            branchPreference: branch,
          },
          attachmentNames: reviewState.attachmentNames,
          attachmentDigests: ['sha256_fictional_library_proof_v1'],
          explicitFinalConfirmationClick: true,
          simulatePostSendTimeout: simulateLostResponse,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        operation?: OperationOutcomeState;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok || !data.operation) {
        setActionNotice(
          data.error?.message?.includes('GRANT_PAYLOAD_DIGEST_MISMATCH')
            ? 'Field values changed after preview. Review the updated details and approve a fresh preview before submitting.'
            : (data.error?.message ?? 'Practice submission rejected.'),
        );
        return;
      }
      setReviewState(null);
      setOutcome(data.operation);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckReceiptStatus = async () => {
    if (!outcome || !csrfToken) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
          action: 'agentic_check_receipt',
          operationId: outcome.operationId,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        operation?: OperationOutcomeState;
      };
      if (res.ok && data.ok && data.operation) {
        setOutcome(data.operation);
      }
    } finally {
      setBusy(false);
    }
  };

  const screenHeading = (() => {
    if (!livePortalState) return null;
    if (!livePortalState.connected && livePortalState.pausedReason === 'origin_or_version_mismatch') {
      return isHi ? 'सहायक रोका गया (अज्ञात फ़ॉर्म / डोमेन)' : 'Helper stopped (Unrecognized form or origin)';
    }
    if (!livePortalState.connected) {
      return isHi ? 'पेयरिंग कोड तैयार — टैब जोड़ने की प्रतीक्षा' : 'Pairing code ready — waiting for tab connection';
    }
    switch (livePortalState.screenId) {
      case 'signin':
        return isHi ? 'साइन-इन पर रुका हुआ (Paused)' : 'Paused on Sign-In';
      case 'step_1':
        return isHi ? 'लाइव जुड़ा हुआ · चरण 1 / 2' : 'Connected · Step 1 of 2';
      case 'step_2':
        return isHi
          ? 'लाइव जुड़ा हुआ · चरण 2 / 2 (संवेदनशील फ़ील्ड्स पर रुका हुआ)'
          : 'Connected · Step 2 of 2 (Paused on protected controls)';
      case 'practice_receipt':
        return isHi ? 'लाइव जुड़ा हुआ · अभ्यास रसीद पृष्ठ' : 'Connected · Practice Receipt Page';
      default:
        return isHi ? 'सहायक रोका गया' : 'Helper paused';
    }
  })();

  return (
    <section
      className="filing-guide"
      data-testid="live-portal-sync-card"
      aria-label={isHi ? 'अभ्यास पोर्टल लाइव सहायक' : 'Practice portal live helper'}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong>
          {isHi
            ? 'रिवर लाइब्रेरी अभ्यास पोर्टल — लाइव पर्यवेक्षित सहायता (सिम्युलेटर)'
            : 'River Library Practice Portal — Live Supervised Assistance (Simulator)'}
        </strong>
        <a
          href="http://127.0.0.1:3200/river-library/signin"
          target="_blank"
          rel="noopener noreferrer"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.88rem', fontWeight: 600 }}
        >
          <span>{isHi ? 'अभ्यास पोर्टल खोलें' : 'Open practice portal'}</span>
          <ExternalLinkIcon />
        </a>
      </div>

      <small>
        {isHi
          ? 'यह केवल स्थानीय काल्पनिक सिम्युलेटर (127.0.0.1:3200) के लिए है—कोई सरकारी एकीकरण नहीं। Navi केवल चरण संकेत (Sign-in, Step 1, Step 2, v3) देखती है; पासवर्ड, OTP, फ़ाइल या दर्ज किए गए मान कभी नहीं पढ़ती। पेयरिंग से कोई सबमिशन नहीं होता।'
          : 'Scoped strictly to the local fictional simulator (127.0.0.1:3200) — never a government integration. Navi observes structured step cues (Sign-in, Step 1, Step 2, v3, validation code) only; passwords, OTPs, files, and entered values stay private. Pairing authorizes 0 writes.'}
      </small>

      {guidanceOnlyLock ? (
        <p role="status" style={{ fontWeight: 600 }}>
          {isHi
            ? 'केवल-मार्गदर्शन लॉक सक्रिय है ("Only explain this")। टैब पेयरिंग और स्वचालित भरना बंद हैं।'
            : 'Read-only guidance lock is active. Tab pairing and automated actions remain disabled until you unlock them.'}
        </p>
      ) : !livePortalState ? (
        <div className="filing-buttons">
          <button
            type="button"
            className="filing-next"
            data-testid="connect-this-tab-btn"
            onClick={() => void connectPracticeTab()}
          >
            {isHi ? 'इस टैब को जोड़ें (Connect this tab)' : 'Connect this tab'}
          </button>
        </div>
      ) : (
        <div style={{ marginTop: '0.65rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {livePortalState.nonce && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.88rem' }}>
              <span>{isHi ? 'पेयरिंग कोड:' : 'Short-lived pairing code:'}</span>
              <code data-testid="pairing-nonce-code" style={{ fontWeight: 700, background: '#FFFFFF', padding: '0.2rem 0.45rem', border: '1px solid var(--ink-border)' }}>
                {livePortalState.nonce}
              </code>
            </div>
          )}

          <div
            role="status"
            aria-live="polite"
            data-testid="live-observed-step-box"
            style={{
              border: '1.5px solid var(--ink)',
              borderRadius: '0.5rem',
              padding: '0.65rem 0.8rem',
              background: '#FFFFFF',
            }}
          >
            <div style={{ fontWeight: 700 }} data-testid="live-observed-heading">
              {screenHeading}
            </div>
            <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.92rem' }} data-testid="live-observed-instruction">
              {isHi
                ? livePortalState.nextInstructionHi ?? livePortalState.nextInstructionEn
                : livePortalState.nextInstructionEn}
            </p>
          </div>

          <div className="filing-buttons" style={{ margin: '0.25rem 0' }}>
            <button
              type="button"
              data-testid="stop-helping-btn"
              onClick={() => void stopHelpingPracticeTab()}
            >
              {isHi ? 'मदद रोकें (Stop helping)' : 'Stop helping'}
            </button>
          </div>
        </div>
      )}

      {/* User-Supervised Practice Submission Review, Cancel, Changed-Payload Guard & Status Reconciliation */}
      {!guidanceOnlyLock && (
        <div
          data-testid="practice-submission-section"
          style={{
            marginTop: '0.85rem',
            paddingTop: '0.75rem',
            borderTop: '1px solid var(--ink-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.6rem',
          }}
        >
          <strong style={{ fontSize: '0.93rem' }}>
            {isHi
              ? 'अभ्यास सबमिशन समीक्षा (काल्पनिक सैंडबॉक्स)'
              : 'Practice submission review (Fictional sandbox)'}
          </strong>
          <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>
              {isHi ? 'आवेदन प्रकार: ' : 'Application type: '}
              <select
                data-testid="practice-select-app-type"
                value={appType}
                onChange={(e) => setAppType(e.target.value)}
                style={{ marginLeft: '0.25rem', padding: '0.3rem', border: '1px solid var(--ink)' }}
              >
                <option value="adult_new">New adult membership</option>
                <option value="renewal_unchanged">Renewal (unchanged)</option>
                <option value="replacement_card">Replacement library card</option>
              </select>
            </label>
            <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>
              {isHi ? 'शाखा प्राथमिकता: ' : 'Branch preference: '}
              <select
                data-testid="practice-select-branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                style={{ marginLeft: '0.25rem', padding: '0.3rem', border: '1px solid var(--ink)' }}
              >
                <option value="central_river">Central River Branch</option>
                <option value="north_dock">North Dock Branch</option>
                <option value="east_garden">East Garden Branch</option>
              </select>
            </label>
            <label style={{ fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
              <input
                type="checkbox"
                data-testid="simulate-lost-response-checkbox"
                checked={simulateLostResponse}
                onChange={(e) => setSimulateLostResponse(e.target.checked)}
              />
              <span>{isHi ? 'नेटवर्क टाइमआउट सिम्युलेट करें' : 'Simulate lost response after send'}</span>
            </label>
          </div>

          {!reviewState ? (
            <div className="filing-buttons" style={{ margin: 0 }}>
              <button
                type="button"
                data-testid="open-practice-review-btn"
                disabled={busy}
                onClick={() => void handleOpenReview()}
              >
                {isHi ? 'अभ्यास विवरण की समीक्षा करें' : 'Review practice submission'}
              </button>
            </div>
          ) : (
            <div
              data-testid="practice-review-card"
              style={{
                border: '1.5px solid var(--ink)',
                borderRadius: '0.5rem',
                padding: '0.75rem',
                background: '#FFFFFF',
                fontSize: '0.88rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.35rem',
              }}
            >
              <div>
                <strong>Destination:</strong> {reviewState.destinationOrigin} ({reviewState.authority})
              </div>
              <div>
                <strong>Exact data to send:</strong> Application type = {reviewState.fieldsToSend.applicationType}, Branch = {reviewState.fieldsToSend.branchPreference}
              </div>
              <div>
                <strong>Attachments &amp; fee:</strong> {reviewState.attachmentNames.join(', ')} · Charge: ₹{reviewState.chargeInr}
              </div>
              <div>
                <strong>Consequence:</strong> {reviewState.mandatoryDeclarationNoteEn}
              </div>
              <div className="filing-buttons" style={{ margin: '0.4rem 0 0 0' }}>
                <button
                  type="button"
                  data-testid="edit-practice-review-btn"
                  disabled={busy}
                  onClick={() => setReviewState(null)}
                >
                  {isHi ? 'संपादित करें (Edit)' : 'Edit'}
                </button>
                <button
                  type="button"
                  data-testid="cancel-practice-review-btn"
                  disabled={busy}
                  onClick={() => void handleCancelReview()}
                >
                  {isHi ? 'रद्द करें (Cancel)' : 'Cancel'}
                </button>
                <button
                  type="button"
                  className="filing-next"
                  data-testid="confirm-practice-submit-ui-btn"
                  disabled={busy}
                  onClick={() => void handleConfirmPracticeSubmit()}
                >
                  {reviewState.confirmLabelEn}
                </button>
              </div>
            </div>
          )}

          {actionNotice && (
            <p role="status" data-testid="practice-action-notice" style={{ fontWeight: 600, margin: 0 }}>
              {actionNotice}
            </p>
          )}

          {outcome && (
            <div
              role="status"
              data-testid="practice-outcome-box"
              style={{
                border: '1.5px solid var(--ink)',
                borderInlineStart: '5px solid var(--signal)',
                borderRadius: '0.5rem',
                padding: '0.7rem 0.85rem',
                background: '#FFFFFF',
                fontSize: '0.9rem',
              }}
            >
              <div>
                <strong>
                  {outcome.status === 'accepted_with_receipt'
                    ? `Practice Receipt: ${outcome.receiptCode}`
                    : 'Status unconfirmed'}
                </strong>
              </div>
              <p style={{ margin: '0.25rem 0' }}>{isHi ? outcome.messageHi : outcome.messageEn}</p>
              {outcome.status === 'unknown' && (
                <button
                  type="button"
                  className="thread-action-btn thread-action-primary"
                  data-testid="check-practice-receipt-btn"
                  disabled={busy}
                  onClick={() => void handleCheckReceiptStatus()}
                >
                  {isHi ? 'रसीद की स्थिति जांचें' : 'Check status'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
