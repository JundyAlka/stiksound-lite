import { detectFileMagic, isAudioOrVideoKind, isVisualKind, MAX_AUDIO_BYTES, MAX_VISUAL_BYTES } from './utils/magicBytes.js';
import { formatBytes, ResourceTracker, setupModal, showToast } from './utils/ui.js';
import { loadVisualFile } from './media/visualLoader.js';
import { BgRemover } from './media/bgRemoval.js';
import { AudioEngine } from './media/audioEngine.js';
import { StickerRenderer } from './editor/canvasRenderer.js';
import { attachCropController } from './editor/cropController.js';
import { WaveformTrimmer } from './editor/waveformTrimmer.js';
import { ClipTrimmer, extractGifThumbnails, extractVideoThumbnails } from './editor/clipTrimmer.js';
import { SyncedPlayer } from './editor/player.js';
import { exportStaticWebp, exportThumbnailWebp } from './export/webpExporter.js';
import { detectBestVideoExportMode, exportSoundStickerVideo } from './export/videoExporter.js';
import { initPublicGallery } from './gallery/publicGallery.js';

const visualTracker = new ResourceTracker();
const bgRemover = new BgRemover();
const audioEngine = new AudioEngine();
const renderer = new StickerRenderer();

const defaultVisualCfg = () => ({
  shape: 'square',
  outlineWidth: 0,
  outlineColor: '#FFFFFF',
  shadow: false,
  padding: 0,
  panX: 0,
  panY: 0,
  zoom: 100,
  rotation: 0,
  flipX: false,
  fitMode: 'cover',
  bgFill: '#FFFFFF',
  filter: 'none',
  filterIntensity: 100,
  brightness: 100,
  saturation: 100,
  visualBlur: 0,
  caption: '',
  captionPos: 'bottom',
  captionStyle: 'meme',
  captionSize: 38,
  captionColor: '#FFFFFF',
  captionBlur: 0,
  clipStart: 0,
  clipEnd: 5.0,
  visualSpeed: 1.0,
  visualAutoLoop: true
});

const defaultAudioCfg = () => ({
  maxDuration: 5,
  videoBuffer: null,
  customBuffer: null,
  customName: '',
  videoAudioMode: 'original',
  trimStart: 0,
  trimEnd: 5.0,
  volume: 100,
  muted: false,
  speed: 1.0,
  fadeIn: 0.05,
  fadeOut: 0.08,
  offsetSec: 0,
  mixBalance: 50
});

const state = {
  visual: null,
  visualCfg: defaultVisualCfg(),
  audioCfg: defaultAudioCfg(),
  loop: true,
  draggingCanvas: false,
  eyedropperActive: false,
  lastExportUrl: null,
  lastExportedVideo: null
};

// ---------- Global Undo / Redo History ----------
const HISTORY_LIMIT = 30;
const history = {
  undoStack: [],
  redoStack: []
};

function captureEditSnapshot(includeBg = false) {
  const { videoBuffer, customBuffer, ...audioParams } = state.audioCfg;
  return {
    visualCfg: { ...state.visualCfg },
    audioParams: { ...audioParams },
    bgSnap: includeBg && state.visual?.type === 'image' ? bgRemover.captureSnapshot() : null
  };
}

function updateHistoryButtons() {
  btnUndo.disabled = history.undoStack.length === 0;
  btnRedo.disabled = history.redoStack.length === 0;
}

function pushUndoSnapshot(snap = captureEditSnapshot(false)) {
  history.undoStack.push(snap);
  if (history.undoStack.length > HISTORY_LIMIT) {
    history.undoStack.shift();
  }
  history.redoStack = [];
  updateHistoryButtons();
}

function clearHistory() {
  history.undoStack = [];
  history.redoStack = [];
  updateHistoryButtons();
}

function applySnapshot(snap) {
  state.visualCfg = { ...snap.visualCfg };
  Object.assign(state.audioCfg, snap.audioParams);
  if (snap.bgSnap && state.visual?.type === 'image') {
    bgRemover.restoreSnapshot(snap.bgSnap);
    document.getElementById('btn-bg-undo').classList.toggle('hidden', !bgRemover.canUndo());
  }
  syncVisualInputsFromState();
  syncAudioInputsFromState();
  syncVideoAudioButtons();
  refreshClipTrimmerData();
  refreshWaveformData();
  redrawPreview();
}

function performUndo() {
  if (history.undoStack.length === 0) return;
  const prev = history.undoStack.pop();
  history.redoStack.push(captureEditSnapshot(Boolean(prev.bgSnap)));
  applySnapshot(prev);
  updateHistoryButtons();
  showToast('Perubahan diurungkan', 'info', 1300);
}

function performRedo() {
  if (history.redoStack.length === 0) return;
  const next = history.redoStack.pop();
  history.undoStack.push(captureEditSnapshot(Boolean(next.bgSnap)));
  applySnapshot(next);
  updateHistoryButtons();
  showToast('Perubahan diulangi', 'info', 1300);
}

function bindSliderHistory(el) {
  let beforeSnap = null;
  const startCapture = () => {
    if (!beforeSnap && state.visual) {
      beforeSnap = captureEditSnapshot(false);
    }
  };
  const commitCapture = () => {
    if (beforeSnap) {
      pushUndoSnapshot(beforeSnap);
      beforeSnap = null;
    }
  };
  el.addEventListener('pointerdown', startCapture);
  el.addEventListener('keydown', startCapture);
  el.addEventListener('change', commitCapture);
}

// DOM Elements
const matSection = document.getElementById('mat-section');
const previewCanvas = document.getElementById('preview-canvas');
const previewCtx = previewCanvas.getContext('2d');
const stickerMat = document.getElementById('sticker-mat');
const dropzone = document.getElementById('dropzone');
const canvasStage = document.getElementById('canvas-stage');
const inputVisual = document.getElementById('input-visual');
const inputAudio = document.getElementById('input-audio');
const matQuickTools = document.getElementById('mat-quick-tools');
const badgeKind = document.getElementById('badge-kind');
const btnMatAudioToggle = document.getElementById('btn-mat-audio-toggle');
const labelMatSound = document.getElementById('label-mat-sound');
const uploadLoadingBox = document.getElementById('upload-loading-box');
const uploadLoadingTitle = document.getElementById('upload-loading-title');
const uploadLoadingSub = document.getElementById('upload-loading-sub');
const audioLoadingBanner = document.getElementById('audio-loading-banner');
const audioLoadingText = document.getElementById('audio-loading-text');

function setVisualLoading(active, title = 'Memproses Media...', sub = 'Mohon tunggu sebentar') {
  if (!uploadLoadingBox) return;
  uploadLoadingTitle.textContent = title;
  uploadLoadingSub.textContent = sub;
  uploadLoadingBox.classList.toggle('hidden', !active);
}

function setAudioLoading(active, message = 'Memproses audio...') {
  if (audioLoadingBanner) {
    audioLoadingText.textContent = message;
    audioLoadingBanner.classList.toggle('hidden', !active);
  }
  setVisualLoading(active, 'Memproses Suara...', message);
}

const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnChangeVisual = document.getElementById('btn-change-visual');

const btnPlayMain = document.getElementById('btn-play-main');
const labelPlayMain = document.getElementById('label-play-main');
const btnLoopMain = document.getElementById('btn-loop-main');
const timeCurrent = document.getElementById('time-current');
const timeTotal = document.getElementById('time-total');
const progressFill = document.getElementById('progress-fill');

const clipTrimmerCard = document.getElementById('clip-trimmer-card');
const clipCanvas = document.getElementById('clip-canvas');
const valClipStart = document.getElementById('val-clip-start');
const valClipDur = document.getElementById('val-clip-dur');
const valClipEnd = document.getElementById('val-clip-end');

const miniPlayer = document.getElementById('mini-player');
const btnPlayMini = document.getElementById('btn-play-mini');
const btnLoopMini = document.getElementById('btn-loop-mini');
const miniTime = document.getElementById('mini-time');

const visualEmptyNote = document.getElementById('visual-empty-note');
const visualControls = document.getElementById('visual-controls');
const bgRemoveBox = document.getElementById('bg-remove-box');
const eyedropperBanner = document.getElementById('eyedropper-banner');

const waveformEmpty = document.getElementById('waveform-empty');
const waveformStage = document.getElementById('waveform-stage');
const waveformCanvas = document.getElementById('waveform-canvas');
const audioFilenameEl = document.getElementById('audio-filename');
const wfStartVal = document.getElementById('wf-start-val');
const wfDurVal = document.getElementById('wf-dur-val');
const wfEndVal = document.getElementById('wf-end-val');
const videoAudioBox = document.getElementById('video-audio-box');
const mixBalanceField = document.getElementById('mix-balance-field');

const btnExportVideo = document.getElementById('btn-export-video');
const btnExportWebp = document.getElementById('btn-export-webp');
const exportDurVal = document.getElementById('export-duration-val');
const exportCodecInfo = document.getElementById('export-codec-info');
const exportProgress = document.getElementById('export-progress');
const exportProgressLabel = document.getElementById('export-progress-label');
const exportProgressPct = document.getElementById('export-progress-pct');
const exportProgressFill = document.getElementById('export-progress-fill');
const exportResult = document.getElementById('export-result');
const resultFileInfo = document.getElementById('result-file-info');
const linkRedownload = document.getElementById('link-redownload');
const btnShareResult = document.getElementById('btn-share-result');
const btnPublishRecent = document.getElementById('btn-publish-recent');

const checkPublish = document.getElementById('check-publish');
const publishCreatorWrap = document.getElementById('publish-creator-wrap');
const inputCreator = document.getElementById('input-creator');

const gallery = initPublicGallery();

let siteConfig = {
  adEnabled: false,
  adDurationSec: 7,
  adTitle: 'Sponsor StikSound Lite',
  adText: 'Tunggu sebentar, stiker bersuaramu sedang disiapkan untuk diunduh...',
  adImageUrl: '',
  adLinkUrl: '',
  adCtaText: 'Mau, Klaim Gratis Sekarang ✨'
};

function trackEvent(type, detail = '') {
  fetch('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, detail })
  }).catch(() => {});
}

async function loadSiteConfig(applyDefaults = false) {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) return siteConfig;
    const cfg = await res.json();
    siteConfig = { ...siteConfig, ...cfg };

    const alertEl = document.querySelector('.gallery-alert');
    if (alertEl && cfg.galleryAlertText) {
      alertEl.textContent = cfg.galleryAlertText;
    }
    const donateBtn = document.getElementById('btn-donate');
    if (donateBtn && typeof cfg.showDonateButton === 'boolean') {
      donateBtn.classList.toggle('hidden', !cfg.showDonateButton);
    }
    document.body.classList.toggle('no-public-delete', cfg.allowPublicDelete === false);

    if (applyDefaults && typeof cfg.defaultPublishOn === 'boolean') {
      checkPublish.checked = cfg.defaultPublishOn;
      publishCreatorWrap.classList.toggle('hidden', !checkPublish.checked);
    }
  } catch {
    // ignore offline config fetch
  }
  return siteConfig;
}

loadSiteConfig(true);
trackEvent('visit');

const player = new SyncedPlayer({
  renderer,
  audioEngine,
  bgRemover,
  getState: () => state,
  onTick: (cur, total) => {
    const pct = total > 0 ? Math.min(100, (cur / total) * 100) : 0;
    timeCurrent.textContent = `${cur.toFixed(2)}s`;
    timeTotal.textContent = `${total.toFixed(2)}s`;
    progressFill.style.width = `${pct}%`;
    miniTime.textContent = `${cur.toFixed(2)}s / ${total.toFixed(2)}s`;

    if (getActiveBuffer()) {
      waveformTrimmer.setPlayhead(state.audioCfg.trimStart + cur * state.audioCfg.speed);
    } else {
      waveformTrimmer.setPlayhead(null);
    }

    if (state.visual && state.visual.type !== 'image') {
      const mapped = renderer.mapVisualTime(state.visual, state.visualCfg, cur);
      clipTrimmer.setPlayhead(mapped);
    }
  },
  onStateChange: (isPlaying) => {
    for (const btn of [btnPlayMain, btnPlayMini]) {
      btn.querySelector('.icon-play')?.classList.toggle('hidden', isPlaying);
      btn.querySelector('.icon-pause')?.classList.toggle('hidden', !isPlaying);
    }
    labelPlayMain.textContent = isPlaying ? 'Jeda' : 'Putar';
  }
});

let waveformDragSnap = null;
const waveformTrimmer = new WaveformTrimmer(waveformCanvas, {
  onChange: (startSec, endSec) => {
    if (!waveformDragSnap && state.visual) {
      waveformDragSnap = captureEditSnapshot(false);
    }
    state.audioCfg.trimStart = startSec;
    state.audioCfg.trimEnd = endSec;
    syncAudioLabels();
  }
});
waveformCanvas.addEventListener('pointerup', () => {
  if (waveformDragSnap) {
    pushUndoSnapshot(waveformDragSnap);
    waveformDragSnap = null;
  }
});

let clipDragSnap = null;
const clipTrimmer = new ClipTrimmer(clipCanvas, {
  onDragStart: () => {
    player.stop({ resetTime: false });
    if (state.visual) clipDragSnap = captureEditSnapshot(false);
  },
  onChange: (startSec, endSec, handle) => {
    state.visualCfg.clipStart = startSec;
    state.visualCfg.clipEnd = endSec;
    syncClipLabels();

    const scrubTime = handle === 'end' ? Math.max(startSec, endSec - 0.05) : startSec;
    if (state.visual?.type === 'video' && state.visual.videoEl) {
      const vid = state.visual.videoEl;
      const clamped = Math.min(scrubTime, Math.max(0, vid.duration - 0.03));
      const onSeeked = () => {
        vid.removeEventListener('seeked', onSeeked);
        renderer.render(previewCtx, state, 0, { opaqueBackground: false, bgRemover });
      };
      vid.addEventListener('seeked', onSeeked);
      vid.currentTime = clamped;
    } else if (state.visual?.type === 'animated') {
      renderer.render(previewCtx, state, Math.max(0, (scrubTime - startSec) / state.visualCfg.visualSpeed), {
        opaqueBackground: false,
        bgRemover
      });
    }
    redrawPreview();
  },
  onDragEnd: () => {
    if (clipDragSnap) {
      pushUndoSnapshot(clipDragSnap);
      clipDragSnap = null;
    }
  }
});

function getActiveBuffer() {
  const ac = state.audioCfg;
  if (ac.muted || ac.videoAudioMode === 'mute') return null;
  if (ac.videoAudioMode === 'original' && ac.videoBuffer) return ac.videoBuffer;
  if (ac.customBuffer) return ac.customBuffer;
  return ac.videoBuffer;
}

function redrawPreview() {
  if (!state.visual) return;
  if (!player.playing) {
    player.renderStaticFrame(previewCtx, state.draggingCanvas);
  }
  const dur = player.getEffectiveDuration();
  timeTotal.textContent = `${dur.toFixed(2)}s`;
  exportDurVal.textContent = `${dur.toFixed(2)}s`;
  miniTime.textContent = `${player.currentTime.toFixed(2)}s / ${dur.toFixed(2)}s`;
}

function syncAudioLabels() {
  const buf = getActiveBuffer();
  const ac = state.audioCfg;
  const hasAnyBuffer = Boolean(ac.videoBuffer || ac.customBuffer);
  const soundOn = Boolean(buf) && !ac.muted && ac.videoAudioMode !== 'mute';

  btnMatAudioToggle.classList.toggle('hidden', !hasAnyBuffer);
  btnMatAudioToggle.classList.toggle('active', soundOn);
  btnMatAudioToggle.querySelector('.icon-sound-on')?.classList.toggle('hidden', !soundOn);
  btnMatAudioToggle.querySelector('.icon-sound-off')?.classList.toggle('hidden', soundOn);
  labelMatSound.textContent = soundOn ? 'Suara' : 'Mati';

  if (buf) {
    waveformEmpty.classList.add('hidden');
    waveformStage.classList.remove('hidden');
    wfStartVal.textContent = `${ac.trimStart.toFixed(2)}s`;
    wfEndVal.textContent = `${ac.trimEnd.toFixed(2)}s`;
    wfDurVal.textContent = `${((ac.trimEnd - ac.trimStart) / ac.speed).toFixed(2)}s`;
    audioFilenameEl.textContent =
      ac.videoAudioMode === 'original' && ac.videoBuffer
        ? 'Suara Asli Video'
        : ac.customName || 'Audio Pribadi';
  } else {
    waveformEmpty.classList.remove('hidden');
    waveformStage.classList.add('hidden');
  }

  mixBalanceField.classList.toggle(
    'hidden',
    !(state.visual?.type === 'video' && ac.videoBuffer && ac.customBuffer && ac.videoAudioMode === 'mix')
  );
  redrawPreview();
}

function refreshWaveformData() {
  const buf = getActiveBuffer();
  if (!buf) {
    syncAudioLabels();
    return;
  }
  const maxSpan = state.audioCfg.maxDuration;
  state.audioCfg.trimStart = Math.max(0, Math.min(state.audioCfg.trimStart, Math.max(0, buf.duration - 0.2)));
  state.audioCfg.trimEnd = Math.min(
    buf.duration,
    Math.max(state.audioCfg.trimStart + 0.2, Math.min(state.audioCfg.trimEnd, state.audioCfg.trimStart + maxSpan))
  );
  // Unhide #waveform-stage BEFORE drawing so getBoundingClientRect() has real visible dimensions
  syncAudioLabels();
  const peaks = audioEngine.computePeaks(buf, 140);
  waveformTrimmer.setData({
    peaks,
    durationSec: buf.duration,
    trimStart: state.audioCfg.trimStart,
    trimEnd: state.audioCfg.trimEnd,
    maxDuration: maxSpan
  });
  requestAnimationFrame(() => waveformTrimmer.draw());
}

function refreshClipTrimmerData() {
  if (!state.visual || state.visual.type === 'image') {
    clipTrimmerCard.classList.add('hidden');
    return;
  }
  clipTrimmerCard.classList.remove('hidden');
  const maxAllowed = state.audioCfg.maxDuration;
  const total = Math.max(0.2, state.visual.durationSec);
  state.visualCfg.clipStart = Math.max(0, Math.min(state.visualCfg.clipStart, Math.max(0, total - 0.2)));
  state.visualCfg.clipEnd = Math.min(
    total,
    Math.max(state.visualCfg.clipStart + 0.2, Math.min(state.visualCfg.clipEnd, state.visualCfg.clipStart + maxAllowed))
  );
  syncClipLabels();
  requestAnimationFrame(() => {
    clipTrimmer.setData({
      durationSec: total,
      clipStart: state.visualCfg.clipStart,
      clipEnd: state.visualCfg.clipEnd,
      maxDuration: maxAllowed
    });
  });
}

// ---------- Visual Upload & Initialization ----------
async function handleVisualUpload(file) {
  if (!file) return;
  if (file.size > MAX_VISUAL_BYTES) {
    showToast('File visual maksimal 25 MB.', 'error');
    return;
  }

  const kind = await detectFileMagic(file);
  if (!kind || !isVisualKind(kind)) {
    showToast('Format tidak valid. Gunakan PNG, JPG, WebP, GIF, MP4, MOV, atau WebM.', 'error');
    return;
  }

  player.stop({ resetTime: true });
  visualTracker.disposeAll();
  clearHistory();
  state.eyedropperActive = false;
  eyedropperBanner.classList.add('hidden');

  const isVideoKind = kind === 'mp4' || kind === 'mov' || kind === 'webm';
  const isGifKind = kind === 'gif';
  setVisualLoading(
    true,
    isVideoKind
      ? 'Memuat Video & Mengekstrak Suara...'
      : isGifKind
        ? 'Memproses Frame Animasi GIF...'
        : 'Memuat Gambar ke Kanvas...',
    `${file.name || 'media'} (${formatBytes(file.size)})`
  );

  try {
    await new Promise((r) => setTimeout(r, 20));
    const loaded = await loadVisualFile(file, kind, visualTracker, async (ab) => {
      try {
        setVisualLoading(true, 'Mengekstrak Suara Asli Video...', 'Mengonversi trek audio MP4 ke gelombang suara');
        return await audioEngine.decodeArrayBuffer(ab);
      } catch {
        return null;
      }
    });

    state.visual = loaded;
    state.visualCfg = defaultVisualCfg();
    state.visualCfg.clipStart = 0;
    state.visualCfg.clipEnd = Math.min(loaded.durationSec, state.audioCfg.maxDuration);

    if (loaded.type === 'image') {
      bgRemover.initFromBitmap(loaded.bitmap);
      bgRemoveBox.classList.remove('hidden');
      document.getElementById('btn-bg-undo').classList.add('hidden');
      clipTrimmerCard.classList.add('hidden');
      videoAudioBox.classList.add('hidden');
      badgeKind.textContent = 'Gambar';
      if (!state.audioCfg.customBuffer) {
        state.audioCfg.videoBuffer = null;
        state.audioCfg.videoAudioMode = 'replace';
      }
    } else {
      bgRemoveBox.classList.add('hidden');
      badgeKind.textContent = loaded.type === 'video' ? 'Video' : 'GIF';

      if (loaded.type === 'animated') {
        const thumbs = extractGifThumbnails(loaded.frames, 7);
        clipTrimmer.setThumbnails(thumbs);
      } else {
        clipTrimmer.setThumbnails([]);
        extractVideoThumbnails(loaded.srcUrl, loaded.durationSec, 7).then((thumbs) => {
          if (state.visual === loaded && thumbs.length > 0) {
            clipTrimmer.setThumbnails(thumbs);
          }
        });
      }

      if (loaded.type === 'video') {
        state.audioCfg.videoBuffer = loaded.extractedAudio;
        videoAudioBox.classList.toggle('hidden', !loaded.extractedAudio);
        if (loaded.extractedAudio) {
          state.audioCfg.videoAudioMode = state.audioCfg.customBuffer ? 'mix' : 'original';
          state.audioCfg.trimStart = 0;
          state.audioCfg.trimEnd = Math.min(loaded.extractedAudio.duration, state.audioCfg.maxDuration);
        } else {
          state.audioCfg.videoAudioMode = state.audioCfg.customBuffer ? 'replace' : 'mute';
        }
        syncVideoAudioButtons();
      } else {
        videoAudioBox.classList.add('hidden');
        state.audioCfg.videoBuffer = null;
        if (state.audioCfg.customBuffer) state.audioCfg.videoAudioMode = 'replace';
      }
    }

    matSection.classList.add('has-media');
    dropzone.classList.add('hidden');
    canvasStage.classList.remove('hidden');
    matQuickTools.classList.remove('hidden');
    btnChangeVisual.classList.remove('hidden');
    visualEmptyNote.classList.add('hidden');
    visualControls.classList.remove('hidden');
    btnPlayMain.disabled = false;
    btnExportVideo.disabled = false;
    btnExportWebp.disabled = false;

    syncVisualInputsFromState();
    syncAudioInputsFromState();
    refreshClipTrimmerData();
    refreshWaveformData();
    redrawPreview();
    trackEvent('upload_visual', loaded.type);
    showToast('Media siap diedit!', 'success', 2000);
  } catch (err) {
    showToast(err.message || 'Gagal memuat media.', 'error');
  } finally {
    setVisualLoading(false);
  }
}

async function handleAudioUpload(file) {
  if (!file) return;
  if (file.size > MAX_AUDIO_BYTES) {
    showToast('File audio maksimal 20 MB.', 'error');
    return;
  }

  const kind = await detectFileMagic(file);
  if (!kind || !isAudioOrVideoKind(kind)) {
    showToast('Format audio tidak valid (gunakan MP3, WAV, OGG, M4A, atau MP4/WebM).', 'error');
    return;
  }

  const isVideoContainer = kind === 'mp4' || kind === 'mov' || kind === 'webm';
  const loadingMsg = isVideoContainer
    ? `Mengekstrak & mengonversi suara dari video (${kind.toUpperCase()} → Audio)...`
    : `Memproses & membuat gelombang suara (${file.name || 'audio'})...`;

  setAudioLoading(true, loadingMsg);
  if (isVideoContainer) {
    showToast('Mengonversi suara dari video MP4 ke audio...', 'info', 2200);
  }

  try {
    audioEngine.ensureContext();
    await new Promise((r) => setTimeout(r, 25));
    const buffer = await audioEngine.decodeFile(file);
    state.audioCfg.customBuffer = buffer;
    state.audioCfg.customName = isVideoContainer ? `Audio dari ${file.name || 'Video.mp4'}` : (file.name || 'Audio Pribadi');
    state.audioCfg.muted = false;
    state.audioCfg.trimStart = 0;
    state.audioCfg.trimEnd = Math.min(buffer.duration, state.audioCfg.maxDuration);

    if (state.visual?.type === 'video' && state.audioCfg.videoBuffer) {
      if (state.audioCfg.videoAudioMode === 'original' || state.audioCfg.videoAudioMode === 'mute') {
        state.audioCfg.videoAudioMode = 'replace';
      }
    } else {
      state.audioCfg.videoAudioMode = 'replace';
    }
    syncVideoAudioButtons();
    refreshWaveformData();

    // Ensure visual preview & thumbnail stay visible immediately after audio upload (even when paused)
    if (state.visual) {
      if (state.visual.type === 'video' && state.visual.videoEl && !player.playing) {
        const vid = state.visual.videoEl;
        const targetT = renderer.mapVisualTime(state.visual, state.visualCfg, player.currentTime || 0);
        if (vid.readyState < 2 || !state.visual.hasPosterFrame) {
          await new Promise((resolve) => {
            let settled = false;
            const fin = () => {
              if (settled) return;
              settled = true;
              vid.removeEventListener('seeked', onSeeked);
              clearTimeout(timer);
              resolve();
            };
            const onSeeked = () => requestAnimationFrame(fin);
            const timer = setTimeout(fin, 600);
            vid.addEventListener('seeked', onSeeked);
            try {
              vid.currentTime = Math.min(Math.max(0.01, targetT), Math.max(0, (vid.duration || 1) - 0.02));
            } catch {
              fin();
            }
          });
        }
      }
      redrawPreview();
      requestAnimationFrame(() => redrawPreview());
    }

    trackEvent('upload_audio', kind);
    showToast(
      isVideoContainer
        ? (state.visual
            ? 'Suara berhasil diekstrak dari video MP4!'
            : 'Suara dari video siap! Pilih media di atas untuk visual stiker.')
        : 'Suara berhasil dimuat!',
      'success',
      2400
    );
  } catch {
    showToast('Audio tidak dapat didekode oleh browser.', 'error');
  } finally {
    setAudioLoading(false);
  }
}

// ---------- UI Sync Helpers ----------
function syncVisualInputsFromState() {
  const c = state.visualCfg;
  document.getElementById('range-outline').value = c.outlineWidth;
  document.getElementById('val-outline').textContent = `${c.outlineWidth} px`;
  document.getElementById('range-padding').value = c.padding;
  document.getElementById('val-padding').textContent = `${c.padding} px`;
  document.getElementById('range-zoom').value = c.zoom;
  document.getElementById('val-zoom').textContent = `${c.zoom}%`;
  document.getElementById('range-rotate').value = c.rotation;
  document.getElementById('val-rotate').textContent = `${c.rotation}°`;
  document.getElementById('check-shadow').checked = c.shadow;

  document.getElementById('range-visual-blur').value = c.visualBlur;
  document.getElementById('val-visual-blur').textContent = `${c.visualBlur} px`;
  document.getElementById('input-caption').value = c.caption;
  document.getElementById('range-caption-size').value = c.captionSize;
  document.getElementById('val-caption-size').textContent = `${c.captionSize} px`;
  document.getElementById('range-caption-blur').value = c.captionBlur;
  document.getElementById('val-caption-blur').textContent = `${c.captionBlur} px`;
  document.getElementById('select-caption-pos').value = c.captionPos;
  document.getElementById('select-caption-style').value = c.captionStyle;
  document.getElementById('input-caption-color').value = c.captionColor;
  document.querySelectorAll('#caption-color-swatches .swatch').forEach((s) => {
    s.classList.toggle('active', s.dataset.tcolor?.toLowerCase() === c.captionColor.toLowerCase());
  });

  document.getElementById('range-visual-speed').value = c.visualSpeed;
  document.getElementById('val-visual-speed').textContent = `${c.visualSpeed.toFixed(2)}x`;
  document.getElementById('check-visual-loop').checked = c.visualAutoLoop;
  document.getElementById('btn-fit-cover').textContent = `Mode: ${c.fitMode === 'cover' ? 'Penuh' : 'Fit'}`;

  document.getElementById('input-outline-color').value = c.outlineColor;
  document.querySelectorAll('#outline-swatches .swatch').forEach((s) => {
    s.classList.toggle('active', s.dataset.color?.toLowerCase() === c.outlineColor.toLowerCase());
  });
  document.getElementById('input-bgfill-color').value = c.bgFill;
  document.querySelectorAll('#bgfill-swatches .swatch').forEach((s) => {
    s.classList.toggle('active', s.dataset.bg?.toLowerCase() === c.bgFill.toLowerCase());
  });
  document.querySelectorAll('#shape-buttons .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.shape === c.shape);
  });
  document.querySelectorAll('#filter-buttons .chip-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === c.filter);
  });
  document.getElementById('range-filter-intensity').value = c.filterIntensity;
  document.getElementById('val-filter-intensity').textContent = `${c.filterIntensity}%`;
  document.getElementById('range-brightness').value = c.brightness;
  document.getElementById('val-brightness').textContent = `${c.brightness}%`;
  document.getElementById('range-saturation').value = c.saturation;
  document.getElementById('val-saturation').textContent = `${c.saturation}%`;
}

function syncAudioInputsFromState() {
  const a = state.audioCfg;
  document.getElementById('range-volume').value = a.volume;
  document.getElementById('val-volume').textContent = `${a.volume}%`;
  document.getElementById('range-audio-speed').value = a.speed;
  document.getElementById('val-audio-speed').textContent = `${a.speed.toFixed(2)}x`;
  document.getElementById('range-fade-in').value = a.fadeIn;
  document.getElementById('val-fade-in').textContent = `${a.fadeIn.toFixed(2)}s`;
  document.getElementById('range-fade-out').value = a.fadeOut;
  document.getElementById('val-fade-out').textContent = `${a.fadeOut.toFixed(2)}s`;
  document.getElementById('range-audio-offset').value = a.offsetSec;
  document.getElementById('val-audio-offset').textContent = `${a.offsetSec.toFixed(2)}s`;
  document.getElementById('range-mix-balance').value = a.mixBalance;
  document.getElementById('val-mix-balance').textContent = `${a.mixBalance}%`;
  document.getElementById('btn-mute-audio').textContent = a.muted ? 'Bunyikan Lagi' : 'Bisukan Cepat';
  document.querySelectorAll('#max-dur-toggle .seg-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.max) === a.maxDuration);
  });
}

function syncClipLabels() {
  const c = state.visualCfg;
  valClipStart.textContent = `${c.clipStart.toFixed(2)}s`;
  valClipEnd.textContent = `${c.clipEnd.toFixed(2)}s`;
  valClipDur.textContent = `${((c.clipEnd - c.clipStart) / c.visualSpeed).toFixed(2)}s`;
}

function syncVideoAudioButtons() {
  document.querySelectorAll('#video-audio-mode .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.vmode === state.audioCfg.videoAudioMode);
  });
}

// ---------- Undo / Redo Bindings ----------
btnUndo.addEventListener('click', performUndo);
btnRedo.addEventListener('click', performRedo);
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) performRedo();
    else performUndo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    performRedo();
  }
});

[
  'range-outline',
  'range-padding',
  'range-zoom',
  'range-rotate',
  'range-filter-intensity',
  'range-brightness',
  'range-saturation',
  'range-visual-blur',
  'range-caption-size',
  'range-caption-blur',
  'range-visual-speed',
  'range-volume',
  'range-audio-speed',
  'range-fade-in',
  'range-fade-out',
  'range-audio-offset',
  'range-mix-balance'
].forEach((id) => bindSliderHistory(document.getElementById(id)));

// ---------- Theme & Modals ----------
const htmlEl = document.documentElement;
const savedTheme = localStorage.getItem('stiksound-theme');
if (savedTheme === 'dark' || savedTheme === 'light') {
  htmlEl.setAttribute('data-theme', savedTheme);
}

document.getElementById('btn-theme').addEventListener('click', () => {
  const next = htmlEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  htmlEl.setAttribute('data-theme', next);
  localStorage.setItem('stiksound-theme', next);
});

const waGuideModal = setupModal(
  document.getElementById('modal-wa-guide'),
  document.getElementById('btn-close-wa')
);
document.getElementById('btn-wa-guide').addEventListener('click', () => waGuideModal.open());

// Donate / QRIS Modal
const donateIntro = document.getElementById('donate-intro');
const donateQris = document.getElementById('donate-qris');
const donateModal = setupModal(
  document.getElementById('modal-donate'),
  document.getElementById('btn-close-donate'),
  () => {
    donateIntro.classList.remove('hidden');
    donateQris.classList.add('hidden');
  }
);
document.getElementById('btn-donate').addEventListener('click', () => {
  donateIntro.classList.remove('hidden');
  donateQris.classList.add('hidden');
  donateModal.open();
});
document.getElementById('btn-open-qris').addEventListener('click', () => {
  donateIntro.classList.add('hidden');
  donateQris.classList.remove('hidden');
});
document.getElementById('btn-qris-back').addEventListener('click', () => {
  donateQris.classList.add('hidden');
  donateIntro.classList.remove('hidden');
});

// Header Sound ON/OFF Toggle
btnMatAudioToggle.addEventListener('click', () => {
  if (!state.audioCfg.videoBuffer && !state.audioCfg.customBuffer) return;
  pushUndoSnapshot();
  state.audioCfg.muted = !state.audioCfg.muted;
  if (!state.audioCfg.muted && state.audioCfg.videoAudioMode === 'mute') {
    state.audioCfg.videoAudioMode = state.audioCfg.customBuffer ? 'replace' : 'original';
  }
  syncAudioInputsFromState();
  syncVideoAudioButtons();
  refreshWaveformData();
  if (player.playing) {
    player.play(previewCtx, { triggerPop: false });
  }
});

// ---------- Dropzone, Paste & File Pickers ----------
document.getElementById('btn-pick-visual').addEventListener('click', (e) => {
  e.stopPropagation();
  inputVisual.click();
});
btnChangeVisual.addEventListener('click', () => inputVisual.click());
dropzone.addEventListener('click', () => inputVisual.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    inputVisual.click();
  }
});

inputVisual.addEventListener('change', () => {
  const f = inputVisual.files?.[0];
  inputVisual.value = '';
  if (f) handleVisualUpload(f);
});

stickerMat.addEventListener('dragover', (e) => {
  e.preventDefault();
  stickerMat.classList.add('drag-over');
});
stickerMat.addEventListener('dragleave', () => stickerMat.classList.remove('drag-over'));
stickerMat.addEventListener('drop', (e) => {
  e.preventDefault();
  stickerMat.classList.remove('drag-over');
  const f = e.dataTransfer?.files?.[0];
  if (f) handleVisualUpload(f);
});

window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) {
        if (f.type.startsWith('audio/')) handleAudioUpload(f);
        else handleVisualUpload(f);
        break;
      }
    }
  }
});

document.getElementById('btn-paste-visual').addEventListener('click', async (e) => {
  e.stopPropagation();
  if (!navigator.clipboard?.read) {
    showToast('Gunakan Ctrl+V / Cmd+V untuk menempel gambar.', 'info');
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith('image/'));
      if (imgType) {
        const blob = await item.getType(imgType);
        handleVisualUpload(new File([blob], 'paste.png', { type: imgType }));
        return;
      }
    }
    showToast('Tidak ada gambar di clipboard.', 'info');
  } catch {
    showToast('Tekan Ctrl+V / Cmd+V untuk menempel.', 'info');
  }
});

// ---------- Crop Gestures & Per-Section Resets ----------
let canvasDragSnap = null;
attachCropController(previewCanvas, {
  hasVisual: () => Boolean(state.visual),
  getCfg: () => state.visualCfg,
  isEyedropperActive: () => state.eyedropperActive,
  setDragging: (flag) => {
    if (flag && !canvasDragSnap && state.visual) {
      canvasDragSnap = captureEditSnapshot(false);
    } else if (!flag && canvasDragSnap) {
      const moved =
        canvasDragSnap.visualCfg.panX !== state.visualCfg.panX ||
        canvasDragSnap.visualCfg.panY !== state.visualCfg.panY ||
        canvasDragSnap.visualCfg.zoom !== state.visualCfg.zoom;
      if (moved) pushUndoSnapshot(canvasDragSnap);
      canvasDragSnap = null;
    }
    state.draggingCanvas = flag;
    redrawPreview();
  },
  onTransform: (patch) => {
    Object.assign(state.visualCfg, patch);
    if (patch.zoom !== undefined) {
      document.getElementById('range-zoom').value = state.visualCfg.zoom;
      document.getElementById('val-zoom').textContent = `${state.visualCfg.zoom}%`;
    }
    redrawPreview();
  },
  onDoubleTapReset: () => {
    pushUndoSnapshot();
    state.visualCfg.panX = 0;
    state.visualCfg.panY = 0;
    state.visualCfg.zoom = 100;
    state.visualCfg.rotation = 0;
    syncVisualInputsFromState();
    redrawPreview();
    showToast('Posisi di-reset ke tengah', 'info', 1400);
  },
  onTapTogglePlay: () => togglePlayback(true),
  onEyedropPick: (cx, cy) => {
    if (!state.visual || state.visual.type !== 'image') return;
    const c = state.visualCfg;
    const inset = c.padding + c.outlineWidth;
    const boxSize = Math.max(64, 512 - inset * 2);
    const srcW = state.visual.width;
    const srcH = state.visual.height;
    const baseScale = c.fitMode === 'cover'
      ? Math.max(boxSize / srcW, boxSize / srcH)
      : Math.min(boxSize / srcW, boxSize / srcH);
    const finalScale = baseScale * (c.zoom / 100);

    const dx = cx - (256 + c.panX);
    const dy = cy - (256 + c.panY);
    const rad = (-c.rotation * Math.PI) / 180;
    const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
    const bx = (c.flipX ? -rx : rx) / finalScale + srcW / 2;
    const by = ry / finalScale + srcH / 2;

    const snap = captureEditSnapshot(true);
    const tol = Number(document.getElementById('range-bg-tol').value);
    const ok = bgRemover.removeAtPoint(bx, by, tol);
    if (ok) {
      pushUndoSnapshot(snap);
      document.getElementById('btn-bg-undo').classList.remove('hidden');
      redrawPreview();
    } else {
      showToast('Ketuk area warna latar yang masih terlihat.', 'info', 1800);
    }
  }
});

// Top-right Reset buttons for every adjustment section
document.getElementById('btn-reset-crop').addEventListener('click', () => {
  pushUndoSnapshot();
  state.visualCfg.panX = 0;
  state.visualCfg.panY = 0;
  state.visualCfg.zoom = 100;
  state.visualCfg.rotation = 0;
  state.visualCfg.flipX = false;
  state.visualCfg.fitMode = 'cover';
  syncVisualInputsFromState();
  redrawPreview();
  showToast('Crop & posisi di-reset', 'info', 1400);
});

document.getElementById('btn-reset-text-blur').addEventListener('click', () => {
  pushUndoSnapshot();
  const def = defaultVisualCfg();
  state.visualCfg.visualBlur = def.visualBlur;
  state.visualCfg.caption = def.caption;
  state.visualCfg.captionSize = def.captionSize;
  state.visualCfg.captionColor = def.captionColor;
  state.visualCfg.captionBlur = def.captionBlur;
  state.visualCfg.captionPos = def.captionPos;
  state.visualCfg.captionStyle = def.captionStyle;
  syncVisualInputsFromState();
  redrawPreview();
  showToast('Teks & blur di-reset', 'info', 1400);
});

document.getElementById('btn-reset-style').addEventListener('click', () => {
  pushUndoSnapshot();
  const def = defaultVisualCfg();
  state.visualCfg.shape = def.shape;
  state.visualCfg.outlineWidth = def.outlineWidth;
  state.visualCfg.outlineColor = def.outlineColor;
  state.visualCfg.padding = def.padding;
  state.visualCfg.shadow = def.shadow;
  syncVisualInputsFromState();
  redrawPreview();
  showToast('Bentuk & tepian di-reset', 'info', 1400);
});

document.getElementById('btn-reset-bg').addEventListener('click', () => {
  const snap = captureEditSnapshot(true);
  if (bgRemover.resetAll()) {
    pushUndoSnapshot(snap);
    document.getElementById('btn-bg-undo').classList.toggle('hidden', !bgRemover.canUndo());
    redrawPreview();
    showToast('Latar dikembalikan ke asli', 'info', 1400);
  }
});

document.getElementById('btn-reset-more').addEventListener('click', () => {
  pushUndoSnapshot();
  const def = defaultVisualCfg();
  state.visualCfg.filter = def.filter;
  state.visualCfg.filterIntensity = def.filterIntensity;
  state.visualCfg.brightness = def.brightness;
  state.visualCfg.saturation = def.saturation;
  state.visualCfg.bgFill = def.bgFill;
  syncVisualInputsFromState();
  redrawPreview();
  showToast('Filter & warna di-reset', 'info', 1400);
});

document.getElementById('btn-reset-clip').addEventListener('click', () => {
  if (!state.visual) return;
  pushUndoSnapshot();
  state.visualCfg.clipStart = 0;
  state.visualCfg.clipEnd = Math.min(state.visual.durationSec, state.audioCfg.maxDuration);
  state.visualCfg.visualSpeed = 1.0;
  state.visualCfg.visualAutoLoop = true;
  syncVisualInputsFromState();
  refreshClipTrimmerData();
  redrawPreview();
  showToast('Klip video/GIF di-reset', 'info', 1400);
});

document.getElementById('btn-reset-audio-trim').addEventListener('click', () => {
  const buf = getActiveBuffer();
  if (!buf) return;
  pushUndoSnapshot();
  state.audioCfg.trimStart = 0;
  state.audioCfg.trimEnd = Math.min(buf.duration, state.audioCfg.maxDuration);
  refreshWaveformData();
  showToast('Potongan suara di-reset', 'info', 1400);
});

// ---------- Visual Controls ----------
document.getElementById('shape-buttons').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-shape]');
  if (!btn) return;
  pushUndoSnapshot();
  state.visualCfg.shape = btn.dataset.shape;
  syncVisualInputsFromState();
  redrawPreview();
});

document.getElementById('range-outline').addEventListener('input', (e) => {
  state.visualCfg.outlineWidth = Number(e.target.value);
  document.getElementById('val-outline').textContent = `${state.visualCfg.outlineWidth} px`;
  redrawPreview();
});

document.getElementById('range-padding').addEventListener('input', (e) => {
  state.visualCfg.padding = Number(e.target.value);
  document.getElementById('val-padding').textContent = `${state.visualCfg.padding} px`;
  redrawPreview();
});

document.getElementById('outline-swatches').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-color]');
  if (!sw) return;
  pushUndoSnapshot();
  state.visualCfg.outlineColor = sw.dataset.color;
  syncVisualInputsFromState();
  redrawPreview();
});

document.getElementById('input-outline-color').addEventListener('change', () => {
  pushUndoSnapshot();
});
document.getElementById('input-outline-color').addEventListener('input', (e) => {
  state.visualCfg.outlineColor = e.target.value;
  document.querySelectorAll('#outline-swatches .swatch').forEach((s) => s.classList.remove('active'));
  redrawPreview();
});

document.getElementById('check-shadow').addEventListener('change', (e) => {
  pushUndoSnapshot();
  state.visualCfg.shadow = e.target.checked;
  redrawPreview();
});

document.getElementById('range-zoom').addEventListener('input', (e) => {
  state.visualCfg.zoom = Number(e.target.value);
  document.getElementById('val-zoom').textContent = `${state.visualCfg.zoom}%`;
  redrawPreview();
});

document.getElementById('range-rotate').addEventListener('input', (e) => {
  state.visualCfg.rotation = Number(e.target.value);
  document.getElementById('val-rotate').textContent = `${state.visualCfg.rotation}°`;
  redrawPreview();
});

document.getElementById('btn-fit-cover').addEventListener('click', () => {
  pushUndoSnapshot();
  state.visualCfg.fitMode = state.visualCfg.fitMode === 'cover' ? 'contain' : 'cover';
  syncVisualInputsFromState();
  redrawPreview();
});

document.getElementById('btn-rotate-90').addEventListener('click', () => {
  pushUndoSnapshot();
  let next = state.visualCfg.rotation + 90;
  if (next > 180) next -= 360;
  state.visualCfg.rotation = next;
  syncVisualInputsFromState();
  redrawPreview();
});

document.getElementById('btn-flip-x').addEventListener('click', () => {
  pushUndoSnapshot();
  state.visualCfg.flipX = !state.visualCfg.flipX;
  redrawPreview();
});

// Visual Blur + Text + Text Blur Controls
document.getElementById('range-visual-blur').addEventListener('input', (e) => {
  state.visualCfg.visualBlur = Number(e.target.value);
  document.getElementById('val-visual-blur').textContent = `${state.visualCfg.visualBlur} px`;
  redrawPreview();
});

document.getElementById('range-caption-size').addEventListener('input', (e) => {
  state.visualCfg.captionSize = Number(e.target.value);
  document.getElementById('val-caption-size').textContent = `${state.visualCfg.captionSize} px`;
  redrawPreview();
});

document.getElementById('range-caption-blur').addEventListener('input', (e) => {
  state.visualCfg.captionBlur = Number(e.target.value);
  document.getElementById('val-caption-blur').textContent = `${state.visualCfg.captionBlur} px`;
  redrawPreview();
});

document.getElementById('caption-color-swatches').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-tcolor]');
  if (!sw) return;
  pushUndoSnapshot();
  state.visualCfg.captionColor = sw.dataset.tcolor;
  syncVisualInputsFromState();
  redrawPreview();
});

document.getElementById('input-caption-color').addEventListener('change', () => {
  pushUndoSnapshot();
});
document.getElementById('input-caption-color').addEventListener('input', (e) => {
  state.visualCfg.captionColor = e.target.value;
  document.querySelectorAll('#caption-color-swatches .swatch').forEach((s) => s.classList.remove('active'));
  redrawPreview();
});

let captionBeforeSnap = null;
const captionInput = document.getElementById('input-caption');
captionInput.addEventListener('focus', () => {
  if (state.visual) captionBeforeSnap = captureEditSnapshot(false);
});
captionInput.addEventListener('blur', () => {
  if (captionBeforeSnap && captionBeforeSnap.visualCfg.caption !== state.visualCfg.caption) {
    pushUndoSnapshot(captionBeforeSnap);
  }
  captionBeforeSnap = null;
});
captionInput.addEventListener('input', (e) => {
  state.visualCfg.caption = e.target.value;
  redrawPreview();
});

document.getElementById('select-caption-pos').addEventListener('change', (e) => {
  pushUndoSnapshot();
  state.visualCfg.captionPos = e.target.value;
  redrawPreview();
});

document.getElementById('select-caption-style').addEventListener('change', (e) => {
  pushUndoSnapshot();
  state.visualCfg.captionStyle = e.target.value;
  redrawPreview();
});

// BG removal controls
document.getElementById('range-bg-tol').addEventListener('input', (e) => {
  document.getElementById('val-bg-tol').textContent = e.target.value;
});

document.getElementById('btn-bg-auto').addEventListener('click', () => {
  const snap = captureEditSnapshot(true);
  const tol = Number(document.getElementById('range-bg-tol').value);
  const changed = bgRemover.autoRemoveCorners(tol);
  if (changed) {
    pushUndoSnapshot(snap);
    document.getElementById('btn-bg-undo').classList.remove('hidden');
    redrawPreview();
    showToast('Latar pinggir dihapus!', 'success', 1600);
  } else {
    showToast('Pinggiran sudah transparan.', 'info', 1600);
  }
});

document.getElementById('btn-bg-eyedropper').addEventListener('click', () => {
  state.eyedropperActive = !state.eyedropperActive;
  eyedropperBanner.classList.toggle('hidden', !state.eyedropperActive);
});

document.getElementById('btn-cancel-eyedropper').addEventListener('click', () => {
  state.eyedropperActive = false;
  eyedropperBanner.classList.add('hidden');
});

document.getElementById('btn-bg-undo').addEventListener('click', () => {
  if (bgRemover.undo()) {
    document.getElementById('btn-bg-undo').classList.toggle('hidden', !bgRemover.canUndo());
    redrawPreview();
  }
});

// Visual Speed & Auto-Loop
document.getElementById('range-visual-speed').addEventListener('input', (e) => {
  state.visualCfg.visualSpeed = Number(e.target.value);
  document.getElementById('val-visual-speed').textContent = `${state.visualCfg.visualSpeed.toFixed(2)}x`;
  syncClipLabels();
  redrawPreview();
});

document.getElementById('check-visual-loop').addEventListener('change', (e) => {
  pushUndoSnapshot();
  state.visualCfg.visualAutoLoop = e.target.checked;
});

// Background fill, filter
document.getElementById('bgfill-swatches').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-bg]');
  if (!sw) return;
  pushUndoSnapshot();
  state.visualCfg.bgFill = sw.dataset.bg;
  syncVisualInputsFromState();
});

document.getElementById('input-bgfill-color').addEventListener('change', () => {
  pushUndoSnapshot();
});
document.getElementById('input-bgfill-color').addEventListener('input', (e) => {
  state.visualCfg.bgFill = e.target.value;
  document.querySelectorAll('#bgfill-swatches .swatch').forEach((s) => s.classList.remove('active'));
});

document.getElementById('filter-buttons').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter]');
  if (!btn) return;
  pushUndoSnapshot();
  state.visualCfg.filter = btn.dataset.filter;
  syncVisualInputsFromState();
  redrawPreview();
});

document.getElementById('range-filter-intensity').addEventListener('input', (e) => {
  state.visualCfg.filterIntensity = Number(e.target.value);
  document.getElementById('val-filter-intensity').textContent = `${state.visualCfg.filterIntensity}%`;
  redrawPreview();
});

document.getElementById('range-brightness').addEventListener('input', (e) => {
  state.visualCfg.brightness = Number(e.target.value);
  document.getElementById('val-brightness').textContent = `${state.visualCfg.brightness}%`;
  redrawPreview();
});

document.getElementById('range-saturation').addEventListener('input', (e) => {
  state.visualCfg.saturation = Number(e.target.value);
  document.getElementById('val-saturation').textContent = `${state.visualCfg.saturation}%`;
  redrawPreview();
});

// ---------- Audio Controls ----------
document.getElementById('btn-pick-audio').addEventListener('click', () => inputAudio.click());
inputAudio.addEventListener('change', () => {
  const f = inputAudio.files?.[0];
  inputAudio.value = '';
  if (f) handleAudioUpload(f);
});

const recBanner = document.getElementById('rec-banner');
const recTimer = document.getElementById('rec-timer');
const labelRec = document.getElementById('label-rec');

document.getElementById('btn-record-mic').addEventListener('click', async () => {
  if (audioEngine.mediaRecorder && audioEngine.mediaRecorder.state === 'recording') {
    audioEngine.stopRecording();
    return;
  }
  try {
    recBanner.classList.remove('hidden');
    labelRec.textContent = 'Stop';
    await audioEngine.startRecording(
      (sec) => {
        recTimer.textContent = `${sec.toFixed(1)}s`;
      },
      async (blob) => {
        recBanner.classList.add('hidden');
        labelRec.textContent = 'Rekam Mic';
        try {
          const buf = await audioEngine.decodeFile(blob);
          state.audioCfg.customBuffer = buf;
          state.audioCfg.customName = 'Rekaman Mic';
          state.audioCfg.muted = false;
          state.audioCfg.trimStart = 0;
          state.audioCfg.trimEnd = Math.min(buf.duration, state.audioCfg.maxDuration);
          if (!state.audioCfg.videoBuffer) state.audioCfg.videoAudioMode = 'replace';
          syncVideoAudioButtons();
          refreshWaveformData();
          showToast('Rekaman suara siap!', 'success', 1800);
        } catch {
          showToast('Gagal memproses rekaman mic.', 'error');
        }
      },
      (err) => {
        recBanner.classList.add('hidden');
        labelRec.textContent = 'Rekam Mic';
        showToast(err.message, 'error');
      }
    );
  } catch (err) {
    recBanner.classList.add('hidden');
    labelRec.textContent = 'Rekam Mic';
    showToast(err.message || 'Akses mikrofon ditolak.', 'error');
  }
});

document.getElementById('btn-stop-rec').addEventListener('click', () => audioEngine.stopRecording());

document.getElementById('video-audio-mode').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-vmode]');
  if (!btn) return;
  pushUndoSnapshot();
  state.audioCfg.videoAudioMode = btn.dataset.vmode;
  state.audioCfg.muted = btn.dataset.vmode === 'mute';
  syncVideoAudioButtons();
  refreshWaveformData();
});

document.getElementById('max-dur-toggle').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-max]');
  if (!btn) return;
  pushUndoSnapshot();
  const max = Number(btn.dataset.max);
  state.audioCfg.maxDuration = max;
  syncAudioInputsFromState();
  refreshClipTrimmerData();
  refreshWaveformData();
});

document.getElementById('btn-clear-audio').addEventListener('click', () => {
  state.audioCfg.customBuffer = null;
  state.audioCfg.customName = '';
  if (state.audioCfg.videoBuffer) {
    state.audioCfg.videoAudioMode = 'original';
  }
  syncVideoAudioButtons();
  refreshWaveformData();
});

document.getElementById('range-volume').addEventListener('input', (e) => {
  state.audioCfg.volume = Number(e.target.value);
  state.audioCfg.muted = state.audioCfg.volume === 0;
  document.getElementById('val-volume').textContent = `${state.audioCfg.volume}%`;
});

document.getElementById('range-audio-speed').addEventListener('input', (e) => {
  state.audioCfg.speed = Number(e.target.value);
  document.getElementById('val-audio-speed').textContent = `${state.audioCfg.speed.toFixed(2)}x`;
  syncAudioLabels();
});

document.getElementById('range-fade-in').addEventListener('input', (e) => {
  state.audioCfg.fadeIn = Number(e.target.value);
  document.getElementById('val-fade-in').textContent = `${state.audioCfg.fadeIn.toFixed(2)}s`;
});

document.getElementById('range-fade-out').addEventListener('input', (e) => {
  state.audioCfg.fadeOut = Number(e.target.value);
  document.getElementById('val-fade-out').textContent = `${state.audioCfg.fadeOut.toFixed(2)}s`;
});

document.getElementById('range-audio-offset').addEventListener('input', (e) => {
  state.audioCfg.offsetSec = Number(e.target.value);
  document.getElementById('val-audio-offset').textContent = `${state.audioCfg.offsetSec.toFixed(2)}s`;
});

document.getElementById('range-mix-balance').addEventListener('input', (e) => {
  state.audioCfg.mixBalance = Number(e.target.value);
  document.getElementById('val-mix-balance').textContent = `${state.audioCfg.mixBalance}%`;
});

document.getElementById('btn-mute-audio').addEventListener('click', () => {
  pushUndoSnapshot();
  state.audioCfg.muted = !state.audioCfg.muted;
  syncAudioInputsFromState();
  syncAudioLabels();
});

document.getElementById('btn-reset-audio').addEventListener('click', () => {
  pushUndoSnapshot();
  const def = defaultAudioCfg();
  state.audioCfg.volume = def.volume;
  state.audioCfg.muted = def.muted;
  state.audioCfg.speed = def.speed;
  state.audioCfg.fadeIn = def.fadeIn;
  state.audioCfg.fadeOut = def.fadeOut;
  state.audioCfg.offsetSec = def.offsetSec;
  state.audioCfg.mixBalance = def.mixBalance;
  syncAudioInputsFromState();
  syncAudioLabels();
  showToast('Efek suara di-reset', 'info', 1400);
});

// ---------- Playback & Sticky Mini-Player ----------
function togglePlayback(triggerPop = false) {
  if (!state.visual) return;
  audioEngine.ensureContext();
  if (player.playing) {
    player.stop({ resetTime: false });
  } else {
    player.play(previewCtx, { triggerPop });
  }
}

function toggleLoop() {
  state.loop = !state.loop;
  for (const b of [btnLoopMain, btnLoopMini]) {
    b.classList.toggle('active', state.loop);
    b.setAttribute('aria-pressed', String(state.loop));
  }
}

btnPlayMain.addEventListener('click', () => togglePlayback(true));
btnPlayMini.addEventListener('click', () => togglePlayback(true));
btnLoopMain.addEventListener('click', toggleLoop);
btnLoopMini.addEventListener('click', toggleLoop);

const matObserver = new IntersectionObserver(
  (entries) => {
    const entry = entries[0];
    const shouldShow = Boolean(state.visual) && !entry.isIntersecting;
    miniPlayer.classList.toggle('hidden', !shouldShow);
  },
  { threshold: 0.1 }
);
matObserver.observe(matSection);

// ---------- Tabs ----------
document.querySelector('.tab-bar').addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (!tab) return;
  const target = tab.dataset.tab;
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = b.dataset.tab === target;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${target}`);
  });
  if (target === 'audio') {
    requestAnimationFrame(() => waveformTrimmer.draw());
  } else if (target === 'visual') {
    requestAnimationFrame(() => clipTrimmer.draw());
  }
});

// ---------- Export & Optional Public Gallery Publish ----------
checkPublish.addEventListener('change', () => {
  publishCreatorWrap.classList.toggle('hidden', !checkPublish.checked);
});

detectBestVideoExportMode().then((res) => {
  exportCodecInfo.textContent = res.label;
});

function makeShortFilename(ext) {
  const code = Math.random().toString(36).slice(2, 6);
  return `stiksound-${code}.${ext}`;
}

function setExportResult(blob, filename, isVideoExport = false) {
  if (state.lastExportUrl) URL.revokeObjectURL(state.lastExportUrl);
  const url = URL.createObjectURL(blob);
  state.lastExportUrl = url;

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();

  linkRedownload.href = url;
  linkRedownload.download = filename;
  resultFileInfo.textContent = `${filename} • ${formatBytes(blob.size)} ✓`;
  exportResult.classList.remove('hidden');

  if (isVideoExport) {
    btnPublishRecent.classList.remove('hidden');
    btnPublishRecent.disabled = false;
    btnPublishRecent.textContent = 'Bagikan ke Terbaru';
  } else {
    btnPublishRecent.classList.add('hidden');
  }

  const fileObj = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
    btnShareResult.classList.remove('hidden');
    btnShareResult.onclick = () => {
      navigator.share({ files: [fileObj], title: 'Stiker StikSound' }).catch(() => {});
    };
  } else {
    btnShareResult.classList.add('hidden');
  }
}

async function publishToPublicGallery(videoBlob, ext, durationSec) {
  if (videoBlob.size > 2.5 * 1024 * 1024) {
    showToast('Ukuran video > 2.5 MB, tidak dapat masuk galeri publik.', 'info');
    return false;
  }

  btnPublishRecent.disabled = true;
  btnPublishRecent.textContent = 'Mengunggah...';
  try {
    const thumbBlob = await exportThumbnailWebp(renderer, state, 0, bgRemover);
    const fd = new FormData();
    fd.append('video', videoBlob, `stiker.${ext}`);
    fd.append('thumb', thumbBlob, 'thumb.webp');
    fd.append('creator', inputCreator.value.trim() || 'Anonim');
    fd.append('durationSec', durationSec.toFixed(2));
    fd.append('isAnimated', String(state.visual?.type !== 'image'));

    const res = await fetch('/api/publish', { method: 'POST', body: fd });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal mengunggah ke galeri.');
    }
    await gallery.refresh();
    if (state.lastExportedVideo) state.lastExportedVideo.published = true;
    btnPublishRecent.textContent = 'Tampil di Terbaru ✓';
    btnPublishRecent.disabled = true;
    showToast('Stiker tampil di galeri "Baru Saja Dibuat"!', 'success');
    return true;
  } catch (err) {
    btnPublishRecent.disabled = false;
    btnPublishRecent.textContent = 'Bagikan ke Terbaru';
    showToast(err.message || 'Gagal membagikan ke galeri.', 'error');
    return false;
  }
}

btnPublishRecent.addEventListener('click', () => {
  if (!state.lastExportedVideo || state.lastExportedVideo.published) return;
  const { blob, ext, durationSec } = state.lastExportedVideo;
  publishToPublicGallery(blob, ext, durationSec);
});

// Pre-Export Sponsor Ad Countdown Gate (5-15s configurable from /admin)
const adModalEl = document.getElementById('modal-pre-export-ad');
const adTitleEl = document.getElementById('ad-modal-title');
const adCountdownEl = document.getElementById('ad-countdown-val');
const adTimerFillEl = document.getElementById('ad-timer-fill');
const adBannerImgEl = document.getElementById('ad-banner-img');
const adBodyTextEl = document.getElementById('ad-body-text');
const adCtaLinkEl = document.getElementById('ad-cta-link');
const btnAdContinue = document.getElementById('btn-ad-continue');

adCtaLinkEl?.addEventListener('click', () => {
  trackEvent('ad_click', siteConfig.adLinkUrl || '');
});

async function runPreExportAdGate() {
  const cfg = await loadSiteConfig(false);
  if (!cfg.adEnabled) return true;

  const dur = Math.max(5, Math.min(15, Number(cfg.adDurationSec) || 7));
  adTitleEl.textContent = cfg.adTitle || 'Sponsor StikSound Lite';
  adBodyTextEl.textContent = cfg.adText || 'Tunggu sebentar, stikermu sedang disiapkan...';

  if (cfg.adImageUrl) {
    adBannerImgEl.src = cfg.adImageUrl;
    adBannerImgEl.classList.remove('hidden');
  } else {
    adBannerImgEl.classList.add('hidden');
  }

  if (cfg.adLinkUrl) {
    adCtaLinkEl.href = cfg.adLinkUrl;
    adCtaLinkEl.textContent = cfg.adCtaText || 'Mau, Klaim Gratis Sekarang ✨';
    adCtaLinkEl.classList.remove('hidden');
  } else {
    adCtaLinkEl.classList.add('hidden');
  }

  adTimerFillEl.style.width = '100%';
  adCountdownEl.textContent = `${dur}d`;
  btnAdContinue.disabled = true;
  btnAdContinue.textContent = `Menyiapkan Ekspor... (${dur}d)`;
  adModalEl.classList.remove('hidden');
  trackEvent('ad_view', cfg.adTitle || 'sponsor');

  return new Promise((resolve) => {
    const started = performance.now();
    const timer = setInterval(() => {
      const elapsed = (performance.now() - started) / 1000;
      const rem = Math.max(0, dur - elapsed);
      const pct = Math.max(0, (rem / dur) * 100);
      adTimerFillEl.style.width = `${pct}%`;
      adCountdownEl.textContent = `${Math.ceil(rem)}d`;

      if (rem <= 0) {
        clearInterval(timer);
        adModalEl.classList.add('hidden');
        resolve(true);
      } else {
        btnAdContinue.textContent = `Menyiapkan Ekspor... (${Math.ceil(rem)}d)`;
      }
    }, 80);
  });
}

btnExportWebp.addEventListener('click', async () => {
  if (!state.visual) return;
  player.stop({ resetTime: false });
  btnExportWebp.disabled = true;
  try {
    await runPreExportAdGate();
    const { blob, sizeBytes } = await exportStaticWebp(renderer, state, player.currentTime, bgRemover);
    state.lastExportedVideo = null;
    setExportResult(blob, makeShortFilename('webp'), false);
    trackEvent('export_webp', formatBytes(sizeBytes));
    showToast(`WebP diekspor (${formatBytes(sizeBytes)} ✓)`, 'success');
  } catch (err) {
    showToast(err.message || 'Gagal mengekspor WebP.', 'error');
  } finally {
    btnExportWebp.disabled = false;
  }
});

btnExportVideo.addEventListener('click', async () => {
  if (!state.visual) return;
  player.stop({ resetTime: true });

  const activeBuf = getActiveBuffer();
  if (!activeBuf) {
    showToast('Belum ada suara aktif! Tambahkan suara di tab "Suara & Trim" agar stikermu bersuara di WA.', 'info', 3400);
    document.querySelector('[data-tab="audio"]')?.click();
    return;
  }

  btnExportVideo.disabled = true;
  btnExportWebp.disabled = true;

  try {
    await runPreExportAdGate();
    exportProgress.classList.remove('hidden');
    exportProgressLabel.textContent = 'Merender stiker video + suara...';
    exportProgressPct.textContent = '0%';
    exportProgressFill.style.width = '0%';

    const dur = player.getEffectiveDuration();
    const { blob, ext } = await exportSoundStickerVideo({
      renderer,
      state,
      bgRemover,
      audioEngine,
      durationSec: dur,
      onProgress: (pct) => {
        exportProgressPct.textContent = `${pct}%`;
        exportProgressFill.style.width = `${pct}%`;
      }
    });

    const fname = makeShortFilename(ext);
    state.lastExportedVideo = { blob, ext, durationSec: dur, published: false };
    setExportResult(blob, fname, true);
    trackEvent('export_mp4', `${dur.toFixed(1)}d • ${formatBytes(blob.size)}`);
    showToast(`Stiker berhasil diunduh (${formatBytes(blob.size)})!`, 'success');

    if (checkPublish.checked) {
      await publishToPublicGallery(blob, ext, dur);
    }
  } catch (err) {
    showToast(err.message || 'Gagal merender stiker video.', 'error');
  } finally {
    exportProgress.classList.add('hidden');
    btnExportVideo.disabled = false;
    btnExportWebp.disabled = false;
  }
});

// Register PWA Service Worker
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
