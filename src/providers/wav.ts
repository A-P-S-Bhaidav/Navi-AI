/**
 * Server-side PCM WAV synthesizer & WAV header duration verifier.
 * Produces valid 16-bit mono PCM WAV audio for deterministic fixture playback & C07 neutral audio export
 * (with clean soft envelope speech-cadence tones and zero embedded PII or metadata chunks).
 */

export function synthesizeCleanWavBuffer(
  textForCadence: string,
  opts?: { sampleRate?: number; slowPace?: boolean },
): Buffer {
  const sampleRate = opts?.sampleRate ?? 16000;
  // Scale duration gently by syllable/word count between 1.2s and 4.5s for swift playback while remaining genuinely audible
  const wordCount = Math.max(1, textForCadence.trim().split(/\s+/).length);
  const paceMultiplier = opts?.slowPace ? 1.3 : 1.0;
  const durationSeconds = Math.min(
    4.5,
    Math.max(1.2, wordCount * 0.14 * paceMultiplier),
  );
  const numSamples = Math.floor(sampleRate * durationSeconds);
  const dataBytes = numSamples * 2; // 16-bit mono = 2 bytes per sample
  const buffer = Buffer.alloc(44 + dataBytes);

  // RIFF WAVE PCM header (44 bytes, zero metadata/LIST/INFO tags!)
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buffer.writeUInt16LE(1, 22); // NumChannels = 1 (Mono)
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buffer.writeUInt16LE(2, 32); // BlockAlign
  buffer.writeUInt16LE(16, 34); // BitsPerSample
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);

  // Gentle warm voice-cadence chime syllables (low amplitude so it is pleasant on headphones)
  const baseFreqs = [220, 246.94, 261.63, 293.66];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const syllableIdx = Math.floor(t * 4.5);
    const syllablePos = (t * 4.5) % 1;
    const env =
      syllablePos < 0.72
        ? Math.sin((syllablePos / 0.72) * Math.PI)
        : 0;
    const freq = baseFreqs[syllableIdx % baseFreqs.length]!;
    const sampleFloat =
      env * 0.14 * (0.7 * Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(4 * Math.PI * freq * t));
    const clamped = Math.max(-1, Math.min(1, sampleFloat));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  return buffer;
}

export interface AudioInspectionResult {
  valid: boolean;
  detectedMime: 'audio/wav' | 'audio/webm' | 'audio/mp4' | 'audio/ogg' | null;
  estimatedDurationSeconds: number | null;
  errorCode?: 'EMPTY_AUDIO' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'AUDIO_DURATION_EXCEEDED' | 'MALFORMED_AUDIO';
  errorMessage?: string;
}

export function inspectAndValidateAudioBuffer(
  buf: Buffer,
  maxBytes: number,
  maxSeconds: number,
): AudioInspectionResult {
  if (!buf || buf.byteLength === 0) {
    return {
      valid: false,
      detectedMime: null,
      estimatedDurationSeconds: null,
      errorCode: 'EMPTY_AUDIO',
      errorMessage: 'Audio recording was empty. Please try speaking again or type your answer.',
    };
  }

  if (buf.byteLength > maxBytes) {
    return {
      valid: false,
      detectedMime: null,
      estimatedDurationSeconds: null,
      errorCode: 'PAYLOAD_TOO_LARGE',
      errorMessage: 'Recording exceeds the 4 MiB per-turn limit. Please speak in shorter turns.',
    };
  }

  if (buf.byteLength < 12) {
    return {
      valid: false,
      detectedMime: null,
      estimatedDurationSeconds: null,
      errorCode: 'MALFORMED_AUDIO',
      errorMessage: 'Audio data was truncated. Please try recording again.',
    };
  }

  // 1. Check RIFF....WAVE
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    if (buf.byteLength < 44) {
      return {
        valid: false,
        detectedMime: 'audio/wav',
        estimatedDurationSeconds: null,
        errorCode: 'MALFORMED_AUDIO',
        errorMessage: 'Malformed WAV audio header.',
      };
    }
    const byteRate = buf.readUInt32LE(28);
    const dataBytes = Math.max(0, buf.byteLength - 44);
    const durationSec = byteRate > 0 ? dataBytes / byteRate : null;
    if (durationSec !== null && durationSec > maxSeconds) {
      return {
        valid: false,
        detectedMime: 'audio/wav',
        estimatedDurationSeconds: durationSec,
        errorCode: 'AUDIO_DURATION_EXCEEDED',
        errorMessage: `Recording exceeds the ${maxSeconds}-second turn limit.`,
      };
    }
    return {
      valid: true,
      detectedMime: 'audio/wav',
      estimatedDurationSeconds: durationSec ?? 3,
    };
  }

  // 2. Check WebM / Matroska EBML header: 0x1A 0x45 0xDF 0xA3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    // Conservative decoded ceiling estimate for Opus/WebM (~16-64 kbps; reject huge multi-minute blobs)
    const approxMinBitrateBytesPerSec = 2000;
    const conservativeDuration = Math.min(maxSeconds, buf.byteLength / 16000);
    // If > 1.5 MiB compressed Opus, definitely > 25s
    if (buf.byteLength > Math.max(maxSeconds * 48000, 1_600_000) && buf.byteLength / approxMinBitrateBytesPerSec > maxSeconds * 10) {
      return {
        valid: false,
        detectedMime: 'audio/webm',
        estimatedDurationSeconds: buf.byteLength / 16000,
        errorCode: 'AUDIO_DURATION_EXCEEDED',
        errorMessage: `Recording exceeds the ${maxSeconds}-second turn limit.`,
      };
    }
    return {
      valid: true,
      detectedMime: 'audio/webm',
      estimatedDurationSeconds: Math.max(1, conservativeDuration),
    };
  }

  // 3. Check Ogg/Opus: "OggS"
  if (buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return {
      valid: true,
      detectedMime: 'audio/ogg',
      estimatedDurationSeconds: Math.max(1, Math.min(maxSeconds, buf.byteLength / 12000)),
    };
  }

  // 4. Check ISO BMFF / MP4 / M4A (Safari MediaRecorder): bytes 4..8 === "ftyp"
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return {
      valid: true,
      detectedMime: 'audio/mp4',
      estimatedDurationSeconds: Math.max(1, Math.min(maxSeconds, buf.byteLength / 16000)),
    };
  }

  return {
    valid: false,
    detectedMime: null,
    estimatedDurationSeconds: null,
    errorCode: 'UNSUPPORTED_MEDIA_TYPE',
    errorMessage: 'Unsupported audio format. Allowed formats are WebM, MP4/M4A, Ogg, or WAV.',
  };
}
