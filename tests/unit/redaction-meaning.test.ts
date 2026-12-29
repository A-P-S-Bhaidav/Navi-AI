import { describe, expect, it } from 'vitest';
import { screenAndRedactTranscript } from '@/domain/redaction';

describe('NAVI-REPAIR Section 5 (R02 & R03) — Non-Destructive Unicode Redaction & Meaning Preservation', () => {
  const harmlessDescriptions = [
    'My name is different on two papers.',
    'My name is missing from my card.',
    'My name is spelled wrong.',
    'MY NAME IS NOT THE SAME ON BOTH DOCUMENTS.',
    'My name is not printed on my father’s bill.',
    'The two spellings differ by one letter.',
    'मेरा नाम अलग है।',
    'मेरे दो कागज़ों में नाम अलग-अलग है।',
    'mera naam alag hai dono documents pe',
    'I have lived here for 8 years, not 3.',
    'I need help with an application.',
    // Fresh paraphrases not in the Section 5 table
    'My name is slightly different on my marksheet and passport.',
    'My father’s name is omitted on the electricity bill.',
    'मेरा नाम थोड़ा अधूरा छपा है।',
    'mera naam galat likha hai card par',
    'I do not have a bank statement yet.',
  ];

  it.each(harmlessDescriptions)(
    'preserves harmless description verbatim across visibleText and intentText: %s',
    (input) => {
      const res = screenAndRedactTranscript(input);
      expect(res.piiDetected).toBe(false);
      expect(res.piiCategories).toEqual([]);
      expect(res.visibleText).toBe(input);
      expect(res.intentText).toBe(input);
      expect(res.sanitizedText).toBe(input);
    },
  );

  it('masks volunteered personal names in English (mixed case & lowercase) and Hindi while keeping problem context intact', () => {
    const enMixed = screenAndRedactTranscript(
      'My name is Tara Example, but my PAN spelling is wrong.',
    );
    expect(enMixed.piiDetected).toBe(true);
    expect(enMixed.piiCategories).toContain('personal_name');
    expect(enMixed.visibleText).toBe(
      'My name is [Name hidden], but my PAN spelling is wrong.',
    );
    expect(enMixed.intentText).toBe(
      'My name is [REDACTED], but my PAN spelling is wrong.',
    );
    expect(enMixed.visibleText).not.toContain('Tara Example');
    expect(enMixed.intentText).not.toContain('Tara Example');

    const enLower = screenAndRedactTranscript('my name is tara example');
    expect(enLower.piiDetected).toBe(true);
    expect(enLower.visibleText).toBe('my name is [Name hidden]');
    expect(enLower.intentText).toBe('my name is [REDACTED]');

    const hiDisclosure = screenAndRedactTranscript(
      'मेरा नाम सीमा उदाहरण है, लेकिन नाम गलत छपा है।',
    );
    expect(hiDisclosure.piiDetected).toBe(true);
    expect(hiDisclosure.visibleText).toBe(
      'मेरा नाम [Name hidden] है, लेकिन नाम गलत छपा है।',
    );
    expect(hiDisclosure.intentText).toBe(
      'मेरा नाम [REDACTED] है, लेकिन नाम गलत छपा है।',
    );
    expect(hiDisclosure.visibleText).not.toContain('सीमा उदाहरण');
    expect(hiDisclosure.intentText).not.toContain('सीमा उदाहरण');
  });

  it('protects email addresses and dual-script ASCII + Devanagari OTP codes while preserving surrounding meaning', () => {
    const emailCase = screenAndRedactTranscript(
      'My email is person@example.invalid and the form is missing.',
    );
    expect(emailCase.piiDetected).toBe(true);
    expect(emailCase.piiCategories).toContain('email');
    expect(emailCase.visibleText).toBe(
      'My email is [Email hidden] and the form is missing.',
    );
    expect(emailCase.intentText).toBe(
      'My email is [REDACTED] and the form is missing.',
    );

    const dualOtp = screenAndRedactTranscript('OTP 123456 / ओटीपी १२३४५६');
    expect(dualOtp.piiDetected).toBe(true);
    expect(dualOtp.piiCategories).toContain('otp_or_pin');
    expect(dualOtp.visibleText).toBe('OTP [Code hidden] / ओटीपी [Code hidden]');
    expect(dualOtp.intentText).toBe('OTP [REDACTED] / ओटीपी [REDACTED]');
    expect(dualOtp.visibleText).not.toContain('123456');
    expect(dualOtp.visibleText).not.toContain('१२३४५६');
  });

  it('masks mixed identifiers (name, PAN, Aadhaar, phone, OTP) in a single utterance without corrupting negation', () => {
    const mixed = screenAndRedactTranscript(
      'My name is Arjun Sample, PAN ABCDE1234F, Aadhaar १२३४ ५६७८ ९०१२, phone 9876543210, OTP 654321, and I do not have a passport.',
    );
    expect(mixed.piiDetected).toBe(true);
    expect(mixed.visibleText).not.toContain('Arjun Sample');
    expect(mixed.visibleText).not.toContain('ABCDE1234F');
    expect(mixed.visibleText).not.toContain('१२३४');
    expect(mixed.visibleText).not.toContain('9876543210');
    expect(mixed.visibleText).not.toContain('654321');
    expect(mixed.visibleText).toContain('and I do not have a passport.');
    expect(mixed.intentText).toContain('and I do not have a passport.');
  });
});
