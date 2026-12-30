# scribing.ai

Browser-local music transcription powered by **Cohere Transcribe 2**. Upload an audio file, generate timestamped lyrics entirely on your device via WebGPU (with WebAssembly fallback), and play back your untouched source audio with synced line-by-line or word-by-word highlighting.

No backend server or audio uploads are required.

## Features

- **100% client-side transcription**: Runs ONNX conversions of Cohere Transcribe 2 in a dedicated Web Worker using `@huggingface/transformers` (Transformers.js v4).
- **Selectable models on desktop and mobile**:
  - **Cohere Transcribe 2 Nano** (`450M`, default) — `onnx-community/cohere-transcribe-2.0-nano-ONNX` (~371 MB `q4f16` / ~543 MB `q4`, or ~1.89 GB `fp32` with desktop **Boost**).
  - **Cohere Transcribe 2** (`2B`) — `onnx-community/cohere-transcribe-2.0-ONNX` (~1.61 GB `q4f16` / ~2.28 GB `q4`, or ~8.66 GB `fp32` with desktop **Boost**).
- **Desktop Boost (`fp32`) mode**: Desktop browsers with WebGPU can toggle **Boost** in Studio or Re-transcribe to prioritize full-precision `fp32` weights (hidden on mobile/tablets). If `fp32` loading or inference fails, the worker falls back to quantized weights with a notice.
- **Supported formats**: `FLAC`, `WAV`, `MP3`, and `M4A`.
- **Uncompressed source playback**: Plays the uploaded `File`/`Blob` directly via `URL.createObjectURL(blob)` with no re-encoding or compression. A separate read-only 16 kHz mono copy is decoded solely for waveform peaks and transcription.
- **Synced lyrics & karaoke toggle**:
  - Line-by-line highlighting by default, with a **Line by line / Word by word** toggle using native word-level timestamps (`return_alignment_logits`).
  - Click any line (or individual word in word mode) to seek immediately.
  - Smooth auto-scroll that pauses when scrolling manually, with a **Jump to playing line** button.
  - Phrase-aware line grouping tuned for sung pauses, plus RTL support for Arabic.
- **Interactive waveform scrubber**: High-DPI canvas waveform with drag/click seeking, lyric-start ticks, hover timestamp/lyric tooltip, playback speed (`0.75×`–`2×`), loop, and volume controls.
- **Multilingual & transcript modes**: Auto-detect or manually pick among 14 languages (English, French, German, Spanish, Italian, Portuguese, Dutch, Polish, Greek, Chinese, Japanese, Korean, Vietnamese, Arabic) and switch between **Clean** and **Verbatim** output.
- **Re-transcribe & export**: Re-run a loaded track with a different model, language, or mode without re-uploading, and export synced lyrics to `.lrc`, `.srt`, `.vtt`, or `.txt` — or export a full **Portable Backup (`.scribing`)** containing the raw audio, metadata, waveform peaks, and synced line/word timestamps.
- **Local library & cross-device sync**: Saves audio blobs, metadata, waveform peaks, and transcripts in browser IndexedDB with storage usage readout, reopen, delete, and clear-all controls. Select individual tracks with checkboxes or export the whole library to a single `.scribing` file via **Export library** / **Export selected** (next to **Upload track**), then drop that `.scribing` file onto the Studio dropzone on another device to import it with duplicate handling (**Skip duplicates**, **Replace existing**, or **Keep both**).
- **Dark-mode-only UI**: Built around a dark carbon technical grid layout with responsive desktop and mobile views.

## How Model Caching Works

- **In memory (RAM / GPU VRAM)**: Only one initialized model session is kept loaded inside the worker (`cachedSession`). Transcribing another song with the same model/settings skips downloading and session initialization. Switching models (e.g., Nano ↔ Full 2B) or triggering a backend fallback disposes the previous session before loading the next one.
- **On disk (Browser Cache Storage)**: `env.useBrowserCache = true` keeps downloaded weights cached across refreshes until the browser evicts storage.
- **Backend selection**: Automatically prefers `webgpu` with `q4f16` when `shader-f16` is available, falling back to `webgpu` `q4`, then `wasm` `q4` if initialization or inference fails. When desktop **Boost** is enabled on WebGPU, `webgpu` `fp32` is tried first before falling back through `q4f16` → `q4` → `wasm` `q4`.

## Portable Backup Format (`.scribing`)

`.scribing` is a zero-dependency binary container designed for moving tracks or whole libraries between browsers/devices without base64 bloat or re-encoding:

1. **Header (16 bytes)**: 8-byte ASCII magic (`SCRIBING`), 4-byte little-endian `uint32` format version (`1`), and 4-byte little-endian `uint32` manifest byte length.
2. **Manifest (UTF-8 JSON)**: `app`, `formatVersion`, `scope` (`track` | `library`), `exportedAt`, and per-track metadata, waveform peaks, line/word timestamps, transcript settings, and audio payload size/MIME type.
3. **Audio payloads**: Raw source audio blobs concatenated sequentially in manifest order.

Export uses lazy `Blob` composition, and parsing uses `file.slice(...)` so the entire backup does not need to be copied into JS heap memory at once; during import, each track is materialized into a standalone `Blob` one at a time before saving to IndexedDB (with canonical MIME normalization) to avoid lazy file-slice pointers on iOS WebKit.

## Keyboard Shortcuts

Inside the Studio player view:

| Key | Action |
| --- | --- |
| `Space` | Play / Pause |
| `←` / `→` | Seek −5s / +5s |
| `↑` / `↓` | Jump to previous / next lyric line |
| `W` | Toggle line-by-line / word-by-word highlighting |
| `L` | Toggle track loop |

## Tech Stack

- React 19, TypeScript 6, Vite 8 (with React Compiler)
- `@huggingface/transformers` (ONNX Runtime Web — WebGPU & WASM)
- `lucide-react`
- Native Web Audio API, Canvas 2D, Web Workers, and IndexedDB

## Project Structure

```text
src/
  components/
    LibraryView.tsx       # IndexedDB saved tracks table, multi-select export & storage readout
    LyricsCanvas.tsx      # Synced line/word lyric rendering & auto-scroll
    PlayerDock.tsx        # Pinned transport bar & shortcuts popover
    StudioView.tsx        # Track header, progress panel, re-transcribe & export (.lrc/.srt/.vtt/.txt/.scribing)
    TopNav.tsx            # Navigation pills & live WebGPU/WASM status badge
    UploadHero.tsx        # Drag-and-drop audio upload & .scribing backup import dock
    WaveformScrubber.tsx  # Interactive high-DPI canvas waveform scrubber
  lib/
    audio.ts              # Format validation, FLAC/WAV header parsing, decoding & peaks
    bundle.ts             # .scribing binary backup encoder, validator & importer
    constants.ts          # Model definitions, 14 languages, accepted formats
    exporters.ts          # LRC, SRT, VTT, and TXT exporters
    format.ts             # Time, byte, duration, date, and language formatters
    lyrics.ts             # Word-to-line phrase grouping & binary-search lookup
    storage.ts            # Typed IndexedDB persistence layer
  workers/
    transcribe.worker.ts  # Cohere Transcribe 2 Web Worker, fallback & caching
  App.tsx                 # App state, audio element, 60fps clock & worker bridge
  index.css               # Dark carbon design system & responsive styles
  types.ts                # Shared TypeScript interfaces & worker message types
vercel.json               # COOP/COEP headers, asset caching & SPA rewrites
vite.config.ts            # ES-module worker config & dev/preview COOP/COEP headers
```

## Development

```bash
npm install
npm run dev
```

Other scripts:

```bash
npm run build   # Type-check with tsc -b and build dist/
npm run preview # Serve dist/ locally with COOP/COEP headers
npm run lint    # Run ESLint
```

## Deployment (Vercel)

This app deploys as a static Vite build with zero backend configuration. [vercel.json](./vercel.json) is preconfigured with:

- `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` (enables `SharedArrayBuffer` for multi-threaded WASM fallback while still allowing Hugging Face CDN model fetches).
- Immutable cache headers for `/assets/*` and SPA fallback rewrites to `/index.html`.

Note: The production bundle includes a ~28.7 MB self-hosted ONNX Runtime WASM binary (`ort-wasm-simd-threaded.asyncify-*.wasm`), which fits within Vercel's static asset limits.

## Notes & Limitations

- Cohere Transcribe 2 is primarily trained for speech recognition rather than singing, so dense instrumentation, heavy reverb, or sustained vocals may produce occasional transcription errors. Selecting the track language explicitly or retrying with **Full 2B** can help on difficult mixes.
- Model files are downloaded directly from Hugging Face on first use (no model weights are bundled in the repo). Large models require significant free RAM/VRAM, especially on mobile devices.
