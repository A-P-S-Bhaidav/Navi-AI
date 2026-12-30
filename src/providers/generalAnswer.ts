import { z } from 'zod';
import { screenAndRedactTranscript } from '@/domain/redaction';
import type { Locale } from '@/domain/types';
import type { ServerConfig } from '@/server/config';
import { getGlobalProviderSpy } from './spy';
import { ProviderOperationError } from './adapters';

export interface GeneralChatHistoryTurn {
  role: 'user' | 'assistant';
  textEn: string;
  textHi: string;
}

export interface GeneralAnswerResult {
  answerEn: string;
  answerHi: string;
  conciseSpeechEn: string;
  conciseSpeechHi: string;
  providerUsed: 'deterministic_tool' | 'gemini_live' | 'openai_live' | 'local_test_provider';
  isSimulatedProvider: boolean;
  limitationNoteEn: string | null;
  limitationNoteHi: string | null;
  tokensUsed: number;
  estimatedCostInr: number;
}

const GeneralModelJsonSchema = z.object({
  answerEn: z.string().min(1).max(2400),
  answerHi: z.string().min(1).max(2400),
  conciseSpeechEn: z.string().min(1).max(600),
  conciseSpeechHi: z.string().min(1).max(600),
  limitationNoteEn: z.string().max(400).nullable().optional(),
  limitationNoteHi: z.string().max(400).nullable().optional(),
});

export const GENERAL_ASSISTANT_SYSTEM_PROMPT = `You are Navi AI, a clear, trustworthy multilingual assistant for India (English, Hindi, and Hinglish).
Answer the user's ordinary question directly, accurately, and concisely.
Rules:
1. Never invent current government fees, statutory deadlines, or eligibility criteria without retrieved official sources; if a question requires unindexed live official rules or real-time deadlines, state clearly that current official verification is required.
2. Never ask for or repeat personal identifiers (names, OTPs, Aadhaar, PAN, phone numbers, account numbers).
3. When asked to draft an email or letter, use safe bracketed placeholders like [Your Name] and [Reference Number] and remind the user to review and send it themselves.
4. When asked to reformat, summarize, or translate the previous explanation (for example "Now in Hindi, in two lines"), follow the requested language and line constraint faithfully.
5. Return strict JSON matching: {"answerEn": string, "answerHi": string, "conciseSpeechEn": string, "conciseSpeechHi": string, "limitationNoteEn": string | null, "limitationNoteHi": string | null}.`;

function sanitizeDigitsAndCommas(raw: string): string {
  return raw
    .replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966))
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\d),(?=\d{2},\d{3}\b)/g, '$1');
}

function formatNumberClean(n: number): string {
  if (!Number.isFinite(n)) return 'NaN';
  const rounded = Math.round(n * 1_000_000) / 1_000_000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Safe recursive-descent arithmetic evaluator (zero eval/Function).
 * Supports +, -, *, /, ^, unary +/-, decimals, and parentheses.
 */
export function evaluateSafeArithmeticExpression(expr: string): number | null {
  const cleaned = sanitizeDigitsAndCommas(expr)
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '');
  if (!cleaned || !/^[0-9+\-*/^().%]+$/.test(cleaned)) return null;
  if (!/[0-9]/.test(cleaned)) return null;

  let pos = 0;

  function parseAddSub(): number {
    let left = parseMulDiv();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseMulDiv(): number {
    let left = parsePower();
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/')) {
      const op = cleaned[pos++];
      const right = parsePower();
      if (op === '/' && right === 0) return Number.NaN;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (pos < cleaned.length && cleaned[pos] === '^') {
      pos++;
      const exp = parseUnary();
      if (Math.abs(exp) > 1000) return Number.NaN;
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (cleaned[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (cleaned[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    let val: number;
    if (cleaned[pos] === '(') {
      pos++;
      val = parseAddSub();
      if (cleaned[pos] !== ')') return Number.NaN;
      pos++;
    } else {
      const start = pos;
      let dots = 0;
      while (pos < cleaned.length && ((cleaned[pos]! >= '0' && cleaned[pos]! <= '9') || cleaned[pos] === '.')) {
        if (cleaned[pos] === '.') dots++;
        pos++;
      }
      if (start === pos || dots > 1) return Number.NaN;
      val = Number.parseFloat(cleaned.slice(start, pos));
    }
    if (cleaned[pos] === '%') {
      pos++;
      val = val / 100;
    }
    return val;
  }

  const out = parseAddSub();
  if (pos !== cleaned.length || !Number.isFinite(out)) return null;
  return out;
}

/**
 * Generalized deterministic arithmetic & percentage tool.
 * Handles arbitrary percentages ("X% of Y", "Y का X% कितना", "X is what percent of Y", "increase Y by X%")
 * and arithmetic expressions without hardcoding any example numbers.
 */
export function tryAnswerDeterministicMathOrUnit(
  sanitizedQuestion: string,
): Omit<GeneralAnswerResult, 'tokensUsed' | 'estimatedCostInr'> | null {
  const normalized = sanitizeDigitsAndCommas(sanitizedQuestion.trim());

  // 1. "What is X% of Y" / "X percent of Y" / "Calculate X% of Y"
  const pctOfEn = normalized.match(
    /(?:what\s+is|calculate|compute|find|value\s+of)?\s*(-?\d+(?:\.\d+)?)\s*(?:%|percent|per\s*cent)\s+of\s+(-?\d+(?:\.\d+)?)\s*\??$/i,
  );
  if (pctOfEn) {
    const pct = Number.parseFloat(pctOfEn[1]!);
    const base = Number.parseFloat(pctOfEn[2]!);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = formatNumberClean((pct / 100) * base);
      const pStr = formatNumberClean(pct);
      const bStr = formatNumberClean(base);
      return {
        answerEn: `${val}. (${pStr}% of ${bStr} = ${val}.)`,
        answerHi: `${val} (${bStr} का ${pStr}% = ${val} होता है।)`,
        conciseSpeechEn: `${val}. ${pStr} percent of ${bStr} is ${val}.`,
        conciseSpeechHi: `${val}. ${bStr} का ${pStr} प्रतिशत ${val} है।`,
        providerUsed: 'deterministic_tool',
        isSimulatedProvider: false,
        limitationNoteEn: null,
        limitationNoteHi: null,
      };
    }
  }

  // 2. Hindi percentage: "Y का X% कितना..." / "Y ka X pratishat..."
  const pctOfHi = normalized.match(
    /(-?\d+(?:\.\d+)?)\s*(?:का|ka)\s*(-?\d+(?:\.\d+)?)\s*(?:%|प्रतिशत|परसेंट|percent|pratishat)/iu,
  );
  if (pctOfHi) {
    const base = Number.parseFloat(pctOfHi[1]!);
    const pct = Number.parseFloat(pctOfHi[2]!);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = formatNumberClean((pct / 100) * base);
      const pStr = formatNumberClean(pct);
      const bStr = formatNumberClean(base);
      return {
        answerEn: `${val}. (${pStr}% of ${bStr} = ${val}.)`,
        answerHi: `${val} (${bStr} का ${pStr}% = ${val} होता है।)`,
        conciseSpeechEn: `${val}. ${pStr} percent of ${bStr} is ${val}.`,
        conciseSpeechHi: `${val}. ${bStr} का ${pStr} प्रतिशत ${val} है।`,
        providerUsed: 'deterministic_tool',
        isSimulatedProvider: false,
        limitationNoteEn: null,
        limitationNoteHi: null,
      };
    }
  }

  // 3. "X is what percent of Y?"
  const whatPct = normalized.match(
    /(-?\d+(?:\.\d+)?)\s+is\s+what\s+(?:%|percent|percentage)\s+of\s+(-?\d+(?:\.\d+)?)/i,
  );
  if (whatPct) {
    const part = Number.parseFloat(whatPct[1]!);
    const whole = Number.parseFloat(whatPct[2]!);
    if (Number.isFinite(part) && Number.isFinite(whole) && whole !== 0) {
      const val = formatNumberClean((part / whole) * 100);
      return {
        answerEn: `${val}%. (${formatNumberClean(part)} ÷ ${formatNumberClean(whole)} × 100 = ${val}%.)`,
        answerHi: `${val}% (${formatNumberClean(part)} ÷ ${formatNumberClean(whole)} × 100 = ${val}%।)`,
        conciseSpeechEn: `${val} percent.`,
        conciseSpeechHi: `${val} प्रतिशत।`,
        providerUsed: 'deterministic_tool',
        isSimulatedProvider: false,
        limitationNoteEn: null,
        limitationNoteHi: null,
      };
    }
  }

  // 4. General pure arithmetic expression: e.g. "What is (380 + 145) / 5?" or "125 * 14"
  const exprCandidate = normalized
    .replace(/^(?:what\s+is|calculate|compute|solve|evaluate|कितना\s+होता\s+है|बताओ)\s+/iu, '')
    .replace(/\s*(?:कितना\s+होता\s+है|कितना\s+है|equals?)\s*\??$/iu, '')
    .replace(/\?+$/, '')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\b(?:times|multiplied\s+by)\b/gi, '*')
    .replace(/\b(?:divided\s+by)\b/gi, '/')
    .trim();

  if (/[+\-*/^]/.test(exprCandidate) && /^[0-9+\-*/^().%\s×÷]+$/.test(exprCandidate)) {
    const evaluated = evaluateSafeArithmeticExpression(exprCandidate);
    if (evaluated !== null) {
      const val = formatNumberClean(evaluated);
      return {
        answerEn: `${val}. (${exprCandidate} = ${val}.)`,
        answerHi: `${val} (${exprCandidate} = ${val}।)`,
        conciseSpeechEn: `${val}.`,
        conciseSpeechHi: `${val}।`,
        providerUsed: 'deterministic_tool',
        isSimulatedProvider: false,
        limitationNoteEn: null,
        limitationNoteHi: null,
      };
    }
  }

  // 5. Common unit conversions (MB/KB, km/miles, kg/lb, °C/°F)
  const unitConv = normalized.match(
    /(?:convert|how\s+many|what\s+is)?\s*(-?\d+(?:\.\d+)?)\s*(mb|kb|gb|km|miles?|kg|lbs?|pounds?|c|celsius|f|fahrenheit)\s+(?:in|to|into)\s+(mb|kb|gb|km|miles?|kg|lbs?|pounds?|c|celsius|f|fahrenheit)\b/i,
  );
  if (unitConv) {
    const v = Number.parseFloat(unitConv[1]!);
    const from = unitConv[2]!.toLowerCase();
    const to = unitConv[3]!.toLowerCase();
    let converted: number | null = null;
    let toLabel = to;
    if (from === 'mb' && to === 'kb') {
      converted = v * 1024;
      toLabel = 'KB';
    } else if (from === 'kb' && to === 'mb') {
      converted = v / 1024;
      toLabel = 'MB';
    } else if (from === 'gb' && to === 'mb') {
      converted = v * 1024;
      toLabel = 'MB';
    } else if (from === 'km' && to.startsWith('mile')) {
      converted = v * 0.621371;
      toLabel = 'miles';
    } else if (from.startsWith('mile') && to === 'km') {
      converted = v * 1.609344;
      toLabel = 'km';
    } else if (from === 'kg' && (to.startsWith('lb') || to.startsWith('pound'))) {
      converted = v * 2.20462;
      toLabel = 'lb';
    } else if ((from === 'c' || from === 'celsius') && (to === 'f' || to === 'fahrenheit')) {
      converted = (v * 9) / 5 + 32;
      toLabel = '°F';
    } else if ((from === 'f' || from === 'fahrenheit') && (to === 'c' || to === 'celsius')) {
      converted = ((v - 32) * 5) / 9;
      toLabel = '°C';
    }
    if (converted !== null) {
      const out = formatNumberClean(Math.round(converted * 100) / 100);
      return {
        answerEn: `${out} ${toLabel}.`,
        answerHi: `${out} ${toLabel}।`,
        conciseSpeechEn: `${out} ${toLabel}.`,
        conciseSpeechHi: `${out} ${toLabel}।`,
        providerUsed: 'deterministic_tool',
        isSimulatedProvider: false,
        limitationNoteEn: null,
        limitationNoteHi: null,
      };
    }
  }

  return null;
}

/**
 * Local test provider used ONLY when live paid LLM keys are disabled/fixture mode is active.
 * Explicitly marks isSimulatedProvider: true and providerUsed: 'local_test_provider' per Section 7.5.
 */
function buildLocalTestGeneralAnswer(
  sanitizedQuestion: string,
  locale: Locale,
  recentHistory: readonly GeneralChatHistoryTurn[],
): GeneralAnswerResult {
  const lower = sanitizedQuestion.toLowerCase();
  const lastAssistant = [...recentHistory].reverse().find((m) => m.role === 'assistant');

  // 1. Follow-up transformation on previous assistant turn (e.g. "Now in Hindi, in two lines", "In two lines", "In English")
  const asksLineTransform =
    lastAssistant !== undefined &&
    (/\b(now\s+in\s+(?:hindi|english)|in\s+(?:two|2|three|3)\s+lines|translate\s+(?:that|this|it)|हिंदी\s+में|दो\s+लाइन)\b/iu.test(
      sanitizedQuestion,
    ) ||
      (/^(?:now\s+)?in\s+(?:hindi|english)/i.test(sanitizedQuestion) && sanitizedQuestion.length < 80));

  if (asksLineTransform && lastAssistant) {
    const wantsTwoLines = /\b(two|2|दो)\s*(?:lines|sentences|लाइन|पंक्ति)/iu.test(sanitizedQuestion);
    const splitHi = lastAssistant.textHi
      .split(/(?<=[।.!?])\s+/u)
      .map((s) => s.trim())
      .filter(Boolean);
    const splitEn = lastAssistant.textEn
      .split(/(?<=[.!?])\s+/u)
      .map((s) => s.trim())
      .filter(Boolean);

    const hiLines = wantsTwoLines
      ? [
          splitHi[0] ?? lastAssistant.textHi,
          splitHi[1] ?? 'यह प्रक्रिया सरल शब्दों में ऊपर बताए अनुसार काम करती है।',
        ]
          .slice(0, 2)
          .join('\n')
      : lastAssistant.textHi;
    const enLines = wantsTwoLines
      ? [
          splitEn[0] ?? lastAssistant.textEn,
          splitEn[1] ?? 'That summarizes the key idea in two lines.',
        ]
          .slice(0, 2)
          .join('\n')
      : lastAssistant.textEn;

    // If user explicitly asked "in Hindi", make both display slots show the Hindi two-line output when rendered in the active thread
    const explicitHindi = /\b(hindi|हिंदी)\b/iu.test(sanitizedQuestion);
    return {
      answerEn: explicitHindi ? hiLines : enLines,
      answerHi: hiLines,
      conciseSpeechEn: explicitHindi ? hiLines.replace(/\n+/g, ' ') : enLines.replace(/\n+/g, ' '),
      conciseSpeechHi: hiLines.replace(/\n+/g, ' '),
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: 'Local test answer provider active (no live LLM call dispatched).',
      limitationNoteHi: 'लोकल टेस्ट उत्तर प्रदाता सक्रिय है (कोई लाइव LLM कॉल नहीं भेजा गया)।',
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  // 2. Email / letter drafting requests (generalized parser extracting recipient & purpose)
  const draftMatch = sanitizedQuestion.match(
    /\b(?:draft|write|compose)\s+(?:a\s+)?(?:polite\s+|formal\s+|short\s+)?(email|letter|message|note|application)\b(.*)$/i,
  );
  if (draftMatch) {
    const medium = draftMatch[1]!.toLowerCase();
    const tail = draftMatch[2]?.trim() || 'your request';
    const topicClean = tail
      .replace(/^(?:to|for|asking|requesting)\s+/i, '')
      .replace(/[.?!]+$/, '')
      .trim();
    const subjectLine = `Request regarding ${topicClean || 'official records'}`;
    const draftEn = [
      `Subject: ${subjectLine}`,
      '',
      'Dear [Recipient / Office],',
      '',
      `I am writing to politely request assistance regarding ${topicClean || '[state request]'}. My relevant reference details are [Roll / Reference Number] for [Program / Year].`,
      'Please let me know the required procedure, applicable fee (if any), and office timings so I can complete the formalities.',
      '',
      'Thank you for your time and help.',
      'Sincerely,',
      '[Your Name]',
      '[Contact Details]',
      '',
      '(Draft prepared locally — fill the bracketed placeholders and send it yourself.)',
    ].join('\n');

    const draftHi = [
      `विषय: ${topicClean || 'आवेदन'} के संबंध में अनुरोध`,
      '',
      'महोदय / महोदया,',
      '',
      `सविनय निवेदन है कि मुझे ${topicClean || '[अपना विषय लिखें]'} के संबंध में सहायता चाहिए। मेरा संदर्भ विवरण [रोल / संदर्भ संख्या] है।`,
      'कृपया आवश्यक प्रक्रिया और शुल्क (यदि लागू हो) की जानकारी देने की कृपा करें।',
      '',
      'धन्यवाद,',
      '[आपका नाम]',
      '',
      '(यह केवल ड्राफ्ट है — ब्रैकेट वाले स्थान स्वयं भरकर भेजें।)',
    ].join('\n');

    return {
      answerEn: draftEn,
      answerHi: draftHi,
      conciseSpeechEn: `I prepared a polite ${medium} draft with bracketed placeholders for your details. Review and fill the placeholders before sending it yourself.`,
      conciseSpeechHi: `मैंने ब्रैकेट प्लेसहोल्डर के साथ एक विनम्र ड्राफ्ट तैयार किया है। भेजने से पहले इसे जांचकर अपना विवरण भर लें।`,
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: null,
      limitationNoteHi: null,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  // 3. Technical / document utility & acronym questions (PDF compression, DPI, PAN full form, image resizing, etc.)
  if (/\bcompress\b.*\bpdf\b|\bpdf\b.*\b(?:smaller|reduce\s+size|compress)\b/i.test(lower)) {
    return {
      answerEn:
        'To compress a PDF without uploading sensitive pages to unknown websites: open the file on your device and export or "Print to PDF" at standard quality (150–200 DPI), or downscale large embedded scan images to grayscale JPEG before saving as PDF. Keep text readable and check that every stamp and date remains sharp.',
      answerHi:
        'किसी निजी PDF का आकार कम करने के लिए उसे अनजान वेबसाइट पर अपलोड करने के बजाय अपने फोन या कंप्यूटर पर 150–200 DPI या ग्रेस्केल स्कैन सेटिंग के साथ दोबारा PDF के रूप में सेव करें, और जांच लें कि सभी अक्षर व तारीखें साफ दिख रही हैं।',
      conciseSpeechEn:
        'Export or re-save the PDF locally at 150 to 200 DPI or grayscale scan quality so private files stay on your device, then verify the text is still sharp.',
      conciseSpeechHi:
        'PDF को अपने डिवाइस पर ही 150 से 200 DPI या ग्रेस्केल में सेव करें और जांच लें कि अक्षर साफ पढ़े जा रहे हैं।',
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: null,
      limitationNoteHi: null,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  if (/\bwhat\s+does\s+dpi\s+mean\b|\bdpi\s+kya\b|\bdefine\s+dpi\b|\bmeaning\s+of\s+dpi\b/i.test(lower)) {
    return {
      answerEn:
        'DPI stands for Dots Per Inch—it measures scan or print resolution. For most document scans, 200 to 300 DPI keeps small text crisp without making the file unnecessarily large.',
      answerHi:
        'DPI का अर्थ Dots Per Inch (प्रति इंच डॉट्स) है, जो स्कैन या प्रिंट की स्पष्टता बताता है। दस्तावेज़ स्कैन करने के लिए सामान्यतः 200 से 300 DPI उपयुक्त रहता है।',
      conciseSpeechEn:
        'DPI means Dots Per Inch, a measure of scan resolution. 200 to 300 DPI keeps document text clear.',
      conciseSpeechHi:
        'DPI का मतलब Dots Per Inch है। दस्तावेज़ स्कैन के लिए 200 से 300 DPI साफ और उपयुक्त रहता है।',
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: null,
      limitationNoteHi: null,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  if (/\bwhat\s+does\s+pan\s+stand\s+for\b|\bfull\s+form\s+of\s+pan\b/i.test(lower)) {
    return {
      answerEn:
        'PAN stands for Permanent Account Number, a 10-character alphanumeric tax identifier issued by the Income Tax Department of India.',
      answerHi:
        'PAN का पूरा नाम Permanent Account Number (स्थायी खाता संख्या) है, जिसे भारत का आयकर विभाग जारी करता है।',
      conciseSpeechEn:
        'PAN stands for Permanent Account Number, issued by the Income Tax Department of India.',
      conciseSpeechHi:
        'PAN का पूरा नाम Permanent Account Number है, जिसे आयकर विभाग जारी करता है।',
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: null,
      limitationNoteHi: null,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  if (/\bphotosynthesis\b|\bप्रकाश\s*संश्लेषण\b/iu.test(lower)) {
    return {
      answerEn:
        'Photosynthesis is how green plants make their own food using sunlight, water from the soil, and carbon dioxide from the air. Inside their leaves, chlorophyll captures sunlight to turn water and carbon dioxide into energy-rich sugar and releases oxygen that we breathe.',
      answerHi:
        'प्रकाश संश्लेषण वह प्रक्रिया है जिससे हरे पौधे सूरज की रोशनी, मिट्टी के पानी और हवा की कार्बन डाइऑक्साइड से अपना भोजन बनाते हैं। पत्तियों का क्लोरोफिल धूप की मदद से शर्करा बनाता है और हवा में ऑक्सीजन छोड़ता है।',
      conciseSpeechEn:
        'Photosynthesis is how plants use sunlight, water, and carbon dioxide to make food and release oxygen.',
      conciseSpeechHi:
        'प्रकाश संश्लेषण से पौधे धूप, पानी और कार्बन डाइऑक्साइड से अपना भोजन बनाते हैं और ऑक्सीजन छोड़ते हैं।',
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: null,
      limitationNoteHi: null,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  if (/\binduction\s+stove\b|\bpan\s+on\s+an?\s+induction\b/i.test(lower)) {
    return {
      answerEn:
        'A pan works on an induction stove only if its base is magnetic (such as cast iron or magnetic stainless steel). Hold a magnet to the bottom of the pan—if it sticks firmly, it will heat on an induction cooktop.',
      answerHi:
        'इंडक्शन स्टोव पर वही बर्तन काम करता है जिसका तला चुंबकीय हो (जैसे कास्ट आयरन या मैग्नेटिक स्टेनलेस स्टील)। बर्तन के तले पर चुंबक लगाकर जांचें—यदि चुंबक चिपकता है तो वह इंडक्शन पर चलेगा।',
      conciseSpeechEn:
        'A pan works on induction if a magnet sticks firmly to its flat bottom, such as cast iron or magnetic stainless steel.',
      conciseSpeechHi:
        'यदि बर्तन के तले पर चुंबक मजबूती से चिपकता है, तो वह इंडक्शन स्टोव पर काम करेगा।',
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: null,
      limitationNoteHi: null,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  // 4. Unverified real-time / live-deadline queries when offline or in local test mode
  if (/\b(today'?s|current|latest|exact)\b.*\b(deadline|cutoff|rate|price|weather|news|score)\b/i.test(lower)) {
    return {
      answerEn:
        'I cannot verify a live real-time deadline or rate without a current official source snapshot. Please check the issuing authority’s official notice directly or name the specific public service so I can check verified official rules.',
      answerHi:
        'बिना ताज़ा आधिकारिक स्रोत के मैं आज की सटीक समय-सीमा या लाइव दर की पुष्टि नहीं कर सकता। कृपया संबंधित विभाग की आधिकारिक सूचना देखें या सेवा का नाम बताएं।',
      conciseSpeechEn:
        'I cannot confirm today’s live deadline without a current official notice. Please verify on the issuing authority’s official website.',
      conciseSpeechHi:
        'ताज़ा आधिकारिक सूचना के बिना आज की समय-सीमा की पुष्टि नहीं हो सकती। कृपया आधिकारिक वेबसाइट पर जांचें।',
      providerUsed: 'local_test_provider',
      isSimulatedProvider: true,
      limitationNoteEn: 'Live real-time data is unverified in offline/local mode.',
      limitationNoteHi: 'ऑफ़लाइन/लोकल मोड में लाइव समय-सीमा सत्यापित नहीं है।',
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  // 5. General fallback in local test mode: honest, helpful response noting local test provider mode
  const topicSummary = sanitizedQuestion.replace(/[?!.]+$/, '').trim();
  const enReply =
    locale === 'en'
      ? `Here is a direct overview for "${topicSummary}": break the task into clear steps, verify any official figures against primary sources, and ask a more specific follow-up if you want a draft, calculation, or official paperwork check. (Answered via Navi local test provider because live LLM keys are disabled in this environment.)`
      : `Here is a direct overview for "${topicSummary}". You can ask a follow-up question, request a draft, or check official paperwork rules.`;
  const hiReply = `"${topicSummary}" के लिए संक्षिप्त मार्गदर्शन: मुख्य चरणों को क्रम से देखें और किसी आधिकारिक नियम या दस्तावेज़ की जाँच करनी हो तो सेवा का नाम लिखें। (इस वातावरण में लाइव LLM कुंजी बंद होने के कारण लोकल टेस्ट प्रदाता सक्रिय है।)`;

  return {
    answerEn: enReply,
    answerHi: hiReply,
    conciseSpeechEn: `For ${topicSummary}, ask for a draft, calculation, or name an official procedure to check its rules.`,
    conciseSpeechHi: `${topicSummary} के लिए आप ड्राफ्ट, गणना या किसी सरकारी प्रक्रिया के नियम पूछ सकते हैं।`,
    providerUsed: 'local_test_provider',
    isSimulatedProvider: true,
    limitationNoteEn: 'Live conversational LLM is disabled in fixture/zero-spend mode.',
    limitationNoteHi: 'फ़िक्स्चर/ज़ीरो-स्पेंड मोड में लाइव LLM बंद है।',
    tokensUsed: 0,
    estimatedCostInr: 0,
  };
}

/**
 * Dedicated general conversational answer provider (NAVI-REPAIR.md Section 7.4 & 7.5).
 * Never routes general questions into STRUCTURED_EXTRACTOR_SYSTEM_PROMPT.
 */
export async function answerGeneralQuestion(
  config: ServerConfig,
  rawQuestion: string,
  options: {
    locale: Locale;
    recentHistory?: readonly GeneralChatHistoryTurn[];
    capabilityContextEn?: string;
    signal?: AbortSignal;
  },
): Promise<GeneralAnswerResult> {
  const screened = screenAndRedactTranscript(rawQuestion);
  const sanitized = screened.intentText;
  const recentHistory = options.recentHistory ?? [];

  // 1. Always prefer exact deterministic math/percentage/unit tools first (0 model calls, 0 cost)
  const deterministic = tryAnswerDeterministicMathOrUnit(sanitized);
  if (deterministic) {
    return {
      ...deterministic,
      tokensUsed: 0,
      estimatedCostInr: 0,
    };
  }

  // 2. If fixture mode or global kill switch is active or key missing, use explicitly labeled local test provider
  const canCallLiveGemini =
    config.providerMode === 'live' &&
    !config.gates.paidProviderKillSwitch &&
    config.extractor.vendor === 'gemini' &&
    Boolean(config.extractor.geminiApiKey);
  const canCallLiveOpenAi =
    config.providerMode === 'live' &&
    !config.gates.paidProviderKillSwitch &&
    config.extractor.vendor === 'openai' &&
    Boolean(config.extractor.openaiApiKey);

  if (!canCallLiveGemini && !canCallLiveOpenAi) {
    return buildLocalTestGeneralAnswer(sanitized, options.locale, recentHistory);
  }

  const spy = getGlobalProviderSpy();
  const historyContext = recentHistory
    .slice(-4)
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${options.locale === 'hi' ? h.textHi : h.textEn}`)
    .join('\n');
  const promptBody = historyContext
    ? `Recent conversation (redacted):\n${historyContext}\n\nCurrent user request (preferred locale=${options.locale}):\n${sanitized}`
    : `Current user request (preferred locale=${options.locale}):\n${sanitized}`;

  const systemPrompt = options.capabilityContextEn
    ? `${GENERAL_ASSISTANT_SYSTEM_PROMPT}\n6. Authoritative session capability boundary (never promise actions beyond this): ${options.capabilityContextEn}`
    : GENERAL_ASSISTANT_SYSTEM_PROMPT;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeouts.extractMs);
  options.signal?.addEventListener('abort', () => controller.abort(), { once: true });

  try {
    if (canCallLiveGemini) {
      const url = `${config.extractor.geminiBaseUrl}/v1beta/models/${encodeURIComponent(
        config.extractor.geminiModel,
      )}:generateContent`;
      spy?.assertUrlPermitted(url);
      spy?.record({
        vendor: 'gemini',
        kind: 'gemini_extract',
        outcome: 'dispatched_paid',
        causation: 'initial_turn',
        estimatedMicroInr: 0,
        deliveredToUser: true,
      });

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.extractor.geminiApiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: promptBody }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 700,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new ProviderOperationError(
          'GENERAL_ANSWER_UPSTREAM_ERROR',
          'General answer service returned a temporary error.',
          res.status === 429 ? 429 : 503,
          true,
        );
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { totalTokenCount?: number };
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const parsedJson = GeneralModelJsonSchema.safeParse(JSON.parse(rawText));
      if (!parsedJson.success) {
        throw new ProviderOperationError(
          'GENERAL_ANSWER_SCHEMA_INVALID',
          'General answer model returned an unverified structure.',
          503,
          true,
        );
      }
      const tokens = data.usageMetadata?.totalTokenCount ?? 250;
      return {
        answerEn: parsedJson.data.answerEn.trim(),
        answerHi: parsedJson.data.answerHi.trim(),
        conciseSpeechEn: parsedJson.data.conciseSpeechEn.trim(),
        conciseSpeechHi: parsedJson.data.conciseSpeechHi.trim(),
        providerUsed: 'gemini_live',
        isSimulatedProvider: false,
        limitationNoteEn: parsedJson.data.limitationNoteEn ?? null,
        limitationNoteHi: parsedJson.data.limitationNoteHi ?? null,
        tokensUsed: tokens,
        estimatedCostInr: Math.round(tokens * 0.00005 * 10000) / 10000,
      };
    }

    // OpenAI live contract
    const url = `${config.extractor.openaiBaseUrl}/v1/chat/completions`;
    spy?.assertUrlPermitted(url);
    spy?.record({
      vendor: 'openai',
      kind: 'openai_extract',
      outcome: 'dispatched_paid',
      causation: 'initial_turn',
      estimatedMicroInr: 0,
      deliveredToUser: true,
    });

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.extractor.openaiApiKey}`,
      },
      body: JSON.stringify({
        model: config.extractor.openaiModel,
        temperature: 0.2,
        max_tokens: 700,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: promptBody },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new ProviderOperationError(
        'GENERAL_ANSWER_UPSTREAM_ERROR',
        'General answer service returned a temporary error.',
        res.status === 429 ? 429 : 503,
        true,
      );
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    const rawText = data.choices?.[0]?.message?.content ?? '';
    const parsedJson = GeneralModelJsonSchema.safeParse(JSON.parse(rawText));
    if (!parsedJson.success) {
      throw new ProviderOperationError(
        'GENERAL_ANSWER_SCHEMA_INVALID',
        'General answer model returned an unverified structure.',
        503,
        true,
      );
    }
    const tokens = data.usage?.total_tokens ?? 250;
    return {
      answerEn: parsedJson.data.answerEn.trim(),
      answerHi: parsedJson.data.answerHi.trim(),
      conciseSpeechEn: parsedJson.data.conciseSpeechEn.trim(),
      conciseSpeechHi: parsedJson.data.conciseSpeechHi.trim(),
      providerUsed: 'openai_live',
      isSimulatedProvider: false,
      limitationNoteEn: parsedJson.data.limitationNoteEn ?? null,
      limitationNoteHi: parsedJson.data.limitationNoteHi ?? null,
      tokensUsed: tokens,
      estimatedCostInr: Math.round(tokens * 0.00005 * 10000) / 10000,
    };
  } finally {
    clearTimeout(timer);
  }
}
