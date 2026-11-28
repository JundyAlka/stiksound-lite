/**
 * Interactive high-DPI Waveform Trimmer with large touch-friendly Start/End handles.
 */
export class WaveformTrimmer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ onChange: (startSec: number, endSec: number) => void, onSeek?: (sec: number) => void }} callbacks
   */
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;
    this.peaks = null;
    this.durationSec = 0;
    this.trimStart = 0;
    this.trimEnd = 0;
    this.maxDuration = 10;
    this.playheadSec = null;
    this.activeHandle = null; // 'start' | 'end' | 'window' | null
    this.dragAnchorX = 0;
    this.dragStart0 = 0;
    this.dragEnd0 = 0;

    this._bindEvents();
    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(() => {
        if (this.peaks && this.canvas.getBoundingClientRect().width > 0) {
          this.draw();
        }
      });
      this._ro.observe(this.canvas);
    }
  }

  setData({ peaks, durationSec, trimStart, trimEnd, maxDuration }) {
    this.peaks = peaks;
    this.durationSec = Math.max(0.2, durationSec || 0.2);
    this.maxDuration = maxDuration || 10;
    this.trimStart = trimStart;
    this.trimEnd = trimEnd;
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
      return ((e.clientX - rect.left) / rect.width) * rect.width;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.peaks || this.durationSec <= 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      const rect = this.canvas.getBoundingClientRect();
      const x = getLocalX(e);
      const sx = this._secToX(this.trimStart, rect.width);
      const ex = this._secToX(this.trimEnd, rect.width);

      const hitRadius = 24;
      if (Math.abs(x - sx) <= hitRadius && Math.abs(x - sx) <= Math.abs(x - ex)) {
        this.activeHandle = 'start';
      } else if (Math.abs(x - ex) <= hitRadius) {
        this.activeHandle = 'end';
      } else if (x > sx && x < ex) {
        this.activeHandle = 'window';
      } else {
        this.activeHandle = 'end';
        const clicked = this._xToSec(x, rect.width);
        if (clicked < this.trimStart) {
          this.activeHandle = 'start';
        }
      }

      this.dragAnchorX = x;
      this.dragStart0 = this.trimStart;
      this.dragEnd0 = this.trimEnd;
      this._handleDrag(x, rect.width);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.activeHandle) return;
      const rect = this.canvas.getBoundingClientRect();
      this._handleDrag(getLocalX(e), rect.width);
    });

    const stop = () => {
      this.activeHandle = null;
    };
    this.canvas.addEventListener('pointerup', stop);
    this.canvas.addEventListener('pointercancel', stop);
  }

  _handleDrag(x, width) {
    const minSpan = Math.min(0.2, this.durationSec);
    const maxSpan = Math.min(this.maxDuration, this.durationSec);
    const sec = this._xToSec(x, width);

    if (this.activeHandle === 'start') {
      let nextStart = Math.max(0, Math.min(sec, this.trimEnd - minSpan));
      let nextEnd = this.trimEnd;
      if (nextEnd - nextStart > maxSpan) {
        nextEnd = nextStart + maxSpan;
      }
      this.trimStart = Math.round(nextStart * 100) / 100;
      this.trimEnd = Math.round(nextEnd * 100) / 100;
    } else if (this.activeHandle === 'end') {
      let nextEnd = Math.min(this.durationSec, Math.max(sec, this.trimStart + minSpan));
      let nextStart = this.trimStart;
      if (nextEnd - nextStart > maxSpan) {
        nextStart = nextEnd - maxSpan;
      }
      this.trimStart = Math.round(nextStart * 100) / 100;
      this.trimEnd = Math.round(nextEnd * 100) / 100;
    } else if (this.activeHandle === 'window') {
      const span = this.dragEnd0 - this.dragStart0;
      const dxSec = ((x - this.dragAnchorX) / width) * this.durationSec;
      let nextStart = this.dragStart0 + dxSec;
      nextStart = Math.max(0, Math.min(this.durationSec - span, nextStart));
      this.trimStart = Math.round(nextStart * 100) / 100;
      this.trimEnd = Math.round((nextStart + span) * 100) / 100;
    }

    this.draw();
    this.callbacks.onChange(this.trimStart, this.trimEnd);
  }

  draw() {
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width || 320;
    const cssH = rect.height || 84;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    if (!this.peaks || this.peaks.length === 0) {
      ctx.restore();
      return;
    }

    const sx = this._secToX(this.trimStart, cssW);
    const ex = this._secToX(this.trimEnd, cssW);

    // Highlight active region
    ctx.fillStyle = 'rgba(22, 163, 74, 0.14)';
    ctx.fillRect(sx, 0, Math.max(2, ex - sx), cssH);

    // Waveform bars
    const count = this.peaks.length;
    const step = cssW / count;
    const barW = Math.max(2, step * 0.65);
    const midY = cssH / 2;

    for (let i = 0; i < count; i++) {
      const bx = i * step;
      const amp = Math.max(0.08, this.peaks[i]);
      const barH = amp * (cssH - 18);
      const inRange = bx >= sx && bx <= ex;
      ctx.fillStyle = inRange ? '#16A34A' : 'rgba(113, 113, 122, 0.36)';
      ctx.beginPath();
      ctx.roundRect(bx, midY - barH / 2, barW, barH, 2);
      ctx.fill();
    }

    // Rounded-bracket Start & End handles ([ ... ]) + top/bottom rails
    const bw = 15;
    const leftX = Math.max(0, Math.min(cssW - bw * 2, sx));
    const rightX = Math.max(leftX + bw, Math.min(cssW - bw, ex - bw));
    const railW = Math.max(0, rightX - (leftX + bw));

    ctx.fillStyle = '#FACC15';
    if (railW > 0) {
      ctx.fillRect(leftX + bw - 1, 0, railW + 2, 3.5);
      ctx.fillRect(leftX + bw - 1, cssH - 3.5, railW + 2, 3.5);
    }

    // Playhead
    if (this.playheadSec !== null) {
      const px = Math.max(leftX + bw, Math.min(rightX, this._secToX(this.playheadSec, cssW)));
      ctx.strokeStyle = 'rgba(24, 24, 27, 0.75)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(px, 3.5);
      ctx.lineTo(px, cssH - 3.5);
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(px, 3.5);
      ctx.lineTo(px, cssH - 3.5);
      ctx.stroke();
    }

    const drawBracket = (bx, isLeft) => {
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.roundRect(bx, 0, bw, cssH, isLeft ? [10, 0, 0, 10] : [0, 10, 10, 0]);
      ctx.fill();

      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#18181B';
      ctx.beginPath();
      ctx.roundRect(bx + bw / 2 - 1.5, midY - 12, 3, 24, 1.5);
      ctx.fill();
    };

    drawBracket(leftX, true);
    drawBracket(rightX, false);
    ctx.restore();
  }
}
