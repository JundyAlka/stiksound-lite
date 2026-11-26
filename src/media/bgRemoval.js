/**
 * Client-side background remover for static images using flood-fill + edge feathering.
 */
export class BgRemover {
  constructor() {
    this.workCanvas = null;
    this.workCtx = null;
    this.initialImageData = null;
    this.undoStack = [];
    this.hasEdits = false;
  }

  initFromBitmap(bitmap) {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    this.workCanvas = canvas;
    this.workCtx = ctx;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    this.initialImageData = new ImageData(new Uint8ClampedArray(snap.data), snap.width, snap.height);
    this.undoStack = [];
    this.hasEdits = false;
  }

  getActiveDrawable(fallbackBitmap) {
    return this.hasEdits && this.workCanvas ? this.workCanvas : fallbackBitmap;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  captureSnapshot() {
    if (!this.workCanvas || !this.workCtx) return null;
    const snap = this.workCtx.getImageData(0, 0, this.workCanvas.width, this.workCanvas.height);
    return {
      imageData: new ImageData(new Uint8ClampedArray(snap.data), snap.width, snap.height),
      hasEdits: this.hasEdits
    };
  }

  restoreSnapshot(snapshot) {
    if (!snapshot || !this.workCtx || !snapshot.imageData) return;
    this.workCtx.putImageData(snapshot.imageData, 0, 0);
    this.hasEdits = Boolean(snapshot.hasEdits);
  }

  undo() {
    if (!this.workCtx || this.undoStack.length === 0) return false;
    const prev = this.undoStack.pop();
    this.workCtx.putImageData(prev, 0, 0);
    this.hasEdits = this.undoStack.length > 0;
    return true;
  }

  resetAll() {
    if (!this.workCtx || !this.initialImageData || !this.hasEdits) return false;
    const current = this.workCtx.getImageData(0, 0, this.workCanvas.width, this.workCanvas.height);
    this.undoStack.push(new ImageData(new Uint8ClampedArray(current.data), current.width, current.height));
    if (this.undoStack.length > 8) this.undoStack.shift();
    this.workCtx.putImageData(this.initialImageData, 0, 0);
    this.hasEdits = false;
    return true;
  }

  /**
   * Flood-fill remove contiguous background color starting from (startX, startY).
   */
  removeAtPoint(startX, startY, tolerance = 34) {
    if (!this.workCanvas || !this.workCtx) return false;
    const w = this.workCanvas.width;
    const h = this.workCanvas.height;
    const sx = Math.max(0, Math.min(w - 1, Math.round(startX)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(startY)));

    const img = this.workCtx.getImageData(0, 0, w, h);
    const data = img.data;
    const seedIdx = (sy * w + sx) * 4;
    if (data[seedIdx + 3] < 10) return false;

    // Save undo snapshot (cap stack at 8 to protect mobile RAM)
    this.undoStack.push(new ImageData(new Uint8ClampedArray(data), w, h));
    if (this.undoStack.length > 8) this.undoStack.shift();

    const r0 = data[seedIdx];
    const g0 = data[seedIdx + 1];
    const b0 = data[seedIdx + 2];
    const maxDist = tolerance * 1.9;
    const featherZone = Math.max(8, tolerance * 0.45);

    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const startPos = sy * w + sx;
    queue[tail++] = startPos;
    visited[startPos] = 1;

    while (head < tail) {
      const pos = queue[head++];
      const idx = pos * 4;
      const dr = data[idx] - r0;
      const dg = data[idx + 1] - g0;
      const db = data[idx + 2] - b0;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);

      if (dist <= maxDist) {
        if (dist > maxDist - featherZone) {
          const ratio = (dist - (maxDist - featherZone)) / featherZone;
          data[idx + 3] = Math.min(data[idx + 3], Math.round(ratio * 255));
        } else {
          data[idx + 3] = 0;
        }

        const x = pos % w;
        const y = (pos - x) / w;

        if (x > 0 && !visited[pos - 1]) { visited[pos - 1] = 1; queue[tail++] = pos - 1; }
        if (x < w - 1 && !visited[pos + 1]) { visited[pos + 1] = 1; queue[tail++] = pos + 1; }
        if (y > 0 && !visited[pos - w]) { visited[pos - w] = 1; queue[tail++] = pos - w; }
        if (y < h - 1 && !visited[pos + w]) { visited[pos + w] = 1; queue[tail++] = pos + w; }
      }
    }

    this.workCtx.putImageData(img, 0, 0);
    this.hasEdits = true;
    return true;
  }

  /**
   * Auto-remove solid border background by flood-filling from all 4 corners.
   */
  autoRemoveCorners(tolerance = 34) {
    if (!this.workCanvas) return false;
    const w = this.workCanvas.width;
    const h = this.workCanvas.height;
    const corners = [
      [1, 1],
      [w - 2, 1],
      [1, h - 2],
      [w - 2, h - 2]
    ];
    let changed = false;
    for (const [cx, cy] of corners) {
      if (this.removeAtPoint(cx, cy, tolerance)) {
        changed = true;
      }
    }
    return changed;
  }
}
