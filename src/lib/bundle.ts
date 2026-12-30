import type {
  AudioFormat,
  AudioMetadata,
  ComputeBackend,
  LyricLine,
  ModelId,
  ModelQuantization,
  TrackRecord,
  TranscriptMode,
} from '../types';
import { normalizeAudioMimeType } from './audio';
import { SCRIBING_BUNDLE_EXTENSION } from './constants';
import { sanitizeFileName, triggerBlobDownload } from './exporters';
import { listLibrarySummaries, saveTrackToLibrary } from './storage';

const MAGIC_BYTES = new Uint8Array([0x53, 0x43, 0x52, 0x49, 0x42, 0x49, 0x4e, 0x47]); // "SCRIBING"
const FORMAT_VERSION = 1;
const HEADER_BYTE_LENGTH = 16; // 8-byte magic + 4-byte uint32 version + 4-byte uint32 manifestLength
const MAX_MANIFEST_BYTES = 256 * 1024 * 1024; // 256 MiB safety cap

const VALID_FORMATS = new Set<AudioFormat>(['FLAC', 'MP3', 'WAV', 'M4A']);
const VALID_MODELS = new Set<ModelId>(['nano', 'full']);
const VALID_QUANTIZATIONS = new Set<ModelQuantization>(['fp32', 'q4f16', 'q4']);
const VALID_MODES = new Set<TranscriptMode>(['clean', 'verbatim']);
const VALID_BACKENDS = new Set<ComputeBackend>(['webgpu', 'wasm']);

export type ImportConflictMode = 'skip' | 'replace' | 'keep-both';

interface ScribingManifestTrack {
  id: string;
  title: string;
  fileName: string;
  metadata: AudioMetadata;
  peaks: number[];
  lines: LyricLine[];
  rawText: string;
  modelId: ModelId;
  quantization?: ModelQuantization;
  backend?: ComputeBackend;
  language: string;
  transcriptMode: TranscriptMode;
  createdAt: number;
  updatedAt: number;
  transcriptionMs?: number;
  blobSize: number;
  blobType: string;
}

interface ScribingBundleManifest {
  app: 'scribing.ai';
  formatVersion: 1;
  scope: 'track' | 'library';
  exportedAt: number;
  tracks: ScribingManifestTrack[];
}

export interface ParsedScribingBundle {
  fileName: string;
  fileSize: number;
  manifest: ScribingBundleManifest;
  tracks: TrackRecord[];
  totalAudioBytes: number;
}

interface ImportBundleResult {
  imported: number;
  replaced: number;
  skipped: number;
  failed: number;
  firstSavedTrackId?: string;
  error?: string;
}

export function isScribingBundleFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(SCRIBING_BUNDLE_EXTENSION);
}

function buildBundleFileName(
  tracks: TrackRecord[],
  scope: 'track' | 'library',
  labelOverride?: string,
): string {
  if (scope === 'track' && tracks.length === 1) {
    return `${sanitizeFileName(tracks[0].title, 'track')}${SCRIBING_BUNDLE_EXTENSION}`;
  }
  const dateStamp = new Date().toISOString().slice(0, 10);
  const noun = tracks.length === 1 ? 'track' : 'tracks';
  const prefix = labelOverride ?? (scope === 'library' ? 'scribing-library' : 'scribing-export');
  return `${prefix}-${tracks.length}-${noun}-${dateStamp}${SCRIBING_BUNDLE_EXTENSION}`;
}

function createScribingBundle(
  tracks: TrackRecord[],
  scope: 'track' | 'library',
  labelOverride?: string,
): { blob: Blob; fileName: string } {
  if (tracks.length === 0) {
    throw new Error('There are no tracks to export.');
  }

  const manifestTracks: ScribingManifestTrack[] = [];
  const audioBlobs: Blob[] = [];

  for (const track of tracks) {
    if (!(track.blob instanceof Blob) || track.blob.size === 0) {
      throw new Error(`Audio data is missing for "${track.title}".`);
    }
    const blobType = track.blob.type || track.metadata.mimeType || 'application/octet-stream';
    manifestTracks.push({
      id: track.id,
      title: track.title,
      fileName: track.fileName,
      metadata: {
        ...track.metadata,
        fileSize: track.blob.size,
      },
      peaks: track.peaks,
      lines: track.lines,
      rawText: track.rawText,
      modelId: track.modelId,
      quantization: track.quantization,
      backend: track.backend,
      language: track.language,
      transcriptMode: track.transcriptMode,
      createdAt: track.createdAt,
      updatedAt: track.updatedAt,
      transcriptionMs: track.transcriptionMs,
      blobSize: track.blob.size,
      blobType,
    });
    audioBlobs.push(track.blob);
  }

  const manifest: ScribingBundleManifest = {
    app: 'scribing.ai',
    formatVersion: FORMAT_VERSION,
    scope,
    exportedAt: Date.now(),
    tracks: manifestTracks,
  };

  const encoder = new TextEncoder();
  const manifestBytes = encoder.encode(JSON.stringify(manifest));

  const headerBuffer = new ArrayBuffer(HEADER_BYTE_LENGTH);
  const headerBytes = new Uint8Array(headerBuffer);
  headerBytes.set(MAGIC_BYTES, 0);
  const view = new DataView(headerBuffer);
  view.setUint32(8, FORMAT_VERSION, true);
  view.setUint32(12, manifestBytes.byteLength, true);

  // Blob parts reference existing audio Blobs lazily without copying them into JS heap.
  const blob = new Blob([headerBuffer, manifestBytes, ...audioBlobs], {
    type: 'application/octet-stream',
  });
  return {
    blob,
    fileName: buildBundleFileName(tracks, scope, labelOverride),
  };
}

export function downloadScribingBundle(
  tracks: TrackRecord[],
  scope: 'track' | 'library',
  labelOverride?: string,
): string {
  const { blob, fileName } = createScribingBundle(tracks, scope, labelOverride);
  // Keep object URL alive longer so large FLAC/WAV downloads finish starting cleanly.
  triggerBlobDownload(blob, fileName, 30_000);
  return fileName;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isSafePositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateLyricLines(value: unknown, trackLabel: string): LyricLine[] {
  if (!Array.isArray(value)) {
    throw new Error(`Invalid lyrics data for "${trackLabel}".`);
  }
  const lines: LyricLine[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw = value[i];
    if (
      !isPlainObject(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.text !== 'string' ||
      !isFiniteNonNegative(raw.start) ||
      !isFiniteNonNegative(raw.end) ||
      !Array.isArray(raw.words)
    ) {
      throw new Error(`Invalid lyric line entry at index ${i} in "${trackLabel}".`);
    }
    const words = [];
    for (const w of raw.words) {
      if (
        isPlainObject(w) &&
        typeof w.text === 'string' &&
        isFiniteNonNegative(w.start) &&
        isFiniteNonNegative(w.end)
      ) {
        words.push({ text: w.text, start: w.start, end: w.end });
      }
    }
    lines.push({
      id: raw.id,
      index: typeof raw.index === 'number' && Number.isFinite(raw.index) ? raw.index : i,
      text: raw.text,
      start: raw.start,
      end: raw.end,
      words,
      isRtl: typeof raw.isRtl === 'boolean' ? raw.isRtl : undefined,
    });
  }
  return lines;
}

function validateManifestTrack(raw: unknown, index: number): ScribingManifestTrack {
  if (!isPlainObject(raw)) {
    throw new Error(`Track entry #${index + 1} in the backup is malformed.`);
  }
  const label = typeof raw.title === 'string' && raw.title.trim() ? raw.title : `Track #${index + 1}`;
  if (typeof raw.id !== 'string' || !raw.id.trim()) {
    throw new Error(`"${label}" is missing a valid track ID.`);
  }
  if (typeof raw.title !== 'string' || typeof raw.fileName !== 'string') {
    throw new Error(`"${label}" is missing title or filename metadata.`);
  }
  if (!isPlainObject(raw.metadata)) {
    throw new Error(`"${label}" is missing audio metadata.`);
  }
  const meta = raw.metadata;
  if (
    typeof meta.format !== 'string' ||
    !VALID_FORMATS.has(meta.format as AudioFormat) ||
    typeof meta.mimeType !== 'string' ||
    !isFiniteNonNegative(meta.fileSize) ||
    !isFiniteNonNegative(meta.duration)
  ) {
    throw new Error(`"${label}" has invalid audio metadata.`);
  }
  if (!Array.isArray(raw.peaks) || raw.peaks.some((p) => typeof p !== 'number' || !Number.isFinite(p))) {
    throw new Error(`"${label}" has invalid waveform data.`);
  }
  const lines = validateLyricLines(raw.lines, label);
  if (typeof raw.rawText !== 'string') {
    throw new Error(`"${label}" is missing raw transcript text.`);
  }
  if (typeof raw.modelId !== 'string' || !VALID_MODELS.has(raw.modelId as ModelId)) {
    throw new Error(`"${label}" specifies an unsupported model.`);
  }
  if (typeof raw.transcriptMode !== 'string' || !VALID_MODES.has(raw.transcriptMode as TranscriptMode)) {
    throw new Error(`"${label}" specifies an invalid transcript mode.`);
  }
  if (typeof raw.language !== 'string') {
    throw new Error(`"${label}" is missing language metadata.`);
  }
  if (!isFiniteNonNegative(raw.createdAt) || !isFiniteNonNegative(raw.updatedAt)) {
    throw new Error(`"${label}" has invalid timestamps.`);
  }
  if (!isSafePositiveInt(raw.blobSize)) {
    throw new Error(`"${label}" is missing valid embedded audio data.`);
  }
  if (typeof raw.blobType !== 'string') {
    throw new Error(`"${label}" is missing audio MIME type.`);
  }

  const backend =
    typeof raw.backend === 'string' && VALID_BACKENDS.has(raw.backend as ComputeBackend)
      ? (raw.backend as ComputeBackend)
      : undefined;
  const quantization =
    typeof raw.quantization === 'string' &&
    VALID_QUANTIZATIONS.has(raw.quantization as ModelQuantization)
      ? (raw.quantization as ModelQuantization)
      : undefined;

  return {
    id: raw.id,
    title: raw.title,
    fileName: raw.fileName,
    metadata: {
      format: meta.format as AudioFormat,
      mimeType: meta.mimeType,
      fileSize: raw.blobSize,
      duration: meta.duration,
      sampleRate: isFiniteNonNegative(meta.sampleRate) ? meta.sampleRate : undefined,
      channels: isFiniteNonNegative(meta.channels) ? meta.channels : undefined,
      bitrateKbps: isFiniteNonNegative(meta.bitrateKbps) ? meta.bitrateKbps : undefined,
      bitDepth: isFiniteNonNegative(meta.bitDepth) ? meta.bitDepth : undefined,
    },
    peaks: raw.peaks as number[],
    lines,
    rawText: raw.rawText,
    modelId: raw.modelId as ModelId,
    quantization,
    backend,
    language: raw.language,
    transcriptMode: raw.transcriptMode as TranscriptMode,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    transcriptionMs: isFiniteNonNegative(raw.transcriptionMs) ? raw.transcriptionMs : undefined,
    blobSize: raw.blobSize,
    blobType: raw.blobType,
  };
}

export async function parseScribingBundle(file: File): Promise<ParsedScribingBundle> {
  if (file.size < HEADER_BYTE_LENGTH) {
    throw new Error('This .scribing file is too small or corrupted.');
  }

  const headerBuffer = await file.slice(0, HEADER_BYTE_LENGTH).arrayBuffer();
  const headerBytes = new Uint8Array(headerBuffer);
  for (let i = 0; i < MAGIC_BYTES.length; i++) {
    if (headerBytes[i] !== MAGIC_BYTES[i]) {
      throw new Error('Not a valid scribing.ai backup file (.scribing).');
    }
  }

  const view = new DataView(headerBuffer);
  const version = view.getUint32(8, true);
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported .scribing backup version (v${version}). Please update the app.`);
  }

  const manifestLength = view.getUint32(12, true);
  if (
    manifestLength === 0 ||
    manifestLength > MAX_MANIFEST_BYTES ||
    HEADER_BYTE_LENGTH + manifestLength > file.size
  ) {
    throw new Error('The backup manifest header is invalid or truncated.');
  }

  const manifestEnd = HEADER_BYTE_LENGTH + manifestLength;
  const manifestBuffer = await file.slice(HEADER_BYTE_LENGTH, manifestEnd).arrayBuffer();
  let parsedRaw: unknown;
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(manifestBuffer);
    parsedRaw = JSON.parse(jsonText);
  } catch {
    throw new Error('Could not read the backup manifest JSON. The file may be corrupted.');
  }

  if (
    !isPlainObject(parsedRaw) ||
    parsedRaw.app !== 'scribing.ai' ||
    parsedRaw.formatVersion !== FORMAT_VERSION ||
    !Array.isArray(parsedRaw.tracks) ||
    parsedRaw.tracks.length === 0
  ) {
    throw new Error('This .scribing backup does not contain valid scribing.ai library data.');
  }

  const scope: 'track' | 'library' = parsedRaw.scope === 'track' ? 'track' : 'library';
  const exportedAt = isFiniteNonNegative(parsedRaw.exportedAt) ? parsedRaw.exportedAt : Date.now();

  const manifestTracks: ScribingManifestTrack[] = [];
  const tracks: TrackRecord[] = [];
  let offset = manifestEnd;
  let totalAudioBytes = 0;

  for (let i = 0; i < parsedRaw.tracks.length; i++) {
    const entry = validateManifestTrack(parsedRaw.tracks[i], i);
    const sliceEnd = offset + entry.blobSize;
    if (sliceEnd > file.size) {
      throw new Error(
        `Backup file is truncated while reading audio for "${entry.title}". Please re-export and try again.`,
      );
    }

    const mimeType = normalizeAudioMimeType(
      entry.metadata.format,
      entry.blobType || entry.metadata.mimeType,
    );
    const blob = file.slice(offset, sliceEnd, mimeType);
    offset = sliceEnd;
    totalAudioBytes += entry.blobSize;

    manifestTracks.push(entry);
    tracks.push({
      id: entry.id,
      title: entry.title,
      fileName: entry.fileName,
      blob,
      metadata: {
        ...entry.metadata,
        mimeType,
      },
      peaks: entry.peaks,
      lines: entry.lines,
      rawText: entry.rawText,
      modelId: entry.modelId,
      quantization: entry.quantization,
      backend: entry.backend,
      language: entry.language,
      transcriptMode: entry.transcriptMode,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      transcriptionMs: entry.transcriptionMs,
    });
  }

  if (offset !== file.size) {
    throw new Error('Backup file size does not match its manifest. The file may be corrupted.');
  }

  return {
    fileName: file.name,
    fileSize: file.size,
    manifest: {
      app: 'scribing.ai',
      formatVersion: FORMAT_VERSION,
      scope,
      exportedAt,
      tracks: manifestTracks,
    },
    tracks,
    totalAudioBytes,
  };
}

function createCopyTrackId(counter: number): string {
  return `trk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${counter}`;
}

export async function importScribingBundle(
  bundle: ParsedScribingBundle,
  conflictMode: ImportConflictMode,
  onProgress?: (current: number, total: number, title: string) => void,
): Promise<ImportBundleResult> {
  const existingSummaries = await listLibrarySummaries();
  const existingIds = new Set(existingSummaries.map((s) => s.id));
  const seenIds = new Set<string>();

  let imported = 0;
  let replaced = 0;
  let skipped = 0;
  let failed = 0;
  let firstSavedTrackId: string | undefined;
  let firstError: string | undefined;

  const total = bundle.tracks.length;

  for (let i = 0; i < total; i++) {
    const src = bundle.tracks[i];
    onProgress?.(i + 1, total, src.title);

    const matchesExisting = existingIds.has(src.id);
    const duplicateInBundle = seenIds.has(src.id);
    seenIds.add(src.id);

    if (matchesExisting && conflictMode === 'skip') {
      skipped += 1;
      continue;
    }

    let record: TrackRecord;
    let isReplacement = false;

    try {
      // Materialize each sliced File range into a standalone Blob so iOS WebKit
      // IndexedDB does not retain lazy backing-file slice pointers.
      const mimeType = normalizeAudioMimeType(
        src.metadata.format,
        src.blob.type || src.metadata.mimeType,
      );
      const standaloneBlob = new Blob([await src.blob.arrayBuffer()], { type: mimeType });
      const normalizedSrc: TrackRecord = {
        ...src,
        blob: standaloneBlob,
        metadata: { ...src.metadata, mimeType },
      };

      if (duplicateInBundle || (matchesExisting && conflictMode === 'keep-both')) {
        record = {
          ...normalizedSrc,
          id: createCopyTrackId(i),
          updatedAt: Date.now(),
        };
      } else if (matchesExisting && conflictMode === 'replace') {
        record = normalizedSrc;
        isReplacement = true;
      } else {
        record = normalizedSrc;
      }
    } catch (err) {
      failed += 1;
      if (!firstError) {
        firstError =
          err instanceof Error
            ? err.message
            : `Could not read audio data for "${src.title}".`;
      }
      continue;
    }

    const res = await saveTrackToLibrary(record);
    if (res.saved) {
      if (isReplacement) {
        replaced += 1;
      } else {
        imported += 1;
      }
      existingIds.add(record.id);
      if (!firstSavedTrackId) {
        firstSavedTrackId = record.id;
      }
    } else {
      failed += 1;
      if (!firstError && res.error) {
        firstError = res.error;
      }
    }
  }

  return {
    imported,
    replaced,
    skipped,
    failed,
    firstSavedTrackId,
    error: firstError,
  };
}
