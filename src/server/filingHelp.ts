import type { ConversationThreadState } from './turnOrchestrator';
import type { DeploymentCapabilities } from './policy';

export type GuideKey = 'pan' | 'aadhaar';
export type GuideControl = GuideKey | 'verifyPair' | 'pickRecord';
type Help = { en: string; hi: string; control?: GuideControl; info?: boolean };

// A request for assistance grants no portal access. This branch only creates messages.
export function filingHelp(
  text: string, thread: ConversationThreadState, caps: DeploymentCapabilities,
  portalIntent: boolean,
): Help | null {
  if (caps.policy !== 'general') return null;
  const last = thread.messages.at(-1);
  const previous = last?.role === 'assistant' ? last.helpControl : undefined;
  const t = text.normalize('NFKC').trim().toLowerCase().replace(/[?!।.]+$/u, '').trim();
  if (/^(?:(?:hey|hi|hello)[, ]+)?(?:navi(?: ai)?[, ]+)?(?:what(?: all)? can you (?:do|help (?:me )?with)(?: for me)?|what are your (?:features|capabilities)|how can you help(?: me)?|तुम क्या कर सकते हो|आप क्या(?: क्या)? कर सकते हैं|aap kya (?:kya )?kar sakte ho)$/u.test(t)) {
    let en = 'I can answer questions, translate, draft letters and help you prepare a document checklist.';
    let hi = 'मैं सवालों के जवाब दे सकता हूँ, अनुवाद कर सकता हूँ, पत्र लिखने और दस्तावेज़ों की सूची बनाने में मदद कर सकता हूँ।';
    if (caps.allowLocalDocumentReview) {
      en += ' You can review a file on this device.';
      hi += ' आप इसी डिवाइस पर फ़ाइल की जाँच कर सकते हैं।';
    }
    if (caps.allowPortalGuidance) {
      en += ' I can walk you through a PAN correction or help you find the Aadhaar update route. You control the official site, including sign-in, uploads and submission.';
      hi += ' मैं पैन सुधार के चरण या आधार अपडेट का रास्ता बता सकता हूँ। आधिकारिक साइट पर लॉग इन, दस्तावेज़ अपलोड और आवेदन जमा आप खुद करेंगे।';
    }
    const selecting = previous === 'verifyPair' || previous === 'pickRecord';
    return { en, hi, info: true, control: caps.allowPortalGuidance && selecting ? previous : undefined };
  }
  if (!caps.allowPortalGuidance) return null;
  const pending = thread.pendingClarification?.topic;
  const docs = thread.pendingClarification?.mentionedDocs ?? [];
  const pairKnown = pending === 'name_mismatch_which_goal' &&
    docs.includes('pan_card') && docs.includes('aadhaar_card');
  const mismatch = pending === 'name_mismatch_which_docs' || pairKnown;
  const filing = /\b(?:can|will|could|would)\s+you\s+(?:please\s+)?(?:help (?:me )?(?:to )?)?(?:file|submit|upload)\b|\b(?:submit|file|upload)\b.*\b(?:for me|on my behalf|my (?:form|application|documents?))\b|(?:जमा|अपलोड) कर|फॉर्म भर|(?:jama|submit) kar/iu.test(t);
  const help = /\b(?:walk me through|guide me|help me (?:apply|file|submit|fill|correct|update)|can you (?:fill|apply|complete))\b/iu.test(t);
  const paperwork = /\b(?:form|application|documents?|paperwork|portal|correction|pan|aadhaar|aadhar)\b|आधार|पैन|आवेदन/u.test(t);
  const request = portalIntent || filing || (help && (paperwork || /^(?:please )?guide me$/u.test(t)));
  // Do not assume an ID used as evidence is the target, or that every change is a name change.
  if (/\b(?:passport|pension|scholarship|licen[cs]e|address|phone|email|mobile|birth|dob|link|linking|new pan|first pan|lost pan|reprint)\b|पासपोर्ट|पेंशन|पता|मोबाइल|जन्म|नया पैन/u.test(t)) return null;
  const pan = /\bpan(?:\s+card)?\b|पैन/u.test(t);
  const aadhaar = /\baadh?aar?\b|\baadhar\b|आधार/u.test(t);
  const pair = pan && aadhaar;
  const maybePair = /\b(?:adhar|a+dha+r+t?|a+dhart|aadaar|aadharr)\b/u.test(t) &&
    /\b(?:pan[o0]?|p[. ]a[. ]n)\b/u.test(t);
  const choose: Help = {
    en: 'Which record needs the name correction? I can guide you while you use the official site. Please keep your actual name and ID numbers private.',
    hi: 'किस दस्तावेज़ में नाम ठीक करना है? आधिकारिक साइट पर मैं आपको हर चरण समझा सकता हूँ। अपना नाम या पहचान संख्या यहाँ न लिखें।',
    control: 'pickRecord',
  };
  const verify: Help = {
    en: 'Did you mean Aadhaar and PAN? I can guide you through the correction. Please confirm the documents first.',
    hi: 'क्या आपका मतलब आधार और पैन से है? मैं सुधार के चरण समझा सकता हूँ। पहले दोनों दस्तावेज़ों की पुष्टि करें।',
    control: 'verifyPair',
  };
  if ((mismatch || request) && maybePair && !pair) return verify;
  if (previous === 'verifyPair') {
    if (/^(?:yes(?:,? (?:that['’]?s right|aadhaar and pan))?|correct|right|haan|han|हाँ|हां|सही)$/u.test(t) || pair) return choose;
    if (request) return {
      ...verify,
      en: 'I can guide you while you submit on the official site. Please confirm first. Did you mean Aadhaar and PAN?',
      hi: 'आवेदन आप आधिकारिक साइट पर जमा करेंगे। मैं हर चरण समझा सकता हूँ। पहले पुष्टि करें कि आपका मतलब आधार और पैन से है।',
    };
    if (/^(?:no|nahin|nahi|नहीं)$/u.test(t)) return {
      en: 'Which two documents did you mean? Just the types are enough.',
      hi: 'कौन से दो दस्तावेज़ हैं? सिर्फ़ उनके प्रकार बताएँ।',
    };
  }
  const choosing = previous === 'pickRecord' || pairKnown;
  const nameChange = /\b(?:name|spelling|misspell(?:ed|ing)?|naam)\b|नाम|वर्तनी/u.test(t);
  if ((pair && (mismatch || nameChange || choosing)) ||
      (choosing && request && !aadhaar && !pan)) return choose;
  if (choosing && /(?:\bis (?:right|correct|accurate)\b|सही है)/u.test(t)) return choose;
  const explicit = /\b(?:correction|correct|fix|change|update)\b|सुधार|बदल|ठीक/u.test(t);
  const onlyType = /^(?:my )?(?:pan(?: card)?|aadhaar|aadhar|आधार|पैन(?: कार्ड)?)$/u.test(t);
  const activePan = thread.activeGoal?.id === 'in-pan-individual-correction';
  const followUp = request && !pan && !aadhaar && !mismatch &&
    (/\b(?:it|this|that|changes|for me|my documents|my form)\b|इसे|जमा करें/u.test(t));
  const target = pan ? 'pan' : aadhaar ? 'aadhaar'
    : followUp && (previous === 'pan' || previous === 'aadhaar') ? previous
    : followUp && activePan ? 'pan' : undefined;
  const selectingRecord = choosing && (onlyType || explicit || request);
  if (!pair && (selectingRecord || (nameChange && (request || explicit)) ||
      (request && (explicit || followUp)))) {
    if (target === 'aadhaar') return {
      control: 'aadhaar',
      en: 'I can help you check how UIDAI handles a name update. Check the current options with UIDAI before sharing any documents. An in-person step may be required.',
      hi: 'आधार में नाम बदलने के लिए पहले UIDAI के वर्तमान विकल्प जाँचें। आपको केंद्र पर जाना पड़ सकता है। मैं रास्ता समझा सकता हूँ।',
    };
    if (target === 'pan') return {
      control: 'pan',
      en: 'I can guide you step by step. You enter details, attach files and submit on the portal. Nothing has been sent.',
      hi: 'मैं पैन सुधार फ़ॉर्म के साथ हर चरण समझा सकता हूँ। निजी जानकारी, दस्तावेज़ अपलोड और अंतिम सबमिशन आप पोर्टल पर करेंगे। अभी कुछ नहीं भेजा गया है।',
    };
  }
  if (request && choosing) return choose;
  if (request && mismatch) return {
    en: 'Which two documents need checking? Please give only the document types.',
    hi: 'कौन से दो दस्तावेज़ जाँचने हैं? केवल उनके प्रकार बताएँ।',
  };
  if (request && (pan || aadhaar)) return {
    en: 'Which service do you need? I can guide you through a name correction. For another service, tell me what you want to change or apply for. Please leave out ID numbers.',
    hi: 'कौन सी सेवा चाहिए? मैं नाम सुधार के चरण समझा सकता हूँ। अन्य सेवा के लिए बताएँ कि क्या बदलना है या किसका आवेदन करना है। पहचान संख्या न लिखें।',
  };
  if (request && !thread.activeGoal) return {
    en: 'Which application are you working on? I can help you prepare it and explain the steps you need to complete yourself. Nothing has been sent.',
    hi: 'आप कौन सा आवेदन भर रहे हैं? मैं तैयारी और अगला चरण समझा सकता हूँ। अभी कुछ नहीं भेजा गया है।',
  };
  return null;
}
