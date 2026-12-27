import { describe, it, expect, beforeEach } from 'vitest';
import { getServerConfig } from '@/server/config';
import {
  extractStructuredTurn,
  ProviderOperationError,
  resetProviderCircuitsForTests,
  synthesizePermittedSpeech,
  transcribeAudioTurn,
} from '@/providers/adapters';
import { synthesizeCleanWavBuffer } from '@/providers/wav';

describe('Vendor Provider Contract Tests (Sarvam Saaras v4 STT, Bulbul v4 Flash TTS, Gemini/OpenAI)', () => {
  beforeEach(() => {
    resetProviderCircuitsForTests();
  });

  const liveConfig = getServerConfig({
    PACK_MODE: 'demo',
    PROVIDER_MODE: 'live',
    STORE_MODE: 'memory',
    SESSION_SECRET: 'live-contract-test-secret-minimum-32-characters',
    SARVAM_API_KEY: 'test-sarvam-key-not-real',
    EXTRACTOR_VENDOR: 'gemini',
    GEMINI_API_KEY: 'test-gemini-key-not-real',
  });

  it('sends valid Sarvam Saaras v4 codemix multipart contract and parses transcript', async () => {
    let capturedUrl = '';
    let capturedApiKey = '';
    let capturedModel = '';
    let capturedMode = '';

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      capturedApiKey = headers['api-subscription-key'] ?? '';
      const fd = init?.body as FormData;
      capturedModel = String(fd.get('model'));
      capturedMode = String(fd.get('mode'));
      return new Response(
        JSON.stringify({
          transcript: 'दो साल के बिजली के बिल मिल गए',
          language_code: 'hi-IN',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const wav = synthesizeCleanWavBuffer('test audio');
    const out = await transcribeAudioTurn(liveConfig, {
      audioBuffer: wav,
      mimeType: 'audio/wav',
      durationSeconds: 2,
      fetchImpl: mockFetch,
    });

    expect(capturedUrl).toBe('https://api.sarvam.ai/speech-to-text');
    expect(capturedApiKey).toBe('test-sarvam-key-not-real');
    expect(capturedModel).toBe('saaras:v4');
    expect(capturedMode).toBe('codemix');
    expect(out.transcript).toBe('दो साल के बिजली के बिल मिल गए');
    expect(out.estimatedCostInr).toBeGreaterThan(0);
  });

  it('sends valid Sarvam Bulbul v4 Flash TTS contract and decodes base64 WAV audio', async () => {
    let capturedBody: Record<string, unknown> = {};
    const sampleWav = synthesizeCleanWavBuffer('नमस्ते');

    const mockFetch: typeof fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          audios: [sampleWav.toString('base64')],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const out = await synthesizePermittedSpeech(liveConfig, {
      text: 'आप दिल्ली में कितने समय से रह रही हैं?',
      locale: 'hi',
      packVersion: 'demo.2026-12-27.2',
      fetchImpl: mockFetch,
    });

    expect(capturedBody.model).toBe('bulbul:v4-flash');
    expect(capturedBody.language_code).toBe('hi-IN');
    expect(capturedBody.speaker).toBe('kavya_hi_conversational');
    expect(out.audioBuffer.subarray(0, 4).toString('ascii')).toBe('RIFF');
  });

  it('validates Gemini structured JSON output strictly and drops ungrounded evidence spans (Test 19)', async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async () => {
      callCount++;
      if (callCount === 1) {
        // First attempt returns malformed JSON -> triggers single bounded repair attempt!
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{bad json' }] } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      // Second attempt returns valid JSON with 1 grounded span and 1 hallucinated span not in transcript
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      intent: 'answer',
                      candidates: [
                        {
                          field: 'checklist_photo',
                          value: { status: 'reported' },
                          operator: 'set',
                          unit: 'enum',
                          polarity: 'affirmative',
                          subject: 'applicant',
                          evidenceSpan: 'snapshot',
                        },
                        {
                          field: 'checklist_id',
                          value: { status: 'reported' },
                          operator: 'set',
                          unit: 'enum',
                          polarity: 'affirmative',
                          subject: 'applicant',
                          evidenceSpan: 'hallucinated_phrase_not_spoken',
                        },
                      ],
                      ambiguities: [],
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 180 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await extractStructuredTurn(
      liveConfig,
      'My mugshot snapshot is ready in my folder',
      {
        scopeKnown: true,
        hasPendingConfirmation: false,
        inTeachBack: false,
        residenceDurationKnown: true,
        residenceCoverageKnown: true,
      },
      { fetchImpl: mockFetch },
    );

    expect(callCount).toBe(2);
    expect(res.extraction.candidates.length).toBe(1);
    expect(res.extraction.candidates[0]?.field).toBe('checklist_photo');
  });

  it('opens circuit breaker after repeated STT provider outages without crashing (Test 19)', async () => {
    const failingFetch: typeof fetch = async () => new Response('Bad Gateway', { status: 502 });
    const wav = synthesizeCleanWavBuffer('clip');

    for (let i = 0; i < 4; i++) {
      await expect(
        transcribeAudioTurn(liveConfig, {
          audioBuffer: wav,
          mimeType: 'audio/wav',
          durationSeconds: 1,
          fetchImpl: failingFetch,
        }),
      ).rejects.toThrowError(ProviderOperationError);
    }

    // 5th call fails fast with PROVIDER_CIRCUIT_OPEN
    await expect(
      transcribeAudioTurn(liveConfig, {
        audioBuffer: wav,
        mimeType: 'audio/wav',
        durationSeconds: 1,
        fetchImpl: failingFetch,
      }),
    ).rejects.toThrow(/temporarily unavailable/);
  });

  it('rejects STORE_MODE=memory or PROVIDER_MODE=fixture in PACK_MODE=approved', () => {
    expect(() =>
      getServerConfig({
        PACK_MODE: 'approved',
        STORE_MODE: 'memory',
        PROVIDER_MODE: 'live',
        SESSION_SECRET: 'a'.repeat(40),
        SARVAM_API_KEY: 'k1',
        GEMINI_API_KEY: 'k2',
      }),
    ).toThrow(/Approved mode rejects STORE_MODE=memory/);

    expect(() =>
      getServerConfig({
        PACK_MODE: 'approved',
        STORE_MODE: 'redis',
        PROVIDER_MODE: 'fixture',
        SESSION_SECRET: 'a'.repeat(40),
      }),
    ).toThrow(/Approved mode rejects PROVIDER_MODE=fixture/);
  });
});
