import {
  decodeAlacBuffer,
  decodedAlacToChannelData,
  encodeDecodedAlacToWavBlob,
  inspectMp4AlacHeader,
} from './alac';
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_MIME_TYPES,
  EXTENSION_TO_FORMAT,
  TARGET_SAMPLE_RATE,
  WAVEFORM_BAR_COUNT,
} from './constants';
import type { AudioFormat, AudioMetadata } from '../types';

const CANONICAL_MIME_BY_FORMAT: Record<AudioFormat, string> = {
  FLAC: 'audio/flac',
  MP3: 'audio/mpeg',
  WAV: 'audio/wav',
  M4A: 'audio/mp4',
};

export function normalizeAudioMimeType(format: AudioFormat, mimeType?: string): string {
  const normalized = mimeType?.split(';', 1)[0].trim().toLowerCase() ?? '';
  if (normalized === 'audio/aac') return 'audio/aac';
  return CANONICAL_MIME_BY_FORMAT[format];
}

export function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() ?? '' : '';
}

export function detectAudioFormat(file: File): AudioFormat | null {
  const ext = getFileExtension(file.name);
  if (ext in EXTENSION_TO_FORMAT) {
    return EXTENSION_TO_FORMAT[ext];
  }
  const mime = file.type.toLowerCase();
  if (mime.includes('flac')) return 'FLAC';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('wav')) return 'WAV';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'M4A';
  return null;
}

export function validateAudioFile(file: File): { valid: boolean; format?: AudioFormat; error?: string } {
  const format = detectAudioFormat(file);
  if (!format) {
    const ext = getFileExtension(file.name);
    const mimeOk = ACCEPTED_MIME_TYPES.includes(file.type.toLowerCase());
    if (!mimeOk) {
      return {
        valid: false,
        error: `Unsupported file format${ext ? ` (.${ext})` : ''}. Please upload ${ACCEPTED_EXTENSIONS.map((e) => e.toUpperCase()).join(', ')}.`,
      };
    }
  }
  if (file.size === 0) {
    return { valid: false, error: 'The selected audio file is empty.' };
  }
  return { valid: true, format: format ?? 'MP3' };
}

interface ParsedContainerInfo {
  sampleRate?: number;
  channels?: number;
  bitDepth?: number;
  duration?: number;
}

function parseFlacHeader(buffer: ArrayBuffer): ParsedContainerInfo {
  const view = new DataView(buffer);
  if (view.byteLength < 42) return {};
  // "fLaC" magic bytes
  if (view.getUint32(0, false) !== 0x664c6143) return {};
  const blockType = view.getUint8(4) & 0x7f;
  if (blockType !== 0) return {}; // STREAMINFO must be first
  // STREAMINFO starts at byte 8 (4-byte header)
  const offset = 8;
  // Bytes 10..17 of STREAMINFO: 20 bits sampleRate, 3 bits channels-1, 5 bits bps-1, 36 bits totalSamples
  const b0 = view.getUint8(offset + 10);
  const b1 = view.getUint8(offset + 11);
  const b2 = view.getUint8(offset + 12);
  const b3 = view.getUint8(offset + 13);
  const b4 = view.getUint8(offset + 14);
  const b5 = view.getUint8(offset + 15);
  const b6 = view.getUint8(offset + 16);
  const b7 = view.getUint8(offset + 17);

  const sampleRate = (b0 << 12) | (b1 << 4) | (b2 >> 4);
  const channels = ((b2 >> 1) & 0x07) + 1;
  const bitDepth = (((b2 & 0x01) << 4) | (b3 >> 4)) + 1;
  const totalSamplesHigh = b3 & 0x0f;
  const totalSamplesLow = ((b4 * 0x1000000) + (b5 << 16) + (b6 << 8) + b7) >>> 0;
  const totalSamples = totalSamplesHigh * 0x100000000 + totalSamplesLow;
  const duration = sampleRate > 0 && totalSamples > 0 ? totalSamples / sampleRate : undefined;

  return { sampleRate, channels, bitDepth, duration };
}

function parseWavHeader(buffer: ArrayBuffer): ParsedContainerInfo {
  const view = new DataView(buffer);
  if (view.byteLength < 44) return {};
  // "RIFF" and "WAVE"
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return {};
  }
  let pos = 12;
  let sampleRate: number | undefined;
  let channels: number | undefined;
  let bitDepth: number | undefined;
  let byteRate = 0;
  let dataSize = 0;

  while (pos + 8 <= view.byteLength) {
    const chunkId = view.getUint32(pos, false);
    const chunkSize = view.getUint32(pos + 4, true);
    pos += 8;
    if (chunkId === 0x666d7420 && pos + 16 <= view.byteLength) {
      channels = view.getUint16(pos + 2, true);
      sampleRate = view.getUint32(pos + 4, true);
      byteRate = view.getUint32(pos + 8, true);
      bitDepth = view.getUint16(pos + 14, true);
    } else if (chunkId === 0x64617461) {
      dataSize = chunkSize;
      break;
    }
    pos += chunkSize + (chunkSize % 2);
  }

  const duration = byteRate > 0 && dataSize > 0 ? dataSize / byteRate : undefined;
  return { sampleRate, channels, bitDepth, duration };
}

function probeDurationWithElement(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';

    const cleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoad);
      audio.removeEventListener('error', onError);
      audio.src = '';
      URL.revokeObjectURL(url);
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(0);
    }, 5000);

    const onLoad = () => {
      window.clearTimeout(timer);
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      cleanup();
      resolve(duration);
    };

    const onError = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(0);
    };

    audio.addEventListener('loadedmetadata', onLoad, { once: true });
    audio.addEventListener('error', onError, { once: true });
    audio.src = url;
  });
}

export function canBrowserPlayAlac(): boolean {
  if (typeof Audio === 'undefined') return false;
  return new Audio().canPlayType('audio/mp4; codecs="alac"') !== '';
}

export async function inspectAudioMetadata(file: File, format: AudioFormat): Promise<AudioMetadata> {
  let parsed: ParsedContainerInfo = {};

  if (format === 'FLAC' || format === 'WAV') {
    try {
      const head = await file.slice(0, 65536).arrayBuffer();
      parsed = format === 'FLAC' ? parseFlacHeader(head) : parseWavHeader(head);
    } catch {
      parsed = {};
    }
  } else if (format === 'M4A') {
    try {
      const alac = await inspectMp4AlacHeader(file);
      if (alac) {
        parsed = {
          sampleRate: alac.config.sampleRate,
          channels: alac.config.numChannels,
          bitDepth: alac.config.bitDepth,
          duration: alac.duration,
        };
      }
    } catch {
      parsed = {};
    }
  }

  let duration = parsed.duration ?? 0;
  if (!duration || !Number.isFinite(duration)) {
    duration = await probeDurationWithElement(file);
  }

  const bitrateKbps = duration > 0 ? Math.round((file.size * 8) / duration / 1000) : undefined;

  return {
    format,
    mimeType: normalizeAudioMimeType(format, file.type),
    fileSize: file.size,
    duration,
    sampleRate: parsed.sampleRate,
    channels: parsed.channels,
    bitDepth: parsed.bitDepth,
    bitrateKbps,
  };
}

export function computeWaveformPeaks(buffer: AudioBuffer, barCount = WAVEFORM_BAR_COUNT): number[] {
  const channels = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  if (totalSamples === 0) return Array.from({ length: barCount }, () => 0.12);

  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    channelData.push(buffer.getChannelData(c));
  }

  const samplesPerBar = totalSamples / barCount;
  const rawPeaks = new Float32Array(barCount);
  let globalMax = 0;

  for (let i = 0; i < barCount; i++) {
    const start = Math.floor(i * samplesPerBar);
    const end = Math.min(totalSamples, Math.floor((i + 1) * samplesPerBar));
    const span = Math.max(1, end - start);
    const stride = Math.max(1, Math.floor(span / 256));

    let peak = 0;
    let sumSq = 0;
    let count = 0;

    for (let s = start; s < end; s += stride) {
      let mixed = 0;
      for (let c = 0; c < channels; c++) {
        mixed += channelData[c][s];
      }
      mixed /= channels;
      const abs = Math.abs(mixed);
      if (abs > peak) peak = abs;
      sumSq += mixed * mixed;
      count += 1;
    }

    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const blended = peak * 0.35 + rms * 1.15;
    rawPeaks[i] = blended;
    if (blended > globalMax) globalMax = blended;
  }

  // Normalize against the 95th percentile so isolated transients don't flatten the whole waveform.
  const sorted = Array.from(rawPeaks).sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? globalMax;
  const norm = p95 > 1e-6 ? p95 : globalMax > 1e-6 ? globalMax : 1;
  return Array.from(rawPeaks, (v) => {
    const ratio = Math.min(1, v / norm);
    const scaled = Math.pow(ratio, 0.72);
    return Math.max(0.08, Math.min(1, Number(scaled.toFixed(3))));
  });
}

function mixToMono(buffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = buffer;
  if (numberOfChannels === 1) {
    return buffer.getChannelData(0).slice();
  }
  const mono = new Float32Array(length);
  for (let c = 0; c < numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i];
    }
  }
  const scale = 1 / numberOfChannels;
  for (let i = 0; i < length; i++) {
    mono[i] *= scale;
  }
  return mono;
}

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const low = Math.floor(srcPos);
    const high = Math.min(input.length - 1, low + 1);
    const frac = srcPos - low;
    out[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return out;
}

export interface DecodedAnalysisResult {
  mono16k: Float32Array;
  peaks: number[];
  duration: number;
  sampleRate: number;
  channels: number;
  /** Lossless PCM WAV blob populated only when the browser cannot natively decode the source (e.g. ALAC). */
  playableBlob?: Blob;
}

async function resampleBufferTo16k(
  decoded: AudioBuffer,
  audioCtxFallbackChannels?: Float32Array[],
): Promise<Float32Array> {
  const sampleRate = decoded.sampleRate;
  if (sampleRate === TARGET_SAMPLE_RATE) {
    return mixToMono(decoded);
  }
  try {
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, targetFrames, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const resampled = await offline.startRendering();
    return resampled.getChannelData(0).slice();
  } catch {
    if (audioCtxFallbackChannels) {
      const length = audioCtxFallbackChannels[0]?.length ?? 0;
      const mono = new Float32Array(length);
      const count = audioCtxFallbackChannels.length;
      for (let c = 0; c < count; c++) {
        const ch = audioCtxFallbackChannels[c];
        for (let i = 0; i < length; i++) mono[i] += ch[i];
      }
      const scale = count > 0 ? 1 / count : 1;
      for (let i = 0; i < length; i++) mono[i] *= scale;
      return resampleLinear(mono, sampleRate, TARGET_SAMPLE_RATE);
    }
    return resampleLinear(mixToMono(decoded), sampleRate, TARGET_SAMPLE_RATE);
  }
}

async function decodeAlacForAnalysis(
  arrayBuffer: ArrayBuffer,
  audioCtx: AudioContext,
): Promise<DecodedAnalysisResult | null> {
  const decodedAlac = decodeAlacBuffer(arrayBuffer);
  if (!decodedAlac) return null;

  const channelData = decodedAlacToChannelData(decodedAlac);
  const buffer = audioCtx.createBuffer(
    decodedAlac.channels,
    decodedAlac.frameCount,
    decodedAlac.sampleRate,
  );
  for (let c = 0; c < decodedAlac.channels; c++) {
    buffer.getChannelData(c).set(channelData[c]);
  }

  const peaks = computeWaveformPeaks(buffer, WAVEFORM_BAR_COUNT);
  const mono16k = await resampleBufferTo16k(buffer, channelData);
  const playableBlob = canBrowserPlayAlac() ? undefined : encodeDecodedAlacToWavBlob(decodedAlac);

  return {
    mono16k,
    peaks,
    duration: decodedAlac.duration,
    sampleRate: decodedAlac.sampleRate,
    channels: decodedAlac.channels,
    playableBlob,
  };
}

/**
 * Decodes an ALAC `.m4a` Blob into a lossless PCM WAV Blob for `<audio>` playback
 * in browsers without native ALAC decoding. Returns the original Blob untouched
 * if the browser supports ALAC natively or the file is not ALAC.
 */
export async function resolvePlayableAudioBlob(file: Blob): Promise<Blob> {
  if (canBrowserPlayAlac()) return file;
  const alacHeader = await inspectMp4AlacHeader(file);
  if (!alacHeader) return file;
  const decoded = decodeAlacBuffer(await file.arrayBuffer());
  if (!decoded) return file;
  return encodeDecodedAlacToWavBlob(decoded);
}

/**
 * Decodes a read-only analysis copy of the original file for waveform peaks
 * and 16 kHz mono transcription input. The original File/Blob is never altered
 * or re-encoded — playback streams directly from the raw source blob whenever
 * supported by the browser (or from an ephemeral lossless PCM copy for ALAC).
 */
export async function decodeAudioForAnalysis(file: Blob): Promise<DecodedAnalysisResult> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Your browser does not support Web Audio decoding.');
  }

  const isUnsupportedAlac = !canBrowserPlayAlac() && Boolean(await inspectMp4AlacHeader(file));
  const arrayBuffer = await file.arrayBuffer();
  const audioCtx = new AudioCtx();
  try {
    if (isUnsupportedAlac) {
      const alacResult = await decodeAlacForAnalysis(arrayBuffer, audioCtx);
      if (alacResult) return alacResult;
    }

    let decoded: AudioBuffer;
    try {
      // Slice a copy so a failed native decode cannot leave the buffer detached for ALAC fallback.
      decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    } catch (nativeErr) {
      const alacResult = await decodeAlacForAnalysis(arrayBuffer, audioCtx);
      if (alacResult) return alacResult;
      throw nativeErr;
    }

    const peaks = computeWaveformPeaks(decoded, WAVEFORM_BAR_COUNT);
    const mono16k = await resampleBufferTo16k(decoded);

    return {
      mono16k,
      peaks,
      duration: decoded.duration,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
    };
  } finally {
    await audioCtx.close().catch(() => undefined);
  }
}
