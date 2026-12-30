import { MODEL_OPTIONS } from '../lib/constants';
import type { AppView, ModelId } from '../types';

interface TopNavProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  libraryCount: number;
  selectedModel: ModelId;
  isBoosted: boolean;
  webgpuSupported: boolean | null;
  shaderF16Supported: boolean;
  onResetToUpload: () => void;
}

export function TopNav({
  activeView,
  onChangeView,
  libraryCount,
  selectedModel,
  isBoosted,
  webgpuSupported,
  shaderF16Supported,
  onResetToUpload,
}: TopNavProps) {
  const model = MODEL_OPTIONS[selectedModel];
  const modelLabel = isBoosted ? `${model.shortLabel} · FP32` : model.shortLabel;
  const runtimeLabel =
    webgpuSupported === null
      ? 'Probing…'
      : webgpuSupported
        ? shaderF16Supported
          ? 'WebGPU · f16'
          : 'WebGPU'
        : 'WASM';

  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        <button
          type="button"
          className="brand-btn"
          onClick={() => {
            onChangeView('studio');
            onResetToUpload();
          }}
          aria-label="scribing.ai home"
        >
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className="brand-wordmark">
            scribing<span className="brand-accent">.ai</span>
          </span>
        </button>

        <nav className="nav-pills" aria-label="Primary navigation">
          <button
            type="button"
            className={`nav-pill ${activeView === 'studio' ? 'active' : ''}`}
            onClick={() => onChangeView('studio')}
          >
            Studio
          </button>
          <button
            type="button"
            className={`nav-pill ${activeView === 'library' ? 'active' : ''}`}
            onClick={() => onChangeView('library')}
          >
            Library
            {libraryCount > 0 && <span className="nav-count">{libraryCount}</span>}
          </button>
        </nav>

        <div className="nav-status-cluster">
          <span
            className="status-chip status-chip-model"
            title={isBoosted ? `${model.label} (Boost · FP32)` : model.label}
          >
            {modelLabel}
          </span>
          <span
            className="status-chip"
            title={
              webgpuSupported
                ? 'Local GPU acceleration available via WebGPU'
                : 'Running locally via WebAssembly fallback'
            }
          >
            <span
              className={`status-dot ${
                webgpuSupported === null ? '' : webgpuSupported ? 'webgpu' : 'wasm'
              }`}
              aria-hidden="true"
            />
            {runtimeLabel}
          </span>
        </div>
      </div>
    </header>
  );
}
