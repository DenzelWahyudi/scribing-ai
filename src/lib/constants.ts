import type { AudioFormat, LanguageOption, ModelId, ModelOption } from '../types';

export const MODEL_OPTIONS: Record<ModelId, ModelOption> = {
  nano: {
    id: 'nano',
    repoId: 'onnx-community/cohere-transcribe-2.0-nano-ONNX',
    label: 'Cohere Transcribe 2 Nano',
    shortLabel: 'Nano · 450M',
    params: '450M',
    description: 'Fast local download with native word-level timestamps. Default for desktop and mobile.',
    estimatedSizeFP32MB: 1892,
    estimatedSizeQ4F16MB: 371,
    estimatedSizeQ4MB: 543,
  },
  full: {
    id: 'full',
    repoId: 'onnx-community/cohere-transcribe-2.0-ONNX',
    label: 'Cohere Transcribe 2',
    shortLabel: 'Full · 2B',
    params: '2B',
    description: 'Maximum multilingual accuracy on dense mixes and subtle vocals. Larger download and memory footprint.',
    estimatedSizeFP32MB: 8658,
    estimatedSizeQ4F16MB: 1610,
    estimatedSizeQ4MB: 2280,
  },
};

export const MODEL_ORDER: ModelId[] = ['nano', 'full'];

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'auto', label: 'Auto-detect', nativeLabel: 'Auto' },
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'fr', label: 'French', nativeLabel: 'Français' },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch' },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español' },
  { code: 'it', label: 'Italian', nativeLabel: 'Italiano' },
  { code: 'pt', label: 'Portuguese', nativeLabel: 'Português' },
  { code: 'nl', label: 'Dutch', nativeLabel: 'Nederlands' },
  { code: 'pl', label: 'Polish', nativeLabel: 'Polski' },
  { code: 'el', label: 'Greek', nativeLabel: 'Ελληνικά' },
  { code: 'zh', label: 'Chinese', nativeLabel: '中文' },
  { code: 'ja', label: 'Japanese', nativeLabel: '日本語' },
  { code: 'ko', label: 'Korean', nativeLabel: '한국어' },
  { code: 'vi', label: 'Vietnamese', nativeLabel: 'Tiếng Việt' },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', rtl: true },
];

export const ACCEPTED_EXTENSIONS = ['.flac', '.mp3', '.wav', '.m4a'];

export const SCRIBING_BUNDLE_EXTENSION = '.scribing';

export const ACCEPTED_MIME_TYPES = [
  'audio/flac',
  'audio/x-flac',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
];

export const FORMAT_ACCEPT_ATTR = [
  ...ACCEPTED_EXTENSIONS,
  ...ACCEPTED_MIME_TYPES,
  SCRIBING_BUNDLE_EXTENSION,
].join(',');

export const EXTENSION_TO_FORMAT: Record<string, AudioFormat> = {
  flac: 'FLAC',
  mp3: 'MP3',
  wav: 'WAV',
  m4a: 'M4A',
};

export const TARGET_SAMPLE_RATE = 16000;
export const WAVEFORM_BAR_COUNT = 160;
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

export function isDesktopDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
  };
  const ua = nav.userAgent;
  const isIOS =
    /iP(hone|ad|od)/i.test(ua) ||
    (/Macintosh/i.test(ua) && nav.maxTouchPoints > 1);
  const isMobileOrTabletUA =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(
      ua,
    );
  const isMobileHint = Boolean(nav.userAgentData?.mobile);
  if (isIOS || isMobileOrTabletUA || isMobileHint) {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const coarseOnly =
      window.matchMedia('(pointer: coarse)').matches &&
      !window.matchMedia('(any-pointer: fine)').matches;
    if (coarseOnly) return false;
  }
  return true;
}
