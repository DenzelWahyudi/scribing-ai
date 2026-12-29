import type { LyricLine, TrackRecord } from '../types';

export type ExportFormat = 'lrc' | 'srt' | 'vtt' | 'txt';

function pad(n: number, width = 2): string {
  return Math.floor(Math.max(0, n)).toString().padStart(width, '0');
}

function formatLrcTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe - Math.floor(safe)) * 100);
  return `${pad(mins)}:${pad(secs)}.${pad(centis)}`;
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe - Math.floor(safe)) * 1000);
  return `${pad(hours)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

function formatVttTimestamp(seconds: number): string {
  return formatSrtTimestamp(seconds).replace(',', '.');
}

function getSafeEnd(line: LyricLine, next?: LyricLine): number {
  if (line.end > line.start) {
    return line.end;
  }
  if (next && next.start > line.start) {
    return next.start;
  }
  return line.start + 3;
}

export function exportToLrc(track: Pick<TrackRecord, 'title' | 'lines' | 'metadata'>): string {
  const header = [
    `[ti:${track.title}]`,
    `[by:scribing.ai · Cohere Transcribe 2]`,
    `[length:${formatLrcTimestamp(track.metadata.duration)}]`,
    '',
  ];
  const body = track.lines.map((line) => `[${formatLrcTimestamp(line.start)}]${line.text}`);
  return [...header, ...body].join('\n');
}

export function exportToSrt(lines: LyricLine[]): string {
  return lines
    .map((line, idx) => {
      const end = getSafeEnd(line, lines[idx + 1]);
      return `${idx + 1}\n${formatSrtTimestamp(line.start)} --> ${formatSrtTimestamp(end)}\n${line.text}`;
    })
    .join('\n\n');
}

export function exportToVtt(lines: LyricLine[]): string {
  const cues = lines.map((line, idx) => {
    const end = getSafeEnd(line, lines[idx + 1]);
    return `${formatVttTimestamp(line.start)} --> ${formatVttTimestamp(end)}\n${line.text}`;
  });
  return `WEBVTT\n\n${cues.join('\n\n')}`;
}

export function exportToTxt(lines: LyricLine[]): string {
  return lines.map((line) => line.text).join('\n');
}

export function sanitizeFileName(name: string, fallback = 'export'): string {
  return name.replace(/[<>:"/\\|?*]+/g, '_').trim() || fallback;
}

export function triggerBlobDownload(blob: Blob, fileName: string, revokeDelayMs = 1000): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
}

export function downloadLyrics(
  track: Pick<TrackRecord, 'title' | 'lines' | 'metadata'>,
  format: ExportFormat,
): void {
  let content = '';
  let mime = 'text/plain;charset=utf-8';

  switch (format) {
    case 'lrc':
      content = exportToLrc(track);
      break;
    case 'srt':
      content = exportToSrt(track.lines);
      mime = 'application/x-subrip;charset=utf-8';
      break;
    case 'vtt':
      content = exportToVtt(track.lines);
      mime = 'text/vtt;charset=utf-8';
      break;
    case 'txt':
      content = exportToTxt(track.lines);
      break;
  }

  const safeTitle = sanitizeFileName(track.title, 'lyrics');
  const blob = new Blob([content], { type: mime });
  triggerBlobDownload(blob, `${safeTitle}.${format}`);
}
