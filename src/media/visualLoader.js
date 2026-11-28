import { parseGIF, decompressFrames } from 'gifuct-js';

/**
 * Decode animated GIF using gifuct-js with proper frame disposal onto an offscreen canvas.
 * @param {ArrayBuffer} buffer
 */
async function decodeGifFallback(buffer) {
  const gif = parseGIF(buffer);
  const rawFrames = decompressFrames(gif, true);
  if (!rawFrames || rawFrames.length === 0) {
    throw new Error('GIF kosong atau tidak dapat dibaca.');
  }

  const width = gif.lsd.width;
  const height = gif.lsd.height;

  const compCanvas = document.createElement('canvas');
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });

  const patchCanvas = document.createElement('canvas');
  const patchCtx = patchCanvas.getContext('2d');

  const frames = [];
  let totalMs = 0;

  for (const frame of rawFrames) {
    let prevSnapshot = null;
    if (frame.disposalType === 3) {
      prevSnapshot = compCtx.getImageData(0, 0, width, height);
    }

    const { left, top, width: fw, height: fh } = frame.dims;
    patchCanvas.width = fw;
    patchCanvas.height = fh;
    const imgData = new ImageData(new Uint8ClampedArray(frame.patch), fw, fh);
    patchCtx.putImageData(imgData, 0, 0);
    compCtx.drawImage(patchCanvas, left, top);

    const bitmap = await createImageBitmap(compCanvas);
    const delayMs = Math.max(20, (frame.delay || 10) * 10);
    frames.push({ bitmap, delayMs, startMs: totalMs });
    totalMs += delayMs;

    if (frame.disposalType === 2) {
      compCtx.clearRect(left, top, fw, fh);
    } else if (frame.disposalType === 3 && prevSnapshot) {
      compCtx.putImageData(prevSnapshot, 0, 0);
    }
  }

  return {
    width,
    height,
    frames,
    totalDurationSec: Math.max(0.2, totalMs / 1000)
  };
}

/**
 * Try native WebCodecs ImageDecoder for Animated GIF / Animated WebP.
 * Returns null if single frame or unsupported.
 */
async function tryImageDecoder(buffer, mimeType) {
  if (typeof window.ImageDecoder !== 'function') return null;
  try {
    const supported = await window.ImageDecoder.isTypeSupported(mimeType);
    if (!supported) return null;

    const decoder = new window.ImageDecoder({ data: buffer, type: mimeType });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track || track.frameCount <= 1) {
      decoder.close();
      return null;
    }

    const frames = [];
    let totalMs = 0;
    const maxFrames = Math.min(track.frameCount, 300);

    for (let i = 0; i < maxFrames; i++) {
      const res = await decoder.decode({ frameIndex: i });
      const vf = res.image;
      const bitmap = await createImageBitmap(vf);
      const delayMs = Math.max(20, Math.round((vf.duration || 80000) / 1000));
      vf.close();
      frames.push({ bitmap, delayMs, startMs: totalMs });
      totalMs += delayMs;
    }

    const width = frames[0]?.bitmap.width || 512;
    const height = frames[0]?.bitmap.height || 512;
    decoder.close();

    return {
      width,
      height,
      frames,
      totalDurationSec: Math.max(0.2, totalMs / 1000)
    };
  } catch {
    return null;
  }
}

/**
 * Load a visual File (PNG/JPG/WebP/GIF/MP4/MOV/WebM) into normalized studio state.
 * @param {File} file
 * @param {import('../utils/ui.js').ResourceTracker} tracker
 * @param {(buf: ArrayBuffer) => Promise<AudioBuffer | null>} tryDecodeAudio
 */
export async function loadVisualFile(file, kind, tracker, tryDecodeAudio) {
  if (kind === 'mp4' || kind === 'mov' || kind === 'webm') {
    const url = tracker.trackUrl(URL.createObjectURL(file));
    const video = document.createElement('video');
    video.playsInline = true;
    video.muted = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.src = url;

    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Video gagal dimuat. Pastikan format MP4/WebM/MOV valid.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadeddata', onLoaded);
      video.addEventListener('error', onError);
      video.load();
    });

    tracker.track(() => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5.0;

    const waitSeekedAndFrame = (targetSec, timeoutMs = 1200) =>
      new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('seeked', onSeeked);
          clearTimeout(timer);
          resolve();
        };
        const onSeeked = () => {
          if (typeof video.requestVideoFrameCallback === 'function') {
            let rvfcDone = false;
            const cap = setTimeout(() => {
              if (!rvfcDone) {
                rvfcDone = true;
                finish();
              }
            }, 120);
            video.requestVideoFrameCallback(() => {
              if (!rvfcDone) {
                rvfcDone = true;
                clearTimeout(cap);
                finish();
              }
            });
          } else {
            requestAnimationFrame(() => finish());
          }
        };
        const timer = setTimeout(finish, timeoutMs);
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = Math.min(targetSec, Math.max(0, durationSec - 0.01));
        } catch {
          finish();
        }
      });

    await waitSeekedAndFrame(Math.min(0.05, Math.max(0, durationSec - 0.01)));

    const vw = video.videoWidth || 512;
    const vh = video.videoHeight || 512;
    const posterCanvas = document.createElement('canvas');
    posterCanvas.width = vw;
    posterCanvas.height = vh;
    const posterCtx = posterCanvas.getContext('2d', { willReadFrequently: true });

    const capturePoster = () => {
      if (video.readyState < 2 || video.videoWidth <= 0) return false;
      try {
        posterCtx.clearRect(0, 0, vw, vh);
        posterCtx.drawImage(video, 0, 0, vw, vh);
        // Sample center & corners to confirm the decoder actually painted non-empty pixels
        const sample = posterCtx.getImageData(
          Math.floor(vw * 0.25),
          Math.floor(vh * 0.25),
          Math.max(1, Math.floor(vw * 0.5)),
          Math.max(1, Math.floor(vh * 0.5))
        ).data;
        for (let i = 3; i < sample.length; i += 64) {
          if (sample[i] > 0) return true;
        }
      } catch {
        // ignore snapshot error
      }
      return false;
    };

    let hasPosterFrame = capturePoster();
    // On mobile Chrome/Safari, an unplayed <video> sometimes stays blank until play() primes the decoder
    if (!hasPosterFrame) {
      try {
        video.muted = true;
        await video.play();
        await new Promise((resolve) => {
          if (typeof video.requestVideoFrameCallback === 'function') {
            const cap = setTimeout(resolve, 180);
            video.requestVideoFrameCallback(() => {
              clearTimeout(cap);
              resolve();
            });
          } else {
            setTimeout(resolve, 80);
          }
        });
        video.pause();
        hasPosterFrame = capturePoster();
        await waitSeekedAndFrame(Math.min(0.01, Math.max(0, durationSec - 0.01)), 600);
        if (!hasPosterFrame) {
          hasPosterFrame = capturePoster();
        }
      } catch {
        // ignore autoplay restriction
      }
    }

    // Extract original audio buffer directly from video bytes (if present)
    let extractedAudio = null;
    try {
      const ab = await file.arrayBuffer();
      extractedAudio = await tryDecodeAudio(ab);
    } catch {
      extractedAudio = null;
    }

    return {
      type: 'video',
      width: vw,
      height: vh,
      durationSec,
      videoEl: video,
      posterCanvas,
      posterCtx,
      hasPosterFrame,
      srcUrl: url,
      extractedAudio,
      name: file.name || 'video-klip'
    };
  }

  if (kind === 'gif' || kind === 'webp') {
    const buffer = await file.arrayBuffer();
    const mime = kind === 'gif' ? 'image/gif' : 'image/webp';
    let animated = await tryImageDecoder(buffer, mime);
    if (!animated && kind === 'gif') {
      try {
        animated = await decodeGifFallback(buffer);
      } catch {
        animated = null;
      }
    }

    if (animated && animated.frames.length > 1) {
      tracker.track(() => {
        for (const f of animated.frames) {
          f.bitmap.close?.();
        }
      });
      return {
        type: 'animated',
        width: animated.width,
        height: animated.height,
        durationSec: animated.totalDurationSec,
        frames: animated.frames,
        name: file.name || `animasi.${kind}`
      };
    }
  }

  // Static image (PNG / JPEG / static WebP / single-frame GIF)
  const bitmap = await createImageBitmap(file);
  tracker.track(() => bitmap.close?.());

  return {
    type: 'image',
    width: bitmap.width,
    height: bitmap.height,
    durationSec: 5.0,
    bitmap,
    name: file.name || 'gambar'
  };
}

/**
 * Look up the active frame bitmap at time `tSec` for an animated GIF/WebP.
 * @param {Array<{ bitmap: ImageBitmap, delayMs: number, startMs: number }>} frames
 * @param {number} totalDurationSec
 * @param {number} tSec
 */
export function getAnimatedFrameAt(frames, totalDurationSec, tSec) {
  if (!frames || frames.length === 0) return null;
  const totalMs = Math.max(20, totalDurationSec * 1000);
  const targetMs = ((tSec * 1000) % totalMs + totalMs) % totalMs;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].startMs <= targetMs) lo = mid;
    else hi = mid - 1;
  }
  return frames[lo].bitmap;
}
