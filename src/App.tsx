import { useCallback, useEffect, useRef, useState } from 'react';
import { LibraryView } from './components/LibraryView';
import { StudioView } from './components/StudioView';
import { TopNav } from './components/TopNav';
import { UploadHero, type StagedUpload } from './components/UploadHero';
import {
  decodeAudioForAnalysis,
  inspectAudioMetadata,
  validateAudioFile,
} from './lib/audio';
import { stripFileExtension } from './lib/format';
import { findActiveLineIndex } from './lib/lyrics';
import {
  clearLibrary,
  deleteTrackFromLibrary,
  getStorageEstimate,
  getTrackFromLibrary,
  listLibrarySummaries,
  saveTrackToLibrary,
} from './lib/storage';
import type {
  AppView,
  FileProgressItem,
  HighlightMode,
  ModelId,
  TrackRecord,
  TrackSummary,
  TranscriptMode,
  TranscriptionState,
  WorkerInMessage,
  WorkerOutMessage,
} from './types';

function createInitialTranscriptionState(): TranscriptionState {
  return {
    phase: 'idle',
    message: '',
    files: {},
    overallDownloadProgress: 0,
    totalLoadedBytes: 0,
    totalDownloadBytes: 0,
    chunkIndex: 0,
    chunkCount: 0,
    elapsedMs: 0,
  };
}

function computeDownloadAggregate(files: Record<string, FileProgressItem>) {
  let loaded = 0;
  let total = 0;
  for (const item of Object.values(files)) {
    if (item.total > 0) {
      total += item.total;
      loaded += Math.min(item.loaded || (item.status === 'done' ? item.total : 0), item.total);
    }
  }
  const progress = total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
  return { loaded, total, progress };
}

export function App() {
  const [activeView, setActiveView] = useState<AppView>('studio');
  const [selectedModel, setSelectedModel] = useState<ModelId>('nano');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('auto');
  const [transcriptMode, setTranscriptMode] = useState<TranscriptMode>('clean');
  const [highlightMode, setHighlightMode] = useState<HighlightMode>('line');

  const [webgpuSupported, setWebgpuSupported] = useState<boolean | null>(null);
  const [shaderF16Supported, setShaderF16Supported] = useState(false);

  const [staged, setStaged] = useState<StagedUpload | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [activeTrack, setActiveTrack] = useState<TrackRecord | null>(null);
  const [activeObjectUrl, setActiveObjectUrl] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  const [libraryTracks, setLibraryTracks] = useState<TrackSummary[]>([]);
  const [storageInfo, setStorageInfo] = useState<{ usage?: number; quota?: number }>({});

  const [transcription, setTranscription] = useState<TranscriptionState>(
    createInitialTranscriptionState,
  );

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [volume, setVolume] = useState(0.95);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  const workerRef = useRef<Worker | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const activeTrackRef = useRef<TrackRecord | null>(null);
  const jobStartedAtRef = useRef<number>(0);

  useEffect(() => {
    activeTrackRef.current = activeTrack;
  }, [activeTrack]);

  // Refresh IndexedDB library summaries and storage estimate.
  const refreshLibrary = useCallback(async () => {
    const [summaries, estimate] = await Promise.all([
      listLibrarySummaries(),
      getStorageEstimate(),
    ]);
    setLibraryTracks(summaries);
    setStorageInfo(estimate);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([listLibrarySummaries(), getStorageEstimate()]).then(
      ([summaries, estimate]) => {
        if (!active) return;
        setLibraryTracks(summaries);
        setStorageInfo(estimate);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  // Clean up object URL when swapping tracks or unmounting.
  useEffect(() => {
    return () => {
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [activeObjectUrl]);

  // Instant WebGPU probe on main thread so the status chip doesn't wait for the worker bundle.
  useEffect(() => {
    let active = true;
    const probeMainThread = async () => {
      try {
        const nav = navigator as Navigator & {
          gpu?: {
            requestAdapter(): Promise<{
              features?: { has(name: string): boolean };
            } | null>;
          };
        };
        if (!nav.gpu) {
          if (active) {
            setWebgpuSupported(false);
            setShaderF16Supported(false);
          }
          return;
        }
        const adapter = await nav.gpu.requestAdapter();
        if (!active) return;
        setWebgpuSupported(Boolean(adapter));
        setShaderF16Supported(Boolean(adapter?.features?.has('shader-f16')));
      } catch {
        if (active) {
          setWebgpuSupported(false);
          setShaderF16Supported(false);
        }
      }
    };
    void probeMainThread();
    return () => {
      active = false;
    };
  }, []);

  // Manage dedicated Web Worker for Cohere Transcribe 2 inference.
  useEffect(() => {
    const worker = new Worker(
      new URL('./workers/transcribe.worker.ts', import.meta.url),
      { type: 'module' },
    );
    workerRef.current = worker;

    const handleMessage = (event: MessageEvent<WorkerOutMessage>) => {
      const msg = event.data;

      if (msg.type === 'probe-result') {
        setWebgpuSupported(msg.webgpuSupported);
        setShaderF16Supported(msg.shaderF16Supported);
        return;
      }

      if (msg.jobId !== activeJobIdRef.current) {
        return;
      }

      if (msg.type === 'status') {
        setTranscription((prev) => {
          const switchedCandidate =
            (prev.backend && prev.backend !== msg.backend) ||
            (prev.quantization && prev.quantization !== msg.quantization);
          return {
            ...prev,
            phase: msg.phase,
            message: msg.message,
            backend: msg.backend,
            quantization: msg.quantization,
            fallbackNotice: msg.fallbackNotice ?? prev.fallbackNotice,
            files: switchedCandidate ? {} : prev.files,
            totalLoadedBytes: switchedCandidate ? 0 : prev.totalLoadedBytes,
            totalDownloadBytes: switchedCandidate ? 0 : prev.totalDownloadBytes,
            overallDownloadProgress: switchedCandidate ? 0 : prev.overallDownloadProgress,
            elapsedMs: Date.now() - jobStartedAtRef.current,
          };
        });
        return;
      }

      if (msg.type === 'download-progress') {
        setTranscription((prev) => {
          const existing = prev.files[msg.file];
          const total = msg.total > 0 ? msg.total : (existing?.total ?? 0);
          const loaded =
            msg.status === 'done'
              ? total > 0
                ? total
                : (existing?.loaded ?? 0)
              : Math.max(existing?.loaded ?? 0, msg.loaded);
          const progress =
            msg.status === 'done'
              ? 100
              : total > 0
                ? Math.min(100, (loaded / total) * 100)
                : Math.max(existing?.progress ?? 0, msg.progress);

          const nextFiles: Record<string, FileProgressItem> = {
            ...prev.files,
            [msg.file]: {
              file: msg.file,
              status: msg.status,
              progress,
              loaded,
              total,
            },
          };
          const agg = computeDownloadAggregate(nextFiles);
          return {
            ...prev,
            files: nextFiles,
            totalLoadedBytes: agg.loaded,
            totalDownloadBytes: Math.max(prev.totalDownloadBytes, agg.total),
            overallDownloadProgress: agg.progress,
            elapsedMs: Date.now() - jobStartedAtRef.current,
          };
        });
        return;
      }

      if (msg.type === 'chunk-progress') {
        setTranscription((prev) => ({
          ...prev,
          phase: 'transcribing',
          chunkIndex: msg.chunkIndex,
          chunkCount: msg.chunkCount,
          message: `Transcribing segment ${msg.chunkIndex} of ${msg.chunkCount}…`,
          elapsedMs: Date.now() - jobStartedAtRef.current,
        }));
        setActiveTrack((prev) =>
          prev
            ? {
                ...prev,
                lines: msg.lines,
                rawText: msg.rawText,
                updatedAt: Date.now(),
              }
            : prev,
        );
        return;
      }

      if (msg.type === 'complete') {
        activeJobIdRef.current = null;
        setTranscription((prev) => ({
          ...prev,
          phase: 'completed',
          message: 'Transcription complete',
          backend: msg.backend,
          quantization: msg.quantization,
          elapsedMs: msg.transcriptionMs,
        }));

        const current = activeTrackRef.current;
        if (current) {
          const finalized: TrackRecord = {
            ...current,
            lines: msg.lines,
            rawText: msg.rawText,
            backend: msg.backend,
            quantization: msg.quantization,
            transcriptionMs: msg.transcriptionMs,
            updatedAt: Date.now(),
          };
          setActiveTrack(finalized);
          void saveTrackToLibrary(finalized).then((res) => {
            if (!res.saved && res.error) {
              setStorageNotice(res.error);
            } else {
              setStorageNotice(null);
            }
            void refreshLibrary();
          });
        }
        return;
      }

      if (msg.type === 'cancelled') {
        activeJobIdRef.current = null;
        setTranscription((prev) => ({
          ...prev,
          phase: 'cancelled',
          message: 'Transcription cancelled',
        }));
        return;
      }

      if (msg.type === 'error') {
        activeJobIdRef.current = null;
        setTranscription((prev) => ({
          ...prev,
          phase: 'error',
          message: 'Transcription error',
          error: msg.error,
        }));
      }
    };

    worker.addEventListener('message', handleMessage);
    worker.postMessage({ type: 'probe' } satisfies WorkerInMessage);

    return () => {
      worker.removeEventListener('message', handleMessage);
      worker.terminate();
      workerRef.current = null;
    };
  }, [refreshLibrary]);

  // Smooth 60fps playback clock for karaoke word sweeping & waveform playhead.
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio) {
        setCurrentTime(audio.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Sync audio element properties.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
    audio.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.loop = isLooping;
  }, [isLooping]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;
  }, [playbackRate]);

  const stopActiveJob = useCallback(() => {
    const worker = workerRef.current;
    if (worker && activeJobIdRef.current) {
      worker.postMessage({
        type: 'cancel',
        jobId: activeJobIdRef.current,
      } satisfies WorkerInMessage);
      activeJobIdRef.current = null;
    }
  }, []);

  const mountTrackBlob = useCallback((record: TrackRecord) => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    const nextUrl = URL.createObjectURL(record.blob);
    setActiveObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setActiveTrack(record);
    setCurrentTime(0);
    setDuration(record.metadata.duration || 0);
    setIsPlaying(false);
    setStorageNotice(null);
  }, []);

  const runTranscriptionForTrack = useCallback(
    async (
      trackRecord: TrackRecord,
      options: { modelId: ModelId; language: string; transcriptMode: TranscriptMode },
    ) => {
      const worker = workerRef.current;
      if (!worker) return;

      stopActiveJob();

      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activeJobIdRef.current = jobId;
      jobStartedAtRef.current = Date.now();

      const updatedTrack: TrackRecord = {
        ...trackRecord,
        modelId: options.modelId,
        language: options.language,
        transcriptMode: options.transcriptMode,
        lines: [],
        rawText: '',
        transcriptionMs: undefined,
        updatedAt: Date.now(),
      };
      setActiveTrack(updatedTrack);
      setActiveView('studio');
      setTranscription({
        phase: 'decoding',
        message: 'Decoding waveform & 16 kHz analysis copy…',
        modelId: options.modelId,
        files: {},
        overallDownloadProgress: 0,
        totalLoadedBytes: 0,
        totalDownloadBytes: 0,
        chunkIndex: 0,
        chunkCount: 0,
        elapsedMs: 0,
      });

      try {
        const analysis = await decodeAudioForAnalysis(updatedTrack.blob);
        if (activeJobIdRef.current !== jobId) return;

        const enrichedTrack: TrackRecord = {
          ...updatedTrack,
          peaks: analysis.peaks,
          metadata: {
            ...updatedTrack.metadata,
            duration: analysis.duration || updatedTrack.metadata.duration,
            sampleRate: updatedTrack.metadata.sampleRate ?? analysis.sampleRate,
            channels: updatedTrack.metadata.channels ?? analysis.channels,
          },
        };
        setActiveTrack(enrichedTrack);
        if (analysis.duration > 0) {
          setDuration(analysis.duration);
        }

        const ownedSamples = new Float32Array(analysis.mono16k);
        const buffer: ArrayBuffer = ownedSamples.buffer;
        worker.postMessage(
          {
            type: 'transcribe',
            jobId,
            audioBuffer: buffer,
            duration: analysis.duration,
            modelId: options.modelId,
            language: options.language,
            transcriptMode: options.transcriptMode,
          } satisfies WorkerInMessage,
          [buffer],
        );
      } catch (err) {
        if (activeJobIdRef.current !== jobId) return;
        activeJobIdRef.current = null;
        const message =
          err instanceof Error
            ? err.message
            : 'This browser could not decode the audio file for transcription.';
        setTranscription((prev) => ({
          ...prev,
          phase: 'error',
          message: 'Audio decoding failed',
          error: message,
        }));
      }
    },
    [stopActiveJob],
  );

  const handleSelectFile = useCallback(async (file: File) => {
    setUploadError(null);
    const check = validateAudioFile(file);
    if (!check.valid || !check.format) {
      setUploadError(check.error ?? 'Unsupported file format.');
      return;
    }
    const metadata = await inspectAudioMetadata(file, check.format);
    setStaged({
      file,
      title: stripFileExtension(file.name),
      metadata,
    });
  }, []);

  const handleStartTranscribe = useCallback(async () => {
    if (!staged) return;
    const now = Date.now();
    const record: TrackRecord = {
      id: `trk-${now}-${Math.random().toString(36).slice(2, 8)}`,
      title: staged.title,
      fileName: staged.file.name,
      blob: staged.file,
      metadata: staged.metadata,
      peaks: [],
      lines: [],
      rawText: '',
      modelId: selectedModel,
      language: selectedLanguage,
      transcriptMode,
      createdAt: now,
      updatedAt: now,
    };

    mountTrackBlob(record);
    setStaged(null);
    await runTranscriptionForTrack(record, {
      modelId: selectedModel,
      language: selectedLanguage,
      transcriptMode,
    });
  }, [
    staged,
    selectedModel,
    selectedLanguage,
    transcriptMode,
    mountTrackBlob,
    runTranscriptionForTrack,
  ]);

  const handleRetranscribe = useCallback(
    (options: { modelId: ModelId; language: string; transcriptMode: TranscriptMode }) => {
      if (!activeTrack) return;
      setSelectedModel(options.modelId);
      setSelectedLanguage(options.language);
      setTranscriptMode(options.transcriptMode);
      void runTranscriptionForTrack(activeTrack, options);
    },
    [activeTrack, runTranscriptionForTrack],
  );

  const handleOpenSavedTrack = useCallback(
    async (id: string) => {
      const record = await getTrackFromLibrary(id);
      if (!record) return;
      stopActiveJob();
      setTranscription(createInitialTranscriptionState());
      mountTrackBlob(record);
      setActiveView('studio');
    },
    [mountTrackBlob, stopActiveJob],
  );

  const handleDeleteSavedTrack = useCallback(
    async (id: string) => {
      await deleteTrackFromLibrary(id);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  const handleClearLibrary = useCallback(async () => {
    await clearLibrary();
    await refreshLibrary();
  }, [refreshLibrary]);

  const handleResetToUpload = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    stopActiveJob();
    setIsPlaying(false);
    setActiveTrack(null);
    setActiveObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setTranscription(createInitialTranscriptionState());
    setStorageNotice(null);
    setCurrentTime(0);
    setDuration(0);
  }, [stopActiveJob]);

  // Transport helpers
  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeObjectUrl) return;
    if (audio.paused) {
      void audio.play().catch(() => setIsPlaying(false));
    } else {
      audio.pause();
    }
  }, [activeObjectUrl]);

  const seekTo = useCallback(
    (time: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const safeMax = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const clamped = Math.max(0, safeMax > 0 ? Math.min(safeMax, time) : time);
      audio.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration],
  );

  const skipBy = useCallback(
    (delta: number) => {
      const base = audioRef.current?.currentTime ?? currentTime;
      seekTo(base + delta);
    },
    [currentTime, seekTo],
  );

  const jumpPrevLine = useCallback(() => {
    const lines = activeTrack?.lines ?? [];
    if (lines.length === 0) return;
    const idx = findActiveLineIndex(lines, currentTime);
    if (idx <= 0) {
      seekTo(lines[0].start);
      return;
    }
    const cur = lines[idx];
    if (currentTime - cur.start > 1.2) {
      seekTo(cur.start);
    } else {
      seekTo(lines[idx - 1].start);
    }
  }, [activeTrack, currentTime, seekTo]);

  const jumpNextLine = useCallback(() => {
    const lines = activeTrack?.lines ?? [];
    if (lines.length === 0) return;
    const idx = findActiveLineIndex(lines, currentTime);
    const nextIdx = Math.min(lines.length - 1, idx + 1);
    seekTo(lines[nextIdx].start);
  }, [activeTrack, currentTime, seekTo]);

  // Global keyboard shortcuts inside Studio player.
  useEffect(() => {
    if (activeView !== 'studio' || !activeTrack) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (e.code === 'Space' && tag !== 'button') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skipBy(5);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        jumpPrevLine();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        jumpNextLine();
      } else if (e.key.toLowerCase() === 'w' && !e.metaKey && !e.ctrlKey) {
        setHighlightMode((prev) => (prev === 'line' ? 'word' : 'line'));
      } else if (e.key.toLowerCase() === 'l' && !e.metaKey && !e.ctrlKey) {
        setIsLooping((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeView, activeTrack, togglePlay, skipBy, jumpPrevLine, jumpNextLine]);

  return (
    <div className="app-shell">
      <TopNav
        activeView={activeView}
        onChangeView={setActiveView}
        libraryCount={libraryTracks.length}
        selectedModel={activeTrack ? activeTrack.modelId : selectedModel}
        webgpuSupported={webgpuSupported}
        shaderF16Supported={shaderF16Supported}
        onResetToUpload={handleResetToUpload}
      />

      <div className="frame-container">
        {activeView === 'library' ? (
          <LibraryView
            tracks={libraryTracks}
            storageUsage={storageInfo.usage}
            storageQuota={storageInfo.quota}
            activeTrackId={activeTrack?.id}
            onOpenTrack={handleOpenSavedTrack}
            onDeleteTrack={handleDeleteSavedTrack}
            onClearAll={handleClearLibrary}
            onGoToUpload={() => {
              setActiveView('studio');
              handleResetToUpload();
            }}
          />
        ) : activeTrack ? (
          <StudioView
            track={activeTrack}
            transcription={transcription}
            storageNotice={storageNotice}
            highlightMode={highlightMode}
            currentTime={currentTime}
            duration={duration}
            isPlaying={isPlaying}
            isLooping={isLooping}
            volume={volume}
            isMuted={isMuted}
            playbackRate={playbackRate}
            onChangeHighlightMode={setHighlightMode}
            onTogglePlay={togglePlay}
            onSeek={seekTo}
            onSkipBy={skipBy}
            onPrevLine={jumpPrevLine}
            onNextLine={jumpNextLine}
            onToggleLoop={() => setIsLooping((prev) => !prev)}
            onChangeVolume={(vol) => {
              setVolume(vol);
              if (vol > 0 && isMuted) setIsMuted(false);
            }}
            onToggleMute={() => setIsMuted((prev) => !prev)}
            onChangePlaybackRate={setPlaybackRate}
            onRetranscribe={handleRetranscribe}
            onCancelTranscription={stopActiveJob}
            onUploadAnother={handleResetToUpload}
          />
        ) : (
          <UploadHero
            staged={staged}
            uploadError={uploadError}
            selectedModel={selectedModel}
            selectedLanguage={selectedLanguage}
            transcriptMode={transcriptMode}
            shaderF16Supported={shaderF16Supported}
            webgpuSupported={webgpuSupported}
            recentTracks={libraryTracks}
            onSelectFile={handleSelectFile}
            onClearStaged={() => {
              setStaged(null);
              setUploadError(null);
            }}
            onChangeModel={setSelectedModel}
            onChangeLanguage={setSelectedLanguage}
            onChangeTranscriptMode={setTranscriptMode}
            onStartTranscribe={handleStartTranscribe}
            onOpenRecent={handleOpenSavedTrack}
            onOpenLibrary={() => setActiveView('library')}
          />
        )}
      </div>

      {/* Untouched raw source audio playback element — zero re-encoding or compression */}
      <audio
        ref={audioRef}
        src={activeObjectUrl ?? undefined}
        preload="auto"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
          el.volume = isMuted ? 0 : volume;
          el.loop = isLooping;
          el.playbackRate = playbackRate;
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
      />
    </div>
  );
}

export default App;
