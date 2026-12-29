'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useNaviSession } from './NaviContext';
import { ArrowLeftIcon, ExternalLinkIcon, ReplayIcon } from './Icons';
import type { ResolvedCitation } from '@/services/sourceResolver';

export function CaseFileView() {
  const {
    initialized,
    hasActiveSession,
    locale,
    projection,
    capabilities,
    multiTaskSummary,
    openSourcePassage,
    openPortalHandoff,
    replayCurrentAudio,
    downloadCasePdf,
    setAudioExportModalOpen,
    performControlAction,
  } = useNaviSession();

  const [citations, setCitations] = useState<ResolvedCitation[]>([]);
  const isHi = locale === 'hi';

  useEffect(() => {
    if (!hasActiveSession) return;
    let active = true;
    fetch('/api/v1/case', { headers: { 'Cache-Control': 'no-cache' } })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { citations?: ResolvedCitation[] };
        if (active && data.citations) {
          setCitations(data.citations);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hasActiveSession, projection?.revision, locale]);

  if (!initialized) {
    return (
      <main id="main-content" className="case-page-shell surface-paper">
        <div style={{ padding: '3rem var(--outer)' }}>
          <h1 className="paper-heading">
            {isHi ? 'फ़ाइल लोड हो रही है...' : 'Loading your case file...'}
          </h1>
        </div>
      </main>
    );
  }

  if (!hasActiveSession || !projection || !projection.hasFacts) {
    return (
      <main id="main-content" className="case-page-shell surface-paper">
        <div
          style={{
            padding: 'clamp(2rem, 6vh, 4rem) var(--outer)',
            maxWidth: '46rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1.25rem',
          }}
        >
          <Link
            href="/"
            className="btn-ghost"
            style={{ alignSelf: 'flex-start', textDecoration: 'none', paddingInlineStart: 0 }}
          >
            <ArrowLeftIcon />
            <span>{isHi ? 'बातचीत पर लौटें' : 'Back to conversation'}</span>
          </Link>
          <h1 className="paper-heading">
            {isHi
              ? 'अभी कोई तैयारी फ़ाइल उपलब्ध नहीं है'
              : 'A preparation file cannot be made yet'}
          </h1>
          <p className="paper-sub">
            {!hasActiveSession
              ? isHi
                ? 'आपका सत्र समाप्त हो गया है या अभी शुरू नहीं हुआ है। कोई पुरानी जानकारी सहेजी नहीं गई है।'
                : 'Your session expired or has not started yet. No stale data from earlier visits is retained.'
              : isHi
                ? 'तैयारी सूची या कार्यालय प्रश्न बनाने के लिए पहले बातचीत में कम से कम एक जानकारी दर्ज करें।'
                : 'Answer at least one question in the conversation before generating a personalized checklist or referral.'}
          </p>
          <div>
            <Link
              href="/"
              className="btn-signal"
              style={{ textDecoration: 'none', display: 'inline-flex' }}
            >
              {isHi ? 'नया सत्र शुरू करें' : 'Go to conversation'}
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const draftBadge =
    projection.currentOutput === 'mock_summary'
      ? isHi
        ? 'तैयारी सारांश (Mock Summary)'
        : 'Mock preparation summary'
      : projection.currentOutput === 'mock_referral'
        ? isHi
          ? 'कार्यालय स्पष्टीकरण ड्राफ़्ट (Referral Draft)'
          : 'Referral draft for district office'
        : projection.currentOutput === 'checklist'
          ? isHi
            ? 'दस्तावेज़ तैयारी मसौदा (Checklist Draft)'
            : 'Document checklist draft'
          : isHi
            ? 'अधूरी तैयारी सूची (Incomplete Draft)'
            : 'Incomplete preparation draft';

  const clarifyRows = projection.checklist.filter((r) => r.status === 'clarify');
  const reportedRows = projection.checklist.filter((r) => r.status === 'reported');
  const missingRows = projection.checklist.filter((r) => r.status === 'missing');
  const uncheckedRows = projection.checklist.filter((r) => r.status === 'unchecked');
  const conditionalRows = projection.checklist.filter((r) => r.conditional);

  const groups = [
    {
      key: 'clarify',
      titleEn: 'Needs clarification with the office',
      titleHi: 'कार्यालय से स्पष्ट करने वाले बिंदु',
      rows: clarifyRows,
    },
    {
      key: 'reported',
      titleEn: 'Reported documents (department to verify)',
      titleHi: 'आपके बताए गए दस्तावेज़ (सत्यापन विभाग करेगा)',
      rows: reportedRows,
    },
    {
      key: 'missing',
      titleEn: 'Missing documents to arrange',
      titleHi: 'अभी जुटाने वाले दस्तावेज़',
      rows: missingRows,
    },
    {
      key: 'unchecked',
      titleEn: 'Not checked yet',
      titleHi: 'अभी जाँचे नहीं गए बिंदु',
      rows: uncheckedRows,
    },
    {
      key: 'conditional',
      titleEn: 'Private conditional items (review privately if applicable)',
      titleHi: 'निजी शर्त-आधारित दस्तावेज़ (यदि लागू हो तो निजी तौर पर देखें)',
      rows: conditionalRows,
    },
  ].filter((g) => g.rows.length > 0);

  return (
    <main id="main-content" className="case-page-shell surface-paper">
      <div className="case-page-grid">
        {/* WIDE CASE RECORD (7 of 12 columns on desktop) */}
        <div className="case-main-col">
          <div>
            <Link
              href="/"
              className="btn-ghost"
              style={{ textDecoration: 'none', paddingInlineStart: 0, marginBottom: '0.75rem' }}
            >
              <ArrowLeftIcon />
              <span>{isHi ? 'बातचीत पर लौटें' : 'Back to conversation'}</span>
            </Link>

            <div className="overline">
              {isHi ? projection.serviceTitleHi : projection.serviceTitleEn} · {draftBadge} ·{' '}
              {projection.packVersion}
            </div>
            <h1 className="paper-heading" style={{ fontSize: 'clamp(1.75rem, 2.4vw, 2.25rem)' }}>
              {isHi ? 'आपकी पूरी तैयारी फ़ाइल' : 'Your full preparation file'}
            </h1>
            <p className="paper-sub" style={{ fontWeight: 600 }}>
              {isHi
                ? `यह मसौदा है। अभी कुछ भी भेजा नहीं गया है। ${projection.noticeHi}`
                : `This is a draft. Nothing has been sent. ${projection.noticeEn}`}
            </p>
          </div>

          {/* Unresolved issues first */}
          {(projection.openQuestionsEn.length > 0 || projection.openQuestionsHi.length > 0) && (
            <section aria-labelledby="unresolved-heading">
              <h2 id="unresolved-heading" style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>
                {isHi ? 'खुले सवाल (पहले स्पष्ट करें)' : 'Unresolved issue to clarify first'}
              </h2>
              <ul style={{ paddingInlineStart: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {(isHi ? projection.openQuestionsHi : projection.openQuestionsEn).map((q, i) => (
                  <li key={i} style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                    {q}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Reported facts */}
          <section aria-labelledby="facts-heading">
            <h2 id="facts-heading" style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>
              {isHi ? 'आपकी बताई गई जानकारी' : 'Reported facts'}
            </h2>
            <dl className="facts-dl">
              {projection.reportedFacts.map((fact) => (
                <div key={fact.key} className="fact-row">
                  <dt>{isHi ? fact.labelHi : fact.labelEn}</dt>
                  <dd>{isHi ? fact.valueHi : fact.valueEn}</dd>
                </div>
              ))}
            </dl>
          </section>

          {/* Personalized Checklist grouped by status (C01) */}
          <section aria-labelledby="checklist-heading">
            <h2 id="checklist-heading" style={{ fontSize: '1.25rem', marginBottom: '0.75rem' }}>
              {isHi ? 'व्यक्तिगत दस्तावेज़ सूची' : 'Personalized document checklist'}
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              {groups.map((grp) => (
                <div key={grp.key}>
                  <div className="overline" style={{ marginBottom: '0.375rem' }}>
                    {isHi ? grp.titleHi : grp.titleEn}
                  </div>
                  <div className="checklist-group">
                    {grp.rows.map((row) => {
                      const otherOpts = isHi
                        ? row.otherListedOptionsHi
                        : row.otherListedOptionsEn;
                      return (
                        <div key={row.id} className="checklist-row">
                          <div className="checklist-row-top">
                            <strong style={{ fontSize: '1rem' }}>
                              {isHi ? row.labelHi : row.labelEn}
                            </strong>
                            <span
                              className={`checklist-status-tag ${
                                row.status === 'clarify' ? 'checklist-status-tag-highlight' : ''
                              }`}
                            >
                              {isHi ? row.statusLabelHi : row.statusLabelEn}
                            </span>
                          </div>

                          {(row.noteHi || row.noteEn) && (
                            <p style={{ fontSize: '0.925rem', color: 'var(--ink-muted)' }}>
                              {isHi ? row.noteHi : row.noteEn}
                            </p>
                          )}

                          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                            {row.sourceIds.map((sid) => (
                              <button
                                key={sid}
                                type="button"
                                className="source-link-btn"
                                style={{ minBlockSize: '2.25rem', fontSize: '0.825rem' }}
                                onClick={() => void openSourcePassage(sid)}
                              >
                                {isHi ? `स्रोत देखें (${sid})` : `View source (${sid})`}
                              </button>
                            ))}
                          </div>

                          {otherOpts.length > 0 && (
                            <details style={{ marginTop: '0.25rem' }}>
                              <summary
                                style={{
                                  cursor: 'pointer',
                                  fontSize: '0.85rem',
                                  fontWeight: 600,
                                  color: 'var(--ink-muted)',
                                  minBlockSize: '2.25rem',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                {isHi ? 'अन्य सूचीबद्ध विकल्प देखें' : 'Other listed options'}
                              </summary>
                              <ul
                                style={{
                                  paddingInlineStart: '1.25rem',
                                  marginTop: '0.25rem',
                                  fontSize: '0.85rem',
                                  color: 'var(--ink-muted)',
                                }}
                              >
                                {otherOpts.map((opt, idx) => (
                                  <li key={idx}>{opt}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* C10 Reasoning History */}
          {projection.auditHistory.length > 0 && (
            <details className="disclosure-panel">
              <summary>
                <span>{isHi ? 'क्या बदला? (कारण इतिहास)' : 'What changed?'}</span>
                <span style={{ fontSize: '0.85rem', color: 'var(--ink-muted)' }}>
                  {projection.auditHistory.length}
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
                    <strong>
                      {isHi ? evt.stageHi : evt.stageEn} —{' '}
                      {evt.statusTag === 'superseded'
                        ? isHi
                          ? 'हटाया गया (Superseded)'
                          : 'Superseded'
                        : isHi
                          ? 'सक्रिय (Active)'
                          : 'Active'}
                    </strong>
                    <div>{isHi ? evt.whatChangedHi : evt.whatChangedEn}</div>
                  </li>
                ))}
              </ol>
            </details>
          )}

          {/* Numbered Source Passages */}
          {citations.length > 0 && (
            <section aria-labelledby="sources-heading">
              <h2 id="sources-heading" style={{ fontSize: '1.25rem', marginBottom: '0.75rem' }}>
                {isHi ? 'संदर्भित स्रोत उद्धरण' : 'Referenced source passages'}
              </h2>
              <ol
                style={{
                  paddingInlineStart: '1.25rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1rem',
                }}
              >
                {citations.map((cit) => (
                  <li key={cit.passageId} style={{ fontSize: '0.925rem', lineHeight: 1.55 }}>
                    <div>
                      <strong>
                        {cit.passageId} — {cit.documentTitle}
                      </strong>{' '}
                      ({cit.locator})
                    </div>
                    <blockquote
                      lang="en"
                      style={{
                        fontStyle: 'italic',
                        margin: '0.25rem 0',
                        paddingInlineStart: '0.75rem',
                        borderInlineStart: '2px solid var(--ink-border)',
                      }}
                    >
                      “{cit.excerpt}”
                    </blockquote>
                    <div style={{ color: 'var(--ink-muted)' }}>{cit.explanation}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        {/* NARROWER NEXT-ACTION & EXPORT COLUMN (5 of 12 columns on desktop) */}
        <aside
          className="case-side-col"
          aria-label={isHi ? 'अगला कदम और डाउनलोड' : 'Next action and export'}
        >
          <div
            className="surface-signal"
            style={{
              background: 'var(--signal)',
              color: 'var(--ink)',
              padding: '1.5rem',
              borderRadius: '0.5rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div className="overline">
              {isHi ? projection.nextAction.overlineHi : projection.nextAction.overlineEn}
            </div>
            <p style={{ fontSize: '1.05rem', fontWeight: 600 }}>
              {isHi ? projection.nextAction.textHi : projection.nextAction.textEn}
            </p>
            {projection.nextAction.officeQuestionHi && (
              <blockquote
                lang="hi"
                style={{
                  fontSize: '1.2rem',
                  fontWeight: 700,
                  lineHeight: 1.45,
                  borderInlineStart: '3px solid var(--ink)',
                  paddingInlineStart: '0.75rem',
                }}
              >
                “{projection.nextAction.officeQuestionHi}”
              </blockquote>
            )}
            <p style={{ fontSize: '0.9rem' }}>
              {isHi
                ? projection.nextAction.explanationHi
                : projection.nextAction.explanationEn}
            </p>
          </div>

          {/* Single yellow primary export action: Save PDF */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <button
              type="button"
              className="btn-signal"
              style={{ width: '100%' }}
              disabled={projection.exportBlocked}
              onClick={() => void downloadCasePdf()}
            >
              {isHi ? 'पीडीएफ़ सेव करें (Save PDF)' : 'Save PDF'}
            </button>

            {projection.exportBlocked && (
              <p className="paper-small-note">
                {isHi
                  ? projection.exportBlockedReasonHi
                  : projection.exportBlockedReasonEn}
              </p>
            )}

            {capabilities.allowPortalGuidance && multiTaskSummary?.portalGuidance && (
              <button
                type="button"
                className="btn-outline-ink"
                onClick={() => void openPortalHandoff()}
              >
                <span>
                  {isHi
                    ? 'आधिकारिक वेबसाइट पर आगे बढ़ें'
                    : 'Continue on the official website'}
                </span>
                <ExternalLinkIcon />
              </button>
            )}

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void replayCurrentAudio()}
              >
                <ReplayIcon />
                <span>{isHi ? 'सुनें' : 'Read aloud'}</span>
              </button>

              {!projection.exportBlocked && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setAudioExportModalOpen(true)}
                >
                  {isHi ? 'ऑडियो सेव करें' : 'Save audio'}
                </button>
              )}

              <Link
                href="/"
                className="btn-ghost"
                style={{ textDecoration: 'none' }}
              >
                {isHi ? 'बोलकर बदलें' : 'Edit by voice'}
              </Link>

              {projection.revision > 0 && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void performControlAction({ action: 'undo' })}
                >
                  {isHi ? 'पिछला बदलाव वापस लें' : 'Undo last change'}
                </button>
              )}
            </div>

            <p className="paper-small-note">
              {isHi ? projection.printWarningHi : projection.printWarningEn}
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
}
