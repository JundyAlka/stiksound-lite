const toastStack = () => document.getElementById('toast-stack');

/**
 * Show a non-blocking toast notification.
 * @param {string} message
 * @param {'info' | 'success' | 'error'} [type]
 * @param {number} [durationMs]
 */
export function showToast(message, type = 'info', durationMs = 3200) {
  const stack = toastStack();
  if (!stack) return;

  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  stack.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, durationMs);
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(isoString) {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} menit lalu`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} jam lalu`;
  const days = Math.floor(hrs / 24);
  return `${days} hari lalu`;
}

/**
 * Bind accessible modal open/close behavior (Escape + backdrop tap).
 * @param {HTMLElement} modalEl
 * @param {HTMLElement} closeBtn
 * @param {() => void} [onClose]
 */
export function setupModal(modalEl, closeBtn, onClose) {
  const close = () => {
    modalEl.classList.add('hidden');
    onClose?.();
  };
  closeBtn?.addEventListener('click', close);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalEl.classList.contains('hidden')) {
      close();
    }
  });
  return {
    open: () => modalEl.classList.remove('hidden'),
    close
  };
}

/**
 * Tracks object URLs and cleanup callbacks so mobile RAM stays lean.
 */
export class ResourceTracker {
  constructor() {
    this.cleanups = [];
  }

  trackUrl(url) {
    if (url) {
      this.cleanups.push(() => URL.revokeObjectURL(url));
    }
    return url;
  }

  track(fn) {
    if (typeof fn === 'function') this.cleanups.push(fn);
  }

  disposeAll() {
    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop();
      try {
        fn();
      } catch {
        // ignore cleanup error
      }
    }
  }
}
