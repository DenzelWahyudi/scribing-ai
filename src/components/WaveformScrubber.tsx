import { useEffect, useRef, useState } from 'react';
import { formatTime } from '../lib/format';
import { findLineAtTime } from '../lib/lyrics';
import type { LyricLine } from '../types';

interface WaveformScrubberProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  lines: LyricLine[];
  onSeek: (time: number) => void;
}

export function WaveformScrubber({
  peaks,
  duration,
  currentTime,
  lines,
  onSeek,
}: WaveformScrubberProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverFraction, setHoverFraction] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [canvasWidth, setCanvasWidth] = useState(0);

  const safePeaks = peaks.length > 0 ? peaks : Array.from({ length: 120 }, () => 0.14);
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => setCanvasWidth(el.clientWidth);
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || canvasWidth <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const height = container.clientHeight || 52;
    canvas.width = Math.round(canvasWidth * dpr);
    canvas.height = Math.round(height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, height);

    const barCount = safePeaks.length;
    const step = canvasWidth / barCount;
    const barWidth = Math.max(1.5, Math.min(3.5, step - 1.8));
    const maxBarHeight = height - 14;
    const centerY = (height - 4) / 2;

    // Draw subtle center baseline
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(0, centerY, canvasWidth, 1);

    for (let i = 0; i < barCount; i++) {
      const frac = i / barCount;
      const amp = Math.max(0.06, Math.min(1, safePeaks[i]));
      const barH = Math.max(3, amp * maxBarHeight);
      const x = i * step + (step - barWidth) / 2;
      const y = centerY - barH / 2;

      const isPlayed = frac <= progress;
      const isHoverPreview =
        hoverFraction !== null &&
        ((frac > progress && frac <= hoverFraction) || (frac >= hoverFraction && frac < progress));

      if (isPlayed) {
        ctx.fillStyle = '#ff5b1f';
      } else if (isHoverPreview) {
        ctx.fillStyle = 'rgba(255, 130, 82, 0.55)';
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      }

      const radius = Math.min(1.5, barWidth / 2);
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barH, radius);
      ctx.fill();
    }

    // Subtle lyric segment start ticks along the bottom edge
    if (duration > 0 && lines.length > 0) {
      ctx.fillStyle = 'rgba(255, 158, 31, 0.45)';
      for (let i = 0; i < lines.length; i++) {
        const tx = (lines[i].start / duration) * canvasWidth;
        if (tx >= 0 && tx <= canvasWidth) {
          ctx.fillRect(tx, height - 3, 1.5, 3);
        }
      }
    }

    // Hover cursor line
    if (hoverFraction !== null) {
      const hx = hoverFraction * canvasWidth;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fillRect(hx, 2, 1, height - 6);
    }

    // Current playhead needle
    const px = progress * canvasWidth;
    ctx.fillStyle = '#f5f5f7';
    ctx.fillRect(Math.max(0, Math.min(canvasWidth - 2, px - 1)), 0, 2, height - 3);
  }, [canvasWidth, safePeaks, progress, hoverFraction, lines, duration]);

  const getFractionFromPointer = (clientX: number): number => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    const frac = getFractionFromPointer(e.clientX);
    setHoverFraction(frac);
    onSeek(frac * duration);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const frac = getFractionFromPointer(e.clientX);
    setHoverFraction(frac);
    if (isDragging && duration > 0) {
      onSeek(frac * duration);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDragging) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setIsDragging(false);
    }
  };

  const hoverTime = hoverFraction !== null && duration > 0 ? hoverFraction * duration : null;
  const hoverLine = hoverTime !== null ? findLineAtTime(lines, hoverTime) : null;
  const tooltipLeft =
    hoverFraction !== null ? `${Math.max(8, Math.min(92, hoverFraction * 100))}%` : '0%';

  return (
    <div
      ref={containerRef}
      className="waveform-container"
      role="slider"
      tabIndex={0}
      aria-label="Audio waveform scrubber"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      aria-valuetext={formatTime(currentTime)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        if (!isDragging) setHoverFraction(null);
      }}
      onKeyDown={(e) => {
        if (duration <= 0) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onSeek(Math.min(duration, currentTime + 5));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onSeek(Math.max(0, currentTime - 5));
        }
      }}
    >
      <canvas ref={canvasRef} className="waveform-canvas" />
      {hoverTime !== null && (
        <div className="waveform-tooltip" style={{ left: tooltipLeft }}>
          <span className="ts">{formatTime(hoverTime)}</span>
          {hoverLine && <span>{hoverLine.text}</span>}
        </div>
      )}
    </div>
  );
}
