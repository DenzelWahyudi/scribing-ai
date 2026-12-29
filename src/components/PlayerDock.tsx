import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Keyboard,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { PLAYBACK_RATES } from '../lib/constants';
import { formatTime } from '../lib/format';
import { WaveformScrubber } from './WaveformScrubber';
import type { LyricLine } from '../types';

interface PlayerDockProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  isLooping: boolean;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  lines: LyricLine[];
  showJumpPill: boolean;
  onJumpToPlayingLine: () => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSkipBy: (delta: number) => void;
  onPrevLine: () => void;
  onNextLine: () => void;
  onToggleLoop: () => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onChangePlaybackRate: (rate: number) => void;
}

export function PlayerDock({
  peaks,
  duration,
  currentTime,
  isPlaying,
  isLooping,
  volume,
  isMuted,
  playbackRate,
  lines,
  showJumpPill,
  onJumpToPlayingLine,
  onTogglePlay,
  onSeek,
  onSkipBy,
  onPrevLine,
  onNextLine,
  onToggleLoop,
  onChangeVolume,
  onToggleMute,
  onChangePlaybackRate,
}: PlayerDockProps) {
  const [showShortcuts, setShowShortcuts] = useState(false);
  const shortcutsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showShortcuts) return;
    const onClickOutside = (e: MouseEvent) => {
      if (shortcutsRef.current && !shortcutsRef.current.contains(e.target as Node)) {
        setShowShortcuts(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [showShortcuts]);

  return (
    <footer className="player-dock" aria-label="Audio playback controls">
      {showJumpPill && (
        <button
          type="button"
          className="jump-current-pill"
          onClick={onJumpToPlayingLine}
        >
          <ArrowDown size={13} />
          Jump to playing line
        </button>
      )}
      <div className="player-dock-inner">
        <WaveformScrubber
          peaks={peaks}
          duration={duration}
          currentTime={currentTime}
          lines={lines}
          onSeek={onSeek}
        />

        <div className="player-controls-row">
          <div className="player-left">
            <div className="player-time">
              {formatTime(currentTime)} <span>/ {formatTime(duration)}</span>
            </div>
            <select
              className="rate-select"
              aria-label="Playback speed"
              value={playbackRate}
              onChange={(e) => onChangePlaybackRate(Number(e.target.value))}
            >
              {PLAYBACK_RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}×
                </option>
              ))}
            </select>
          </div>

          <div className="player-center">
            <button
              type="button"
              className="ctrl-btn"
              aria-label="Previous lyric line"
              title="Previous line (↑)"
              disabled={lines.length === 0}
              onClick={onPrevLine}
            >
              <SkipBack size={16} />
            </button>
            <button
              type="button"
              className="ctrl-btn"
              aria-label="Rewind 5 seconds"
              title="Rewind 5s (←)"
              onClick={() => onSkipBy(-5)}
            >
              <RotateCcw size={16} />
            </button>
            <button
              type="button"
              className="play-btn"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title="Play / Pause (Space)"
              onClick={onTogglePlay}
            >
              {isPlaying ? (
                <Pause size={18} fill="currentColor" strokeWidth={1.8} />
              ) : (
                <Play size={18} fill="currentColor" strokeWidth={1.8} style={{ marginLeft: 2 }} />
              )}
            </button>
            <button
              type="button"
              className="ctrl-btn"
              aria-label="Forward 5 seconds"
              title="Forward 5s (→)"
              onClick={() => onSkipBy(5)}
            >
              <RotateCw size={16} />
            </button>
            <button
              type="button"
              className="ctrl-btn"
              aria-label="Next lyric line"
              title="Next line (↓)"
              disabled={lines.length === 0}
              onClick={onNextLine}
            >
              <SkipForward size={16} />
            </button>
            <button
              type="button"
              className={`ctrl-btn ${isLooping ? 'active' : ''}`}
              aria-label="Toggle loop"
              aria-pressed={isLooping}
              title="Loop track (L)"
              onClick={onToggleLoop}
            >
              <Repeat size={15} />
            </button>
          </div>

          <div className="player-right">
            <button
              type="button"
              className="ctrl-btn"
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              onClick={onToggleMute}
            >
              {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              aria-label="Volume"
              className="volume-slider"
              style={
                {
                  '--vol-pct': `${Math.round((isMuted ? 0 : volume) * 100)}%`,
                } as React.CSSProperties
              }
              onChange={(e) => onChangeVolume(Number(e.target.value))}
            />

            <div className="popover-anchor shortcuts-anchor" ref={shortcutsRef}>
              <button
                type="button"
                className={`ctrl-btn ${showShortcuts ? 'active' : ''}`}
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts"
                onClick={() => setShowShortcuts((prev) => !prev)}
              >
                <Keyboard size={16} />
              </button>
              {showShortcuts && (
                <div
                  className="popover-menu wide"
                  style={{ top: 'auto', bottom: 'calc(100% + 10px)', minWidth: 240 }}
                >
                  <span className="popover-field-label" style={{ marginBottom: 4 }}>
                    Keyboard shortcuts
                  </span>
                  <div className="shortcut-row">
                    <span>Play / Pause</span>
                    <kbd>Space</kbd>
                  </div>
                  <div className="shortcut-row">
                    <span>Seek ±5s</span>
                    <span>
                      <kbd>←</kbd> <kbd>→</kbd>
                    </span>
                  </div>
                  <div className="shortcut-row">
                    <span>Prev / Next line</span>
                    <span>
                      <kbd>↑</kbd> <kbd>↓</kbd>
                    </span>
                  </div>
                  <div className="shortcut-row">
                    <span>Line / Word mode</span>
                    <kbd>W</kbd>
                  </div>
                  <div className="shortcut-row">
                    <span>Toggle loop</span>
                    <kbd>L</kbd>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
