import { useState } from 'react';
import { HardDrive, Music2, Play, Trash2, Upload } from 'lucide-react';
import { MODEL_OPTIONS } from '../lib/constants';
import { formatBytes, formatRelativeDate, formatTime, getLanguageLabel } from '../lib/format';
import type { TrackSummary } from '../types';

interface LibraryViewProps {
  tracks: TrackSummary[];
  storageUsage?: number;
  storageQuota?: number;
  activeTrackId?: string;
  onOpenTrack: (id: string) => void;
  onDeleteTrack: (id: string) => void;
  onClearAll: () => void;
  onGoToUpload: () => void;
}

export function LibraryView({
  tracks,
  storageUsage,
  storageQuota,
  activeTrackId,
  onOpenTrack,
  onDeleteTrack,
  onClearAll,
  onGoToUpload,
}: LibraryViewProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  const totalTrackBytes = tracks.reduce((sum, t) => sum + t.metadata.fileSize, 0);

  return (
    <main className="library-shell">
      <div className="library-header">
        <div>
          <h1 className="library-title">Local Library</h1>
          <p className="library-subtitle">
            Original audio files and synced lyrics saved in your browser&apos;s IndexedDB. Nothing leaves your device.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span className="chip tabular">
            <HardDrive size={12} />
            {formatBytes(totalTrackBytes)} audio
            {storageUsage !== undefined && storageQuota !== undefined && storageQuota > 0
              ? ` · ${formatBytes(storageUsage)} used`
              : ''}
          </span>

          {tracks.length > 0 && !confirmClear && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={13} />
              Clear all
            </button>
          )}
          {confirmClear && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ background: 'rgba(239,68,68,0.18)', borderColor: 'rgba(239,68,68,0.45)', color: '#fecaca' }}
                onClick={() => {
                  setConfirmClear(false);
                  onClearAll();
                }}
              >
                Confirm delete
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </button>
            </div>
          )}

          <button type="button" className="btn btn-primary btn-sm" onClick={onGoToUpload}>
            <Upload size={13} />
            Upload track
          </button>
        </div>
      </div>

      {tracks.length === 0 ? (
        <div className="library-empty">
          <Music2 size={28} style={{ color: 'var(--text-muted)' }} />
          <div style={{ fontSize: 16, fontWeight: 500, color: 'var(--text-primary)' }}>
            No saved tracks yet
          </div>
          <p style={{ margin: 0, fontSize: 13.5, maxWidth: 420, color: 'var(--text-muted)' }}>
            Upload a FLAC, MP3, WAV, or M4A file in Studio. Once transcribed, your raw audio and synced lyrics stay saved here for instant replay.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={onGoToUpload}>
            Go to Studio
          </button>
        </div>
      ) : (
        <div className="library-table" role="table" aria-label="Saved local tracks">
          <div className="library-row head" role="row">
            <span>Track</span>
            <span>Format</span>
            <span>Duration</span>
            <span>Model</span>
            <span>Updated</span>
            <span style={{ textAlign: 'right' }}>Actions</span>
          </div>
          {tracks.map((track) => {
            const isCurrent = track.id === activeTrackId;
            return (
              <div key={track.id} className="library-row" role="row">
                <button
                  type="button"
                  className="library-track-btn"
                  onClick={() => onOpenTrack(track.id)}
                >
                  <span className="library-track-name">
                    {track.title}{' '}
                    {isCurrent && (
                      <span
                        className="chip chip-accent"
                        style={{ marginLeft: 6, verticalAlign: 'middle' }}
                      >
                        Loaded
                      </span>
                    )}
                  </span>
                  <span className="library-track-file">
                    {track.lineCount} lines · {getLanguageLabel(track.language)} ·{' '}
                    {formatBytes(track.metadata.fileSize)}
                  </span>
                </button>

                <span className="library-cell">
                  <span className="chip">{track.metadata.format}</span>
                </span>
                <span className="library-cell tabular">
                  {formatTime(track.metadata.duration)}
                </span>
                <span className="library-cell">
                  {MODEL_OPTIONS[track.modelId].params}
                </span>
                <span className="library-cell">{formatRelativeDate(track.updatedAt)}</span>

                <div className="library-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onOpenTrack(track.id)}
                  >
                    <Play size={12} fill="currentColor" />
                    Open
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-icon"
                    aria-label={`Delete ${track.title}`}
                    onClick={() => onDeleteTrack(track.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
