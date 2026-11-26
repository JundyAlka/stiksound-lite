/**
 * Multi-touch & pointer gesture controller for the 512x512 crop canvas.
 * Supports: 1-finger pan, 2-finger pinch zoom, mouse wheel zoom,
 * double-tap reset, single-tap play/pause, and eyedropper color pick.
 */
export function attachCropController(canvas, callbacks) {
  const pointers = new Map();
  let startPanX = 0;
  let startPanY = 0;
  let startCenter = null;
  let startPinchDist = 0;
  let startZoom = 100;
  let moved = false;
  let lastTapAt = 0;
  let downTime = 0;

  function toCanvasCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 512;
    const y = ((clientY - rect.top) / rect.height) * 512;
    return { x, y, rect };
  }

  function getDist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function getCenter(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!callbacks.hasVisual()) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = toCanvasCoords(e.clientX, e.clientY);
    pointers.set(e.pointerId, pt);
    downTime = performance.now();

    if (callbacks.isEyedropperActive()) {
      callbacks.onEyedropPick(pt.x, pt.y);
      pointers.clear();
      return;
    }

    const cfg = callbacks.getCfg();
    if (pointers.size === 1) {
      moved = false;
      startPanX = cfg.panX;
      startPanY = cfg.panY;
      startCenter = pt;
      callbacks.setDragging(true);
    } else if (pointers.size === 2) {
      moved = true;
      const [p1, p2] = [...pointers.values()];
      startPinchDist = Math.max(10, getDist(p1, p2));
      startCenter = getCenter(p1, p2);
      startZoom = cfg.zoom;
      startPanX = cfg.panX;
      startPanY = cfg.panY;
      callbacks.setDragging(true);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || callbacks.isEyedropperActive()) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    pointers.set(e.pointerId, pt);

    if (pointers.size === 1 && startCenter) {
      const dx = pt.x - startCenter.x;
      const dy = pt.y - startCenter.y;
      if (Math.hypot(dx, dy) > 4) moved = true;
      if (moved) {
        callbacks.onTransform({
          panX: Math.max(-360, Math.min(360, startPanX + dx)),
          panY: Math.max(-360, Math.min(360, startPanY + dy))
        });
      }
    } else if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      const dist = getDist(p1, p2);
      const center = getCenter(p1, p2);
      const nextZoom = Math.max(40, Math.min(350, Math.round(startZoom * (dist / startPinchDist))));
      const dx = center.x - startCenter.x;
      const dy = center.y - startCenter.y;
      callbacks.onTransform({
        zoom: nextZoom,
        panX: Math.max(-360, Math.min(360, startPanX + dx)),
        panY: Math.max(-360, Math.min(360, startPanY + dy))
      });
    }
  });

  const handleUp = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);

    if (pointers.size === 0) {
      callbacks.setDragging(false);
      if (!moved && performance.now() - downTime < 300 && !callbacks.isEyedropperActive()) {
        const now = performance.now();
        if (now - lastTapAt < 280) {
          lastTapAt = 0;
          callbacks.onDoubleTapReset();
        } else {
          lastTapAt = now;
          callbacks.onTapTogglePlay();
        }
      }
    } else if (pointers.size === 1) {
      const remaining = [...pointers.values()][0];
      const cfg = callbacks.getCfg();
      startCenter = remaining;
      startPanX = cfg.panX;
      startPanY = cfg.panY;
    }
  };

  canvas.addEventListener('pointerup', handleUp);
  canvas.addEventListener('pointercancel', handleUp);

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!callbacks.hasVisual()) return;
      e.preventDefault();
      const cfg = callbacks.getCfg();
      const delta = e.deltaY < 0 ? 8 : -8;
      const nextZoom = Math.max(40, Math.min(350, cfg.zoom + delta));
      callbacks.onTransform({ zoom: nextZoom });
    },
    { passive: false }
  );
}
