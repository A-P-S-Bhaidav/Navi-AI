'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useNaviSession } from './NaviContext';
import { CloseIcon, DocumentIcon } from './Icons';
import type { ClassifiedDocumentKind } from '@/documents/documentReader';

const DOC_KIND_LABELS: Record<ClassifiedDocumentKind, { en: string; hi: string }> = {
  utility_bill: { en: 'Electricity / utility bill', hi: 'बिजली / उपयोगिता बिल' },
  rent_agreement: { en: 'Rent / lease agreement', hi: 'किरायानामा / लीज़ एग्रीमेंट' },
  school_completion_certificate: {
    en: 'School completion certificate',
    hi: 'स्कूल पूर्णता प्रमाणपत्र',
  },
  class10_certificate: {
    en: 'Class 10 / Matriculation certificate',
    hi: 'दसवीं / मैट्रिक प्रमाणपत्र',
  },
  attendance_note: { en: 'School attendance note', hi: 'स्कूल उपस्थिति पर्ची' },
  birth_certificate: { en: 'Birth certificate', hi: 'जन्म प्रमाणपत्र' },
  death_certificate: { en: 'Death certificate', hi: 'मृत्यु प्रमाणपत्र' },
  marriage_certificate: { en: 'Marriage certificate', hi: 'विवाह प्रमाणपत्र' },
  pan_card: { en: 'PAN card', hi: 'पैन कार्ड' },
  aadhaar_card: { en: 'Aadhaar card', hi: 'आधार कार्ड' },
  library_partner_card: { en: 'Partner library card', hi: 'पार्टनर लाइब्रेरी कार्ड' },
  signed_residence_note: { en: 'Signed residence note', hi: 'हस्ताक्षरित निवास नोट' },
  unknown_document: { en: 'Unclassified paper', hi: 'अस्पष्ट दस्तावेज़' },
};

export function DocumentReviewSheet() {
  const {
    locale,
    capabilities,
    docSheetOpen,
    setDocSheetOpen,
    activeDocuments,
    isUploadingDocument,
    uploadDocumentForReview,
    correctDocumentField,
    confirmDocumentIntoCase,
    removeReviewedDocument,
  } = useNaviSession();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const kindSelectId = useId();
  const dateInputId = useId();
  const periodInputId = useId();
  const ownerSelectId = useId();

  const isHi = locale === 'hi';

  // Flatten candidates across active documents so we show ONE editable paper at a time (UX04)
  const flatItems = activeDocuments.flatMap((doc) =>
    doc.candidates.map((cand) => ({
      doc,
      cand,
    })),
  );

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [editingDate, setEditingDate] = useState(false);
  const [dateDraft, setDateDraft] = useState('');
  const [periodDraft, setPeriodDraft] = useState('');
  const [kindDraft, setKindDraft] = useState<ClassifiedDocumentKind>('utility_bill');
  const [ownerChoice, setOwnerChoice] = useState<'applicant' | 'other' | 'unclear'>('unclear');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (docSheetOpen && !dialog.open) {
      dialog.showModal();
    } else if (!docSheetOpen && dialog.open) {
      dialog.close();
    }
  }, [docSheetOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onClose = () => setDocSheetOpen(false);
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, [setDocSheetOpen]);

  const clampedIndex =
    flatItems.length === 0 ? 0 : Math.min(selectedIndex, flatItems.length - 1);
  const current = flatItems[clampedIndex] ?? null;

  useEffect(() => {
    if (!current) return;
    const ov = current.cand.userOverrides ?? {};
    setKindDraft(
      (ov.documentKind as ClassifiedDocumentKind | undefined) ?? current.cand.documentKind,
    );
    setDateDraft(ov.issueDate ?? current.cand.issueDate ?? '');
    setPeriodDraft(ov.billingPeriod ?? current.cand.billingPeriod ?? '');
    setOwnerChoice(
      (ov.ownerChoice as 'applicant' | 'other' | 'unclear' | undefined) ?? 'unclear',
    );
    setEditingDate(false);
  }, [current?.doc.documentId, current?.cand.candidateId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!capabilities.allowLocalDocumentReview) {
    return null;
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ok = await uploadDocumentForReview(file);
    if (ok) {
      setSelectedIndex(Math.max(0, flatItems.length));
    }
  };

  const seenDiscrepancyKeys = new Set<string>();
  const allDiscrepancies = activeDocuments
    .flatMap((d) => d.discrepancies)
    .filter((disc) => {
      const pairKey = [disc.leftMasked, disc.rightMasked].sort().join('|') + '|' + disc.reviewQuestionEn;
      if (seenDiscrepancyKeys.has(pairKey)) return false;
      seenDiscrepancyKeys.add(pairKey);
      return true;
    });

  const handleConfirmCurrent = async () => {
    if (!current) return;
    await correctDocumentField(current.doc.documentId, current.cand.candidateId, {
      documentKind: kindDraft,
      issueDate: dateDraft.trim(),
      billingPeriod: periodDraft.trim(),
      ownerChoice,
      lifecycleStatus: 'selected_for_form',
    });
    await confirmDocumentIntoCase(
      kindDraft,
      dateDraft.trim() || null,
      ownerChoice,
      current.doc.documentId,
      undefined,
      allDiscrepancies.length > 0,
    );
  };

  const handleMarkNotSure = async () => {
    if (!current) return;
    setKindDraft('unknown_document');
    setOwnerChoice('unclear');
    await correctDocumentField(current.doc.documentId, current.cand.candidateId, {
      documentKind: 'unknown_document',
      issueDate: dateDraft.trim(),
      billingPeriod: periodDraft.trim(),
      ownerChoice: 'unclear',
    });
    await confirmDocumentIntoCase(
      'unknown_document',
      dateDraft.trim() || null,
      'unclear',
      current.doc.documentId,
      undefined,
      allDiscrepancies.length > 0,
    );
  };

  const handleWrongDocument = async () => {
    if (!current) return;
    await removeReviewedDocument(current.doc.documentId);
  };

  const renderReaderAttribution = (
    method: NonNullable<typeof current>['cand']['parsingMethod'],
  ): string => {
    switch (method) {
      case 'digital_pdf_text':
        return isHi
          ? 'इसी डिवाइस पर PDF का टेक्स्ट पढ़ा गया'
          : 'Embedded PDF text read on this device';
      case 'scanned_pdf_no_text':
        return isHi
          ? 'स्कैन PDF देखी गई (चयन योग्य टेक्स्ट नहीं)'
          : 'Scanned PDF observed (no embedded text)';
      case 'local_tesseract_ocr':
        return isHi
          ? 'इसी डिवाइस पर ऑफ़लाइन OCR से टेक्स्ट पढ़ा गया'
          : 'On-device OCR read image text';
      case 'image_ocr_unreadable':
        return isHi
          ? 'फ़ोटो जाँची गई — अक्षर स्पष्ट नहीं (स्वयं पुष्टि करें)'
          : 'Image checked — text unclear (manual help needed)';
      case 'image_header_only':
        return isHi
          ? 'केवल फ़ाइल प्रकार व आकार जाँचा गया (कोई OCR नहीं चला)'
          : 'File type & dimensions checked only (no OCR ran)';
      case 'consented_remote_page':
        return isHi ? 'सहमति से पृष्ठ जाँच' : 'Consented page check';
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog doc-review-dialog"
      aria-labelledby={titleId}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.125rem' }}>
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
              {current
                ? isHi
                  ? `कागज़ ${clampedIndex + 1} / ${flatItems.length}`
                  : `Paper ${clampedIndex + 1} of ${flatItems.length}`
                : isHi
                  ? 'निजी दस्तावेज़ जाँच'
                  : 'Private document review'}
            </div>
            <h2 id={titleId} style={{ fontSize: '1.35rem', lineHeight: 1.3, marginTop: '0.2rem' }}>
              {current
                ? `${isHi ? DOC_KIND_LABELS[kindDraft].hi : DOC_KIND_LABELS[kindDraft].en} · ${
                    isHi ? 'सुझाया गया प्रकार' : 'suggested'
                  }`
                : isHi
                  ? 'कागज़ की तारीख़ और प्रकार जांचें'
                  : 'Check a document locally'}
            </h2>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            {current && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void removeReviewedDocument(current.doc.documentId)}
              >
                {isHi ? 'हटाएँ' : 'Remove'}
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              aria-label={isHi ? 'बंद करें' : 'Close document review'}
              onClick={() => setDocSheetOpen(false)}
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        {/* Truthful processing location disclosure BEFORE file selection (NAVI-REPAIR.md Section 9, R18 & R19) */}
        <p style={{ fontSize: '0.875rem', lineHeight: 1.5, color: 'var(--ink-muted)' }}>
          {capabilities.allowServerPersonalUploads
            ? isHi
              ? 'डिफ़ॉल्ट रूप से फ़ाइलें आपके इसी ब्राउज़र टैब (On-device) में पढ़ी जाती हैं और मूल फ़ाइल बाइट्स सर्वर पर नहीं भेजे जाते। केवल पुष्टि किए गए गैर-संवेदनशील प्रकार और तारीख़ें आपके 10-मिनट के अस्थायी सत्र में जुड़ती हैं।'
              : 'By default, files are read strictly inside your browser tab (on-device) so zero original file bytes leave your device. Only the document type and non-identifying dates you confirm below are added to your 10-minute session.'
            : isHi
              ? 'आपकी फ़ाइल की जाँच इसी ब्राउज़र में होती है। फ़ाइल सर्वर पर नहीं भेजी जाती। आप जिन गैर-संवेदनशील विवरणों की पुष्टि करेंगे, सिर्फ़ वे इस सत्र में इस्तेमाल होंगे।'
              : 'On-device browser reading only: zero original file bytes leave your browser or reach the server. Only the document type and non-identifying details you confirm below are used in your 10-minute session.'}
        </p>

        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            ref={fileInputRef}
            type="file"
            aria-label={isHi ? 'जाँच के लिए दस्तावेज़ चुनें' : 'Choose a document to review'}
            tabIndex={-1}
            accept=".pdf,image/png,image/jpeg"
            className="visually-hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            className={current ? 'btn-outline-ink' : 'btn-signal'}
            style={{ width: 'auto', minBlockSize: '2.875rem' }}
            disabled={isUploadingDocument}
            onClick={() => fileInputRef.current?.click()}
          >
            <DocumentIcon />
            <span>
              {isUploadingDocument
                ? isHi
                  ? 'कागज़ पढ़ा जा रहा है...'
                  : 'Inspecting locally...'
                : current
                  ? isHi
                    ? 'दूसरा कागज़ चुनें'
                    : 'Choose another file'
                  : isHi
                    ? 'PDF या फ़ोटो चुनें'
                    : 'Select PDF or image'}
            </span>
          </button>

          {flatItems.length > 1 && (
            <div style={{ display: 'flex', gap: '0.375rem', marginInlineStart: 'auto' }}>
              <button
                type="button"
                className="btn-ghost"
                disabled={clampedIndex === 0}
                onClick={() => setSelectedIndex((i) => Math.max(0, i - 1))}
              >
                {isHi ? 'पिछला' : 'Previous'}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={clampedIndex >= flatItems.length - 1}
                onClick={() =>
                  setSelectedIndex((i) => Math.min(flatItems.length - 1, i + 1))
                }
              >
                {isHi ? 'अगला' : 'Next'}
              </button>
            </div>
          )}
        </div>

        {/* Conservative Name Discrepancy Warning (D07) */}
        {allDiscrepancies.length > 0 && (
          <div className="status-banner" role="status">
            <strong>
              {isHi
                ? 'दो कागज़ों में नाम अलग दिख रहे हैं'
                : 'Name difference noticed across documents'}
            </strong>
            <span style={{ fontSize: '0.875rem' }}>
              {allDiscrepancies
                .map((d) =>
                  isHi
                    ? `${d.leftMasked} बनाम ${d.rightMasked}: ${d.reviewQuestionHi}`
                    : `${d.leftMasked} vs ${d.rightMasked}: ${d.reviewQuestionEn}`,
                )
                .join(' ')}
            </span>
          </div>
        )}

        {current && (
          <div
            style={{
              border: '1px solid var(--ink-border)',
              borderRadius: '0.5rem',
              padding: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.875rem',
              background: '#FFFFFF',
            }}
          >
            {/* Scoped locator, honest reader attribution & lifecycle state */}
            <div
              style={{
                fontSize: '0.8125rem',
                color: 'var(--ink-muted)',
                display: 'flex',
                justifyContent: 'space-between',
                gap: '0.5rem',
                flexWrap: 'wrap',
              }}
            >
              <span>
                {isHi
                  ? `पृष्ठ ${current.cand.pageStart}${
                      current.cand.pageEnd > current.cand.pageStart
                        ? `–${current.cand.pageEnd}`
                        : ''
                    } · `
                  : `Page ${current.cand.pageStart}${
                      current.cand.pageEnd > current.cand.pageStart
                        ? `–${current.cand.pageEnd}`
                        : ''
                    } · `}
                <strong data-testid="doc-lifecycle-badge">
                  {current.cand.lifecycleStatus === 'selected_for_form'
                    ? isHi
                      ? 'इस आवेदन की तैयारी हेतु चयनित (प्राधिकरण को नहीं भेजा गया)'
                      : 'Selected for this form (not received by authority)'
                    : isHi
                      ? 'केवल इसी डिवाइस पर जाँचा गया'
                      : 'Reviewed on this device'}
                </strong>
              </span>
              <span data-testid="doc-reader-attribution">
                {renderReaderAttribution(current.cand.parsingMethod)}
              </span>
            </div>

            {(current.cand.observedSummaryEn || current.cand.observedSummaryHi) && (
              <p style={{ fontSize: '0.86rem', margin: 0, color: 'var(--ink)' }} data-testid="doc-observed-summary">
                {isHi ? current.cand.observedSummaryHi : current.cand.observedSummaryEn}
              </p>
            )}

            {/* UX11 Unclear scan / retake warning */}
            {(current.cand.extractionQuality === 'needs_retake_or_manual' ||
              current.cand.qualityWarnings.length > 0) && (
              <div className="status-banner" role="alert">
                <strong>
                  {isHi
                    ? `पृष्ठ ${current.cand.pageStart} की तारीख़ या अक्षर साफ़ नहीं हैं। तारीख़ लिखें या उसी पन्ने की फ़ोटो फिर लें।`
                    : `I can’t read every detail clearly on page ${current.cand.pageStart}. You can type it below or retake that page.`}
                </strong>
                {current.cand.qualityWarnings.length > 0 && (
                  <span style={{ fontSize: '0.825rem' }}>
                    {current.cand.qualityWarnings.join(' · ')}
                  </span>
                )}
              </div>
            )}

            {/* D08 Prompt-injection neutralization notice */}
            {current.cand.containsUntrustedText && (
              <div className="status-banner" role="status">
                <strong>
                  {isHi
                    ? 'दस्तावेज़ के भीतर निर्देश-जैसा टेक्स्ट केवल डेटा के रूप में पढ़ा गया।'
                    : 'Instruction-like wording inside the file was treated strictly as data.'}
                </strong>
              </div>
            )}

            {/* D03 Ambiguous DD/MM vs MM/DD date clarification */}
            {current.cand.ambiguousDateNotice && (
              <div className="status-banner" role="status">
                <strong>
                  {isHi
                    ? `तारीख़ "${current.cand.ambiguousDateNotice.rawDate}" दो तरह से पढ़ी जा सकती है:`
                    : `Date "${current.cand.ambiguousDateNotice.rawDate}" has two possible readings:`}
                </strong>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-outline-ink"
                    style={{ width: 'auto', minBlockSize: '2.5rem', padding: '0.35rem 0.75rem', fontSize: '0.85rem' }}
                    onClick={() => setDateDraft(current.cand.ambiguousDateNotice!.interpretationA)}
                  >
                    {current.cand.ambiguousDateNotice.interpretationA} (DD/MM)
                  </button>
                  <button
                    type="button"
                    className="btn-outline-ink"
                    style={{ width: 'auto', minBlockSize: '2.5rem', padding: '0.35rem 0.75rem', fontSize: '0.85rem' }}
                    onClick={() => setDateDraft(current.cand.ambiguousDateNotice!.interpretationB)}
                  >
                    {current.cand.ambiguousDateNotice.interpretationB} (MM/DD)
                  </button>
                </div>
              </div>
            )}

            {/* Short editable list of key fields (UX04) */}
            <div className="doc-field-row">
              <label htmlFor={kindSelectId}>
                {isHi ? 'दस्तावेज़ का प्रकार' : 'Document type'}
              </label>
              <select
                id={kindSelectId}
                className="doc-select-input"
                value={kindDraft}
                onChange={(e) => setKindDraft(e.target.value as ClassifiedDocumentKind)}
              >
                {(Object.keys(DOC_KIND_LABELS) as ClassifiedDocumentKind[]).map((k) => (
                  <option key={k} value={k}>
                    {isHi ? DOC_KIND_LABELS[k].hi : DOC_KIND_LABELS[k].en}
                  </option>
                ))}
              </select>
            </div>

            <div className="doc-field-row">
              <label htmlFor={dateInputId}>
                {isHi ? 'दस्तावेज़ / बिल की तारीख़' : 'Document / bill date'}
              </label>
              {editingDate || !dateDraft ? (
                <input
                  id={dateInputId}
                  type="text"
                  placeholder="YYYY-MM-DD"
                  className="doc-text-input"
                  value={dateDraft}
                  onChange={(e) => setDateDraft(e.target.value)}
                />
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <strong>{dateDraft}</strong>
                  <button
                    type="button"
                    className="source-link-btn"
                    style={{ minBlockSize: '2.25rem' }}
                    onClick={() => setEditingDate(true)}
                  >
                    {isHi ? 'बदलें' : 'Edit'}
                  </button>
                </div>
              )}
            </div>

            <div className="doc-field-row">
              <label htmlFor={periodInputId}>
                {isHi ? 'कवर की गई अवधि' : 'Period it covers'}
              </label>
              <input
                id={periodInputId}
                type="text"
                placeholder={isHi ? 'अस्पष्ट (यदि लागू हो तो लिखें)' : 'Not clear (optional)'}
                className="doc-text-input"
                value={periodDraft}
                onChange={(e) => setPeriodDraft(e.target.value)}
              />
            </div>

            <div className="doc-field-row">
              <label htmlFor={ownerSelectId}>
                {isHi ? 'कागज़ किसके नाम पर है?' : 'Whose name is on it?'}
              </label>
              <select
                id={ownerSelectId}
                className="doc-select-input"
                value={ownerChoice}
                onChange={(e) =>
                  setOwnerChoice(e.target.value as 'applicant' | 'other' | 'unclear')
                }
              >
                <option value="unclear">{isHi ? 'चुनें / निश्चित नहीं' : 'Choose / Not sure'}</option>
                <option value="applicant">{isHi ? 'मेरे नाम पर (Mine)' : 'Mine'}</option>
                <option value="other">
                  {isHi ? 'किसी और के नाम पर (Someone else’s)' : "Someone else's"}
                </option>
              </select>
            </div>
          </div>
        )}

        <div className="dialog-sticky-actions">
          <button
            type="button"
            className="btn-outline-ink"
            style={{ width: 'auto' }}
            onClick={() => setDocSheetOpen(false)}
          >
            {isHi ? 'बिना फ़ाइल के बताएँ' : 'Describe it instead'}
          </button>

          {current && (
            <>
              <button
                type="button"
                className="btn-outline-ink"
                style={{ width: 'auto' }}
                data-testid="doc-wrong-document-btn"
                onClick={() => void handleWrongDocument()}
              >
                {isHi ? 'गलत कागज़ चुना गया' : 'Wrong document'}
              </button>
              <button
                type="button"
                className="btn-outline-ink"
                style={{ width: 'auto' }}
                data-testid="doc-not-sure-btn"
                onClick={() => void handleMarkNotSure()}
              >
                {isHi ? 'निश्चित नहीं (Not sure)' : 'Not sure'}
              </button>
              <button
                type="button"
                className="btn-signal"
                style={{ minInlineSize: '12rem', minBlockSize: '3rem' }}
                data-testid="doc-confirm-details-btn"
                onClick={() => void handleConfirmCurrent()}
              >
                {isHi ? 'इन विवरणों की पुष्टि करें' : 'Confirm these details'}
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
