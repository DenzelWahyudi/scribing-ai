export type ModelId = 'nano' | 'full';

export type TranscriptMode = 'clean' | 'verbatim';

export type HighlightMode = 'line' | 'word';

export type AudioFormat = 'FLAC' | 'MP3' | 'WAV' | 'M4A';

export type ComputeBackend = 'webgpu' | 'wasm';

export type AppView = 'studio' | 'library';

export interface ModelOption {
  id: ModelId;
  repoId: string;
  label: string;
  shortLabel: string;
  params: string;
  description: string;
  estimatedSizeQ4F16MB: number;
  estimatedSizeQ4MB: number;
  recommendedMemoryNote?: string;
}

export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
  rtl?: boolean;
}

export interface WordTimestamp {
  text: string;
  start: number;
  end: number;
}

export interface LyricLine {
  id: string;
  index: number;
  text: string;
  start: number;
  end: number;
  words: WordTimestamp[];
  isRtl?: boolean;
}

export interface AudioMetadata {
  format: AudioFormat;
  mimeType: string;
  fileSize: number;
  duration: number;
  sampleRate?: number;
  channels?: number;
  bitrateKbps?: number;
  bitDepth?: number;
}

export interface TrackRecord {
  id: string;
  title: string;
  fileName: string;
  blob: Blob;
  metadata: AudioMetadata;
  peaks: number[];
  lines: LyricLine[];
  rawText: string;
  modelId: ModelId;
  quantization?: 'q4f16' | 'q4';
  backend?: ComputeBackend;
  language: string;
  detectedLanguage?: string;
  transcriptMode: TranscriptMode;
  createdAt: number;
  updatedAt: number;
  transcriptionMs?: number;
}

export interface TrackSummary {
  id: string;
  title: string;
  fileName: string;
  metadata: AudioMetadata;
  lineCount: number;
  wordCount: number;
  modelId: ModelId;
  backend?: ComputeBackend;
  language: string;
  transcriptMode: TranscriptMode;
  createdAt: number;
  updatedAt: number;
  transcriptionMs?: number;
}

export interface FileProgressItem {
  file: string;
  status: 'initiate' | 'download' | 'progress' | 'done';
  progress: number;
  loaded: number;
  total: number;
}

export type TranscriptionPhase =
  | 'idle'
  | 'decoding'
  | 'loading-model'
  | 'transcribing'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface TranscriptionState {
  phase: TranscriptionPhase;
  message: string;
  backend?: ComputeBackend;
  quantization?: 'q4f16' | 'q4';
  modelId?: ModelId;
  files: Record<string, FileProgressItem>;
  overallDownloadProgress: number;
  totalLoadedBytes: number;
  totalDownloadBytes: number;
  chunkIndex: number;
  chunkCount: number;
  elapsedMs: number;
  error?: string;
  fallbackNotice?: string;
}

export type WorkerInMessage =
  | {
      type: 'transcribe';
      jobId: string;
      audioBuffer: ArrayBuffer; // Float32Array 16kHz mono PCM
      duration: number;
      modelId: ModelId;
      language: string; // 'auto' or ISO code
      transcriptMode: TranscriptMode;
      preferredBackend?: ComputeBackend;
    }
  | {
      type: 'cancel';
      jobId: string;
    }
  | {
      type: 'probe';
    };

export type WorkerOutMessage =
  | {
      type: 'probe-result';
      webgpuSupported: boolean;
      shaderF16Supported: boolean;
      adapterDescription?: string;
    }
  | {
      type: 'status';
      jobId: string;
      phase: 'loading-model' | 'transcribing';
      message: string;
      backend: ComputeBackend;
      quantization: 'q4f16' | 'q4';
      fallbackNotice?: string;
    }
  | {
      type: 'download-progress';
      jobId: string;
      file: string;
      status: 'initiate' | 'download' | 'progress' | 'done';
      progress: number;
      loaded: number;
      total: number;
    }
  | {
      type: 'chunk-progress';
      jobId: string;
      chunkIndex: number;
      chunkCount: number;
      lines: LyricLine[];
      rawText: string;
    }
  | {
      type: 'complete';
      jobId: string;
      lines: LyricLine[];
      rawText: string;
      backend: ComputeBackend;
      quantization: 'q4f16' | 'q4';
      transcriptionMs: number;
    }
  | {
      type: 'cancelled';
      jobId: string;
    }
  | {
      type: 'error';
      jobId: string;
      error: string;
    };
