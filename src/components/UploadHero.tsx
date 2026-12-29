import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Music2,
  Play,
  Upload,
  X,
} from 'lucide-react';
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

interface UploadHeroProps {
  staged: StagedUpload | null;
  uploadError: string | null;
  selectedModel: ModelId;
  selectedLanguage: string;
  transcriptMode: TranscriptMode;
  shaderF16Supported: boolean;
  webgpuSupported: boolean | null;
  recentTracks: TrackSummary[];
  onSelectFile: (file: File) => void;
  onClearStaged: () => void;
  onChangeModel: (modelId: ModelId) => void;
  onChangeLanguage: (language: string) => void;
  onChangeTranscriptMode: (mode: TranscriptMode) => void;
  onStartTranscribe: () => void;
  onOpenRecent: (id: string) => void;
  onOpenLibrary: () => void;
}

export function UploadHero({
  staged,
  uploadError,
  selectedModel,
  selectedLanguage,
  transcriptMode,
  shaderF16Supported,
  webgpuSupported,
  recentTracks,
  onSelectFile,
  onClearStaged,
  onChangeModel,
  onChangeLanguage,
  onChangeTranscriptMode,
  onStartTranscribe,
  onOpenRecent,
  onOpenLibrary,
}: UploadHeroProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const modelOption = MODEL_OPTIONS[selectedModel];
  const usesQ4F16 = Boolean(webgpuSupported && shaderF16Supported);
  const estimatedMB = usesQ4F16
    ? modelOption.estimatedSizeQ4F16MB
    : modelOption.estimatedSizeQ4MB;
  const estLabel =
    estimatedMB >= 1000
      ? `~${(estimatedMB / 1000).toFixed(2)} GB`
      : `~${estimatedMB} MB`;

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onSelectFile(files[0]);
  };

  return (
    <div className="hero-wrapper">
      <section className="hero-grid-stage">
        <span className="corner-label tl" aria-hidden="true">[ .FLAC ]</span>
        <span className="corner-label tr" aria-hidden="true">[ .WAV · RAW ]</span>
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
              accept={FORMAT_ACCEPT_ATTR}
              className="sr-only"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.currentTarget.value = '';
              }}
            />

            <div
              className="dropzone-area"
              role="button"
              tabIndex={0}
              aria-label="Upload an audio file"
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
            >
              {!staged ? (
                <>
                  <div className="dropzone-icon">
                    <Upload size={20} strokeWidth={1.8} />
                  </div>
                  <div className="dropzone-title">
                    {dragging
                      ? 'Release to load original audio'
                      : 'Drop an audio file here, or click to browse'}
                  </div>
                  <div className="dropzone-hint">
                    Stays entirely on your device · Saved locally in your browser library
                  </div>
                  <div className="format-chips">
                    <span className="chip">.FLAC</span>
                    <span className="chip">.WAV</span>
                    <span className="chip">.MP3</span>
                    <span className="chip">.M4A</span>
                  </div>
                </>
              ) : (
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
            </div>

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
                {staged ? 'Transcribe' : 'Select audio'}
                <ArrowRight size={15} />
              </button>
            </div>

            <div className="dock-note-row">
              <span className="mono" style={{ fontSize: 11 }}>
                {modelOption.label} · {estLabel}{' '}
                {usesQ4F16 ? 'q4f16' : 'q4'} cached locally after first load
              </span>
              {selectedModel === 'full' && (
                <span className="dock-note-warn">
                  <AlertTriangle size={13} />
                  Large model — higher RAM/GPU usage on mobile
                </span>
              )}
            </div>
          </div>

          {uploadError && (
            <div className="dock-error" role="alert">
              {uploadError}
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
          <span className="spec-value">LRC · SRT · VTT · TXT</span>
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
