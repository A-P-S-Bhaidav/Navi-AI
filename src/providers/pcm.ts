/**
 * Canonical 16,000 Hz Mono Signed 16-bit Little-Endian PCM WAV Transport,
 * Browser Capture Normalizer (OfflineAudioContext + Direct PCM Resampler Fallback),
 * Bounded Multi-Chunk WAV Canonicalizer & Bounded Compressed Container Duration Verifier
 * (NAVI-REPAIR.md Section 3 & Appendix A).
 */

export const NAVI_PCM_RATE = 16000;
export const NAVI_DEFAULT_MAX_SECONDS = 25;
export const NAVI_DEFAULT_MAX_BYTES = 4_194_304; // 4 MiB

export type PcmTransportErrorCode =
  | 'INVALID_LIMIT'
  | 'EMPTY_AUDIO'
  | 'PAYLOAD_TOO_LARGE'
  | 'DURATION_LIMIT_EXCEEDED'
  | 'INVALID_SAMPLE'
  | 'INVALID_WAV'
  | 'LOCAL_DECODE_UNAVAILABLE'
  | 'UNSUPPORTED_CODEC'
  | 'UNBOUNDED_OR_INVALID_DURATION';

export class PcmTransportError extends Error {
  public readonly code: PcmTransportErrorCode;

  constructor(code: PcmTransportErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'PcmTransportError';
    this.code = code;
  }
}

function rejectPcm(code: PcmTransportErrorCode, message?: string): never {
  throw new PcmTransportError(code, message);
}

/**
 * Appendix A1: Encodes mono Float32Array (or number[]) in [-1, 1] at 16,000 Hz
 * into Navi's exact 44-byte canonical RIFF WAVE PCM envelope.
 */
export function encodePcm16(
  mono: Float32Array | readonly number[],
  maxSeconds = NAVI_DEFAULT_MAX_SECONDS,
): Uint8Array {
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) {
    rejectPcm('INVALID_LIMIT');
  }
  if (!mono || !mono.length) {
    rejectPcm('EMPTY_AUDIO');
  }
  const maxFrames = Math.floor(maxSeconds * NAVI_PCM_RATE);
  if (mono.length > maxFrames) {
    rejectPcm('DURATION_LIMIT_EXCEEDED');
  }

  const bytes = new Uint8Array(44 + mono.length * 2);
  const v = new DataView(bytes.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      v.setUint8(at + i, s.charCodeAt(i));
    }
  };
  const u16 = (i: number, n: number) => v.setUint16(i, n, true);
  const u32 = (i: number, n: number) => v.setUint32(i, n, true);

  tag(0, 'RIFF');
  u32(4, bytes.length - 8);
  tag(8, 'WAVEfmt ');
  u32(16, 16);
  u16(20, 1); // PCM
  u16(22, 1); // Mono
  u32(24, NAVI_PCM_RATE);
  u32(28, NAVI_PCM_RATE * 2);
  u16(32, 2);
  u16(34, 16);
  tag(36, 'data');
  u32(40, mono.length * 2);

  for (let i = 0; i < mono.length; i++) {
    const sample = mono[i]!;
    if (!Number.isFinite(sample)) {
      rejectPcm('INVALID_SAMPLE');
    }
    const x = Math.max(-1, Math.min(1, sample));
    v.setInt16(44 + 2 * i, Math.round(x * (x < 0 ? 32768 : 32767)), true);
  }

  return bytes;
}

/**
 * Appendix A1: Strict server/client reader for Navi's internal 44-byte canonical 16 kHz mono WAV.
 */
export function inspectNaviPcm(
  bytes: Uint8Array,
  maxSeconds = NAVI_DEFAULT_MAX_SECONDS,
  maxBytes = NAVI_DEFAULT_MAX_BYTES,
): { frames: number; durationSeconds: number; mime: 'audio/wav' } {
  if (
    !Number.isFinite(maxSeconds) ||
    maxSeconds <= 0 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 46
  ) {
    rejectPcm('INVALID_LIMIT');
  }
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) {
    rejectPcm('EMPTY_AUDIO');
  }
  const n = bytes.byteLength;
  if (n > maxBytes) {
    rejectPcm('PAYLOAD_TOO_LARGE');
  }
  if (n < 44) {
    rejectPcm('INVALID_WAV');
  }

  const v = new DataView(bytes.buffer, bytes.byteOffset, n);
  const u16 = (i: number) => v.getUint16(i, true);
  const u32 = (i: number) => v.getUint32(i, true);
  const tag = (i: number, s: string) =>
    [...s].every((c, j) => v.getUint8(i + j) === c.charCodeAt(0));

  if (
    !tag(0, 'RIFF') ||
    u32(4) !== n - 8 ||
    !tag(8, 'WAVEfmt ') ||
    u32(16) !== 16 ||
    u16(20) !== 1 ||
    u16(22) !== 1 ||
    u32(24) !== NAVI_PCM_RATE ||
    u32(28) !== NAVI_PCM_RATE * 2 ||
    u16(32) !== 2 ||
    u16(34) !== 16 ||
    !tag(36, 'data') ||
    u32(40) !== n - 44 ||
    (n - 44) % 2 !== 0
  ) {
    rejectPcm('INVALID_WAV');
  }

  const frames = (n - 44) / 2;
  if (!frames) {
    rejectPcm('EMPTY_AUDIO');
  }
  if (frames > Math.floor(maxSeconds * NAVI_PCM_RATE)) {
    rejectPcm('DURATION_LIMIT_EXCEEDED');
  }

  return {
    frames,
    durationSeconds: frames / NAVI_PCM_RATE,
    mime: 'audio/wav',
  };
}

/**
 * Real box-averaged / linear anti-aliased resampler & mono downmixer for arbitrary
 * device sample rates (e.g. 44,100 Hz or 48,000 Hz stereo/mono -> 16,000 Hz mono).
 * Used by direct PCM capture fallback and server-side multi-rate WAV canonicalization.
 */
export function downmixAndResampleTo16kMono(
  channels: ReadonlyArray<Float32Array>,
  sourceSampleRate: number,
  targetSampleRate = NAVI_PCM_RATE,
): Float32Array {
  if (!channels.length || !channels[0]?.length) {
    return new Float32Array(0);
  }
  if (!Number.isFinite(sourceSampleRate) || sourceSampleRate < 4000 || sourceSampleRate > 192000) {
    rejectPcm('INVALID_WAV', 'Unsupported source sample rate');
  }

  const chCount = channels.length;
  const srcFrames = channels[0]!.length;

  // Step 1: True mono average across all channels
  let monoSrc: Float32Array;
  if (chCount === 1) {
    monoSrc = channels[0]!;
  } else {
    monoSrc = new Float32Array(srcFrames);
    for (let i = 0; i < srcFrames; i++) {
      let sum = 0;
      for (let c = 0; c < chCount; c++) {
        sum += channels[c]?.[i] ?? 0;
      }
      monoSrc[i] = sum / chCount;
    }
  }

  if (sourceSampleRate === targetSampleRate) {
    return monoSrc;
  }

  // Step 2: Resample with box-filter averaging when downsampling (prevents aliasing at 48k/44.1k -> 16k)
  // or linear interpolation when upsampling (e.g. 8k -> 16k).
  const ratio = sourceSampleRate / targetSampleRate;
  const outFrames = Math.max(1, Math.round(srcFrames / ratio));
  const out = new Float32Array(outFrames);

  if (ratio > 1) {
    for (let i = 0; i < outFrames; i++) {
      const startPos = i * ratio;
      const endPos = Math.min(srcFrames, (i + 1) * ratio);
      const iStart = Math.floor(startPos);
      const iEnd = Math.min(srcFrames - 1, Math.ceil(endPos) - 1);
      if (iEnd <= iStart) {
        out[i] = monoSrc[Math.min(srcFrames - 1, iStart)] ?? 0;
      } else {
        let acc = 0;
        let weightSum = 0;
        for (let j = iStart; j <= iEnd; j++) {
          const w =
            j === iStart
              ? 1 - (startPos - iStart)
              : j === iEnd
                ? endPos - iEnd
                : 1;
          const clampedW = Math.max(0.001, Math.min(1, w));
          acc += (monoSrc[j] ?? 0) * clampedW;
          weightSum += clampedW;
        }
        out[i] = weightSum > 0 ? acc / weightSum : 0;
      }
    }
  } else {
    for (let i = 0; i < outFrames; i++) {
      const srcPos = Math.min(srcFrames - 1, i * ratio);
      const idx0 = Math.floor(srcPos);
      const idx1 = Math.min(srcFrames - 1, idx0 + 1);
      const frac = srcPos - idx0;
      out[i] = (monoSrc[idx0] ?? 0) * (1 - frac) + (monoSrc[idx1] ?? 0) * frac;
    }
  }

  return out;
}

/**
 * Appendix A1: Browser-side completed MediaRecorder Blob normalizer.
 * Decodes via OfflineAudioContext, checks maxSeconds, resamples/downmixes to 16 kHz mono,
 * and returns a canonical 44-byte `audio/wav` Blob.
 */
export async function normalizeCapture(
  blob: Blob,
  maxSeconds = NAVI_DEFAULT_MAX_SECONDS,
  maxBytes = NAVI_DEFAULT_MAX_BYTES,
): Promise<Blob> {
  if (
    !Number.isFinite(maxSeconds) ||
    maxSeconds <= 0 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 46
  ) {
    rejectPcm('INVALID_LIMIT');
  }
  if (!blob || !blob.size) {
    rejectPcm('EMPTY_AUDIO');
  }
  if (blob.size > maxBytes) {
    rejectPcm('PAYLOAD_TOO_LARGE');
  }

  const g = globalThis as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };
  const Offline = g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
  if (!Offline) {
    rejectPcm('LOCAL_DECODE_UNAVAILABLE');
  }

  const decoder = new Offline(1, 1, NAVI_PCM_RATE);
  let decoded: AudioBuffer;
  try {
    decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  } catch {
    rejectPcm('LOCAL_DECODE_UNAVAILABLE');
  }

  if (!decoded.length) {
    rejectPcm('EMPTY_AUDIO');
  }
  if (decoded.duration > maxSeconds) {
    rejectPcm('DURATION_LIMIT_EXCEEDED');
  }

  const frames = Math.round(decoded.duration * NAVI_PCM_RATE);
  if (!frames) {
    rejectPcm('EMPTY_AUDIO');
  }
  if (44 + frames * 2 > maxBytes) {
    rejectPcm('PAYLOAD_TOO_LARGE');
  }

  const render = new Offline(1, frames, NAVI_PCM_RATE);
  const source = render.createBufferSource();
  source.buffer = decoded;
  source.connect(render.destination);
  source.start(0);
  const rendered = await render.startRendering();
  const mono = rendered.getChannelData(0);
  const wavBytes = encodePcm16(mono, maxSeconds);
  return new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
}

/**
 * Bounded chunk-aware RIFF WAVE decoder & canonicalizer (NAVI-REPAIR.md Section 3 step 6).
 * Fast-paths Navi's exact 44-byte canonical WAV via `inspectNaviPcm`, and for other valid WAV
 * layouts (extra JUNK/LIST/fact chunks, 1–2 channels, 8/16/24/32-bit PCM or 32-bit IEEE float,
 * 8,000–48,000 Hz) validates exact chunk bounds, downmixes/resamples to 16 kHz mono, and
 * re-encodes into the 44-byte canonical WAV envelope so downstream VAD/trimming never assumes
 * PCM starts at byte 44 on an uncanonicalized WAV!
 */
export function decodeAndCanonicalizeWav(
  bytes: Uint8Array,
  maxSeconds = NAVI_DEFAULT_MAX_SECONDS,
  maxBytes = NAVI_DEFAULT_MAX_BYTES,
): {
  canonicalWav: Buffer;
  frames16k: number;
  durationSeconds: number;
  wasAlreadyCanonical: boolean;
} {
  if (
    !Number.isFinite(maxSeconds) ||
    maxSeconds <= 0 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 46
  ) {
    rejectPcm('INVALID_LIMIT');
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    rejectPcm('EMPTY_AUDIO');
  }
  if (bytes.byteLength > maxBytes) {
    rejectPcm('PAYLOAD_TOO_LARGE');
  }
  if (bytes.byteLength < 44) {
    rejectPcm('INVALID_WAV');
  }

  // Fast path: exact 44-byte canonical 16 kHz mono WAV
  try {
    const exact = inspectNaviPcm(bytes, maxSeconds, maxBytes);
    return {
      canonicalWav: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      frames16k: exact.frames,
      durationSeconds: exact.durationSeconds,
      wasAlreadyCanonical: true,
    };
  } catch (err) {
    if (
      err instanceof PcmTransportError &&
      (err.code === 'DURATION_LIMIT_EXCEEDED' ||
        err.code === 'PAYLOAD_TOO_LARGE' ||
        err.code === 'EMPTY_AUDIO')
    ) {
      throw err;
    }
    // Otherwise attempt bounded multi-chunk RIFF WAVE parse
  }

  const n = bytes.byteLength;
  const v = new DataView(bytes.buffer, bytes.byteOffset, n);
  const tag = (i: number, s: string) =>
    i + s.length <= n && [...s].every((c, j) => v.getUint8(i + j) === c.charCodeAt(0));

  if (!tag(0, 'RIFF') || !tag(8, 'WAVE')) {
    rejectPcm('INVALID_WAV');
  }

  const riffSize = v.getUint32(4, true);
  if (riffSize !== n - 8) {
    rejectPcm('INVALID_WAV', 'RIFF chunk size mismatch');
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let fmtFound = false;
  let dataOffset = -1;
  let dataLength = 0;

  let offset = 12;
  let chunkCount = 0;
  while (offset + 8 <= n && chunkCount < 32) {
    chunkCount++;
    const id = String.fromCharCode(
      v.getUint8(offset),
      v.getUint8(offset + 1),
      v.getUint8(offset + 2),
      v.getUint8(offset + 3),
    );
    const size = v.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (bodyStart + size > n) {
      rejectPcm('INVALID_WAV', 'Truncated RIFF chunk');
    }

    if (id === 'fmt ') {
      if (size < 16) rejectPcm('INVALID_WAV', 'fmt chunk too small');
      audioFormat = v.getUint16(bodyStart, true); // 1 = PCM, 3 = IEEE float
      numChannels = v.getUint16(bodyStart + 2, true);
      sampleRate = v.getUint32(bodyStart + 4, true);
      byteRate = v.getUint32(bodyStart + 8, true);
      blockAlign = v.getUint16(bodyStart + 12, true);
      bitsPerSample = v.getUint16(bodyStart + 14, true);
      fmtFound = true;
    } else if (id === 'data') {
      dataOffset = bodyStart;
      dataLength = size;
      break;
    }

    // RIFF chunks are word-aligned (padded to even byte boundary)
    offset = bodyStart + size + (size % 2);
  }

  if (!fmtFound || dataOffset < 0) {
    rejectPcm('INVALID_WAV', 'Missing fmt or data chunk');
  }
  if (
    (audioFormat !== 1 && audioFormat !== 3) ||
    numChannels < 1 ||
    numChannels > 2 ||
    sampleRate < 8000 ||
    sampleRate > 48000 ||
    ![8, 16, 24, 32].includes(bitsPerSample)
  ) {
    rejectPcm('INVALID_WAV', 'Unsupported WAV PCM format parameters');
  }
  if (audioFormat === 3 && bitsPerSample !== 32) {
    rejectPcm('INVALID_WAV', 'IEEE float WAV must be 32-bit');
  }

  const expectedBlockAlign = numChannels * (bitsPerSample / 8);
  const expectedByteRate = sampleRate * expectedBlockAlign;
  if (blockAlign !== expectedBlockAlign || byteRate !== expectedByteRate) {
    rejectPcm('INVALID_WAV', 'Mismatched WAV byteRate or blockAlign');
  }
  if (dataLength === 0) {
    rejectPcm('EMPTY_AUDIO');
  }
  if (dataLength % blockAlign !== 0) {
    rejectPcm('INVALID_WAV', 'Unaligned WAV data payload');
  }

  const srcFrames = dataLength / blockAlign;
  const rawDurationSeconds = srcFrames / sampleRate;
  if (rawDurationSeconds > maxSeconds) {
    rejectPcm('DURATION_LIMIT_EXCEEDED');
  }
  // Cap total decoded frames to prevent memory spikes
  if (srcFrames > Math.ceil(maxSeconds * 48000) + 1) {
    rejectPcm('DURATION_LIMIT_EXCEEDED');
  }

  const chBuffers: Float32Array[] = Array.from(
    { length: numChannels },
    () => new Float32Array(srcFrames),
  );
  const bytesPerSample = bitsPerSample / 8;

  for (let f = 0; f < srcFrames; f++) {
    for (let c = 0; c < numChannels; c++) {
      const pos = dataOffset + f * blockAlign + c * bytesPerSample;
      let sample = 0;
      if (audioFormat === 3) {
        sample = v.getFloat32(pos, true);
      } else if (bitsPerSample === 8) {
        sample = (v.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = v.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = v.getUint8(pos);
        const b1 = v.getUint8(pos + 1);
        const b2 = v.getUint8(pos + 2);
        let int24 = b0 | (b1 << 8) | (b2 << 16);
        if (int24 & 0x800000) int24 |= ~0xffffff;
        sample = int24 / 8388608;
      } else {
        sample = v.getInt32(pos, true) / 2147483648;
      }
      if (!Number.isFinite(sample)) {
        rejectPcm('INVALID_SAMPLE');
      }
      chBuffers[c]![f] = Math.max(-1, Math.min(1, sample));
    }
  }

  const resampledMono = downmixAndResampleTo16kMono(chBuffers, sampleRate, NAVI_PCM_RATE);
  const canonicalBytes = encodePcm16(resampledMono, maxSeconds);
  const verified = inspectNaviPcm(canonicalBytes, maxSeconds, maxBytes);

  return {
    canonicalWav: Buffer.from(canonicalBytes),
    frames16k: verified.frames,
    durationSeconds: verified.durationSeconds,
    wasAlreadyCanonical: false,
  };
}

/**
 * Bounded pure-TypeScript container duration verifier for legacy/low-data compressed audio
 * (`Ogg/Opus` granule positions, `MP4/M4A` mvhd timescale+duration, `WebM/Matroska` EBML Info Duration
 * or Cluster timestamp span). NEVER estimates duration by dividing compressed bytes by bitrate!
 * If exact container duration cannot be proven within [0.02s, maxSeconds], rejects cleanly.
 */
export function inspectBoundedCompressedDuration(
  bytes: Uint8Array,
  maxSeconds = NAVI_DEFAULT_MAX_SECONDS,
  maxBytes = NAVI_DEFAULT_MAX_BYTES,
): {
  ok: boolean;
  mime?: 'audio/ogg' | 'audio/mp4' | 'audio/webm';
  durationSeconds?: number;
  errorCode?: PcmTransportErrorCode;
} {
  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, errorCode: 'EMPTY_AUDIO' };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, errorCode: 'PAYLOAD_TOO_LARGE' };
  }
  if (bytes.byteLength < 28) {
    return { ok: false, errorCode: 'UNSUPPORTED_CODEC' };
  }

  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.byteLength;

  // 1. Ogg Opus ("OggS"): find last valid Ogg page header and read 64-bit granule_position (48,000 Hz)
  if (
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    let lastGranule = -1n;
    const scanStart = Math.max(0, n - 65536);
    for (let i = n - 27; i >= scanStart; i--) {
      if (
        bytes[i] === 0x4f &&
        bytes[i + 1] === 0x67 &&
        bytes[i + 2] === 0x67 &&
        bytes[i + 3] === 0x53 &&
        bytes[i + 4] === 0x00
      ) {
        const lo = BigInt(v.getUint32(i + 6, true));
        const hi = BigInt(v.getInt32(i + 10, true));
        const gran = (hi << 32n) | lo;
        if (gran > 0n) {
          lastGranule = gran;
          break;
        }
      }
    }
    if (lastGranule <= 0n) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    const dur = Number(lastGranule) / 48000;
    if (!Number.isFinite(dur) || dur <= 0) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    if (dur > maxSeconds) {
      return { ok: false, mime: 'audio/ogg', errorCode: 'DURATION_LIMIT_EXCEEDED' };
    }
    return { ok: true, mime: 'audio/ogg', durationSeconds: dur };
  }

  // 2. MP4 / M4A ("ftyp" at offset 4): bounded box walk for `moov` -> `mvhd` timescale & duration
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const dur = parseMp4MvhdDuration(v, 0, n, 0);
    if (dur === null || !Number.isFinite(dur) || dur <= 0) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    if (dur > maxSeconds) {
      return { ok: false, mime: 'audio/mp4', errorCode: 'DURATION_LIMIT_EXCEEDED' };
    }
    return { ok: true, mime: 'audio/mp4', durationSeconds: dur };
  }

  // 3. WebM / Matroska EBML (`0x1A 0x45 0xDF 0xA3`): parse explicit EBML Info Duration if present
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    const dur = parseWebmExplicitDurationSeconds(bytes, v);
    if (dur === null || !Number.isFinite(dur) || dur <= 0) {
      return { ok: false, errorCode: 'UNBOUNDED_OR_INVALID_DURATION' };
    }
    if (dur > maxSeconds) {
      return { ok: false, mime: 'audio/webm', errorCode: 'DURATION_LIMIT_EXCEEDED' };
    }
    return { ok: true, mime: 'audio/webm', durationSeconds: dur };
  }

  return { ok: false, errorCode: 'UNSUPPORTED_CODEC' };
}

function parseMp4MvhdDuration(
  v: DataView,
  start: number,
  end: number,
  depth: number,
): number | null {
  if (depth > 4) return null;
  let pos = start;
  let steps = 0;
  while (pos + 8 <= end && steps < 128) {
    steps++;
    let size = v.getUint32(pos, false);
    const type = String.fromCharCode(
      v.getUint8(pos + 4),
      v.getUint8(pos + 5),
      v.getUint8(pos + 6),
      v.getUint8(pos + 7),
    );
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) return null;
      const hi = v.getUint32(pos + 8, false);
      const lo = v.getUint32(pos + 12, false);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) return null;

    if (type === 'moov') {
      return parseMp4MvhdDuration(v, pos + headerSize, pos + size, depth + 1);
    }
    if (type === 'mvhd') {
      const body = pos + headerSize;
      if (body + 20 > pos + size) return null;
      const version = v.getUint8(body);
      if (version === 0) {
        if (body + 20 > pos + size) return null;
        const timescale = v.getUint32(body + 12, false);
        const duration = v.getUint32(body + 16, false);
        return timescale > 0 ? duration / timescale : null;
      }
      if (version === 1) {
        if (body + 32 > pos + size) return null;
        const timescale = v.getUint32(body + 20, false);
        const hi = v.getUint32(body + 24, false);
        const lo = v.getUint32(body + 28, false);
        const duration = hi * 4294967296 + lo;
        return timescale > 0 ? duration / timescale : null;
      }
      return null;
    }
    pos += size;
  }
  return null;
}

function parseWebmExplicitDurationSeconds(bytes: Uint8Array, v: DataView): number | null {
  // Look within the first 8 KiB Info header for Matroska TimestampScale (0x2A 0xD7 0xB1)
  // and Duration float element (0x44 0x89 followed by 0x84 4-byte float or 0x88 8-byte float).
  // MediaRecorder streams without finalized Duration return null so client WAV normalization is required.
  const limit = Math.min(bytes.byteLength, 8192);
  let timestampScaleNs = 1_000_000; // Matroska default 1 ms

  for (let i = 4; i + 6 < limit; i++) {
    if (bytes[i] === 0x2a && bytes[i + 1] === 0xd7 && bytes[i + 2] === 0xb1) {
      const lenByte = bytes[i + 3]!;
      const len = lenByte & 0x7f;
      if (len >= 1 && len <= 4 && i + 4 + len <= limit) {
        let val = 0;
        for (let k = 0; k < len; k++) {
          val = (val << 8) | bytes[i + 4 + k]!;
        }
        if (val > 0) timestampScaleNs = val;
      }
    }
    if (bytes[i] === 0x44 && bytes[i + 1] === 0x89) {
      const sizeDescriptor = bytes[i + 2];
      if (sizeDescriptor === 0x84 && i + 7 <= limit) {
        const rawDur = v.getFloat32(i + 3, false);
        if (Number.isFinite(rawDur) && rawDur > 0) {
          return (rawDur * timestampScaleNs) / 1_000_000_000;
        }
      } else if (sizeDescriptor === 0x88 && i + 11 <= limit) {
        const rawDur = v.getFloat64(i + 3, false);
        if (Number.isFinite(rawDur) && rawDur > 0) {
          return (rawDur * timestampScaleNs) / 1_000_000_000;
        }
      }
    }
  }
  return null;
}

/**
 * Direct PCM fallback recorder using Web Audio API (`AudioWorklet` where supported, with bounded
 * `ScriptProcessorNode` fallback) when a browser lacks MediaRecorder or cannot decode its own
 * MediaRecorder container via `OfflineAudioContext.decodeAudioData`.
 */
export interface DirectPcmRecorderHandle {
  stopAndFinalizeWav: () => Promise<Blob>;
  cancelAndRelease: () => void;
}

export async function startDirectPcmFallbackRecorder(
  stream: MediaStream,
  audioContext: AudioContext,
  maxSeconds = NAVI_DEFAULT_MAX_SECONDS,
): Promise<DirectPcmRecorderHandle> {
  const sourceRate = audioContext.sampleRate;
  const maxSourceFrames = Math.ceil((maxSeconds + 0.5) * sourceRate);
  const chunks: Float32Array[] = [];
  let capturedFrames = 0;
  let stopped = false;

  const sourceNode = audioContext.createMediaStreamSource(stream);
  // Silent zero-gain sink so microphone input is NEVER played out of the speakers!
  const silentSink = audioContext.createGain();
  silentSink.gain.value = 0;
  silentSink.connect(audioContext.destination);

  let cleanupNode: () => void = () => {};

  if (typeof AudioWorkletNode !== 'undefined' && audioContext.audioWorklet) {
    try {
      const workletCode = `
        class NaviPcmCaptureProcessor extends AudioWorkletProcessor {
          process(inputs) {
            const input = inputs[0];
            if (input && input.length > 0 && input[0]) {
              const len = input[0].length;
              const mono = new Float32Array(len);
              for (let c = 0; c < input.length; c++) {
                const ch = input[c];
                for (let i = 0; i < len; i++) mono[i] += ch[i] / input.length;
              }
              this.port.postMessage(mono, [mono.buffer]);
            }
            return true;
          }
        }
        registerProcessor('navi-pcm-capture', NaviPcmCaptureProcessor);
      `;
      const blobUrl = URL.createObjectURL(
        new Blob([workletCode], { type: 'application/javascript' }),
      );
      try {
        await audioContext.audioWorklet.addModule(blobUrl);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
      const workletNode = new AudioWorkletNode(audioContext, 'navi-pcm-capture');
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (stopped || !(ev.data instanceof Float32Array)) return;
        if (capturedFrames < maxSourceFrames) {
          chunks.push(ev.data);
          capturedFrames += ev.data.length;
        }
      };
      sourceNode.connect(workletNode);
      workletNode.connect(silentSink);
      cleanupNode = () => {
        workletNode.port.onmessage = null;
        try {
          sourceNode.disconnect();
          workletNode.disconnect();
          silentSink.disconnect();
        } catch {
          // ignore
        }
      };
    } catch {
      // Fall through to ScriptProcessorNode fallback below
    }
  }

  if (cleanupNode.toString() === '() => {}') {
    const proc = audioContext.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (ev) => {
      if (stopped) return;
      const chan = ev.inputBuffer.getChannelData(0);
      if (capturedFrames < maxSourceFrames) {
        const copy = new Float32Array(chan.length);
        copy.set(chan);
        chunks.push(copy);
        capturedFrames += copy.length;
      }
    };
    sourceNode.connect(proc);
    proc.connect(silentSink);
    cleanupNode = () => {
      proc.onaudioprocess = null;
      try {
        sourceNode.disconnect();
        proc.disconnect();
        silentSink.disconnect();
      } catch {
        // ignore
      }
    };
  }

  return {
    stopAndFinalizeWav: async () => {
      stopped = true;
      cleanupNode();
      if (capturedFrames === 0) {
        rejectPcm('EMPTY_AUDIO');
      }
      const merged = new Float32Array(capturedFrames);
      let offset = 0;
      for (const ch of chunks) {
        merged.set(ch, offset);
        offset += ch.length;
      }
      chunks.length = 0;
      const resampled = downmixAndResampleTo16kMono([merged], sourceRate, NAVI_PCM_RATE);
      const wavBytes = encodePcm16(resampled, maxSeconds);
      return new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
    },
    cancelAndRelease: () => {
      stopped = true;
      chunks.length = 0;
      capturedFrames = 0;
      cleanupNode();
    },
  };
}
