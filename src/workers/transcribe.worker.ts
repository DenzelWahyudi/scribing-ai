/// <reference lib="webworker" />

import { env, pipeline } from '@huggingface/transformers';
import { MODEL_OPTIONS, TARGET_SAMPLE_RATE } from '../lib/constants';
import { createChunkWords, groupWordsIntoLyricLines } from '../lib/lyrics';
import type {
  ComputeBackend,
  ModelId,
  ModelQuantization,
  TranscriptMode,
  WordTimestamp,
  WorkerInMessage,
  WorkerOutMessage,
} from '../types';

env.allowLocalModels = false;
env.useBrowserCache = true;

interface ProgressEventData {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

interface CohereAsrFeatureExtractorLike {
  config: {
    sampling_rate: number;
    hop_length: number;
  };
  split_audio(audio: Float32Array): Float32Array[];
}

interface CohereProcessorLike {
  feature_extractor: CohereAsrFeatureExtractorLike;
  (audio: Float32Array, options?: { language?: string | null; transcript_mode?: TranscriptMode | null }): Promise<{
    input_features: { dims: number[]; dispose?: () => Promise<void> | void };
    decoder_input_ids: { dispose?: () => Promise<void> | void };
  }>;
  decode(ids: number[], options?: { skip_special_tokens?: boolean }): string;
  align_word_timestamps(
    text: string,
    alignment_logits: unknown,
    language?: string | null,
  ): {
    chunks: { text: string; timestamp: [number, number] }[];
    alignment_error: string | null;
  };
}

interface CohereModelLike {
  generate(options: Record<string, unknown>): Promise<{
    sequences: { tolist(): number[][] };
    past_key_values?: { dispose(): Promise<void> };
    alignment_logits?: unknown;
  }>;
}

interface AsrPipelineLike {
  processor: CohereProcessorLike;
  model: CohereModelLike;
  dispose(): Promise<void>;
}

interface LoadedSession {
  key: string;
  modelId: ModelId;
  backend: ComputeBackend;
  quantization: ModelQuantization;
  pipe: AsrPipelineLike;
}

let cachedSession: LoadedSession | null = null;
let cancelledJobId: string | null = null;

const post = (message: WorkerOutMessage) => {
  self.postMessage(message);
};

async function probeWebGpu(): Promise<{
  webgpuSupported: boolean;
  shaderF16Supported: boolean;
  adapterDescription?: string;
}> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: {
        requestAdapter(): Promise<{
          features?: { has(name: string): boolean };
          info?: { vendor?: string; architecture?: string; description?: string };
        } | null>;
      };
    };
    if (!nav.gpu) {
      return { webgpuSupported: false, shaderF16Supported: false };
    }
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return { webgpuSupported: false, shaderF16Supported: false };
    }
    const shaderF16Supported = Boolean(adapter.features?.has('shader-f16'));
    const info = adapter.info;
    const adapterDescription = info
      ? [info.vendor, info.architecture, info.description].filter(Boolean).join(' ')
      : undefined;
    return {
      webgpuSupported: true,
      shaderF16Supported,
      adapterDescription: adapterDescription || undefined,
    };
  } catch {
    return { webgpuSupported: false, shaderF16Supported: false };
  }
}

async function disposeCachedSession() {
  if (!cachedSession) return;
  const toDispose = cachedSession;
  cachedSession = null;
  try {
    await toDispose.pipe.dispose();
  } catch {
    // Ignore disposal errors during fallback/cleanup.
  }
}

interface BackendCandidate {
  backend: ComputeBackend;
  quantization: ModelQuantization;
}

function buildCandidates(
  webgpuSupported: boolean,
  shaderF16Supported: boolean,
  preferredBackend?: ComputeBackend,
  boost?: boolean,
): BackendCandidate[] {
  const candidates: BackendCandidate[] = [];
  if (webgpuSupported && preferredBackend !== 'wasm') {
    if (boost) {
      candidates.push({ backend: 'webgpu', quantization: 'fp32' });
    }
    if (shaderF16Supported) {
      candidates.push({ backend: 'webgpu', quantization: 'q4f16' });
    }
    candidates.push({ backend: 'webgpu', quantization: 'q4' });
  }
  candidates.push({ backend: 'wasm', quantization: 'q4' });
  return candidates;
}

async function loadPipeline(
  jobId: string,
  modelId: ModelId,
  candidate: BackendCandidate,
  fallbackNotice?: string,
): Promise<LoadedSession> {
  const key = `${modelId}:${candidate.backend}:${candidate.quantization}`;
  if (cachedSession && cachedSession.key === key) {
    return cachedSession;
  }

  await disposeCachedSession();

  const repoId = MODEL_OPTIONS[modelId].repoId;
  post({
    type: 'status',
    jobId,
    phase: 'loading-model',
    message: `Loading ${MODEL_OPTIONS[modelId].label} (${candidate.backend.toUpperCase()} · ${candidate.quantization})…`,
    backend: candidate.backend,
    quantization: candidate.quantization,
    fallbackNotice,
  });

  const pipe = (await pipeline('automatic-speech-recognition', repoId, {
    device: candidate.backend,
    dtype: candidate.quantization,
    progress_callback: (data: ProgressEventData) => {
      const file = data.file;
      const status = data.status;
      if (!file || !status) return;
      if (status === 'initiate' || status === 'download' || status === 'progress' || status === 'done') {
        post({
          type: 'download-progress',
          jobId,
          file,
          status,
          progress: typeof data.progress === 'number' ? data.progress : status === 'done' ? 100 : 0,
          loaded: typeof data.loaded === 'number' ? data.loaded : 0,
          total: typeof data.total === 'number' ? data.total : 0,
        });
      }
    },
  })) as unknown as AsrPipelineLike;

  cachedSession = {
    key,
    modelId,
    backend: candidate.backend,
    quantization: candidate.quantization,
    pipe,
  };
  return cachedSession;
}

async function runTranscription(msg: Extract<WorkerInMessage, { type: 'transcribe' }>) {
  const { jobId, audioBuffer, modelId, boost, language, transcriptMode, preferredBackend } = msg;
  const startedAt = performance.now();
  const audio = new Float32Array(audioBuffer);
  const langParam = language === 'auto' ? null : language;

  const probe = await probeWebGpu();
  const candidates = buildCandidates(
    probe.webgpuSupported,
    probe.shaderF16Supported,
    preferredBackend,
    boost,
  );

  let lastError: unknown = null;
  let fallbackNotice: string | undefined;

  for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
    if (cancelledJobId === jobId) {
      post({ type: 'cancelled', jobId });
      return;
    }

    const candidate = candidates[cIdx];
    let session: LoadedSession;

    try {
      session = await loadPipeline(jobId, modelId, candidate, fallbackNotice);
    } catch (err) {
      lastError = err;
      const reason = err instanceof Error ? err.message : String(err);
      if (cIdx + 1 < candidates.length) {
        const next = candidates[cIdx + 1];
        fallbackNotice = `${candidate.backend.toUpperCase()} (${candidate.quantization}) unavailable — retrying with ${next.backend.toUpperCase()} (${next.quantization}). (${reason.slice(0, 120)})`;
        continue;
      }
      break;
    }

    if (cancelledJobId === jobId) {
      post({ type: 'cancelled', jobId });
      return;
    }

    try {
      const { processor, model } = session.pipe;
      const { sampling_rate = TARGET_SAMPLE_RATE, hop_length = 160 } = processor.feature_extractor.config;
      const audioChunks = processor.feature_extractor.split_audio(audio).filter((chunk) => chunk.length >= hop_length);
      const totalChunks = Math.max(1, audioChunks.length);

      post({
        type: 'status',
        jobId,
        phase: 'transcribing',
        message: `Transcribing ${totalChunks} audio ${totalChunks === 1 ? 'segment' : 'segments'} locally…`,
        backend: candidate.backend,
        quantization: candidate.quantization,
        fallbackNotice,
      });

      const allWords: WordTimestamp[] = [];
      const allTexts: string[] = [];
      let sampleCursor = 0;

      for (let i = 0; i < audioChunks.length; i++) {
        if (cancelledJobId === jobId) {
          post({ type: 'cancelled', jobId });
          return;
        }

        const chunk = audioChunks[i];
        const chunkStartSec = sampleCursor / sampling_rate;
        sampleCursor += chunk.length;
        const chunkEndSec = sampleCursor / sampling_rate;

        const inputs = await processor(chunk, {
          language: langParam,
          transcript_mode: transcriptMode,
        });

        const { sequences, past_key_values, alignment_logits } = await model.generate({
          ...inputs,
          max_new_tokens: 448,
          return_dict_in_generate: true,
          return_alignment_logits: true,
        });

        if (past_key_values?.dispose) {
          await past_key_values.dispose();
        }
        if (inputs.input_features?.dispose) {
          await inputs.input_features.dispose();
        }
        if (inputs.decoder_input_ids?.dispose) {
          await inputs.decoder_input_ids.dispose();
        }

        const tokenIds = sequences.tolist()[0] ?? [];
        const chunkText = processor.decode(tokenIds, { skip_special_tokens: true }).trim();

        if (chunkText) {
          allTexts.push(chunkText);
          let alignedChunks: { text: string; timestamp: [number, number] }[] | undefined;
          if (alignment_logits) {
            try {
              const aligned = processor.align_word_timestamps(chunkText, alignment_logits, langParam);
              alignedChunks = aligned.chunks;
            } catch {
              alignedChunks = undefined;
            }
          }
          const chunkWords = createChunkWords(chunkText, alignedChunks, chunkStartSec, chunkEndSec, langParam);
          allWords.push(...chunkWords);
        }

        const lines = groupWordsIntoLyricLines(allWords, langParam, jobId);
        const joinedText = allTexts.join(langParam === 'ja' || langParam === 'zh' ? '' : ' ');

        post({
          type: 'chunk-progress',
          jobId,
          chunkIndex: i + 1,
          chunkCount: totalChunks,
          lines,
          rawText: joinedText,
        });
      }

      const finalLines = groupWordsIntoLyricLines(allWords, langParam, jobId);
      const finalText = allTexts.join(langParam === 'ja' || langParam === 'zh' ? '' : ' ');

      post({
        type: 'complete',
        jobId,
        lines: finalLines,
        rawText: finalText,
        backend: candidate.backend,
        quantization: candidate.quantization,
        transcriptionMs: Math.round(performance.now() - startedAt),
      });
      return;
    } catch (err) {
      lastError = err;
      const reason = err instanceof Error ? err.message : String(err);
      await disposeCachedSession();
      if (cIdx + 1 < candidates.length) {
        const next = candidates[cIdx + 1];
        fallbackNotice = `${candidate.backend.toUpperCase()} inference failed — retrying with ${next.backend.toUpperCase()} (${next.quantization}). (${reason.slice(0, 120)})`;
        continue;
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'Transcription failed on this device.';
  post({ type: 'error', jobId, error: message });
}

self.addEventListener('message', async (event: MessageEvent<WorkerInMessage>) => {
  const data = event.data;
  if (data.type === 'probe') {
    const result = await probeWebGpu();
    post({ type: 'probe-result', ...result });
    return;
  }
  if (data.type === 'cancel') {
    cancelledJobId = data.jobId;
    return;
  }
  if (data.type === 'transcribe') {
    cancelledJobId = null;
    await runTranscription(data);
  }
});
