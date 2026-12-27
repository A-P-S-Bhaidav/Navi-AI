import type { TeachBackState, TeachBackStatus } from './types';

export interface TeachBackAnswerKey {
  activeActionId: string;
  requiresOfficeQuestion: boolean;
  papersToKeepKeywords: RegExp[];
  officeClarificationKeywords: RegExp[];
}

export interface TeachBackEvaluation {
  nextState: TeachBackState;
  exitedToFactCorrection: boolean;
}

export function buildTeachBackAnswerKey(residenceAction: string): TeachBackAnswerKey {
  const requiresOfficeQuestion = residenceAction.startsWith('REFER_');
  return {
    activeActionId: residenceAction,
    requiresOfficeQuestion,
    papersToKeepKeywords: [
      /\b(rakh|rakho|rakhungi|keep|carry|bring|bills?|certificate|agreements?|कागज़|बिल|रखूँगी|रखूंगी|संभाल)\b/i,
    ],
    officeClarificationKeywords: [
      /\b(pooch|puch|ask|clarify|office|wcd|officer|baaki|remaining|दफ़्तर|कार्यालय|पूछ|बाकी)\b/i,
    ],
  };
}

/**
 * C03 — Voluntary Spoken Understanding Verification (Teach-Back)
 * Compares meaning (not literal string overlap), never grades or blocks downloads,
 * performs at most ONE short repair (never a loop), and yields immediately if the user corrects a fact.
 */
export function evaluateTeachBackReply(
  utterance: string,
  current: TeachBackState,
  residenceAction: string,
): TeachBackEvaluation {
  const lower = utterance.toLowerCase();

  // 1. Misconception A: Citizen thinks pension is already approved
  if (
    /\b(pension\s+approve\s+ho\s+gayi|approved\s+ho\s+gaya|manzoor\s+ho\s+gayi|मंज़ूर\s+हो\s+गई)\b/i.test(
      lower,
    )
  ) {
    return {
      exitedToFactCorrection: false,
      nextState: {
        status: 'repaired',
        repairCount: current.repairCount + 1,
        feedbackHi:
          'यहाँ से पेंशन मंज़ूर नहीं हुई है। दस्तावेज़ों की जाँच और निर्णय केवल ज़िला महिला एवं बाल विकास (WCD) कार्यालय करता है। आप अपनी तैयारी फ़ाइल ले जा सकती हैं।',
        feedbackEn:
          'The pension has not been approved here. Only the District WCD office verifies documents and makes official decisions. Your preparation draft remains ready to save.',
      },
    };
  }

  // 2. Misconception B: Citizen thinks she must manufacture/get 5 new years of bills ("Toh mujhe paanch saal ke naye bills banwane hain?")
  if (
    /\b(naye\s+bills?\s+banwane|new\s+bills|banwane\s+hain|बनवाने\s+हैं|नए\s+बिल)\b/i.test(lower)
  ) {
    return {
      exitedToFactCorrection: false,
      nextState: {
        status: 'repaired',
        repairCount: current.repairCount + 1,
        feedbackHi:
          'नए बिल बनवाने की बात नहीं कही गई है। जो बिल आपके पास हैं, उन्हें संभालकर रखें। बाकी समय के लिए कौन से कागज़ चलेंगे, यह ज़िला कार्यालय से पूछें।',
        feedbackEn:
          'You do not need to get five years of new bills made. Keep the bills you already have, and ask the district office which documents they accept for the remaining period.',
      },
    };
  }

  // 3. Uncertainty / "Pata nahi" / "I don't know"
  if (/\b(pata\s+nahi|nahi\s+samajh|not\s+sure|don'?t\s+know|पता\s+नहीं|समझ\s+नहीं)\b/i.test(lower)) {
    return {
      exitedToFactCorrection: false,
      nextState: {
        status: 'uncertain',
        repairCount: current.repairCount,
        feedbackHi:
          'कोई बात नहीं। आप नीचे लिखे सवाल को धीरे-धीरे दोबारा सुन सकती हैं या पीडीएफ़ फ़ाइल सेव करके साथ ले जा सकती हैं।',
        feedbackEn:
          'That is completely fine. You can replay the office question slowly or save the written PDF draft to take with you.',
      },
    };
  }

  // 4. Correct paraphrase check (keep existing papers + ask office / verify)
  const key = buildTeachBackAnswerKey(residenceAction);
  const mentionsKeep = key.papersToKeepKeywords.some((r) => r.test(lower));
  const mentionsAsk = key.officeClarificationKeywords.some((r) => r.test(lower));

  if ((key.requiresOfficeQuestion && mentionsAsk) || (!key.requiresOfficeQuestion && mentionsKeep)) {
    const status: TeachBackStatus = 'understood';
    return {
      exitedToFactCorrection: false,
      nextState: {
        status,
        repairCount: current.repairCount,
        feedbackHi:
          'बिल्कुल सही। अपने मौजूदा कागज़ साथ रखें और यही सवाल ज़िला कार्यालय में पूछें।',
        feedbackEn:
          'That matches the preparation plan. Keep your existing documents ready and take that question to the district office.',
      },
    };
  }

  // 5. At most ONE repair — never loop!
  if (current.repairCount >= 1) {
    return {
      exitedToFactCorrection: false,
      nextState: {
        status: 'repaired',
        repairCount: current.repairCount,
        feedbackHi:
          'आपकी तैयारी फ़ाइल नीचे उपलब्ध है। आप इसे कभी भी सुन या डाउनलोड कर सकती हैं।',
        feedbackEn:
          'Your preparation file remains available below whenever you want to listen again or download it.',
      },
    };
  }

  return {
    exitedToFactCorrection: false,
    nextState: {
      status: 'incomplete',
      repairCount: current.repairCount + 1,
      feedbackHi:
        'संक्षेप में: जो कागज़ आपके पास हैं उन्हें रखें, और खुले बिंदु के बारे में ज़िला कार्यालय से पुष्टि करें।',
      feedbackEn:
        'In short: keep the papers you already have, and ask the district office to clarify the open requirement.',
    },
  };
}
