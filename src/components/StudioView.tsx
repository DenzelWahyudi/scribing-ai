import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Plus,
  RefreshCw,
  X,
  Zap,
} from 'lucide-react';
import { downloadScribingBundle } from '../lib/bundle';
import { MODEL_ORDER, MODEL_OPTIONS, SUPPORTED_LANGUAGES } from '../lib/constants';
import { downloadLyrics, type ExportFormat } from '../lib/exporters';
import { formatBytes, formatDurationMs, getLanguageLabel } from '../lib/format';
import { findActiveLineIndex } from '../lib/lyrics';
import { LyricsCanvas } from './LyricsCanvas';
import { PlayerDock } from './PlayerDock';
import type {
  HighlightMode,
  ModelId,
  TrackRecord,
  TranscriptMode,
  TranscriptionState,
} from '../types';

interface StudioViewProps {
  track: TrackRecord;
  transcription: TranscriptionState;
  isDesktop: boolean;
  boostEnabled: boolean;
  webgpuSupported: boolean | null;
  storageNotice: string | null;
  playbackError: string | null;
  highlightMode: HighlightMode;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isLooping: boolean;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  onChangeHighlightMode: (mode: HighlightMode) => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSkipBy: (delta: number) => void;
  onPrevLine: () => void;
  onNextLine: () => void;
  onToggleLoop: () => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onRetranscribe: (options: {
    modelId: ModelId;
    boost?: boolean;
    language: string;
    transcriptMode: TranscriptMode;
  }) => void;
  onCancelTranscription: () => void;
  onUploadAnother: () => void;
}

const EXPORT_FORMATS: { id: ExportFormat; label: string; desc: string }[] = [
  { id: 'lrc', label: 'Synced Lyrics', desc: '.lrc' },
  { id: 'srt', label: 'SubRip Subtitles', desc: '.srt' },
  { id: 'vtt', label: 'WebVTT Captions', desc: '.vtt' },
  { id: 'txt', label: 'Plain Text', desc: '.txt' },
];

export function StudioView({
  track,
  transcription,
  isDesktop,
  boostEnabled,
  webgpuSupported,
  storageNotice,
  playbackError,
  highlightMode,
  currentTime,
  duration,
  isPlaying,
  isLooping,
  volume,
  isMuted,
  playbackRate,
  onChangeHighlightMode,
  onTogglePlay,
  onSeek,
  onSkipBy,
  onPrevLine,
  onNextLine,
  onToggleLoop,
  onChangeVolume,
  onToggleMute,
  onChangePlaybackRate,
  onRetranscribe,
  onCancelTranscription,
  onUploadAnother,
}: StudioViewProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [retranscribeOpen, setRetranscribeOpen] = useState(false);
  const [retryModel, setRetryModel] = useState<ModelId>(track.modelId);
  const [retryBoost, setRetryBoost] = useState<boolean>(
    isDesktop && webgpuSupported === true && track.quantization === 'fp32',
  );
  const [retryLanguage, setRetryLanguage] = useState<string>(track.language);
  const [retryMode, setRetryMode] = useState<TranscriptMode>(track.transcriptMode);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);

  const activeIndex = findActiveLineIndex(track.lines, currentTime);
  const handlePauseAutoScroll = useCallback(() => setAutoScrollPaused(true), []);
  const handleJumpToPlayingLine = useCallback(() => setAutoScrollPaused(false), []);

  const exportRef = useRef<HTMLDivElement | null>(null);
  const retranscribeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
      if (retranscribeRef.current && !retranscribeRef.current.contains(e.target as Node)) {
        setRetranscribeOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const isWorking =
    transcription.phase === 'decoding' ||
    transcription.phase === 'loading-model' ||
    transcription.phase === 'transcribing';

  const activeFiles = Object.values(transcription.files)
    .filter((f) => f.total > 0 && f.status !== 'done')
    .sort((a, b) => b.total - a.total)
    .slice(0, 4);

  const overallPercent =
    transcription.phase === 'transcribing' && transcription.chunkCount > 0
      ? Math.round((transcription.chunkIndex / transcription.chunkCount) * 100)
      : transcription.phase === 'loading-model'
        ? Math.round(transcription.overallDownloadProgress)
        : 0;

  return (
    <div className="studio-shell">
      <div className="studio-topbar">
        <div className="track-meta-block">
          <div className="track-title-row">
            <h1 className="track-title">{track.title}</h1>
          </div>
          <div className="track-chips">
            <span className="chip chip-accent">{track.metadata.format}</span>
            {track.metadata.sampleRate && (
              <span className="chip tabular">
                {(track.metadata.sampleRate / 1000).toFixed(
                  track.metadata.sampleRate % 1000 === 0 ? 0 : 1,
                )}{' '}
                kHz
              </span>
            )}
            {track.metadata.bitDepth && (
              <span className="chip tabular">{track.metadata.bitDepth}-bit</span>
            )}
            {!track.metadata.bitDepth && track.metadata.bitrateKbps && (
              <span className="chip tabular">{track.metadata.bitrateKbps} kbps</span>
            )}
            {track.metadata.channels && (
              <span className="chip">
                {track.metadata.channels === 1
                  ? 'Mono'
                  : track.metadata.channels === 2
                    ? 'Stereo'
                    : `${track.metadata.channels} ch`}
              </span>
            )}
            <span className="chip tabular">{formatBytes(track.metadata.fileSize)}</span>
            <span className="chip">{MODEL_OPTIONS[track.modelId].shortLabel}</span>
            {track.quantization === 'fp32' && (
              <span
                className="chip chip-accent"
                title="Transcribed with full-precision FP32 weights"
              >
                Boost · FP32
              </span>
            )}
            <span className="chip">{getLanguageLabel(track.language)}</span>
            {track.transcriptionMs && !isWorking && (
              <span className="chip tabular">
                Done in {formatDurationMs(track.transcriptionMs)}
              </span>
            )}
          </div>
        </div>

        <div className="studio-actions">
          <div className="popover-anchor" ref={retranscribeRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isWorking}
              onClick={() => {
                setRetryModel(track.modelId);
                setRetryBoost(
                  isDesktop && webgpuSupported === true && track.quantization === 'fp32',
                );
                setRetryLanguage(track.language);
                setRetryMode(track.transcriptMode);
                setRetranscribeOpen((prev) => !prev);
                setExportOpen(false);
              }}
            >
              <RefreshCw size={13} />
              Re-transcribe
            </button>

            {retranscribeOpen && (
              <div className="popover-menu wide retranscribe-popover">
                <div>
                  <span className="popover-field-label">Model</span>
                  <div className="segmented" style={{ width: '100%' }}>
                    {MODEL_ORDER.map((id) => (
                      <button
                        key={id}
                        type="button"
                        className={`seg-btn ${retryModel === id ? 'accent-active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setRetryModel(id)}
                      >
                        {id === 'nano' ? 'Nano 450M' : 'Full 2B'}
                      </button>
                    ))}
                  </div>
                </div>

                {isDesktop && (
                  <div>
                    <span className="popover-field-label">Precision</span>
                    <button
                      type="button"
                      className={`dock-boost-btn popover-boost-btn ${
                        retryBoost && webgpuSupported === true ? 'accent-active' : ''
                      }`}
                      aria-pressed={retryBoost && webgpuSupported === true}
                      disabled={webgpuSupported !== true}
                      title={
                        webgpuSupported === false
                          ? 'Boost (FP32) requires WebGPU'
                          : webgpuSupported === null
                            ? 'Checking WebGPU support…'
                            : `Use full-precision FP32 weights (${
                                retryModel === 'full' ? '~8.66 GB' : '~1.89 GB'
                              })`
                      }
                      onClick={() => setRetryBoost((prev) => !prev)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Zap size={13} />
                        Boost · FP32
                      </span>
                      <span className="mono" style={{ fontSize: 11 }}>
                        {retryBoost && webgpuSupported === true ? 'ON' : 'OFF'}
                      </span>
                    </button>
                    {retryBoost && webgpuSupported === true && (
                      <div
                        className="dock-note-warn"
                        style={{ fontSize: 11, marginTop: 6 }}
                      >
                        <AlertTriangle size={12} />
                        <span>
                          {retryModel === 'full'
                            ? '~8.66 GB FP32 — may exceed browser RAM/VRAM limits'
                            : '~1.89 GB FP32 — higher RAM/VRAM usage'}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <span className="popover-field-label">Language</span>
                  <select
                    className="dock-select"
                    style={{ width: '100%' }}
                    value={retryLanguage}
                    onChange={(e) => setRetryLanguage(e.target.value)}
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.code === 'auto'
                          ? 'Auto-detect language'
                          : `${lang.label} (${lang.nativeLabel})`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="popover-field-label">Transcript mode</span>
                  <div className="segmented" style={{ width: '100%' }}>
                    <button
                      type="button"
                      className={`seg-btn ${retryMode === 'clean' ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setRetryMode('clean')}
                    >
                      Clean
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${retryMode === 'verbatim' ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setRetryMode('verbatim')}
                    >
                      Verbatim
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => {
                    setRetranscribeOpen(false);
                    onRetranscribe({
                      modelId: retryModel,
                      boost: isDesktop && webgpuSupported === true && retryBoost,
                      language: retryLanguage,
                      transcriptMode: retryMode,
                    });
                  }}
                >
                  Run transcription
                </button>
              </div>
            )}
          </div>

          <div className="popover-anchor" ref={exportRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isWorking || track.lines.length === 0}
              onClick={() => {
                setExportError(null);
                setExportOpen((prev) => !prev);
                setRetranscribeOpen(false);
              }}
            >
              <Download size={13} />
              Export
            </button>
            {exportOpen && (
              <div className="popover-menu">
                {EXPORT_FORMATS.map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    className="popover-item"
                    onClick={() => {
                      downloadLyrics(track, fmt.id);
                      setExportOpen(false);
                    }}
                  >
                    <span>{fmt.label}</span>
                    <span className="popover-item-ext">{fmt.desc}</span>
                  </button>
                ))}
                <div className="popover-divider" role="separator" />
                <button
                  type="button"
                  className="popover-item popover-item-backup"
                  onClick={() => {
                    try {
                      downloadScribingBundle([track], 'track');
                      setExportError(null);
                      setExportOpen(false);
                    } catch (err) {
                      setExportError(
                        err instanceof Error ? err.message : 'Failed to export backup.',
                      );
                      setExportOpen(false);
                    }
                  }}
                >
                  <span className="popover-item-stack">
                    <span>Portable Backup</span>
                    <span className="popover-item-sub">Audio + synced lyrics</span>
                  </span>
                  <span className="popover-item-ext">.scribing</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onUploadAnother}
          >
            <Plus size={14} />
            New track
          </button>
        </div>
      </div>

      <div className="lyrics-toolbar">
        <div className="lyrics-toolbar-left">
          <span className="toolbar-label">Highlight</span>
          <div className="segmented" role="group" aria-label="Lyric highlight mode">
            <button
              type="button"
              className={`seg-btn ${highlightMode === 'line' ? 'accent-active' : ''}`}
              aria-pressed={highlightMode === 'line'}
              onClick={() => onChangeHighlightMode('line')}
            >
              Line by line
            </button>
            <button
              type="button"
              className={`seg-btn ${highlightMode === 'word' ? 'accent-active' : ''}`}
              aria-pressed={highlightMode === 'word'}
              onClick={() => onChangeHighlightMode('word')}
            >
              Word by word
            </button>
          </div>
        </div>

        <div className="lyrics-toolbar-right">
          <span className="toolbar-label tabular">
            {track.lines.length} {track.lines.length === 1 ? 'line' : 'lines'} · click any{' '}
            {highlightMode === 'word' ? 'word or line' : 'line'} to seek
          </span>
        </div>
      </div>

      {isWorking && (
        <div className="progress-banner" role="status" aria-live="polite">
          <div className="progress-header">
            <div className="progress-title">
              <span className="spinner" aria-hidden="true" />
              <span>{transcription.message}</span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onCancelTranscription}
            >
              <X size={13} />
              Cancel
            </button>
          </div>

          <div className="progress-track">
            <div
              className={`progress-fill ${overallPercent === 0 && transcription.phase !== 'loading-model' ? 'indeterminate' : ''}`}
              style={
                overallPercent > 0 || transcription.phase === 'loading-model'
                  ? { width: `${Math.max(4, overallPercent)}%` }
                  : undefined
              }
            />
          </div>

          <div className="progress-meta-row">
            <span>
              {transcription.phase === 'decoding' && 'Preparing 16 kHz mono analysis copy (raw source untouched)'}
              {transcription.phase === 'loading-model' &&
                `${formatBytes(transcription.totalLoadedBytes)} / ${
                  transcription.totalDownloadBytes > 0
                    ? formatBytes(transcription.totalDownloadBytes)
                    : 'estimating…'
                }`}
              {transcription.phase === 'transcribing' &&
                `Segment ${transcription.chunkIndex} of ${transcription.chunkCount} · ${
                  transcription.backend?.toUpperCase() ?? ''
                } ${transcription.quantization ?? ''}`}
            </span>
            <span className="tabular">
              {overallPercent > 0 ? `${overallPercent}%` : formatDurationMs(transcription.elapsedMs)}
            </span>
          </div>

          {activeFiles.length > 0 && (
            <div className="progress-files">
              {activeFiles.map((file) => (
                <div key={file.file} className="progress-file-row">
                  <span className="progress-file-name" title={file.file}>
                    {file.file.split('/').pop()}
                  </span>
                  <div className="progress-track" style={{ height: 4 }}>
                    <div
                      className="progress-fill"
                      style={{ width: `${Math.max(2, file.progress)}%` }}
                    />
                  </div>
                  <span className="tabular" style={{ textAlign: 'right' }}>
                    {Math.round(file.progress)}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {transcription.fallbackNotice && (
        <div className="notice-bar">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={14} />
            {transcription.fallbackNotice}
          </span>
        </div>
      )}

      {transcription.phase === 'error' && transcription.error && (
        <div className="notice-bar error" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={14} />
            Transcription failed: {transcription.error}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              onRetranscribe({
                modelId: track.modelId,
                boost: boostEnabled,
                language: track.language,
                transcriptMode: track.transcriptMode,
              })
            }
          >
            Retry
          </button>
        </div>
      )}

      {transcription.phase === 'cancelled' && (
        <div className="notice-bar">
          <span>Transcription cancelled. Partial segments captured so far remain visible below.</span>
        </div>
      )}

      {playbackError && (
        <div className="notice-bar error" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={14} />
            Playback failed: {playbackError}
          </span>
        </div>
      )}

      {storageNotice && (
        <div className="notice-bar">
          <span>{storageNotice}</span>
        </div>
      )}

      {exportError && (
        <div className="notice-bar error" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={14} />
            Backup export failed: {exportError}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setExportError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="lyrics-stage">
        <LyricsCanvas
          lines={track.lines}
          activeIndex={activeIndex}
          currentTime={currentTime}
          highlightMode={highlightMode}
          isTranscribing={isWorking}
          autoScrollPaused={autoScrollPaused}
          onPauseAutoScroll={handlePauseAutoScroll}
          onSeek={onSeek}
        />
      </main>

      <PlayerDock
        peaks={track.peaks}
        duration={duration}
        currentTime={currentTime}
        isPlaying={isPlaying}
        isLooping={isLooping}
        volume={volume}
        isMuted={isMuted}
        playbackRate={playbackRate}
        lines={track.lines}
        showJumpPill={autoScrollPaused && activeIndex >= 0}
        onJumpToPlayingLine={handleJumpToPlayingLine}
        onTogglePlay={onTogglePlay}
        onSeek={onSeek}
        onSkipBy={onSkipBy}
        onPrevLine={onPrevLine}
        onNextLine={onNextLine}
        onToggleLoop={onToggleLoop}
        onChangeVolume={onChangeVolume}
        onToggleMute={onToggleMute}
        onChangePlaybackRate={onChangePlaybackRate}
      />
    </div>
  );
}
