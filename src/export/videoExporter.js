import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

const FPS = 30;
const SIZE = 512;

export async function detectBestVideoExportMode() {
  if (typeof window.VideoEncoder === 'function' && typeof window.AudioEncoder === 'function') {
    try {
      const vSupport = await window.VideoEncoder.isConfigSupported({
        codec: 'avc1.42001f',
        width: SIZE,
        height: SIZE,
        bitrate: 1_200_000,
        framerate: FPS
      });
      const aSupport = await window.AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 1,
        bitrate: 96_000
      });
      if (vSupport.supported && aSupport.supported) {
        return { mode: 'webcodecs', label: 'MP4 (H.264/AAC)' };
      }
    } catch {
      // fall through
    }
  }
  return { mode: 'mediarecorder', label: 'Video (Fallback)' };
}

function seekVideoTo(video, targetSec) {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(targetSec, Math.max(0, (video.duration || 0) - 0.02)));
    if (Math.abs(video.currentTime - clamped) < 0.005) {
      resolve();
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 180);
    video.addEventListener('seeked', done);
    video.currentTime = clamped;
  });
}

async function encodeViaWebCodecs({
  renderer,
  state,
  bgRemover,
  audioBuffer,
  durationSec,
  onProgress
}) {
  const hasAudio = Boolean(audioBuffer);
  // Fit comfortably under 2.5 MB server cap even at 10s
  const targetVideoBitrate = Math.min(1_400_000, Math.max(550_000, Math.floor((1.85 * 8 * 1024 * 1024) / durationSec)));

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width: SIZE,
      height: SIZE
    },
    audio: hasAudio
      ? {
          codec: 'aac',
          numberOfChannels: 1,
          sampleRate: 48000
        }
      : undefined,
    fastStart: 'in-memory'
  });

  let encoderErr = null;
  const videoEncoder = new window.VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderErr = e;
    }
  });

  videoEncoder.configure({
    codec: 'avc1.42001f',
    width: SIZE,
    height: SIZE,
    bitrate: targetVideoBitrate,
    framerate: FPS
  });

  let audioEncoder = null;
  if (hasAudio) {
    audioEncoder = new window.AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => {
        encoderErr = e;
      }
    });
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 1,
      bitrate: 96_000
    });
  }

  const workCanvas = document.createElement('canvas');
  workCanvas.width = SIZE;
  workCanvas.height = SIZE;
  const workCtx = workCanvas.getContext('2d');

  const totalFrames = Math.max(6, Math.round(durationSec * FPS));
  const frameDurUs = Math.round(1_000_000 / FPS);

  for (let i = 0; i < totalFrames; i++) {
    if (encoderErr) throw encoderErr;
    const tSec = i / FPS;

    if (state.visual?.type === 'video' && state.visual.videoEl) {
      const mapped = renderer.mapVisualTime(state.visual, state.visualCfg, tSec);
      await seekVideoTo(state.visual.videoEl, mapped);
    }

    renderer.render(workCtx, state, tSec, {
      opaqueBackground: true,
      showGuides: false,
      bgRemover
    });

    const vf = new window.VideoFrame(workCanvas, {
      timestamp: i * frameDurUs,
      duration: frameDurUs
    });
    videoEncoder.encode(vf, { keyFrame: i % 30 === 0 });
    vf.close();

    if (i % 4 === 0 || i === totalFrames - 1) {
      onProgress(Math.round(((i + 1) / totalFrames) * (hasAudio ? 82 : 95)));
      // Yield back to UI thread so progress bar renders smoothly
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  if (audioEncoder && audioBuffer) {
    const channelData = audioBuffer.getChannelData(0);
    const chunkSamples = 1024;
    for (let offset = 0; offset < channelData.length; offset += chunkSamples) {
      if (encoderErr) throw encoderErr;
      const slice = channelData.subarray(offset, Math.min(channelData.length, offset + chunkSamples));
      const audioData = new window.AudioData({
        format: 'f32-planar',
        sampleRate: 48000,
        numberOfFrames: slice.length,
        numberOfChannels: 1,
        timestamp: Math.round((offset / 48000) * 1_000_000),
        data: slice
      });
      audioEncoder.encode(audioData);
      audioData.close();
    }
    onProgress(94);
    await audioEncoder.flush();
    audioEncoder.close();
  }

  await videoEncoder.flush();
  videoEncoder.close();
  if (encoderErr) throw encoderErr;

  muxer.finalize();
  onProgress(100);
  const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
  return { blob, ext: 'mp4', mimeType: 'video/mp4' };
}

async function encodeViaMediaRecorder({
  renderer,
  state,
  bgRemover,
  audioEngine,
  audioBuffer,
  durationSec,
  onProgress
}) {
  const workCanvas = document.createElement('canvas');
  workCanvas.width = SIZE;
  workCanvas.height = SIZE;
  const workCtx = workCanvas.getContext('2d');

  const stream = workCanvas.captureStream(FPS);
  let audioCtx = null;
  let audioSrc = null;

  if (audioBuffer) {
    audioCtx = audioEngine.ensureContext();
    const dest = audioCtx.createMediaStreamDestination();
    audioSrc = audioCtx.createBufferSource();
    audioSrc.buffer = audioBuffer;
    audioSrc.connect(dest);
    const track = dest.stream.getAudioTracks()[0];
    if (track) stream.addTrack(track);
  }

  const candidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', type: 'video/mp4' },
    { mime: 'video/mp4', ext: 'mp4', type: 'video/mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', type: 'video/webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', type: 'video/webm' },
    { mime: 'video/webm', ext: 'webm', type: 'video/webm' }
  ];
  const picked = candidates.find((c) => window.MediaRecorder?.isTypeSupported(c.mime)) || {
    mime: '',
    ext: 'webm',
    type: 'video/webm'
  };

  const recorder = new MediaRecorder(stream, picked.mime ? { mimeType: picked.mime, videoBitsPerSecond: 1_200_000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const donePromise = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: picked.type }));
    };
    recorder.onerror = () => reject(new Error('MediaRecorder gagal merekam stiker.'));
  });

  if (state.visual?.type === 'video' && state.visual.videoEl) {
    const vid = state.visual.videoEl;
    vid.currentTime = state.visualCfg.clipStart || 0;
    vid.playbackRate = state.visualCfg.visualSpeed;
    vid.play().catch(() => {});
  }

  recorder.start(120);
  if (audioSrc) audioSrc.start();

  const startedAt = performance.now();
  await new Promise((resolve) => {
    const step = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      renderer.render(workCtx, state, Math.min(elapsed, durationSec), {
        opaqueBackground: true,
        showGuides: false,
        bgRemover
      });
      onProgress(Math.min(96, Math.round((elapsed / durationSec) * 96)));
      if (elapsed >= durationSec) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  if (state.visual?.type === 'video' && state.visual.videoEl) {
    state.visual.videoEl.pause();
  }
  try {
    audioSrc?.stop();
  } catch {
    // ignore
  }
  recorder.stop();
  const blob = await donePromise;
  onProgress(100);
  return { blob, ext: picked.ext, mimeType: picked.type };
}

/**
 * Export 512x512 sound sticker video (WebCodecs MP4 primary, MediaRecorder fallback).
 */
export async function exportSoundStickerVideo({
  renderer,
  state,
  bgRemover,
  audioEngine,
  durationSec,
  onProgress
}) {
  onProgress(3);
  const audioBuffer = await audioEngine.renderOfflineAudio(state.audioCfg, durationSec);
  const best = await detectBestVideoExportMode();

  if (best.mode === 'webcodecs') {
    try {
      return await encodeViaWebCodecs({
        renderer,
        state,
        bgRemover,
        audioBuffer,
        durationSec,
        onProgress
      });
    } catch (err) {
      console.warn('WebCodecs fallback to MediaRecorder:', err);
    }
  }

  return encodeViaMediaRecorder({
    renderer,
    state,
    bgRemover,
    audioEngine,
    audioBuffer,
    durationSec,
    onProgress
  });
}
