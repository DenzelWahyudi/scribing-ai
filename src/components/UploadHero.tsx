import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Archive,
  CheckCircle2,
  Music2,
  Play,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { ImportConflictMode, ParsedScribingBundle } from '../lib/bundle';
import {
  FORMAT_ACCEPT_ATTR,
  MODEL_ORDER,
  MODEL_OPTIONS,
  SUPPORTED_LANGUAGES,
} from '../lib/constants';
import { formatBytes, formatRelativeDate, formatTime, getLanguageLabel } from '../lib/format';
import type {
  AudioMetadata,
  ModelId,
  TrackSummary,
  TranscriptMode,
} from '../types';

export interface StagedUpload {
  file: File;
  title: string;
  metadata: AudioMetadata;
}

export interface StagedImport {
  bundle: ParsedScribingBundle;
  conflictIds: string[];
}

export interface ImportProgress {
  current: number;
  total: number;
  title: string;
}

export interface ImportNotice {
  type: 'success' | 'error';
  message: string;
  firstSavedTrackId?: string;
}

interface UploadHeroProps {
  staged: StagedUpload | null;
  stagedImport: StagedImport | null;
  importConflictMode: ImportConflictMode;
  importProgress: ImportProgress | null;
  importNotice: ImportNotice | null;
  uploadError: string | null;
  selectedModel: ModelId;
  isDesktop: boolean;
  boostEnabled: boolean;
  selectedLanguage: string;
  transcriptMode: TranscriptMode;
  shaderF16Supported: boolean;
  webgpuSupported: boolean | null;
  recentTracks: TrackSummary[];
  onSelectFile: (file: File) => void;
  onClearStaged: () => void;
  onClearStagedImport: () => void;
  onChangeImportConflictMode: (mode: ImportConflictMode) => void;
  onConfirmImport: () => void;
  onDismissImportNotice: () => void;
  onChangeModel: (modelId: ModelId) => void;
  onChangeBoost: (enabled: boolean) => void;
  onChangeLanguage: (language: string) => void;
  onChangeTranscriptMode: (mode: TranscriptMode) => void;
  onStartTranscribe: () => void;
  onOpenRecent: (id: string) => void;
  onOpenLibrary: () => void;
}

// iOS WebKit drops unrecognized extensions like .scribing from `accept` and greys them out in Files.
function getFileInputAccept(): string | undefined {
  if (typeof navigator === 'undefined') return FORMAT_ACCEPT_ATTR;
  const ua = navigator.userAgent;
  const isIOS =
    /iP(hone|ad|od)/i.test(ua) ||
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  return isIOS ? undefined : FORMAT_ACCEPT_ATTR;
}

const FILE_INPUT_ACCEPT = getFileInputAccept();

const CONFLICT_MODES: { id: ImportConflictMode; label: string; desc: string }[] = [
  {
    id: 'skip',
    label: 'Skip duplicates',
    desc: 'Keep your existing local tracks untouched and only add new ones.',
  },
  {
    id: 'replace',
    label: 'Replace existing',
    desc: 'Overwrite matching local tracks with the imported backup versions.',
  },
  {
    id: 'keep-both',
    label: 'Keep both',
    desc: 'Import conflicting tracks as separate copies with new IDs.',
  },
];

export function UploadHero({
  staged,
  stagedImport,
  importConflictMode,
  importProgress,
  importNotice,
  uploadError,
  selectedModel,
  isDesktop,
  boostEnabled,
  selectedLanguage,
  transcriptMode,
  shaderF16Supported,
  webgpuSupported,
  recentTracks,
  onSelectFile,
  onClearStaged,
  onClearStagedImport,
  onChangeImportConflictMode,
  onConfirmImport,
  onDismissImportNotice,
  onChangeModel,
  onChangeBoost,
  onChangeLanguage,
  onChangeTranscriptMode,
  onStartTranscribe,
  onOpenRecent,
  onOpenLibrary,
}: UploadHeroProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const modelOption = MODEL_OPTIONS[selectedModel];
  const usesFP32 = isDesktop && webgpuSupported === true && boostEnabled;
  const usesQ4F16 = !usesFP32 && Boolean(webgpuSupported && shaderF16Supported);
  const estimatedMB = usesFP32
    ? modelOption.estimatedSizeFP32MB
    : usesQ4F16
      ? modelOption.estimatedSizeQ4F16MB
      : modelOption.estimatedSizeQ4MB;
  const activeDtypeLabel = usesFP32 ? 'fp32' : usesQ4F16 ? 'q4f16' : 'q4';
  const estLabel =
    estimatedMB >= 1000
      ? `~${(estimatedMB / 1000).toFixed(2)} GB`
      : `~${estimatedMB} MB`;

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onSelectFile(files[0]);
  };

  const isImporting = importProgress !== null;
  const conflictSet = new Set(stagedImport?.conflictIds ?? []);
  const totalImportCount = stagedImport?.bundle.tracks.length ?? 0;
  const conflictCount = stagedImport?.conflictIds.length ?? 0;
  const newTrackCount = Math.max(0, totalImportCount - conflictCount);

  const activeConflictDesc =
    CONFLICT_MODES.find((m) => m.id === importConflictMode)?.desc ?? '';

  const confirmImportLabel = (() => {
    if (!stagedImport) return 'Import';
    if (conflictCount === 0) {
      return `Import ${totalImportCount} ${totalImportCount === 1 ? 'track' : 'tracks'}`;
    }
    if (importConflictMode === 'skip') {
      if (newTrackCount === 0) return 'Skip all duplicates';
      return `Import ${newTrackCount} new (skip ${conflictCount})`;
    }
    if (importConflictMode === 'replace') {
      return `Import ${totalImportCount} (replace ${conflictCount})`;
    }
    return `Import ${totalImportCount} (keep both)`;
  })();

  const importPercent =
    importProgress && importProgress.total > 0
      ? Math.round((importProgress.current / importProgress.total) * 100)
      : 0;

  return (
    <div className="hero-wrapper">
      <section className="hero-grid-stage">
        <span className="corner-label tl" aria-hidden="true">[ .FLAC ]</span>
        <span className="corner-label tr" aria-hidden="true">[ .WAV · .SCRIBING ]</span>
        <span className="corner-label bl" aria-hidden="true">[ .MP3 · .M4A ]</span>
        <span className="corner-label br" aria-hidden="true">[ COHERE 2 ]</span>

        <div className="geo-accent left" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="geo-accent right" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>

        <span className="crosshair" style={{ top: '26%', left: '14%' }} aria-hidden="true" />
        <span className="crosshair" style={{ top: '26%', right: '14%' }} aria-hidden="true" />

        <div className="hero-content">
          <div className="hero-badge">
            <span className="hero-badge-tag">On-Device</span>
            <span>Cohere Transcribe 2 &amp; Nano · Zero uploads</span>
          </div>

          <h1 className="hero-title">
            Turn raw audio
            <br />
            into <span className="accent">synced lyrics</span>
          </h1>

          <p className="hero-subtitle">
            Drop a lossless or compressed track to transcribe directly inside your
            browser. Playback streams your source file with zero re-encoding or
            compression.
          </p>

          <div
            className={`upload-dock ${dragging ? 'dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDragging(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept={FILE_INPUT_ACCEPT}
              className="sr-only"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.currentTarget.value = '';
              }}
            />

            <div
              className="dropzone-area"
              role={staged || stagedImport ? undefined : 'button'}
              tabIndex={staged || stagedImport ? undefined : 0}
              aria-label={
                staged || stagedImport
                  ? undefined
                  : 'Upload an audio file or import a .scribing backup'
              }
              onClick={() => {
                if (!staged && !stagedImport) {
                  inputRef.current?.click();
                }
              }}
              onKeyDown={(e) => {
                if (!staged && !stagedImport && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
            >
              {!staged && !stagedImport && (
                <>
                  <div className="dropzone-icon">
                    <Upload size={20} strokeWidth={1.8} />
                  </div>
                  <div className="dropzone-title">
                    {dragging
                      ? 'Release to load audio or .scribing backup'
                      : 'Drop an audio file or .scribing backup, or click to browse'}
                  </div>
                  <div className="dropzone-hint">
                    Stays entirely on your device · Saved locally in your browser library
                  </div>
                  <div className="format-chips">
                    <span className="chip">.FLAC</span>
                    <span className="chip">.WAV</span>
                    <span className="chip">.MP3</span>
                    <span className="chip">.M4A</span>
                    <span className="chip chip-accent" title="Import an exported track or library backup">
                      .SCRIBING
                    </span>
                  </div>
                </>
              )}

              {staged && !stagedImport && (
                <div
                  className="staged-file-card"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="staged-file-main">
                    <div className="staged-file-badge">{staged.metadata.format}</div>
                    <div className="staged-file-info">
                      <div className="staged-file-name">{staged.title}</div>
                      <div className="staged-file-meta">
                        <span className="chip">{formatBytes(staged.metadata.fileSize)}</span>
                        {staged.metadata.duration > 0 && (
                          <span className="chip tabular">
                            {formatTime(staged.metadata.duration)}
                          </span>
                        )}
                        {staged.metadata.sampleRate && (
                          <span className="chip tabular">
                            {(staged.metadata.sampleRate / 1000).toFixed(
                              staged.metadata.sampleRate % 1000 === 0 ? 0 : 1,
                            )}{' '}
                            kHz
                          </span>
                        )}
                        {staged.metadata.bitDepth && (
                          <span className="chip tabular">{staged.metadata.bitDepth}-bit</span>
                        )}
                        {!staged.metadata.bitDepth && staged.metadata.bitrateKbps && (
                          <span className="chip tabular">
                            {staged.metadata.bitrateKbps} kbps
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => inputRef.current?.click()}
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-icon"
                      aria-label="Remove selected file"
                      onClick={onClearStaged}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              )}

              {stagedImport && (
                <div
                  className="staged-import-panel"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="staged-file-card">
                    <div className="staged-file-main">
                      <div className="staged-file-badge import-badge">
                        <Archive size={20} strokeWidth={1.75} />
                      </div>
                      <div className="staged-file-info">
                        <div className="staged-file-name">
                          {stagedImport.bundle.manifest.scope === 'track' &&
                          stagedImport.bundle.tracks.length === 1
                            ? stagedImport.bundle.tracks[0].title
                            : stagedImport.bundle.fileName}
                        </div>
                        <div className="staged-file-meta">
                          <span className="chip chip-accent">
                            {totalImportCount} {totalImportCount === 1 ? 'track' : 'tracks'}
                          </span>
                          <span className="chip tabular">
                            {formatBytes(stagedImport.bundle.totalAudioBytes)} audio
                          </span>
                          <span className="chip">
                            Exported {formatRelativeDate(stagedImport.bundle.manifest.exportedAt)}
                          </span>
                          {conflictCount > 0 && (
                            <span className="chip chip-warning tabular">
                              {conflictCount} {conflictCount === 1 ? 'duplicate' : 'duplicates'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isImporting}
                        onClick={() => inputRef.current?.click()}
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-icon"
                        disabled={isImporting}
                        aria-label="Remove backup file"
                        onClick={onClearStagedImport}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>

                  <div className="import-preview-list" role="list" aria-label="Tracks in backup">
                    {stagedImport.bundle.tracks.map((track) => {
                      const isDup = conflictSet.has(track.id);
                      return (
                        <div
                          key={`${track.id}-${track.fileName}`}
                          className="import-preview-row"
                          role="listitem"
                        >
                          <div className="import-preview-main">
                            <span className="import-preview-title">{track.title}</span>
                            <span className="import-preview-meta tabular">
                              {track.lines.length} lines · {getLanguageLabel(track.language)} ·{' '}
                              {formatBytes(track.metadata.fileSize)}
                            </span>
                          </div>
                          <div className="import-preview-badges">
                            {isDup && <span className="chip chip-warning">Exists</span>}
                            <span className="chip">{track.metadata.format}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {conflictCount > 0 && !isImporting && (
                    <div className="import-conflict-box">
                      <span className="popover-field-label" style={{ marginBottom: 0 }}>
                        Duplicate handling ({conflictCount}{' '}
                        {conflictCount === 1 ? 'match' : 'matches'} found in library)
                      </span>
                      <div
                        className="segmented import-conflict-seg"
                        role="group"
                        aria-label="Duplicate handling mode"
                      >
                        {CONFLICT_MODES.map((mode) => (
                          <button
                            key={mode.id}
                            type="button"
                            className={`seg-btn ${
                              importConflictMode === mode.id ? 'accent-active' : ''
                            }`}
                            style={{ flex: 1, justifyContent: 'center' }}
                            onClick={() => onChangeImportConflictMode(mode.id)}
                          >
                            {mode.label}
                          </button>
                        ))}
                      </div>
                      <p className="import-conflict-desc">{activeConflictDesc}</p>
                    </div>
                  )}

                  {isImporting && (
                    <div className="import-progress-box" role="status" aria-live="polite">
                      <div className="progress-meta-row">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="spinner" style={{ width: 13, height: 13 }} aria-hidden="true" />
                          Importing {importProgress.current} of {importProgress.total}:{' '}
                          {importProgress.title}
                        </span>
                        <span className="tabular">{importPercent}%</span>
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{ width: `${Math.max(4, importPercent)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {stagedImport ? (
              <div className="dock-toolbar">
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Restores original audio, word timestamps, waveform peaks &amp; metadata
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isImporting}
                    onClick={onClearStagedImport}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isImporting}
                    onClick={onConfirmImport}
                  >
                    {isImporting ? 'Importing…' : confirmImportLabel}
                    {!isImporting && <ArrowRight size={15} />}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="dock-toolbar">
                  <div className="dock-controls">
                    <div className="segmented" role="group" aria-label="Model selection">
                      {MODEL_ORDER.map((id) => {
                        const opt = MODEL_OPTIONS[id];
                        const active = selectedModel === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            className={`seg-btn ${active ? 'accent-active' : ''}`}
                            onClick={() => onChangeModel(id)}
                            title={opt.description}
                          >
                            {id === 'nano' ? 'Nano 450M' : 'Full 2B'}
                          </button>
                        );
                      })}
                    </div>

                    {isDesktop && (
                      <button
                        type="button"
                        className={`dock-boost-btn ${usesFP32 ? 'accent-active' : ''}`}
                        aria-pressed={usesFP32}
                        disabled={webgpuSupported !== true}
                        onClick={() => onChangeBoost(!boostEnabled)}
                        title={
                          webgpuSupported === false
                            ? 'Boost (FP32) requires WebGPU'
                            : webgpuSupported === null
                              ? 'Checking WebGPU support…'
                              : `Boost uses full-precision FP32 weights (${
                                  selectedModel === 'full' ? '~8.66 GB' : '~1.89 GB'
                                }) on WebGPU`
                        }
                      >
                        <Zap size={13} />
                        Boost
                      </button>
                    )}

                    <select
                      className="dock-select"
                      aria-label="Transcription language"
                      value={selectedLanguage}
                      onChange={(e) => onChangeLanguage(e.target.value)}
                    >
                      {SUPPORTED_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.code === 'auto'
                            ? 'Auto language'
                            : `${lang.label} (${lang.nativeLabel})`}
                        </option>
                      ))}
                    </select>

                    <div className="segmented" role="group" aria-label="Transcript formatting">
                      <button
                        type="button"
                        className={`seg-btn ${transcriptMode === 'clean' ? 'active' : ''}`}
                        onClick={() => onChangeTranscriptMode('clean')}
                        title="Removes fillers and repetitions"
                      >
                        Clean
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${transcriptMode === 'verbatim' ? 'active' : ''}`}
                        onClick={() => onChangeTranscriptMode('verbatim')}
                        title="Keeps exact vocalizations and repetitions"
                      >
                        Verbatim
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      if (!staged) {
                        inputRef.current?.click();
                      } else {
                        onStartTranscribe();
                      }
                    }}
                  >
                    {staged ? 'Transcribe' : 'Select file'}
                    <ArrowRight size={15} />
                  </button>
                </div>

                <div className="dock-note-row">
                  <span className="mono" style={{ fontSize: 11 }}>
                    {modelOption.label}
                    {usesFP32 ? ' (Boost)' : ''} · {estLabel} {activeDtypeLabel} cached
                    locally after first load
                  </span>
                  {usesFP32 && selectedModel === 'full' ? (
                    <span className="dock-note-warn">
                      <AlertTriangle size={13} />
                      ~8.66 GB FP32 — may exceed browser RAM, VRAM, or cache limits
                    </span>
                  ) : usesFP32 ? (
                    <span className="dock-note-warn">
                      <AlertTriangle size={13} />
                      Full-precision FP32 — higher RAM/VRAM usage (desktop WebGPU)
                    </span>
                  ) : (
                    selectedModel === 'full' && (
                      <span className="dock-note-warn">
                        <AlertTriangle size={13} />
                        Large model — higher RAM/GPU usage on mobile
                      </span>
                    )
                  )}
                </div>
              </>
            )}
          </div>

          {uploadError && (
            <div className="dock-error" role="alert">
              {uploadError}
            </div>
          )}

          {importNotice && (
            <div
              className={`dock-notice ${importNotice.type === 'error' ? 'error' : 'success'}`}
              role={importNotice.type === 'error' ? 'alert' : 'status'}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                {importNotice.type === 'success' ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <AlertTriangle size={15} />
                )}
                <span>{importNotice.message}</span>
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {importNotice.firstSavedTrackId && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onDismissImportNotice();
                      onOpenRecent(importNotice.firstSavedTrackId!);
                    }}
                  >
                    <Play size={12} fill="currentColor" />
                    Open track
                  </button>
                )}
                {importNotice.type === 'success' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      onDismissImportNotice();
                      onOpenLibrary();
                    }}
                  >
                    View library
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label="Dismiss notification"
                  onClick={onDismissImportNotice}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="spec-strip" aria-label="Key capabilities">
        <div className="spec-cell">
          <span className="spec-kicker">[ 01 / FORMATS ]</span>
          <span className="spec-value">FLAC · WAV · MP3 · M4A</span>
        </div>
        <div className="spec-cell">
          <span className="spec-kicker">[ 02 / PLAYBACK ]</span>
          <span className="spec-value">Untouched original bitstream</span>
        </div>
        <div className="spec-cell">
          <span className="spec-kicker">[ 03 / SYNC ]</span>
          <span className="spec-value">Line &amp; word-level timestamps</span>
        </div>
        <div className="spec-cell">
          <span className="spec-kicker">[ 04 / EXPORT ]</span>
          <span className="spec-value">LRC · SRT · VTT · TXT · SCRIBING</span>
        </div>
      </section>

      {recentTracks.length > 0 && (
        <section className="recent-section">
          <div className="section-header">
            <h2 className="section-title">Recent local sessions</h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onOpenLibrary}
            >
              View all ({recentTracks.length})
              <ArrowRight size={13} />
            </button>
          </div>
          <div className="recent-grid">
            {recentTracks.slice(0, 4).map((track) => (
              <button
                key={track.id}
                type="button"
                className="recent-card"
                onClick={() => onOpenRecent(track.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span className="chip chip-accent">{track.metadata.format}</span>
                  <Play size={13} style={{ color: 'var(--text-muted)' }} />
                </div>
                <div className="recent-card-title">{track.title}</div>
                <div className="recent-card-meta">
                  <span className="tabular">{formatTime(track.metadata.duration)}</span>
                  <span>·</span>
                  <span>{track.lineCount} lines</span>
                  <span>·</span>
                  <span>{getLanguageLabel(track.language)}</span>
                  <span>·</span>
                  <span>{formatRelativeDate(track.updatedAt)}</span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {recentTracks.length === 0 && (
        <section className="recent-section" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            <Music2 size={14} style={{ color: 'var(--accent)' }} />
            <span>
              Tip: Cohere Transcribe 2 is speech-trained — clear vocals produce the sharpest line sync. Both Nano and 2B remain available on desktop and mobile.
            </span>
          </div>
        </section>
      )}
    </div>
  );
}
