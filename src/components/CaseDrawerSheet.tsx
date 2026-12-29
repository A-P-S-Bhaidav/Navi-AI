'use client';

import React, { useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import { useNaviSession } from './NaviContext';
import { CloseIcon, ExternalLinkIcon } from './Icons';

/**
 * On-demand dismissible Case Checklist Drawer (desktop) / Full-height Sheet (mobile).
 * Replaces the permanent 41% split-screen case panel on `/` (NAVI-REPAIR.md Section 6).
 * Renders ONE deduplicated checklist where `conditional` is an inline attribute badge,
 * keeping sources and change history collapsed inside <details>.
 */
export function CaseDrawerSheet() {
  const {
    locale,
    projection,
    capabilities,
    caseDrawerOpen,
    setCaseDrawerOpen,
    openSourcePassage,
    openPortalHandoff,
    downloadCasePdf,
    setAudioExportModalOpen,
  } = useNaviSession();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const isHi = locale === 'hi';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (caseDrawerOpen && !dialog.open) {
      dialog.showModal();
      closeBtnRef.current?.focus({ preventScroll: true });
    } else if (!caseDrawerOpen && dialog.open) {
      dialog.close();
    }
  }, [caseDrawerOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onClose = () => setCaseDrawerOpen(false);
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, [setCaseDrawerOpen]);

  if (!projection || projection.checklist.length === 0) {
    return null;
  }

  // Deduplicate checklist rows by ID so each required item appears exactly once (Section 6 line 148)
  const seenIds = new Set<string>();
  const deduplicatedChecklist = projection.checklist.filter((row) => {
    if (seenIds.has(row.id)) return false;
    seenIds.add(row.id);
    return true;
  });

  const handleBackdropClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) {
      setCaseDrawerOpen(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog case-drawer-dialog surface-paper"
      aria-labelledby={titleId}
      onClick={handleBackdropClick}
    >
      <div className="case-drawer-inner">
        <div className="case-drawer-header">
          <div>
            <div className="overline">
              {isHi ? 'आवेदन तैयारी सूची' : 'Application checklist'}
            </div>
            <h2 id={titleId} className="paper-heading">
              {isHi ? projection.serviceTitleHi : projection.serviceTitleEn}
            </h2>
            {(isHi ? projection.officeNameHi : projection.officeNameEn) && (
              <p className="paper-small-note">
                {isHi ? projection.officeNameHi : projection.officeNameEn}
              </p>
            )}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn-ghost"
            aria-label={isHi ? 'सूची बंद करें' : 'Close checklist'}
            onClick={() => setCaseDrawerOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>

        {/* Single deduplicated checklist with inline status & conditional attribute */}
        <ul className="drawer-checklist-list">
          {deduplicatedChecklist.map((row) => (
            <li key={row.id} className="drawer-checklist-item">
              <div className="checklist-row-top">
                <strong className="drawer-item-title">
                  {isHi ? row.labelHi : row.labelEn}
                </strong>
                <div className="drawer-item-badges">
                  {row.conditional && (
                    <span className="checklist-attr-tag">
                      {isHi ? 'शर्त-आधारित' : 'Conditional'}
                    </span>
                  )}
                  <span
                    className={`checklist-status-tag ${
                      row.status === 'reported' ? 'checklist-status-tag-highlight' : ''
                    }`}
                  >
                    {isHi ? row.statusLabelHi : row.statusLabelEn}
                  </span>
                </div>
              </div>

              {(isHi ? row.noteHi : row.noteEn) && (
                <p className="paper-small-note">
                  {isHi ? row.noteHi : row.noteEn}
                </p>
              )}

              {row.sourceIds.length > 0 && (
                <div className="drawer-source-chips">
                  {row.sourceIds.map((sid) => (
                    <button
                      key={sid}
                      type="button"
                      className="source-link-btn"
                      onClick={() => void openSourcePassage(sid)}
                    >
                      {isHi ? `स्रोत ${sid}` : `Source ${sid}`}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>

        {/* Collapsed Official Sources & Audit History */}
        {projection.activeSourceIds.length > 0 && (
          <details className="disclosure-panel">
            <summary>
              <span>
                {isHi
                  ? `आधिकारिक स्रोत (${projection.activeSourceIds.length})`
                  : `Official sources (${projection.activeSourceIds.length})`}
              </span>
            </summary>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', padding: '0.5rem 0' }}>
              {projection.activeSourceIds.map((sid) => (
                <button
                  key={sid}
                  type="button"
                  className="source-link-btn"
                  onClick={() => void openSourcePassage(sid)}
                >
                  {isHi ? `अंश ${sid} खोलें` : `Inspect passage ${sid}`}
                </button>
              ))}
            </div>
          </details>
        )}

        {projection.auditHistory.length > 0 && (
          <details className="disclosure-panel">
            <summary>
              <span>
                {isHi
                  ? `बदलाव इतिहास (${projection.auditHistory.length})`
                  : `Change history (${projection.auditHistory.length})`}
              </span>
            </summary>
            <ul className="history-list">
              {projection.auditHistory.map((evt, idx) => (
                <li
                  key={`${evt.turnId}_${idx}`}
                  className={`history-item ${evt.statusTag === 'active' ? 'history-item-active' : ''}`}
                >
                  <strong>{isHi ? evt.stageHi : evt.stageEn}:</strong>{' '}
                  {isHi ? evt.whatChangedHi : evt.whatChangedEn}
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="drawer-footer-actions">
          {capabilities.allowPortalGuidance && (
            <button
              type="button"
              className="btn-signal"
              style={{ width: '100%', minInlineSize: 0 }}
              onClick={() => {
                setCaseDrawerOpen(false);
                void openPortalHandoff();
              }}
            >
              <span>{isHi ? 'आधिकारिक साइट और ड्राफ्ट देखें' : 'Prepare draft & official site'}</span>
              <ExternalLinkIcon />
            </button>
          )}

          <div style={{ display: 'flex', gap: '0.625rem', flexWrap: 'wrap' }}>
            {!projection.exportBlocked && (
              <button
                type="button"
                className="btn-outline-ink"
                style={{ flex: 1, minBlockSize: '2.75rem', padding: '0.5rem 0.875rem' }}
                onClick={() => void downloadCasePdf()}
              >
                {isHi ? 'पीडीएफ़ डाउनलोड करें' : 'Download PDF'}
              </button>
            )}

            {projection.c07AudioSummary.available && (
              <button
                type="button"
                className="btn-outline-ink"
                style={{ flex: 1, minBlockSize: '2.75rem', padding: '0.5rem 0.875rem' }}
                onClick={() => setAudioExportModalOpen(true)}
              >
                {isHi ? 'तटस्थ ऑडियो सेव करें' : 'Save neutral audio'}
              </button>
            )}

            <Link
              href="/case"
              className="btn-outline-ink"
              style={{ flex: 1, minBlockSize: '2.75rem', padding: '0.5rem 0.875rem' }}
              onClick={() => setCaseDrawerOpen(false)}
            >
              {isHi ? 'प्रिंट दृश्य (/case)' : 'Printable view'}
            </Link>
          </div>
        </div>
      </div>
    </dialog>
  );
}
