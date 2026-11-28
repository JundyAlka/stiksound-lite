import { getAnimatedFrameAt } from '../media/visualLoader.js';

const SIZE = 512;

function traceShapePath(ctx, shape, x, y, w, h) {
  ctx.beginPath();
  if (shape === 'circle') {
    ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }

  if (shape === 'square') {
    ctx.rect(x, y, w, h);
    ctx.closePath();
    return;
  }

  // 'rounded' or 'squircle'
  const r = shape === 'squircle' ? Math.min(w, h) * 0.24 : Math.min(w, h) * 0.14;
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

const FILTER_PRESETS = {
  none: { c: 1, s: 1, b: 1, sep: 0, gs: 0, hue: 0 },
  '3gp': { c: 1.18, s: 0.76, b: 0.92, sep: 0.22, gs: 0, hue: 0 },
  buriq: { c: 1.58, s: 1.9, b: 0.95, sep: 0, gs: 0, hue: 0 },
  bloom_dark: { c: 1.24, s: 0.88, b: 0.78, sep: 0, gs: 0, hue: 0 },
  deepfried: { c: 2.15, s: 3.1, b: 1.06, sep: 0, gs: 0, hue: -10 },
  hp2009: { c: 0.92, s: 0.68, b: 0.92, sep: 0.26, gs: 0, hue: 0 },
  horror: { c: 1.78, s: 1.0, b: 0.74, sep: 0, gs: 1, hue: 0 }
};

function buildVisualFilter(cfg) {
  const p = FILTER_PRESETS[cfg.filter] || FILTER_PRESETS.none;
  const t = cfg.filter === 'none' ? 0 : Math.max(0, Math.min(1, (cfg.filterIntensity ?? 100) / 100));
  const userB = Math.max(0.2, (cfg.brightness ?? 100) / 100);
  const userS = Math.max(0, (cfg.saturation ?? 100) / 100);
  const blurPx = Math.max(0, Number(cfg.visualBlur) || 0);

  const c = 1 + (p.c - 1) * t;
  const s = (1 + (p.s - 1) * t) * userS;
  const b = (1 + (p.b - 1) * t) * userB;
  const sep = p.sep * t;
  const gs = p.gs * t;
  const hue = p.hue * t;

  const parts = [];
  if (Math.abs(c - 1) > 0.01) parts.push(`contrast(${c.toFixed(2)})`);
  if (Math.abs(s - 1) > 0.01) parts.push(`saturate(${s.toFixed(2)})`);
  if (Math.abs(b - 1) > 0.01) parts.push(`brightness(${b.toFixed(2)})`);
  if (sep > 0.01) parts.push(`sepia(${sep.toFixed(2)})`);
  if (gs > 0.01) parts.push(`grayscale(${gs.toFixed(2)})`);
  if (Math.abs(hue) > 0.5) parts.push(`hue-rotate(${Math.round(hue)}deg)`);
  if (blurPx > 0) parts.push(`blur(${blurPx}px)`);

  return parts.length > 0 ? parts.join(' ') : 'none';
}

export class StickerRenderer {
  constructor() {
    this.stickerLayer = document.createElement('canvas');
    this.stickerLayer.width = SIZE;
    this.stickerLayer.height = SIZE;
    this.stickerCtx = this.stickerLayer.getContext('2d');

    this.outlineLayer = document.createElement('canvas');
    this.outlineLayer.width = SIZE;
    this.outlineLayer.height = SIZE;
    this.outlineCtx = this.outlineLayer.getContext('2d');

    this.tintLayer = document.createElement('canvas');
    this.tintLayer.width = SIZE;
    this.tintLayer.height = SIZE;
    this.tintCtx = this.tintLayer.getContext('2d');

    this.lowResLayer = document.createElement('canvas');
    this.lowResLayer.width = 72;
    this.lowResLayer.height = 72;
    this.lowResCtx = this.lowResLayer.getContext('2d');

    this.fxLayer = document.createElement('canvas');
    this.fxLayer.width = SIZE;
    this.fxLayer.height = SIZE;
    this.fxCtx = this.fxLayer.getContext('2d');
  }

  /**
   * Compute mapped visual time (seconds) inside trimmed clip taking speed & auto-loop into account.
   */
  mapVisualTime(visual, cfg, playbackTimeSec) {
    if (!visual || visual.type === 'image') return 0;
    const clipStart = Math.max(0, cfg.clipStart);
    const clipEnd = Math.min(visual.durationSec, Math.max(clipStart + 0.2, cfg.clipEnd));
    const clipSpan = Math.max(0.2, clipEnd - clipStart);
    const scaled = playbackTimeSec * cfg.visualSpeed;

    if (cfg.visualAutoLoop) {
      return clipStart + (scaled % clipSpan);
    }
    return clipStart + Math.min(scaled, clipSpan - 0.02);
  }

  /**
   * Render a 512x512 sticker frame onto targetCtx.
   * @param {CanvasRenderingContext2D} targetCtx
   * @param {object} state
   * @param {number} playbackTimeSec
   * @param {{ opaqueBackground?: boolean, showGuides?: boolean, bgRemover?: any }} [opts]
   */
  render(targetCtx, state, playbackTimeSec = 0, opts = {}) {
    const visual = state.visual;
    const cfg = state.visualCfg;

    targetCtx.save();
    targetCtx.clearRect(0, 0, SIZE, SIZE);

    if (opts.opaqueBackground) {
      targetCtx.fillStyle = cfg.bgFill || '#FFFFFF';
      targetCtx.fillRect(0, 0, SIZE, SIZE);
    }

    if (!visual) {
      targetCtx.restore();
      return;
    }

    // Resolve current drawable source
    let drawable = null;
    if (visual.type === 'image') {
      drawable = opts.bgRemover ? opts.bgRemover.getActiveDrawable(visual.bitmap) : visual.bitmap;
    } else if (visual.type === 'animated') {
      const mapped = this.mapVisualTime(visual, cfg, playbackTimeSec);
      drawable = getAnimatedFrameAt(visual.frames, visual.durationSec, mapped);
    } else if (visual.type === 'video') {
      const vid = visual.videoEl;
      const vidReady = Boolean(vid && !vid.seeking && vid.readyState >= 2 && vid.videoWidth > 0);
      if (vidReady) {
        drawable = vid;
        if (visual.posterCtx && visual.posterCanvas && (!visual.hasPosterFrame || !vid.paused)) {
          try {
            visual.posterCtx.clearRect(0, 0, visual.posterCanvas.width, visual.posterCanvas.height);
            visual.posterCtx.drawImage(vid, 0, 0, visual.posterCanvas.width, visual.posterCanvas.height);
            visual.hasPosterFrame = true;
          } catch {
            // ignore snapshot update
          }
        }
      } else if (visual.hasPosterFrame && visual.posterCanvas) {
        drawable = visual.posterCanvas;
      } else if (visual.posterCanvas && (!vid || vid.readyState < 2)) {
        drawable = visual.posterCanvas;
      } else {
        drawable = vid;
      }
    }

    if (!drawable) {
      targetCtx.restore();
      return;
    }

    const pad = Math.max(0, Math.min(80, cfg.padding));
    const outlinePx = Math.max(0, Math.min(28, cfg.outlineWidth));
    const inset = pad + outlinePx;
    const boxSize = Math.max(64, SIZE - inset * 2);

    // 1. Draw transformed & clipped subject onto offscreen stickerLayer
    const sCtx = this.stickerCtx;
    sCtx.save();
    sCtx.clearRect(0, 0, SIZE, SIZE);

    traceShapePath(sCtx, cfg.shape, inset, inset, boxSize, boxSize);
    sCtx.clip();

    // Base cover/fit scaling relative to boxSize
    const srcW = visual.width || 512;
    const srcH = visual.height || 512;
    const baseScale = cfg.fitMode === 'cover'
      ? Math.max(boxSize / srcW, boxSize / srcH)
      : Math.min(boxSize / srcW, boxSize / srcH);
    const finalScale = baseScale * (cfg.zoom / 100);

    sCtx.translate(SIZE / 2 + cfg.panX, SIZE / 2 + cfg.panY);
    sCtx.rotate((cfg.rotation * Math.PI) / 180);
    sCtx.scale(cfg.flipX ? -finalScale : finalScale, finalScale);
    sCtx.filter = buildVisualFilter(cfg);
    sCtx.drawImage(drawable, -srcW / 2, -srcH / 2, srcW, srcH);
    sCtx.filter = 'none';
    this._applyMemePostProcess(sCtx, cfg.filter, (cfg.filterIntensity ?? 100) / 100);
    sCtx.restore();

    // 2. Render die-cut outline + shadow
    targetCtx.save();
    if (cfg.shadow) {
      targetCtx.shadowColor = 'rgba(24, 24, 27, 0.24)';
      targetCtx.shadowBlur = 14;
      targetCtx.shadowOffsetY = 5;
    }

    if (outlinePx > 0) {
      // Build tinted silhouette on tintLayer for true die-cut alpha outline
      const tCtx = this.tintCtx;
      tCtx.save();
      tCtx.clearRect(0, 0, SIZE, SIZE);
      tCtx.drawImage(this.stickerLayer, 0, 0);
      tCtx.globalCompositeOperation = 'source-in';
      tCtx.fillStyle = cfg.outlineColor || '#FFFFFF';
      tCtx.fillRect(0, 0, SIZE, SIZE);
      tCtx.restore();

      const oCtx = this.outlineCtx;
      oCtx.save();
      oCtx.clearRect(0, 0, SIZE, SIZE);
      const steps = outlinePx > 10 ? 16 : 12;
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        oCtx.drawImage(
          this.tintLayer,
          Math.cos(angle) * outlinePx,
          Math.sin(angle) * outlinePx
        );
      }
      oCtx.restore();

      targetCtx.drawImage(this.outlineLayer, 0, 0);
      // Reset shadow before drawing foreground so inner edges stay crisp
      targetCtx.shadowColor = 'transparent';
      targetCtx.shadowBlur = 0;
      targetCtx.shadowOffsetY = 0;
    }

    targetCtx.drawImage(this.stickerLayer, 0, 0);
    targetCtx.restore();

    // 3. Optional meme/caption text
    const caption = (cfg.caption || '').trim();
    if (caption) {
      this._drawCaption(targetCtx, caption, cfg);
    }

    // 4. Optional Rule-of-Thirds crop guides while dragging
    if (opts.showGuides) {
      targetCtx.save();
      targetCtx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      targetCtx.lineWidth = 1.5;
      targetCtx.setLineDash([6, 6]);
      for (const pos of [SIZE / 3, (SIZE * 2) / 3]) {
        targetCtx.beginPath();
        targetCtx.moveTo(pos, 16);
        targetCtx.lineTo(pos, SIZE - 16);
        targetCtx.stroke();

        targetCtx.beginPath();
        targetCtx.moveTo(16, pos);
        targetCtx.lineTo(SIZE - 16, pos);
        targetCtx.stroke();
      }
      targetCtx.restore();
    }

    targetCtx.restore();
  }

  _drawCaption(ctx, text, cfg) {
    ctx.save();
    const pos = cfg.captionPos || 'bottom';
    const style = cfg.captionStyle || 'meme';
    const fontSize = Math.max(18, Math.min(68, Number(cfg.captionSize) || (text.length > 24 ? 30 : 38)));
    const textColor = cfg.captionColor || '#FFFFFF';
    const blurPx = Math.max(0, Math.min(12, Number(cfg.captionBlur) || 0));

    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (blurPx > 0) {
      ctx.filter = `blur(${blurPx}px)`;
    }

    const marginY = Math.max(44, fontSize * 1.15);
    const y = pos === 'top' ? marginY : pos === 'center' ? SIZE / 2 : SIZE - marginY;

    if (style === 'pill') {
      const metrics = ctx.measureText(text);
      const pw = Math.min(SIZE - 36, metrics.width + 32);
      const ph = fontSize + 18;
      const px = (SIZE - pw) / 2;
      const py = y - ph / 2;

      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, 14);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#18181B';
      ctx.stroke();

      ctx.fillStyle = textColor === '#FFFFFF' ? '#18181B' : textColor;
      ctx.fillText(text, SIZE / 2, y, SIZE - 56);
    } else if (style === 'clean') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = textColor;
      ctx.fillText(text, SIZE / 2, y, SIZE - 44);
    } else {
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(6, Math.round(fontSize * 0.22));
      ctx.strokeStyle = '#18181B';
      ctx.strokeText(text, SIZE / 2, y, SIZE - 44);
      ctx.fillStyle = textColor;
      ctx.fillText(text, SIZE / 2, y, SIZE - 44);
    }
    ctx.filter = 'none';
    ctx.restore();
  }

  _applyMemePostProcess(sCtx, filter, intensity = 1) {
    const t = Math.max(0, Math.min(1, intensity));
    if (!filter || filter === 'none' || t <= 0.02) return;

    sCtx.setTransform(1, 0, 0, 1, 0, 0);

    // 1. Low-res / pixelation pass scaled smoothly by filter intensity
    const lowResMap = {
      '3gp': { size: 72, smooth: false },
      buriq: { size: 50, smooth: false },
      deepfried: { size: 112, smooth: false },
      hp2009: { size: 136, smooth: true }
    };
    const low = lowResMap[filter];
    if (low) {
      const targetSize = Math.max(low.size, Math.round(280 - (280 - low.size) * t));
      if (this.lowResLayer.width !== targetSize) {
        this.lowResLayer.width = targetSize;
        this.lowResLayer.height = targetSize;
      }
      this.lowResCtx.clearRect(0, 0, targetSize, targetSize);
      this.lowResCtx.drawImage(this.stickerLayer, 0, 0, targetSize, targetSize);
      sCtx.clearRect(0, 0, SIZE, SIZE);
      sCtx.imageSmoothingEnabled = low.smooth;
      sCtx.drawImage(this.lowResLayer, 0, 0, SIZE, SIZE);
      sCtx.imageSmoothingEnabled = true;
    }

    // 2. Subtle CRT/3GP horizontal scanlines (preserving transparent alpha)
    if (filter === '3gp') {
      sCtx.save();
      sCtx.globalCompositeOperation = 'source-atop';
      sCtx.fillStyle = `rgba(0, 0, 0, ${(0.09 * t).toFixed(3)})`;
      for (let y = 0; y < SIZE; y += 4) {
        sCtx.fillRect(0, y, SIZE, 1);
      }
      sCtx.restore();
    }

    // 3. Soft dark bloom glow (Bloom Gelap)
    if (filter === 'bloom_dark') {
      const fCtx = this.fxCtx;
      fCtx.save();
      fCtx.clearRect(0, 0, SIZE, SIZE);
      fCtx.filter = 'blur(10px) brightness(1.18)';
      fCtx.drawImage(this.stickerLayer, 0, 0);
      fCtx.filter = 'none';
      fCtx.restore();

      sCtx.save();
      sCtx.globalCompositeOperation = 'screen';
      sCtx.globalAlpha = 0.42 * t;
      sCtx.drawImage(this.fxLayer, 0, 0);
      sCtx.restore();
    }

    // 4. Moody dark vignette for Bloom Gelap, HP 2009, and Horror B&W (preserving transparent alpha)
    if (filter === 'bloom_dark' || filter === 'hp2009' || filter === 'horror') {
      const edgeAlpha = (filter === 'hp2009' ? 0.34 : 0.48) * t;
      const grad = sCtx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.22, SIZE / 2, SIZE / 2, SIZE * 0.62);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, `rgba(0, 0, 0, ${edgeAlpha.toFixed(3)})`);
      sCtx.save();
      sCtx.globalCompositeOperation = 'source-atop';
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, SIZE, SIZE);
      sCtx.restore();
    }
  }
}
