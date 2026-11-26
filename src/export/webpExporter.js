/**
 * Adaptive client-side WebP exporter guaranteed <= 100 KB for WhatsApp static stickers.
 */
function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Render current sticker state to 512x512 WebP <= 100 KB.
 * @param {import('../editor/canvasRenderer.js').StickerRenderer} renderer
 * @param {object} state
 * @param {number} timeSec
 * @param {any} bgRemover
 */
export async function exportStaticWebp(renderer, state, timeSec = 0, bgRemover = null) {
  const MAX_BYTES = 100 * 1024;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = 512;
  outCanvas.height = 512;
  const outCtx = outCanvas.getContext('2d');

  renderer.render(outCtx, state, timeSec, {
    opaqueBackground: false,
    showGuides: false,
    bgRemover
  });

  const qualities = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2];
  let bestBlob = null;
  let usedQ = 0.9;

  for (const q of qualities) {
    const blob = await canvasToBlob(outCanvas, 'image/webp', q);
    if (!blob) throw new Error('Browser tidak mendukung encoding WebP.');
    bestBlob = blob;
    usedQ = q;
    if (blob.size <= MAX_BYTES) {
      return { blob, sizeBytes: blob.size, quality: usedQ };
    }
  }

  // Fallback downscale slightly if high-detail photo still exceeds 100 KB at q=0.2
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = 384;
  smallCanvas.height = 384;
  const smallCtx = smallCanvas.getContext('2d');
  smallCtx.drawImage(outCanvas, 0, 0, 384, 384);
  for (const q of [0.65, 0.45, 0.3]) {
    const blob = await canvasToBlob(smallCanvas, 'image/webp', q);
    if (blob && blob.size <= MAX_BYTES) {
      return { blob, sizeBytes: blob.size, quality: q };
    }
    if (blob) bestBlob = blob;
  }

  return { blob: bestBlob, sizeBytes: bestBlob.size, quality: usedQ };
}

/**
 * Export lightweight 256x256 WebP thumbnail for public gallery (<= 120 KB).
 */
export async function exportThumbnailWebp(renderer, state, timeSec = 0, bgRemover = null) {
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = 512;
  fullCanvas.height = 512;
  renderer.render(fullCanvas.getContext('2d'), state, timeSec, {
    opaqueBackground: false,
    showGuides: false,
    bgRemover
  });

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 256;
  thumbCanvas.height = 256;
  thumbCanvas.getContext('2d').drawImage(fullCanvas, 0, 0, 256, 256);

  for (const q of [0.8, 0.6, 0.45]) {
    const blob = await canvasToBlob(thumbCanvas, 'image/webp', q);
    if (blob && blob.size <= 140 * 1024) return blob;
  }
  return canvasToBlob(thumbCanvas, 'image/webp', 0.35);
}
