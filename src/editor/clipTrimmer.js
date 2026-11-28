/**
 * Interactive high-DPI Visual Filmstrip Clip Trimmer for Video & Animated GIFs.
 * Mirrors WaveformTrimmer's touch ergonomics: Start/End handles, draggable window,
 * live playhead, and filmstrip frame thumbnails.
 */
export class ClipTrimmer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ onChange: (startSec: number, endSec: number, activeHandle: string) => void }} callbacks
   */
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;
    this.thumbnails = [];
    this.durationSec = 0;
    this.clipStart = 0;
    this.clipEnd = 0;
    this.maxDuration = 10;
    this.playheadSec = null;
    this.activeHandle = null; // 'start' | 'end' | 'window' | null
    this.dragAnchorX = 0;
    this.dragStart0 = 0;
    this.dragEnd0 = 0;

    this._bindEvents();
    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(() => {
        if (this.durationSec > 0 && this.canvas.getBoundingClientRect().width > 0) {
          this.draw();
        }
      });
      this._ro.observe(this.canvas);
    }
  }

  setData({ thumbnails, durationSec, clipStart, clipEnd, maxDuration }) {
    if (thumbnails !== undefined) this.thumbnails = thumbnails || [];
    this.durationSec = Math.max(0.2, durationSec || 0.2);
    this.maxDuration = maxDuration || 10;
    this.clipStart = clipStart;
    this.clipEnd = clipEnd;
    this.draw();
  }

  setThumbnails(thumbnails) {
    this.thumbnails = thumbnails || [];
    this.draw();
  }

  setPlayhead(sec) {
    this.playheadSec = sec;
    this.draw();
  }

  _secToX(sec, width) {
    return (sec / this.durationSec) * width;
  }

  _xToSec(x, width) {
    return Math.max(0, Math.min(this.durationSec, (x / width) * this.durationSec));
  }

  _bindEvents() {
    const getLocalX = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.durationSec <= 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      const rect = this.canvas.getBoundingClientRect();
      const x = getLocalX(e);
      const sx = this._secToX(this.clipStart, rect.width);
      const ex = this._secToX(this.clipEnd, rect.width);

      const hitRadius = 24;
      if (Math.abs(x - sx) <= hitRadius && Math.abs(x - sx) <= Math.abs(x - ex)) {
        this.activeHandle = 'start';
      } else if (Math.abs(x - ex) <= hitRadius) {
        this.activeHandle = 'end';
      } else if (x > sx && x < ex) {
        this.activeHandle = 'window';
      } else {
        const clicked = this._xToSec(x, rect.width);
        this.activeHandle = clicked < this.clipStart ? 'start' : 'end';
      }

      this.dragAnchorX = x;
      this.dragStart0 = this.clipStart;
      this.dragEnd0 = this.clipEnd;
      this.callbacks.onDragStart?.();
      this._handleDrag(x, rect.width);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.activeHandle) return;
      const rect = this.canvas.getBoundingClientRect();
      this._handleDrag(getLocalX(e), rect.width);
    });

    const stop = () => {
      if (this.activeHandle) {
        this.activeHandle = null;
        this.callbacks.onDragEnd?.();
      }
    };
    this.canvas.addEventListener('pointerup', stop);
    this.canvas.addEventListener('pointercancel', stop);
  }

  _handleDrag(x, width) {
    const minSpan = Math.min(0.2, this.durationSec);
    const maxSpan = Math.min(this.maxDuration, this.durationSec);
    const sec = this._xToSec(x, width);

    if (this.activeHandle === 'start') {
      let nextStart = Math.max(0, Math.min(sec, this.clipEnd - minSpan));
      let nextEnd = this.clipEnd;
      if (nextEnd - nextStart > maxSpan) {
        nextEnd = nextStart + maxSpan;
      }
      this.clipStart = Math.round(nextStart * 100) / 100;
      this.clipEnd = Math.round(nextEnd * 100) / 100;
    } else if (this.activeHandle === 'end') {
      let nextEnd = Math.min(this.durationSec, Math.max(sec, this.clipStart + minSpan));
      let nextStart = this.clipStart;
      if (nextEnd - nextStart > maxSpan) {
        nextStart = nextEnd - maxSpan;
      }
      this.clipStart = Math.round(nextStart * 100) / 100;
      this.clipEnd = Math.round(nextEnd * 100) / 100;
    } else if (this.activeHandle === 'window') {
      const span = this.dragEnd0 - this.dragStart0;
      const dxSec = ((x - this.dragAnchorX) / width) * this.durationSec;
      let nextStart = this.dragStart0 + dxSec;
      nextStart = Math.max(0, Math.min(this.durationSec - span, nextStart));
      this.clipStart = Math.round(nextStart * 100) / 100;
      this.clipEnd = Math.round((nextStart + span) * 100) / 100;
    }

    this.draw();
    this.callbacks.onChange(this.clipStart, this.clipEnd, this.activeHandle);
  }

  draw() {
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width || 320;
    const cssH = rect.height || 64;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    if (this.durationSec <= 0) {
      ctx.restore();
      return;
    }

    // 1. Filmstrip background (sampled thumbnails or fallback rhythmic strip)
    if (this.thumbnails.length > 0) {
      const tileW = cssW / this.thumbnails.length;
      for (let i = 0; i < this.thumbnails.length; i++) {
        const thumb = this.thumbnails[i];
        if (thumb) {
          ctx.drawImage(thumb, i * tileW, 0, tileW + 0.5, cssH);
        }
      }
    } else {
      const bars = 32;
      const step = cssW / bars;
      for (let i = 0; i < bars; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(113, 113, 122, 0.2)' : 'rgba(113, 113, 122, 0.1)';
        ctx.fillRect(i * step + 1, 8, Math.max(2, step - 3), cssH - 16);
      }
    }

    const sx = this._secToX(this.clipStart, cssW);
    const ex = this._secToX(this.clipEnd, cssW);

    // 2. Dim outside trimmed clip range
    ctx.fillStyle = 'rgba(24, 24, 27, 0.58)';
    if (sx > 0) ctx.fillRect(0, 0, sx, cssH);
    if (ex < cssW) ctx.fillRect(ex, 0, cssW - ex, cssH);

    // 3. Top and bottom horizontal rails joining the rounded brackets
    const bw = 15;
    const leftX = Math.max(0, Math.min(cssW - bw * 2, sx));
    const rightX = Math.max(leftX + bw, Math.min(cssW - bw, ex - bw));
    const railW = Math.max(0, rightX - (leftX + bw));

    ctx.fillStyle = '#FACC15';
    if (railW > 0) {
      ctx.fillRect(leftX + bw - 1, 0, railW + 2, 4);
      ctx.fillRect(leftX + bw - 1, cssH - 4, railW + 2, 4);
    }

    // 4. Playhead line
    if (this.playheadSec !== null) {
      const px = Math.max(leftX + bw, Math.min(rightX, this._secToX(this.playheadSec, cssW)));
      ctx.strokeStyle = 'rgba(24, 24, 27, 0.8)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(px, 4);
      ctx.lineTo(px, cssH - 4);
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 4);
      ctx.lineTo(px, cssH - 4);
      ctx.stroke();
    }

    // 5. Rounded-bracket Start & End handles ([ ... ])
    const midY = cssH / 2;
    const drawBracket = (bx, isLeft) => {
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.roundRect(bx, 0, bw, cssH, isLeft ? [10, 0, 0, 10] : [0, 10, 10, 0]);
      ctx.fill();

      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Grip bar inside bracket
      ctx.fillStyle = '#18181B';
      ctx.beginPath();
      ctx.roundRect(bx + bw / 2 - 1.5, midY - 11, 3, 22, 1.5);
      ctx.fill();
    };

    drawBracket(leftX, true);
    drawBracket(rightX, false);
    ctx.restore();
  }
}

/**
 * Sample N small 64x64 filmstrip thumbnails from an Animated GIF/WebP frame list.
 */
export function extractGifThumbnails(frames, count = 7) {
  if (!frames || frames.length === 0) return [];
  const thumbs = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.min(frames.length - 1, Math.floor((i / Math.max(1, count - 1)) * (frames.length - 1)));
    const bmp = frames[idx]?.bitmap;
    if (!bmp) continue;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    const scale = Math.max(64 / bmp.width, 64 / bmp.height);
    const dw = bmp.width * scale;
    const dh = bmp.height * scale;
    ctx.drawImage(bmp, (64 - dw) / 2, (64 - dh) / 2, dw, dh);
    thumbs.push(c);
  }
  return thumbs;
}

/**
 * Sample N small 64x64 filmstrip thumbnails from a cloned hidden <video> so live playback isn't disturbed.
 */
export async function extractVideoThumbnails(srcUrl, durationSec, count = 7) {
  if (!srcUrl || !Number.isFinite(durationSec) || durationSec <= 0) return [];
  const tempVid = document.createElement('video');
  tempVid.muted = true;
  tempVid.playsInline = true;
  tempVid.preload = 'auto';
  tempVid.src = srcUrl;

  try {
    await new Promise((resolve, reject) => {
      const done = () => {
        tempVid.removeEventListener('loadeddata', done);
        tempVid.removeEventListener('error', fail);
        resolve();
      };
      const fail = () => {
        tempVid.removeEventListener('loadeddata', done);
        tempVid.removeEventListener('error', fail);
        reject(new Error('thumb video load failed'));
      };
      tempVid.addEventListener('loadeddata', done);
      tempVid.addEventListener('error', fail);
      setTimeout(done, 3000);
      tempVid.load();
    });

    const thumbs = [];
    const vw = tempVid.videoWidth || 64;
    const vh = tempVid.videoHeight || 64;
    const scale = Math.max(64 / vw, 64 / vh);
    const dw = vw * scale;
    const dh = vh * scale;

    for (let i = 0; i < count; i++) {
      const t = Math.min(Math.max(0, durationSec - 0.05), (i / Math.max(1, count - 1)) * durationSec);
      await new Promise((resolve) => {
        let settled = false;
        const fin = () => {
          if (settled) return;
          settled = true;
          tempVid.removeEventListener('seeked', onSeeked);
          clearTimeout(timer);
          resolve();
        };
        const onSeeked = () => {
          if (typeof tempVid.requestVideoFrameCallback === 'function') {
            let rvfcDone = false;
            const cap = setTimeout(() => {
              if (!rvfcDone) {
                rvfcDone = true;
                fin();
              }
            }, 90);
            tempVid.requestVideoFrameCallback(() => {
              if (!rvfcDone) {
                rvfcDone = true;
                clearTimeout(cap);
                fin();
              }
            });
          } else {
            requestAnimationFrame(() => fin());
          }
        };
        const timer = setTimeout(fin, 900);
        tempVid.addEventListener('seeked', onSeeked);
        tempVid.currentTime = t;
      });

      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      c.getContext('2d').drawImage(tempVid, (64 - dw) / 2, (64 - dh) / 2, dw, dh);
      thumbs.push(c);
    }
    return thumbs;
  } catch {
    return [];
  } finally {
    tempVid.pause();
    tempVid.removeAttribute('src');
    tempVid.load();
  }
}
