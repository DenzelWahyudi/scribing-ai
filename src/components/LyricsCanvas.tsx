import { useEffect, useRef } from 'react';
import { AudioLines } from 'lucide-react';
import { formatTime } from '../lib/format';
import type { HighlightMode, LyricLine } from '../types';

interface LyricsCanvasProps {
  lines: LyricLine[];
  activeIndex: number;
  currentTime: number;
  highlightMode: HighlightMode;
  isTranscribing: boolean;
  autoScrollPaused: boolean;
  onPauseAutoScroll: () => void;
  onSeek: (time: number) => void;
}

export function LyricsCanvas({
  lines,
  activeIndex,
  currentTime,
  highlightMode,
  isTranscribing,
  autoScrollPaused,
  onPauseAutoScroll,
  onSeek,
}: LyricsCanvasProps) {
  const lineRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevAutoScrollPausedRef = useRef(autoScrollPaused);
  const programmaticScrollUntilRef = useRef(0);
  const lastScrolledLineIdRef = useRef<string | null>(null);

  // Detect manual user scroll to avoid fighting the user's scroll position.
  useEffect(() => {
    if (autoScrollPaused || lines.length === 0 || activeIndex < 0) return;
    const handleScroll = () => {
      if (Date.now() < programmaticScrollUntilRef.current) return;
      onPauseAutoScroll();
    };
    window.addEventListener('wheel', handleScroll, { passive: true });
    window.addEventListener('touchmove', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('wheel', handleScroll);
      window.removeEventListener('touchmove', handleScroll);
    };
  }, [autoScrollPaused, lines.length, activeIndex, onPauseAutoScroll]);

  useEffect(() => {
    const justResumed = prevAutoScrollPausedRef.current && !autoScrollPaused;
    prevAutoScrollPausedRef.current = autoScrollPaused;
    if (activeIndex < 0 || activeIndex >= lines.length) return;
    const activeLine = lines[activeIndex];
    if (!justResumed && lastScrolledLineIdRef.current === activeLine.id) return;
    lastScrolledLineIdRef.current = activeLine.id;
    if (!autoScrollPaused) {
      const el = lineRefs.current.get(activeLine.id);
      if (!el) return;
      programmaticScrollUntilRef.current = Date.now() + 650;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIndex, lines, autoScrollPaused]);

  if (lines.length === 0) {
    return (
      <div className="empty-lyrics-state">
        <AudioLines size={28} style={{ color: 'var(--text-muted)' }} />
        <p style={{ margin: 0, fontSize: 15, color: 'var(--text-primary)' }}>
          {isTranscribing
            ? 'Listening locally and generating synced lyrics…'
            : 'No lyric lines were detected in this track.'}
        </p>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', maxWidth: 440 }}>
          {isTranscribing
            ? 'You can press play below to listen to the untouched original audio while Cohere Transcribe 2 processes each segment.'
            : 'Try switching between Nano 450M and Full 2B, selecting the track language manually, or checking if the track is instrumental.'}
        </p>
      </div>
    );
  }

  return (
    <div className="lyrics-list" role="region" aria-label="Synced lyrics">
      {lines.map((line, idx) => {
        const isActive = idx === activeIndex;
        const dist = activeIndex >= 0 ? idx - activeIndex : 99;
        let depthClass: string;
        if (isActive) {
          depthClass = 'active';
        } else if (activeIndex >= 0) {
          if (dist < 0) depthClass = Math.abs(dist) <= 1 ? 'past' : 'far';
          else depthClass = dist === 1 ? 'near' : 'far';
        } else {
          depthClass = 'near';
        }

        return (
          <div
            key={line.id}
            ref={(node) => {
              if (node) lineRefs.current.set(line.id, node);
              else lineRefs.current.delete(line.id);
            }}
            role="button"
            tabIndex={0}
            aria-current={isActive ? 'true' : undefined}
            className={`lyric-line-btn ${depthClass}`}
            onClick={() => onSeek(line.start)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSeek(line.start);
              }
            }}
          >
            <span className="lyric-ts">{formatTime(line.start)}</span>
            <span className={`lyric-text ${line.isRtl ? 'rtl' : ''}`}>
              {highlightMode === 'word' && isActive ? (
                line.words.map((word, wIdx) => {
                  const duration = Math.max(0.05, word.end - word.start);
                  let wordClass = 'upcoming';
                  let progressPct = 0;

                  if (currentTime >= word.end) {
                    wordClass = 'sung';
                    progressPct = 100;
                  } else if (currentTime >= word.start) {
                    wordClass = 'singing';
                    progressPct = Math.max(
                      0,
                      Math.min(100, ((currentTime - word.start) / duration) * 100),
                    );
                  }

                  const separator =
                    wIdx < line.words.length - 1 && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(word.text)
                      ? ' '
                      : '';

                  return (
                    <span key={`${line.id}-w-${wIdx}`}>
                      <span
                        className={`lyric-word ${wordClass}`}
                        style={
                          wordClass === 'singing'
                            ? ({ '--word-progress': `${progressPct.toFixed(1)}%` } as React.CSSProperties)
                            : undefined
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          onSeek(word.start);
                        }}
                        title={`Jump to ${formatTime(word.start, true)}`}
                      >
                        {word.text}
                      </span>
                      {separator}
                    </span>
                  );
                })
              ) : (
                line.text
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
