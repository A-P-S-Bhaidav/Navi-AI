'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GuideControl, GuideKey } from '@/server/filingHelp';

type Pair = readonly [string, string];
type Guide = { title: Pair; url: string; link: Pair; steps: readonly Pair[] };

// Only these verified public entry links are available. The companion never inspects an unconnected tab.
const guides: Record<GuideKey, Guide> = {
  pan: {
    title: ['PAN name correction', 'पैन में नाम सुधार'],
    url: 'https://www.pan.utiitsl.com/csf.html',
    link: ['Open UTIITSL PAN services', 'UTIITSL पैन सेवा खोलें'],
    steps: [
      ['Start on the UTIITSL correction page. For a new correction request, choose “Apply for Changes/Correction in PAN Data”. If you already applied, check the existing request first.',
       'UTIITSL पर नए सुधार के लिए “Apply for Changes/Correction in PAN Data” चुनें। अगर पहले आवेदन कर चुके हैं तो पहले उसका स्टेटस जाँचें।'],
      ['Choose the application option that fits you. Follow the site’s identity checks privately. Never paste your PAN, Aadhaar, password or OTP into this chat.',
       'अपने लिए सही विकल्प चुनें। पहचान की जाँच साइट पर ही करें। अपना पैन, आधार, पासवर्ड या ओटीपी चैट में न डालें।'],
      ['Check the name field against the supporting record you intend to use. If the two spellings still differ or you are unsure which one is right, pause before proceeding.',
       'नाम को उस दस्तावेज़ से मिलाएँ जिसका आप प्रमाण देना चाहते हैं। वर्तनी अलग हो या सही नाम को लेकर संदेह हो तो पहले जाँचें।'],
      ['Use the current document list shown for your application. Supply only what the portal requests, using its specified upload or delivery method. Do not send files to this chat for filing.',
       'पोर्टल की मौजूदा सूची देखें। माँगे गए दस्तावेज़ पोर्टल के निर्देश के अनुसार अपलोड करें या पहुँचाएँ। आवेदन के लिए फ़ाइलें इस चैट में न भेजें।'],
      ['Review the preview, spelling, attachments and any fee. Complete any signature, payment and submission yourself on the portal. If the outcome is unclear, check the status before retrying.',
       'विवरण, नाम, दस्तावेज़ और शुल्क जाँचें। हस्ताक्षर, भुगतान और आवेदन आप पोर्टल पर ही पूरा करें। नतीजा साफ़ न हो तो दोबारा भेजने से पहले स्थिति जाँचें।'],
      ['Save the official acknowledgement if issued and follow any remaining instructions there. Navi has not received or verified a submission receipt.',
       'पोर्टल पर रसीद मिले तो उसे सुरक्षित रखें और बाकी निर्देश पढ़ें। Navi को जमा होने की पुष्टि या रसीद नहीं मिली है।'],
    ],
  },
  aadhaar: {
    title: ['Aadhaar update options', 'आधार अपडेट के विकल्प'],
    url: 'https://uidai.gov.in/',
    link: ['Open UIDAI', 'UIDAI खोलें'],
    steps: [
      ['Open UIDAI and check the latest name update instructions. A document update and a change of name are different requests.',
       'UIDAI पर नाम बदलने के ताज़ा निर्देश देखें। दस्तावेज़ अपडेट और नाम बदलने की सेवाएँ अलग हैं।'],
      ['Check whether your change requires a centre visit. If it does, use UIDAI’s locator and confirm the required documents before travelling. If the page is unavailable, pause and try UIDAI again later.',
       'देखें कि क्या केंद्र जाना ज़रूरी है। ज़रूरत हो तो UIDAI से केंद्र ढूँढें और जाने से पहले दस्तावेज़ों की सूची जाँचें। साइट न खुले तो बाद में फिर कोशिश करें।'],
      ['Complete verification only with UIDAI or the authorized centre. Save any acknowledgement privately. This guide cannot confirm an update.',
       'सत्यापन केवल UIDAI या अधिकृत केंद्र पर करें। रसीद अपने पास रखें। यह गाइड बदलाव होने की पुष्टि नहीं कर सकती।'],
    ],
  },
};

type HelperSubMode = 'none' | 'pick_step' | 'ask_field' | 'report_problem';

type Props = {
  control: GuideControl;
  hi: boolean;
  busy: boolean;
  reply: (text: string) => void;
  initialStepIndex?: number;
  initialClosed?: boolean;
  onProgressChange?: (stepIndex: number, closed: boolean) => void;
  onSpeakStep?: (stepIndex: number) => void;
  isSpeakingStep?: boolean;
  onStopSpeaking?: () => void;
};
type PictureWindow = { requestWindow: (options: { width: number; height: number }) => Promise<Window> };

export function FilingGuide({
  control,
  hi,
  busy,
  reply,
  initialStepIndex = 0,
  initialClosed = false,
  onProgressChange,
  onSpeakStep,
  isSpeakingStep = false,
  onStopSpeaking,
}: Props) {
  const lang = hi ? 1 : 0;
  const [index, setIndex] = useState(initialStepIndex);
  const [panel, setPanel] = useState<Window | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [closed, setClosed] = useState(initialClosed);
  const [helperMode, setHelperMode] = useState<HelperSubMode>('none');
  const [helperInput, setHelperInput] = useState('');
  const mounted = useRef(false);
  const opening = useRef(false);
  const child = useRef<Window | null>(null);

  useEffect(() => {
    setIndex(initialStepIndex);
  }, [initialStepIndex]);

  useEffect(() => {
    setClosed(initialClosed);
  }, [initialClosed]);

  useEffect(() => {
    mounted.current = true;
    const cleanup = () => {
      child.current?.close();
      child.current = null;
    };
    window.addEventListener('pagehide', cleanup);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', cleanup);
      cleanup();
    };
  }, []);

  if (
    control === 'verifyPair' ||
    control === 'pickRecord' ||
    control === 'confirmPanTarget' ||
    control === 'confirmAadhaarTarget'
  ) {
    const choices: Array<{ label: Pair; primary?: boolean }> =
      control === 'verifyPair'
        ? [
            { label: ['Yes, Aadhaar and PAN', 'हाँ'], primary: true },
            { label: ['No', 'नहीं'] },
          ]
        : control === 'confirmPanTarget'
          ? [
              { label: ['Correct PAN', 'पैन ठीक करें'], primary: true },
              { label: ['Correct Aadhaar', 'आधार ठीक करें'] },
            ]
          : control === 'confirmAadhaarTarget'
            ? [
                { label: ['Correct Aadhaar', 'आधार ठीक करें'], primary: true },
                { label: ['Correct PAN', 'पैन ठीक करें'] },
              ]
            : [
                { label: ['Correct PAN', 'पैन ठीक करें'] },
                { label: ['Correct Aadhaar', 'आधार ठीक करें'] },
                { label: ["I'm not sure", 'पता नहीं'] },
              ];
    return (
      <div className="turn-actions-row">
        {choices.map((option) => (
          <button
            key={option.label[0]}
            type="button"
            className={`thread-action-btn${option.primary ? ' thread-action-primary' : ''}`}
            disabled={busy}
            onClick={() => reply(option.label[lang])}
          >
            {option.label[lang]}
          </button>
        ))}
      </div>
    );
  }

  const guide = guides[control];
  const safeIndex = Math.min(Math.max(0, index), guide.steps.length - 1);
  const step = guide.steps[safeIndex]!;
  const last = safeIndex === guide.steps.length - 1;
  const returnToChat = () => {
    child.current?.close();
    child.current = null;
    setPanel(null);
  };

  const commitProgress = (nextStep: number, nextClosed: boolean) => {
    setIndex(nextStep);
    setClosed(nextClosed);
    setHelperMode('none');
    onProgressChange?.(nextStep, nextClosed);
  };

  const submitHelperPrompt = () => {
    const clean = helperInput.trim();
    if (!clean || busy) return;
    const prefix =
      helperMode === 'ask_field'
        ? hi
          ? 'यह फ़ील्ड क्या है: '
          : 'What does this field mean: '
        : hi
          ? 'मुझे इस चरण पर समस्या है: '
          : 'I have a problem on this step: ';
    setHelperInput('');
    reply(`${prefix}${clean}`);
  };

  async function detach() {
    if (opening.current || child.current) return;
    opening.current = true;
    setBlocked(false);
    try {
      // Request only a small window for our own instructions, never a handle to the portal.
      const pip = (window as Window & { documentPictureInPicture?: PictureWindow }).documentPictureInPicture;
      const win = pip
        ? await pip.requestWindow({ width: 390, height: 490 })
        : window.open('', '_blank', 'popup=yes,width=390,height=510,resizable=yes,scrollbars=yes');
      if (!win) throw new Error('WINDOW_UNAVAILABLE');
      if (!mounted.current) { win.close(); return; }
      child.current = win;
      win.document.title = 'Navi AI';
      win.document.documentElement.lang = hi ? 'hi' : 'en';
      for (const node of document.querySelectorAll('link[rel="stylesheet"],style')) {
        win.document.head.append(node.cloneNode(true));
      }
      win.addEventListener('pagehide', () => {
        if (child.current === win) {
          child.current = null;
          if (mounted.current) setPanel(null);
        }
      }, { once: true });
      setPanel(win);
    } catch {
      child.current?.close();
      child.current = null;
      if (mounted.current) setBlocked(true);
    } finally {
      opening.current = false;
    }
  }

  if (closed) return <button type="button" className="thread-action-btn"
    onClick={() => commitProgress(0, false)}>{hi ? 'गाइड फिर खोलें' : 'Reopen guide'}</button>;

  // Contextual user-led fallback choices: NEVER show all 4 ("I'm on a different step", "What does this field mean?", "I have a problem", "Resume") at once!
  const showFieldChoice = helperMode === 'none' && safeIndex <= 2;
  const showDifferentStepChoice = helperMode === 'none';
  const showProblemChoice = helperMode === 'none' && safeIndex >= 1;

  const content = (
    <section className="filing-guide" aria-label={guide.title[lang]} lang={hi ? 'hi' : 'en'}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong>{guide.title[lang]}</strong>
        {onSpeakStep && (
          <button
            type="button"
            className="inline-link-btn"
            style={{ minBlockSize: '2.25rem' }}
            data-testid="guide-speak-step-btn"
            onClick={() => (isSpeakingStep ? onStopSpeaking?.() : onSpeakStep(safeIndex))}
          >
            {isSpeakingStep
              ? hi
                ? 'रोकें'
                : 'Stop'
              : hi
                ? 'यह चरण सुनें'
                : 'Listen to step'}
          </button>
        )}
      </div>

      <div aria-live="polite" aria-atomic="true">
        <small>{hi ? 'चरण' : 'Step'} {safeIndex + 1} / {guide.steps.length}</small>
        <p>{step[lang]}</p>
      </div>
      <a target="_blank" rel="noopener noreferrer" href={guide.url}>{guide.link[lang]}</a>

      {helperMode === 'none' ? (
        <>
          <div className="filing-buttons">
            {safeIndex > 0 && <button type="button" onClick={() => commitProgress(safeIndex - 1, false)}>{hi ? 'पीछे' : 'Back'}</button>}
            {!last && <button type="button" className="filing-next" onClick={() => commitProgress(safeIndex + 1, false)}>
              {hi ? 'अगला चरण' : 'Next step'}</button>}
            {panel
              ? <button type="button" onClick={returnToChat}>{hi ? 'चैट में लौटें' : 'Return to chat'}</button>
              : <button type="button" onClick={() => void detach()}>{hi ? 'गाइड अलग खोलें' : 'Pop out guide'}</button>}
            <button type="button" onClick={() => { returnToChat(); commitProgress(safeIndex, true); }}>
              {hi ? 'गाइड बंद करें' : 'End guide'}</button>
          </div>

          <div
            data-testid="guide-contextual-choices"
            style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}
          >
            {showDifferentStepChoice && (
              <button
                type="button"
                className="inline-link-btn"
                onClick={() => setHelperMode('pick_step')}
              >
                {hi ? 'मैं किसी अलग चरण पर हूँ' : 'I’m on a different step'}
              </button>
            )}
            {showFieldChoice && (
              <button
                type="button"
                className="inline-link-btn"
                onClick={() => setHelperMode('ask_field')}
              >
                {hi ? 'इस फ़ील्ड का क्या मतलब है?' : 'What does this field mean?'}
              </button>
            )}
            {showProblemChoice && (
              <button
                type="button"
                className="inline-link-btn"
                onClick={() => setHelperMode('report_problem')}
              >
                {hi ? 'मुझे समस्या आ रही है' : 'I have a problem'}
              </button>
            )}
          </div>
        </>
      ) : helperMode === 'pick_step' ? (
        <div
          data-testid="guide-step-picker"
          style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid var(--ink-border)' }}
        >
          <small style={{ fontWeight: 600 }}>
            {hi ? 'आधिकारिक स्क्रीन से मेल खाता चरण चुनें:' : 'Select the step matching your screen:'}
          </small>
          <div className="filing-buttons">
            {guide.steps.map((_, sIdx) => (
              <button
                key={sIdx}
                type="button"
                onClick={() => commitProgress(sIdx, false)}
              >
                {hi ? `चरण ${sIdx + 1}` : `Step ${sIdx + 1}`}
              </button>
            ))}
            <button
              type="button"
              className="filing-next"
              onClick={() => setHelperMode('none')}
            >
              {hi ? 'वापस जारी रखें' : 'Resume'}
            </button>
          </div>
        </div>
      ) : (
        <div
          data-testid="guide-inline-helper-box"
          style={{
            marginTop: '0.75rem',
            paddingTop: '0.65rem',
            borderTop: '1px solid var(--ink-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <label style={{ fontSize: '0.86rem', fontWeight: 600 }}>
            {helperMode === 'ask_field'
              ? hi
                ? 'फ़ील्ड का शीर्षक लिखें (पैन, आधार या OTP कभी न लिखें):'
                : 'Share the non-sensitive field label (never paste PAN, Aadhaar or OTP):'
              : hi
                ? 'स्क्रीन पर दिख रही समस्या या संदेश लिखें (निजी संख्या न लिखें):'
                : 'Describe what went wrong on the screen (keep IDs and tokens private):'}
          </label>
          <input
            type="text"
            value={helperInput}
            onChange={(e) => setHelperInput(e.target.value)}
            placeholder={
              helperMode === 'ask_field'
                ? hi
                  ? 'जैसे: AO Code या Category of Applicant'
                  : 'e.g., AO Code or Proof of PAN'
                : hi
                  ? 'जैसे: साइट खुल नहीं रही या फ़्रीज़ हो गई'
                  : 'e.g., Portal returned 503 or froze'
            }
            style={{
              width: '100%',
              minBlockSize: '2.75rem',
              padding: '0.45rem 0.65rem',
              border: '1px solid var(--ink)',
              borderRadius: '0.4rem',
              font: 'inherit',
              background: '#FFFFFF',
            }}
          />
          <div className="filing-buttons" style={{ margin: 0 }}>
            <button
              type="button"
              disabled={busy || !helperInput.trim()}
              onClick={submitHelperPrompt}
            >
              {hi ? 'चैट में पूछें' : 'Ask in chat'}
            </button>
            <button
              type="button"
              className="filing-next"
              onClick={() => {
                setHelperMode('none');
                setHelperInput('');
              }}
            >
              {hi ? 'वापस जारी रखें' : 'Resume'}
            </button>
          </div>
        </div>
      )}

      <small>{hi ? 'आप चरण बदलते हैं। Navi आधिकारिक साइट को देख या नियंत्रित नहीं कर सकती।'
        : 'You advance the steps. Navi cannot see or control the official site.'}</small>
      {blocked && <p role="status">{hi ? 'यहाँ गाइड खुली रखें और पोर्टल अलग टैब में खोलें।'
        : 'Keep the guide here and open the portal in another tab.'}</p>}
    </section>
  );
  return panel ? <>
    {createPortal(content, panel.document.body)}
    <button type="button" className="thread-action-btn" onClick={returnToChat}>
      {hi ? 'गाइड यहाँ वापस लाएँ' : 'Bring guide back here'}</button>
  </> : content;
}
