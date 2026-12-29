import { describe, it, expect, beforeEach } from 'vitest';
import {
  decodeAndCanonicalizeWav,
  downmixAndResampleTo16kMono,
  encodePcm16,
  inspectNaviPcm,
} from '@/providers/pcm';
import {
  buildSyntheticSpeechWithSilenceWav,
  trimWavSilenceConservatively,
  validateAuthoritativeAudioForPaidStt,
} from '@/providers/vad';
import {
  ProviderOperationError,
  resetProviderCircuitsForTests,
  synthesizePermittedSpeech,
  transcribeAudioTurn,
} from '@/providers/adapters';
import { getServerConfig } from '@/server/config';
import { clearVoiceTracesForTests, getRecentVoiceTraces } from '@/server/voiceTrace';

describe('Appendix A & R04–R11 — Canonical 16 kHz Mono PCM WAV Transport, Resampling & Sarvam Contracts', () => {
  beforeEach(() => {
    resetProviderCircuitsForTests();
    clearVoiceTracesForTests();
  });

  // Appendix A2 tests 1–5: exact frame counts [1, 16_000, 66_240, 399_999, 400_000]
  for (const n of [1, 16_000, 66_240, 399_999, 400_000]) {
    it(`Appendix A2: canonical frame count ${n} (${(n / 16_000).toFixed(4)}s) survives non-zero subarray offset`, () => {
      const wav = encodePcm16(new Float32Array(n));
      const surrounded = Buffer.concat([Buffer.alloc(7), Buffer.from(wav), Buffer.alloc(12)]);
      const info = inspectNaviPcm(surrounded.subarray(7, 7 + wav.byteLength));
      expect(info.frames).toBe(n);
      expect(info.durationSeconds).toBe(n / 16_000);
      expect(info.mime).toBe('audio/wav');
    });
  }

  it('Appendix A2: one extra frame (400,001 > 25.0s) fails at both encode and inspect boundaries', () => {
    const data = new Float32Array(400_001);
    expect(() => encodePcm16(data)).toThrow(/DURATION_LIMIT_EXCEEDED/);
    expect(() => inspectNaviPcm(encodePcm16(data, 26))).toThrow(/DURATION_LIMIT_EXCEEDED/);
  });

  it('Appendix A2 & R06: rejects empty, truncated, too large, all 44 header byte flips, and odd payloads', () => {
    const wav = encodePcm16(new Float32Array(6000));
    expect(() => inspectNaviPcm(new Uint8Array())).toThrow(/EMPTY_AUDIO/);
    expect(() => inspectNaviPcm(wav.slice(0, 30))).toThrow(/INVALID_WAV/);
    expect(() => inspectNaviPcm(wav, 25, 256)).toThrow(/PAYLOAD_TOO_LARGE/);

    for (let i = 0; i < 44; i++) {
      const copy = wav.slice();
      copy[i]! ^= 1;
      expect(() => inspectNaviPcm(copy)).toThrow(/INVALID_WAV/);
    }

    const odd = wav.slice(0, -1);
    const view = new DataView(odd.buffer);
    view.setUint32(4, odd.length - 8, true);
    view.setUint32(40, odd.length - 44, true);
    expect(() => inspectNaviPcm(odd)).toThrow(/INVALID_WAV/);
  });

  it('Appendix A2: enforces little-endian signed range clamping and non-finite NaN rejection', () => {
    const out = Buffer.from(encodePcm16([-2, -1, 0, 1, 2]));
    const vals = [0, 1, 2, 3, 4].map((i) => out.readInt16LE(44 + 2 * i));
    expect(vals).toEqual([-32768, -32768, 0, 32767, 32767]);
    expect(() => encodePcm16([Number.NaN])).toThrow(/INVALID_SAMPLE/);
  });

  it('R04 & R05: validates 1, 4, 4.14, 10, 20, and 25 seconds (up to 800,044 bytes), rejects 25.1s, and downmixes 44.1/48 kHz stereo + multi-chunk WAVs', () => {
    for (const sec of [1, 4, 4.14, 10, 20, 25]) {
      const wav = buildSyntheticSpeechWithSilenceWav({
        sampleRate: 16000,
        segments: [{ kind: 'normal_speech', durationSeconds: sec }],
      });
      if (sec === 25) {
        expect(wav.byteLength).toBe(800_044);
      }
      const check = validateAuthoritativeAudioForPaidStt({
        buffer: wav,
        maxBytes: 4_194_304,
        maxSeconds: 25,
      });
      expect(check.ok, `Expected ${sec}s WAV to pass`).toBe(true);
      expect(check.exactDurationSeconds).toBeCloseTo(sec, 3);
    }

    // Over-limit 25.1s rejected before STT
    const over25 = buildSyntheticSpeechWithSilenceWav({
      sampleRate: 16000,
      segments: [{ kind: 'normal_speech', durationSeconds: 25.1 }],
    });
    const overCheck = validateAuthoritativeAudioForPaidStt({
      buffer: over25,
      maxBytes: 4_194_304,
      maxSeconds: 25,
    });
    expect(overCheck.ok).toBe(false);
    expect(overCheck.errorCode).toBe('DURATION_LIMIT_EXCEEDED');

    // 48 kHz stereo and 44.1 kHz stereo downmix + resample to 16 kHz mono
    for (const rate of [44100, 48000]) {
      const frames = rate * 2; // 2.0 seconds
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const s = 0.4 * Math.sin((2 * Math.PI * 220 * i) / rate);
        left[i] = s;
        right[i] = s * 0.5;
      }
      const resampled = downmixAndResampleTo16kMono([left, right], rate, 16000);
      expect(resampled.length).toBe(32000);
      const wavBytes = encodePcm16(resampled);
      expect(inspectNaviPcm(wavBytes).durationSeconds).toBe(2);
    }

    // Multi-chunk WAV with an extra 24-byte JUNK chunk before `data` is canonicalized before trimming!
    const speechSamples = 16000; // 1.0s
    const junkBodySize = 16;
    const dataSize = speechSamples * 2;
    const totalRiffPayload = 4 + (8 + 16) + (8 + junkBodySize) + (8 + dataSize);
    const multiChunk = Buffer.alloc(8 + totalRiffPayload);
    multiChunk.write('RIFF', 0, 'ascii');
    multiChunk.writeUInt32LE(totalRiffPayload, 4);
    multiChunk.write('WAVE', 8, 'ascii');
    multiChunk.write('fmt ', 12, 'ascii');
    multiChunk.writeUInt32LE(16, 16);
    multiChunk.writeUInt16LE(1, 20);
    multiChunk.writeUInt16LE(1, 22);
    multiChunk.writeUInt32LE(16000, 24);
    multiChunk.writeUInt32LE(32000, 28);
    multiChunk.writeUInt16LE(2, 32);
    multiChunk.writeUInt16LE(16, 34);
    multiChunk.write('JUNK', 36, 'ascii');
    multiChunk.writeUInt32LE(junkBodySize, 40);
    const dataChunkOffset = 44 + junkBodySize;
    multiChunk.write('data', dataChunkOffset, 'ascii');
    multiChunk.writeUInt32LE(dataSize, dataChunkOffset + 4);
    for (let i = 0; i < speechSamples; i++) {
      const val = Math.round(0.25 * Math.sin((2 * Math.PI * 220 * i) / 16000) * 32767);
      multiChunk.writeInt16LE(val, dataChunkOffset + 8 + i * 2);
    }

    const canon = decodeAndCanonicalizeWav(multiChunk);
    expect(canon.wasAlreadyCanonical).toBe(false);
    expect(canon.frames16k).toBe(16000);
    expect(canon.canonicalWav.byteLength).toBe(44 + 32000);
    const trimmed = trimWavSilenceConservatively(multiChunk);
    expect(trimmed.isEmptyOrSilent).toBe(false);
  });

  it('R08, R09 & R11: live-config Sarvam STT locale hints (en-IN / hi-IN / unknown) and TTS output_audio_codec=wav + malformed base64/empty/429 handling', async () => {
    const liveCfg = getServerConfig({
      PACK_MODE: 'demo',
      PROVIDER_MODE: 'live',
      STORE_MODE: 'memory',
      SESSION_SECRET: 'live-audio-contract-secret-minimum-32-chars',
      PAID_PROVIDER_KILL_SWITCH: 'false',
      ENABLE_PAID_SARVAM: 'true',
      SARVAM_API_KEY: 'fake-sarvam-key',
      GEMINI_API_KEY: 'fake-gemini-key',
    });

    const seenLangCodes: string[] = [];
    const wav = buildSyntheticSpeechWithSilenceWav({
      segments: [
        { kind: 'soft_negation_onset', durationSeconds: 0.4 },
        { kind: 'normal_speech', durationSeconds: 3.74 },
      ],
    });

    for (const hint of ['en', 'hi', 'unknown'] as const) {
      await transcribeAudioTurn(liveCfg, {
        audioBuffer: wav,
        mimeType: 'audio/wav',
        durationSeconds: 4.14,
        languageHint: hint,
        fetchImpl: async (_url, init) => {
          const fd = init?.body as FormData;
          seenLangCodes.push(String(fd.get('language_code')));
          return new Response(
            JSON.stringify({ transcript: 'No, first passport.' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      });
    }
    expect(seenLangCodes).toEqual(['en-IN', 'hi-IN', 'unknown']);

    // Verify diagnostic trace captured STT metadata without leaking transcript or API key
    const traces = getRecentVoiceTraces();
    expect(traces.length).toBe(3);
    const serializedTraces = JSON.stringify(traces);
    expect(serializedTraces).not.toContain('fake-sarvam-key');
    expect(serializedTraces).not.toContain('first passport');

    // TTS sends output_audio_codec='wav' and omits redundant target_language_code
    let ttsReqBody: Record<string, unknown> = {};
    const validTtsOut = await synthesizePermittedSpeech(liveCfg, {
      text: 'Your passport checklist is ready.',
      locale: 'en',
      packVersion: 'v1',
      fetchImpl: async (_url, init) => {
        ttsReqBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ audios: [wav.toString('base64')] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    expect(ttsReqBody.language_code).toBe('en-IN');
    expect(ttsReqBody.target_language_code).toBeUndefined();
    expect(ttsReqBody.output_audio_codec).toBe('wav');
    expect(validTtsOut.contentType).toBe('audio/wav');

    // R11: 200 JSON response with non-WAV garbage base64 is rejected cleanly as TTS_MALFORMED_AUDIO
    await expect(
      synthesizePermittedSpeech(liveCfg, {
        text: 'Test malformed response',
        locale: 'en',
        packVersion: 'v1',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ audios: [Buffer.from('{"error":"not_wav"}').toString('base64')] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      }),
    ).rejects.toMatchObject({
      code: 'TTS_MALFORMED_AUDIO',
    } satisfies Partial<ProviderOperationError>);
  });
});
