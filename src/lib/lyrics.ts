import type { LyricLine, WordTimestamp } from '../types';

const NO_SPACE_LANGS = new Set(['zh', 'ja']);
const SENTENCE_END_RE = /[.!?。！？؟]["'”’)\]]*$/;
const CLAUSE_END_RE = /[,;:،；：]["'”’)\]]*$/;
const RTL_CHAR_RE = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;

function isNoSpaceLanguage(text: string, language: string | null): boolean {
  if (language && language !== 'auto') {
    return NO_SPACE_LANGS.has(language);
  }
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const cjLetters = text.match(/(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/gu) ?? [];
  return cjLetters.length * 2 > letters.length;
}

function isRtlText(text: string, language: string | null): boolean {
  if (language === 'ar') return true;
  return RTL_CHAR_RE.test(text);
}

/**
 * Normalizes trailing punctuation from raw decoded text back onto aligned words
 * when the aligner's normalizer stripped punctuation marks.
 */
function mergePunctuationFromText(words: WordTimestamp[], rawText: string, noSpace: boolean): WordTimestamp[] {
  if (noSpace || words.length === 0 || !rawText.trim()) return words;
  const rawTokens = rawText.trim().split(/\s+/);
  if (rawTokens.length !== words.length) return words;

  return words.map((word, idx) => {
    const raw = rawTokens[idx];
    const cleanWord = word.text.trim();
    if (!raw || !cleanWord) return word;
    const rawStripped = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
    const wordStripped = cleanWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
    if (rawStripped && rawStripped === wordStripped) {
      return { ...word, text: raw };
    }
    return word;
  });
}

export function createChunkWords(
  rawText: string,
  alignedChunks: { text: string; timestamp: [number, number] }[] | undefined,
  chunkStartSec: number,
  chunkEndSec: number,
  language: string | null,
): WordTimestamp[] {
  const noSpace = isNoSpaceLanguage(rawText, language);

  if (alignedChunks && alignedChunks.length > 0) {
    const baseWords: WordTimestamp[] = alignedChunks
      .map((c) => ({
        text: c.text.trim(),
        start: Math.max(0, Number((chunkStartSec + (c.timestamp?.[0] ?? 0)).toFixed(2))),
        end: Math.max(0, Number((chunkStartSec + (c.timestamp?.[1] ?? c.timestamp?.[0] ?? 0)).toFixed(2))),
      }))
      .filter((w) => w.text.length > 0)
      .map((w) => ({
        ...w,
        end: w.end >= w.start ? w.end : Number((w.start + 0.12).toFixed(2)),
      }));

    if (baseWords.length > 0) {
      return mergePunctuationFromText(baseWords, rawText, noSpace);
    }
  }

  // Graceful fallback if alignment could not run on a very short or noisy chunk.
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const tokens = noSpace ? Array.from(trimmed).filter((c) => c.trim().length > 0) : trimmed.split(/\s+/);
  const safeDuration = Math.max(0.5, chunkEndSec - chunkStartSec);
  const step = safeDuration / Math.max(1, tokens.length);

  return tokens.map((token, idx) => ({
    text: token,
    start: Number((chunkStartSec + idx * step).toFixed(2)),
    end: Number((chunkStartSec + (idx + 1) * step).toFixed(2)),
  }));
}

export function groupWordsIntoLyricLines(
  words: WordTimestamp[],
  language: string | null,
  linePrefix = 'line',
): LyricLine[] {
  if (words.length === 0) return [];

  const sampleText = words.map((w) => w.text).join('');
  const noSpace = isNoSpaceLanguage(sampleText, language);
  const separator = noSpace ? '' : ' ';

  const maxWordsPerLine = noSpace ? 20 : 10;
  const maxCharsPerLine = noSpace ? 24 : 58;

  const lines: LyricLine[] = [];
  let bucket: WordTimestamp[] = [];
  let bucketChars = 0;

  const flush = () => {
    if (bucket.length === 0) return;
    const text = bucket.map((w) => w.text).join(separator).trim();
    if (!text) {
      bucket = [];
      bucketChars = 0;
      return;
    }
    const start = bucket[0].start;
    const end = Math.max(start + 0.25, bucket[bucket.length - 1].end);
    const index = lines.length;
    lines.push({
      id: `${linePrefix}-${index}-${Math.round(start * 100)}`,
      index,
      text,
      start,
      end,
      words: bucket,
      isRtl: isRtlText(text, language),
    });
    bucket = [];
    bucketChars = 0;
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const prev = bucket[bucket.length - 1];

    if (prev) {
      const gap = word.start - prev.end;
      const endsSentence = SENTENCE_END_RE.test(prev.text);
      const endsClause = CLAUSE_END_RE.test(prev.text);
      const projectedChars = bucketChars + separator.length + word.text.length;

      const breakOnLongPause = gap >= 1.65;
      const breakOnPhrasePause = gap >= 0.92 && bucket.length >= 3;
      const breakOnSentence = endsSentence && (bucket.length >= 2 || gap >= 0.45);
      const breakOnClause = endsClause && (gap >= 0.65 || bucket.length >= 7);
      const breakOnLength = bucket.length >= maxWordsPerLine || projectedChars > maxCharsPerLine;

      if (breakOnLongPause || breakOnPhrasePause || breakOnSentence || breakOnClause || breakOnLength) {
        flush();
      }
    }

    bucket.push(word);
    bucketChars += (bucket.length > 1 ? separator.length : 0) + word.text.length;
  }

  flush();
  return lines;
}

/**
 * Binary search to find the active lyric line for the current playback time.
 */
export function findActiveLineIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1;
  if (currentTime < lines[0].start) return -1;

  let low = 0;
  let high = lines.length - 1;
  let candidate = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].start <= currentTime) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (candidate === -1) return -1;

  const line = lines[candidate];
  const next = lines[candidate + 1];
  // Keep line highlighted briefly into short instrumental gaps for natural flow.
  const holdUntil = next ? Math.min(next.start, line.end + 1.8) : line.end + 2.5;
  if (currentTime <= holdUntil) {
    return candidate;
  }
  return candidate;
}

export function findLineAtTime(lines: LyricLine[], time: number): LyricLine | null {
  if (lines.length === 0) return null;
  let low = 0;
  let high = lines.length - 1;
  let candidate = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].start <= time) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (candidate === -1) return null;
  const line = lines[candidate];
  if (time <= line.end + 1.5) return line;
  return null;
}

export function countTotalWords(lines: LyricLine[]): number {
  return lines.reduce((sum, line) => sum + line.words.length, 0);
}
