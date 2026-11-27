import { setupModal, showToast } from '../utils/ui.js';

/**
 * Manage the public 4-grid interactive gallery:
 * - Tap card or sound icon to play/loop video + sound inline
 * - Bottom-left icon to download directly
 * - Top-right icon to delete inappropriate stickers (community moderation)
 */
export function initPublicGallery() {
  const grid = document.getElementById('gallery-grid');
  const emptyEl = document.getElementById('gallery-empty');
  const refreshBtn = document.getElementById('btn-refresh-gallery');

  const delModalEl = document.getElementById('modal-confirm-delete');
  const closeDelBtn = document.getElementById('btn-close-delete');
  const cancelDelBtn = document.getElementById('btn-cancel-delete');
  const confirmDelBtn = document.getElementById('btn-confirm-delete');

  let activeCard = null;
  let activeVideo = null;
  let pendingDeleteItem = null;

  const delModal = setupModal(delModalEl, closeDelBtn, () => {
    pendingDeleteItem = null;
  });
  cancelDelBtn?.addEventListener('click', () => delModal.close());

  confirmDelBtn?.addEventListener('click', async () => {
    if (!pendingDeleteItem) return;
    const targetId = pendingDeleteItem.id;
    confirmDelBtn.disabled = true;
    confirmDelBtn.textContent = 'Menghapus...';
    try {
      const res = await fetch(`/api/recent/${encodeURIComponent(targetId)}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Gagal menghapus stiker.');
      }
      delModal.close();
      stopCurrent();
      await refresh();
      showToast('Stiker dihapus dari galeri.', 'success', 2000);
    } catch (err) {
      showToast(err.message || 'Gagal menghapus stiker.', 'error');
    } finally {
      confirmDelBtn.disabled = false;
      confirmDelBtn.textContent = 'Ya, Hapus';
    }
  });

  function stopCurrent() {
    if (activeVideo) {
      activeVideo.pause();
      activeVideo.removeAttribute('src');
      activeVideo.load();
      activeVideo.classList.add('hidden');
    }
    if (activeCard) {
      activeCard.classList.remove('is-playing', 'is-loading');
      activeCard.querySelector('img')?.classList.remove('hidden');
    }
    activeCard = null;
    activeVideo = null;
  }

  function toggleInlinePlay(card, img, video, item) {
    if (activeCard === card && video && !video.paused) {
      stopCurrent();
      return;
    }

    stopCurrent();
    activeCard = card;
    activeVideo = video;

    video.preload = 'auto';
    video.src = item.videoUrl;
    video.muted = false;
    video.loop = true;
    card.classList.add('is-loading');

    const startPlayback = () => {
      if (activeVideo !== video) return;
      card.classList.remove('is-loading');
      img.classList.add('hidden');
      video.classList.remove('hidden');
      card.classList.add('is-playing');
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => stopCurrent());
        showToast('Ketuk lagi untuk suara.', 'info', 1500);
      });
    };

    // Wait briefly for initial buffer (canplay) so playback starts smooth at full FPS without stuttering
    let started = false;
    const onReady = () => {
      if (started) return;
      started = true;
      clearTimeout(fallbackTimer);
      video.removeEventListener('canplay', onReady);
      startPlayback();
    };
    const fallbackTimer = setTimeout(onReady, 1200);
    video.addEventListener('canplay', onReady);
    video.load();

    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'play_gallery', detail: item.creator || 'Anonim' })
    }).catch(() => {});
  }

  function renderItems(items) {
    stopCurrent();
    grid.innerHTML = '';
    if (!Array.isArray(items) || items.length === 0) {
      emptyEl.classList.remove('hidden');
      return;
    }
    emptyEl.classList.add('hidden');

    for (const item of items.slice(0, 50)) {
      const card = document.createElement('div');
      card.className = 'sticker-card';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Putar stiker oleh ${item.creator}`);

      const thumbBox = document.createElement('div');
      thumbBox.className = 'sticker-thumb-box';

      const img = document.createElement('img');
      img.src = item.thumbUrl;
      img.alt = `Stiker oleh ${item.creator}`;
      img.loading = 'lazy';
      thumbBox.appendChild(img);

      const video = document.createElement('video');
      video.className = 'card-video hidden';
      video.playsInline = true;
      video.loop = true;
      video.preload = 'none';
      thumbBox.appendChild(video);

      // Top-right small delete icon
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'card-del-btn';
      delBtn.setAttribute('aria-label', 'Hapus stiker tidak pantas');
      delBtn.title = 'Hapus stiker';
      delBtn.innerHTML = '✕';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        pendingDeleteItem = item;
        delModal.open();
      });
      thumbBox.appendChild(delBtn);

      // Bottom-left small download icon
      const ext = item.mimeType === 'video/webm' ? 'webm' : 'mp4';
      const dlLink = document.createElement('a');
      dlLink.className = 'card-dl-btn';
      dlLink.href = item.videoUrl;
      dlLink.download = `stiksound-${item.id.slice(0, 4)}.${ext}`;
      dlLink.setAttribute('aria-label', 'Unduh stiker');
      dlLink.title = 'Unduh';
      dlLink.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
      dlLink.addEventListener('click', (e) => e.stopPropagation());
      thumbBox.appendChild(dlLink);

      // Bottom-right small sound/play icon
      const soundBtn = document.createElement('button');
      soundBtn.type = 'button';
      soundBtn.className = 'card-sound-btn';
      soundBtn.setAttribute('aria-label', 'Putar suara stiker');
      soundBtn.title = `Putar (${Number(item.durationSec).toFixed(1)}d)`;
      soundBtn.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
      soundBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleInlinePlay(card, img, video, item);
      });
      thumbBox.appendChild(soundBtn);

      const creatorEl = document.createElement('div');
      creatorEl.className = 'card-creator-mini';
      creatorEl.textContent = item.creator || 'Anonim';

      card.appendChild(thumbBox);
      card.appendChild(creatorEl);

      card.addEventListener('click', () => toggleInlinePlay(card, img, video, item));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleInlinePlay(card, img, video, item);
        }
      });

      grid.appendChild(card);
    }
  }

  async function refresh() {
    try {
      const res = await fetch('/api/recent', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP error');
      const data = await res.json();
      renderItems(data);
    } catch {
      emptyEl.classList.remove('hidden');
    }
  }

  refreshBtn?.addEventListener('click', refresh);
  refresh();

  return { refresh };
}
