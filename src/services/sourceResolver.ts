import type { LoadedServiceModule } from './packLoader';

export interface ResolvedCitation {
  passageId: string;
  documentId: string;
  documentTitle: string;
  issuer: string;
  packId: string;
  version: string;
  locator: string;
  page: number | null;
  section: string;
  excerpt: string;
  explanation: string;
  whyItApplies: string;
  safeUrl: string | null;
}

const PASSAGE_HINDI_NOTES: Record<string, string> = {
  W1: 'योजना विवरण में आवेदन से पहले 5 साल से अधिक रहने का उल्लेख है। ठीक 5 साल के मामले में F1 भी देखें।',
  W2: 'योजना विवरण में वार्षिक आय 1,00,000 रुपये से अधिक न होने का उल्लेख है।',
  W3: 'योजना विवरण में आयु सीमा 18 वर्ष से आजीवन लिखी है। F9 से तुलना करें।',
  F0: 'इस योजना में कई श्रेणियाँ हैं; यह उदाहरण केवल विधवा श्रेणी के नए आवेदन की तैयारी के लिए है।',
  F1: 'FAQ में दिल्ली में कम से कम 5 साल के निवास का उल्लेख है। W1 से तुलना करें।',
  F2: 'दिल्ली में रहने की अवधि और कागज़ों द्वारा कवर की गई अवधि दो अलग-अलग बातें हैं।',
  F3: 'बिजली, पानी, टेलीफोन बिल या गैस कनेक्शन रसीद सूचीबद्ध विकल्प हैं, पर अवधि भी स्पष्ट होनी चाहिए।',
  F4: 'पिछले 5 साल को कवर करने वाले किरायानामे (रेंट एग्रीमेंट) सूचीबद्ध विकल्प हैं।',
  F5: 'यह विकल्प केवल तब के लिए लिखा है जब निवास का कोई भी दस्तावेज़ उपलब्ध न हो।',
  F6: 'कोई कागज़ न होने पर सूचीबद्ध श्रेणियों में से दो गवाहों की प्रक्रिया विभाग के अधिकारी के समक्ष बताई गई है।',
  F7: 'गवाहों के पहचान-पत्र, निवास व अवधि के प्रमाण आवश्यक हैं; ऐप में गवाहों का विवरण न दें।',
  F8: 'FAQ में वार्षिक आय 1,00,000 रुपये से कम लिखी है। ऐप में सटीक आय न दें।',
  F9: 'FAQ में आयु 18 वर्ष से ऊपर लिखी है। जन्मतिथि साझा करने की आवश्यकता नहीं है।',
  F10: 'दस्तावेज़ों की जाँच और अंतिम निर्णय केवल ज़िला अधिकारी (WCD) करते हैं।',
  F11: 'केवल यह देखा जाता है कि आधार कार्ड उपलब्ध है या नहीं; नंबर कभी न बताएं।',
  F12: 'उम्र का प्रमाण तैयारी सूची का एक आवश्यक बिंदु है।',
  F13: 'पति के निधन का प्रमाण आवश्यक है; मृत्यु प्रमाणपत्र एकमात्र सूचीबद्ध विकल्प नहीं है।',
  F14: 'पिछले एक साल की बैंक पासबुक या स्टेटमेंट अलग से रखें।',
  F15: 'आवेदक की एक पासपोर्ट साइज फोटो आवश्यक सूची में है।',
  F16: 'आय की स्वघोषणा (सेल्फ-डिक्लेरेशन) की उपलब्धता जांचें।',
  F17: 'यदि लागू हो तो निजी तौर पर जांचें। ऐप जाति से जुड़ी जानकारी नहीं मांगता।',
  F18: 'यदि लागू हो तो निजी तौर पर जांचें। ऐप धर्म से जुड़ी जानकारी नहीं मांगता।',
  F19: 'दिल्ली की किसी बैंक में अकेले संचालन वाला आधार से जुड़ा खाता आवश्यक बताया गया है। खाता संख्या न दें।',
  F20: 'अन्य पेंशन या वित्तीय सहायता से जुड़े नियम की स्थिति अस्पष्ट होने पर कार्यालय से पूछें।',
  F21: 'आधिकारिक प्रक्रिया में स्व-सत्यापित स्कैन अपलोड करने का उल्लेख है; यहाँ कोई दस्तावेज़ अपलोड नहीं होता।',
  F22: 'आधिकारिक आवेदन दिल्ली ई-डिस्ट्रिक्ट पोर्टल पर होता है; यह ऐप केवल तैयारी के लिए है।',
  F23: 'सूची में अन्य स्पष्ट 5-वर्षीय निवास दस्तावेज़ का उल्लेख है, जिसकी पुष्टि केवल अधिकारी कर सकते हैं।',
  F24: 'जन्म प्रमाणपत्र उम्र के सबूत का एक सूचीबद्ध उदाहरण है।',
  F25: 'दो पड़ोसी एक सूचीबद्ध गवाह श्रेणी हैं; उनके नाम या नंबर यहाँ साझा न करें।',
  F26: 'दसवीं (मैट्रिक) का प्रमाणपत्र भी उम्र के सबूत के लिए सूचीबद्ध विकल्प है। सत्यापन विभाग करेगा।',
  D1: 'मृत्यु प्रमाणपत्र सूचीबद्ध विकल्पों में से एक है।',
  D2: 'श्मशान/दाह-संस्कार पर्ची (Cremation Slip) भी सूचीबद्ध विकल्प है; सत्यापन अधिकारी करते हैं।',
};

export function resolveCitation(
  mod: LoadedServiceModule,
  passageId: string,
  locale: 'hi' | 'en' = 'en',
  whyOverride?: string,
): ResolvedCitation | null {
  if (!/^[A-Z][A-Z0-9_-]*$/.test(passageId)) {
    return null;
  }
  const passage = mod.passageMap.get(passageId);
  if (!passage) {
    return null;
  }
  const doc = mod.documentMap.get(passage.document);
  if (!doc) {
    return null;
  }

  const pagePart =
    passage.page !== null
      ? locale === 'hi'
        ? `पृष्ठ ${passage.page}`
        : `Page ${passage.page}`
      : null;
  const locator = pagePart ? `${pagePart}, ${passage.section}` : passage.section;

  const explanation =
    locale === 'hi'
      ? passage.plainHindi ?? PASSAGE_HINDI_NOTES[passage.id] ?? passage.plainEnglish
      : passage.plainEnglish;

  const defaultWhy =
    locale === 'hi'
      ? 'यह उद्धरण आपकी वर्तमान तैयारी सूची या अगले कदम के आधार को स्पष्ट करता है।'
      : 'This excerpt grounds the current checklist status or next step in the reviewed pack.';

  // Approved materials stay access-controlled unless explicitly public
  const safeUrl =
    mod.pack.mode === 'demo' && doc.url.startsWith('https://wcd.delhi.gov.in/')
      ? doc.url
      : null;

  return {
    passageId: passage.id,
    documentId: doc.id,
    documentTitle: doc.title,
    issuer: doc.issuer,
    packId: mod.pack.id,
    version: mod.pack.version,
    locator,
    page: passage.page,
    section: passage.section,
    excerpt: passage.excerpt, // Always preserve exact original excerpt regardless of UI language!
    explanation,
    whyItApplies: whyOverride ?? defaultWhy,
    safeUrl,
  };
}

export function resolveCitations(
  mod: LoadedServiceModule,
  passageIds: readonly string[],
  locale: 'hi' | 'en' = 'en',
): ResolvedCitation[] {
  const seen = new Set<string>();
  const out: ResolvedCitation[] = [];
  for (const id of passageIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const resolved = resolveCitation(mod, id, locale);
    if (resolved) {
      out.push(resolved);
    }
  }
  return out;
}
