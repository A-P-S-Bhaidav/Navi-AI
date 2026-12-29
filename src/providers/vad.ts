/**
 * Conservative PCM/WAV Voice Activity Detection (VAD), Leading/Trailing Silence Trimmer,
 * Negation-Clipping Quality Guard & Authoritative Server Duration Validator
 * (NAVI-UPGRADE.md Section 10.1, 10.4.A, 10.4.C & COST20, COST22, COST24, COST29).
 */

export interface SilenceTrimOptions {
  frameDurationMs?: number;
  rmsThresholdNormalized?: number; // Default 0.012 (~ -38 dBFS) so soft "नहीं" / "nahi" survives!
  preRollPaddingMs?: number; // Default 320 ms
  postRollPaddingMs?: number; // Default 420 ms
}

export interface SilenceTrimResult {
  isEmptyOrSilent: boolean;
  trimmedWavBuffer: Buffer;
  originalDurationSeconds: number;
  trimmedDurationSeconds: number;
  speechStartSeconds: number;
  speechEndSeconds: number;
  savedSeconds: number;
}

export interface TrimQualityCheckResult {
  passed: boolean;
  reasonCode: 'OK' | 'CLIPPED_SPEECH_ONSET' | 'CLIPPED_SPEECH_TAIL';
}

/**
 * Generates a synthetic 16-bit mono PCM WAV buffer with controllable leading silence,
 * active speech segments (including optional soft low-volume initial syllable like "nahi"),
 * internal pauses, and trailing silence for deterministic VAD & trimming verification.
 */
export function buildSyntheticSpeechWithSilenceWav(params: {
  sampleRate?: number;
  segments: ReadonlyArray<{
    kind: 'silence' | 'soft_negation_onset' | 'normal_speech';
    durationSeconds: number;
  }>;
}): Buffer {
  const sampleRate = params.sampleRate ?? 16000;
  const totalSec = params.segments.reduce((acc, s) => acc + Math.max(0, s.durationSeconds), 0);
  const totalSamples = Math.max(1, Math.round(sampleRate * totalSec));
  const dataBytes = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let cursorSample = 0;
  for (const seg of params.segments) {
    const segSamples = Math.round(sampleRate * seg.durationSeconds);
    for (let i = 0; i < segSamples && cursorSample < totalSamples; i++, cursorSample++) {
      const t = cursorSample / sampleRate;
      let amp = 0;
      if (seg.kind === 'silence') {
        // Tiny ambient room floor (~0.0015)
        amp = 0.0015 * Math.sin(2 * Math.PI * 60 * t);
      } else if (seg.kind === 'soft_negation_onset') {
        // Soft spoken "nahi" / "नहीं" onset (~0.035 amplitude, well below loud speech 0.25!)
        amp = 0.035 * Math.sin(2 * Math.PI * 195 * t);
      } else {
        amp = 0.24 * Math.sin(2 * Math.PI * 240 * t);
      }
      buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, amp)) * 32767), 44 + cursorSample * 2);
    }
  }

  return buf;
}

/**
 * Conservatively trims leading and trailing silence from a 16-bit mono PCM WAV buffer.
 * Never removes internal pauses (preventing unrelated numbers from joining) and keeps
 * generous pre-roll & post-roll padding so initial Hindi negations ("नहीं") survive.
 */
export function trimWavSilenceConservatively(
  wavBuffer: Buffer,
  options?: SilenceTrimOptions,
): SilenceTrimResult {
  if (
    wavBuffer.byteLength < 44 ||
    wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    wavBuffer.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    throw new Error('INVALID_PCM_WAV_HEADER');
  }

  const audioFormat = wavBuffer.readUInt16LE(20);
  const channels = wavBuffer.readUInt16LE(22);
  const sampleRate = wavBuffer.readUInt32LE(24);
  const bitsPerSample = wavBuffer.readUInt16LE(34);

  if (audioFormat !== 1 || channels !== 1 || bitsPerSample !== 16 || sampleRate < 8000) {
    throw new Error('UNSUPPORTED_PCM_WAV_PARAMETERS');
  }

  const totalSamples = Math.floor((wavBuffer.byteLength - 44) / 2);
  const originalDurationSeconds = totalSamples / sampleRate;
  if (totalSamples === 0) {
    return {
      isEmptyOrSilent: true,
      trimmedWavBuffer: Buffer.alloc(0),
      originalDurationSeconds: 0,
      trimmedDurationSeconds: 0,
      speechStartSeconds: 0,
      speechEndSeconds: 0,
      savedSeconds: 0,
    };
  }

  const frameMs = options?.frameDurationMs ?? 20;
  const threshold = options?.rmsThresholdNormalized ?? 0.012;
  const preRollMs = options?.preRollPaddingMs ?? 320;
  const postRollMs = options?.postRollPaddingMs ?? 420;

  const samplesPerFrame = Math.max(1, Math.floor((sampleRate * frameMs) / 1000));
  const numFrames = Math.ceil(totalSamples / samplesPerFrame);

  let firstActiveFrame = -1;
  let lastActiveFrame = -1;

  for (let f = 0; f < numFrames; f++) {
    const startSample = f * samplesPerFrame;
    const endSample = Math.min(totalSamples, startSample + samplesPerFrame);
    let sumSq = 0;
    const count = endSample - startSample;
    for (let s = startSample; s < endSample; s++) {
      const val = wavBuffer.readInt16LE(44 + s * 2) / 32768;
      sumSq += val * val;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    if (rms >= threshold) {
      if (firstActiveFrame === -1) firstActiveFrame = f;
      lastActiveFrame = f;
    }
  }

  // COST20: Reject empty / pure-silence audio locally before any STT dispatch!
  if (firstActiveFrame === -1 || lastActiveFrame === -1) {
    return {
      isEmptyOrSilent: true,
      trimmedWavBuffer: Buffer.alloc(0),
      originalDurationSeconds,
      trimmedDurationSeconds: 0,
      speechStartSeconds: 0,
      speechEndSeconds: 0,
      savedSeconds: originalDurationSeconds,
    };
  }

  const preRollSamples = Math.floor((sampleRate * preRollMs) / 1000);
  const postRollSamples = Math.floor((sampleRate * postRollMs) / 1000);

  const rawStartSample = firstActiveFrame * samplesPerFrame;
  const rawEndSample = Math.min(totalSamples, (lastActiveFrame + 1) * samplesPerFrame);

  const keepStart = Math.max(0, rawStartSample - preRollSamples);
  const keepEnd = Math.min(totalSamples, rawEndSample + postRollSamples);
  const keptSamples = Math.max(1, keepEnd - keepStart);
  const keptBytes = keptSamples * 2;

  const out = Buffer.alloc(44 + keptBytes);
  wavBuffer.copy(out, 0, 0, 44);
  out.writeUInt32LE(36 + keptBytes, 4);
  out.writeUInt32LE(keptBytes, 40);
  wavBuffer.copy(out, 44, 44 + keepStart * 2, 44 + keepEnd * 2);

  const trimmedDurationSeconds = keptSamples / sampleRate;
  return {
    isEmptyOrSilent: false,
    trimmedWavBuffer: out,
    originalDurationSeconds,
    trimmedDurationSeconds,
    speechStartSeconds: keepStart / sampleRate,
    speechEndSeconds: keepEnd / sampleRate,
    savedSeconds: Math.max(0, originalDurationSeconds - trimmedDurationSeconds),
  };
}

/**
 * COST24 Negation-Clipping Quality Guard:
 * Verifies that every soft-speech frame (>= 0.010 RMS) in the original recording
 * was retained in the trimmed slice. If an overly aggressive threshold clipped a soft
 * initial negation ("नहीं" / "nahi"), returns passed=false so safe padding is restored
 * with ZERO extra paid calls!
 */
export function verifyTrimPreservesSoftSpeechOnset(
  originalWav: Buffer,
  trimResult: SilenceTrimResult,
  softOnsetRmsFloor = 0.01,
): TrimQualityCheckResult {
  if (trimResult.isEmptyOrSilent) {
    return { passed: false, reasonCode: 'CLIPPED_SPEECH_ONSET' };
  }

  const sampleRate = originalWav.readUInt32LE(24);
  const totalSamples = Math.floor((originalWav.byteLength - 44) / 2);
  const windowSamples = Math.max(1, Math.floor((sampleRate * 20) / 1000));

  let trueFirstSoftSample = totalSamples;
  let trueLastSoftSample = 0;

  for (let start = 0; start < totalSamples; start += windowSamples) {
    const end = Math.min(totalSamples, start + windowSamples);
    let sumSq = 0;
    for (let s = start; s < end; s++) {
      const v = originalWav.readInt16LE(44 + s * 2) / 32768;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / (end - start));
    if (rms >= softOnsetRmsFloor) {
      if (start < trueFirstSoftSample) trueFirstSoftSample = start;
      if (end > trueLastSoftSample) trueLastSoftSample = end;
    }
  }

  const keptStartSample = Math.round(trimResult.speechStartSeconds * sampleRate);
  const keptEndSample = Math.round(trimResult.speechEndSeconds * sampleRate);

  if (keptStartSample > trueFirstSoftSample) {
    return { passed: false, reasonCode: 'CLIPPED_SPEECH_ONSET' };
  }
  if (keptEndSample < trueLastSoftSample) {
    return { passed: false, reasonCode: 'CLIPPED_SPEECH_TAIL' };
  }
  return { passed: true, reasonCode: 'OK' };
}

/**
 * COST29 & Section 10.4.A Landmark 5:
 * Validates authoritative server-side audio duration & upper reservation bound BEFORE paid STT dispatch.
 * Never trusts an unverified client-supplied duration field or under-reserves 3 seconds for long recordings!
 */
export function validateAuthoritativeAudioForPaidStt(params: {
  buffer: Buffer;
  maxBytes: number;
  maxSeconds: number;
}): {
  ok: boolean;
  errorCode?:
    | 'EMPTY_AUDIO'
    | 'PAYLOAD_TOO_LARGE'
    | 'UNSUPPORTED_CODEC'
    | 'UNBOUNDED_OR_INVALID_DURATION'
    | 'DURATION_LIMIT_EXCEEDED';
  detectedMime?: 'audio/wav' | 'audio/webm' | 'audio/ogg' | 'audio/mp4';
  conservativeBillableSeconds?: number;
} {
  const { buffer, maxBytes, maxSeconds } = params;
  if (!buffer || buffer.byteLength === 0) {
    return { ok: false, errorCode: 'EMPTY_AUDIO' };
  }
  if (buffer.byteLength > maxBytes) {
    return { ok: false, errorCode: 'PAYLOAD_TOO_LARGE' };
  }
  if (buffer.byteLength < 16) {
    return { ok: false, errorCode: 'UNSUPPORTED_CODEC' };
  }

  // 1. RIFF WAVE PCM: exact header byteRate verification
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    if (buffer.byteLength < 44) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    const audioFormat = buffer.readUInt16LE(20);
    const byteRate = buffer.readUInt32LE(28);
    if (audioFormat !== 1 || byteRate < 16000 || byteRate > 384000) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    const dataBytes = buffer.byteLength - 44;
    const exactSeconds = dataBytes / byteRate;
    if (exactSeconds <= 0) {
      return { ok: false, errorCode: 'EMPTY_AUDIO' };
    }
    if (exactSeconds > maxSeconds) {
      return { ok: false, errorCode: 'DURATION_LIMIT_EXCEEDED' };
    }
    return {
      ok: true,
      detectedMime: 'audio/wav',
      conservativeBillableSeconds: exactSeconds,
    };
  }

  // 2. Compressed containers (WebM / Ogg / MP4): enforce strict compressed byte ceiling
  // (~12 kbps minimum plausible speech Opus floor = 1,500 bytes/sec -> anything larger than maxSeconds*1500 could exceed maxSeconds unless bounded!)
  const isWebm =
    buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
  const isOgg = buffer.subarray(0, 4).toString('ascii') === 'OggS';
  const isMp4 = buffer.subarray(4, 8).toString('ascii') === 'ftyp';

  if (isWebm || isOgg || isMp4) {
    const minSpeechBytesPerSecFloor = 1500; // 12 kbps conservative speech lower bound
    const worstCaseSeconds = buffer.byteLength / minSpeechBytesPerSecFloor;
    if (worstCaseSeconds > maxSeconds) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    return {
      ok: true,
      detectedMime: isWebm ? 'audio/webm' : isOgg ? 'audio/ogg' : 'audio/mp4',
      // Reserve conservative upper bound so we NEVER under-reserve 3s on a 20s recording!
      conservativeBillableSeconds: Math.max(1, Math.ceil(worstCaseSeconds)),
    };
  }

  return { ok: false, errorCode: 'UNSUPPORTED_CODEC' };
}
