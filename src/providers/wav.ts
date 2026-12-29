/**
 * Server-side PCM WAV test-signal / spoken-envelope generator & unified audio buffer inspector.
 * Delegates authoritative validation directly to `validateAuthoritativeAudioForPaidStt` (`src/providers/vad.ts`)
 * so fixture mode and live mode share ONE authoritative validator (NAVI-REPAIR.md Section 3 step 6 & Section 11).
 */
import { validateAuthoritativeAudioForPaidStt } from './vad';

export function synthesizeCleanWavBuffer(
  textForCadence: string,
  opts?: { sampleRate?: number; slowPace?: boolean },
): Buffer {
  const sampleRate = opts?.sampleRate ?? 16000;
  const wordCount = Math.max(1, textForCadence.trim().split(/\s+/).length);
  const paceMultiplier = opts?.slowPace ? 1.3 : 1.0;
  const durationSeconds = Math.min(
    4.5,
    Math.max(1.2, wordCount * 0.14 * paceMultiplier),
  );
  const numSamples = Math.floor(sampleRate * durationSeconds);
  const dataBytes = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);

  // Voiced formant-like harmonic speech envelope (distinct from pure single-frequency sine beep)
  const baseFreqs = [165, 196, 220, 246.94];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const syllableIdx = Math.floor(t * 4.5);
    const syllablePos = (t * 4.5) % 1;
    const env =
      syllablePos < 0.76
        ? Math.sin((syllablePos / 0.76) * Math.PI)
        : 0;
    const f0 = baseFreqs[syllableIdx % baseFreqs.length]!;
    const sampleFloat =
      env *
      0.16 *
      (0.55 * Math.sin(2 * Math.PI * f0 * t) +
        0.28 * Math.sin(2 * Math.PI * 2 * f0 * t) +
        0.17 * Math.sin(2 * Math.PI * 3.5 * f0 * t));
    const clamped = Math.max(-1, Math.min(1, sampleFloat));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  return buffer;
}

export interface AudioInspectionResult {
  valid: boolean;
  detectedMime: 'audio/wav' | 'audio/webm' | 'audio/mp4' | 'audio/ogg' | null;
  canonicalWavBuffer?: Buffer;
  estimatedDurationSeconds: number | null;
  errorCode?:
    | 'EMPTY_AUDIO'
    | 'PAYLOAD_TOO_LARGE'
    | 'UNSUPPORTED_MEDIA_TYPE'
    | 'AUDIO_DURATION_EXCEEDED'
    | 'MALFORMED_AUDIO'
    | 'DIRECT_COMPRESSED_DECODE_UNSUPPORTED';
  errorMessage?: string;
}

export function inspectAndValidateAudioBuffer(
  buf: Buffer,
  maxBytes: number,
  maxSeconds: number,
): AudioInspectionResult {
  const auth = validateAuthoritativeAudioForPaidStt({
    buffer: buf,
    maxBytes,
    maxSeconds,
  });

  if (auth.ok && auth.detectedMime && auth.exactDurationSeconds !== undefined) {
    return {
      valid: true,
      detectedMime: auth.detectedMime,
      canonicalWavBuffer: auth.canonicalWavBuffer,
      estimatedDurationSeconds: auth.exactDurationSeconds,
    };
  }

  switch (auth.errorCode) {
    case 'EMPTY_AUDIO':
      return {
        valid: false,
        detectedMime: null,
        estimatedDurationSeconds: null,
        errorCode: 'EMPTY_AUDIO',
        errorMessage: "I couldn't hear speech. Record again or type below.",
      };
    case 'PAYLOAD_TOO_LARGE':
      return {
        valid: false,
        detectedMime: null,
        estimatedDurationSeconds: null,
        errorCode: 'PAYLOAD_TOO_LARGE',
        errorMessage: 'Recording exceeds the 4 MiB per-turn limit. Try two shorter messages.',
      };
    case 'DURATION_LIMIT_EXCEEDED':
      return {
        valid: false,
        detectedMime: auth.detectedMime ?? 'audio/wav',
        estimatedDurationSeconds: null,
        errorCode: 'AUDIO_DURATION_EXCEEDED',
        errorMessage: `That recording exceeded ${maxSeconds} seconds. Try two shorter messages.`,
      };
    case 'INVALID_WAV':
      return {
        valid: false,
        detectedMime: 'audio/wav',
        estimatedDurationSeconds: null,
        errorCode: 'MALFORMED_AUDIO',
        errorMessage: 'Malformed WAV audio header or frame layout. Record again or type below.',
      };
    case 'UNBOUNDED_OR_INVALID_DURATION':
      return {
        valid: false,
        detectedMime: null,
        estimatedDurationSeconds: null,
        errorCode: 'DIRECT_COMPRESSED_DECODE_UNSUPPORTED',
        errorMessage:
          'This browser couldn’t decode the recording. Try the compatible recorder or type below.',
      };
    default:
      return {
        valid: false,
        detectedMime: null,
        estimatedDurationSeconds: null,
        errorCode: 'UNSUPPORTED_MEDIA_TYPE',
        errorMessage: 'Unsupported audio format. Record again in Navi AI or type below.',
      };
  }
}
