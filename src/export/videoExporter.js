import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

const FPS = 24;
const SIZE = 512;

function toUint8Array(data) {
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

/**
 * Extracts raw MPEG-4 AudioSpecificConfig bytes from an EncodedAudioChunkMetadata description.
 * On Android/macOS/iOS, WebCodecs AudioEncoder often passes a full ES_Descriptor (starting with tag 0x03)
 * instead of raw AudioSpecificConfig; passing that straight to mp4-muxer double-wraps ES_Descriptor
 * inside TAG(5), causing WhatsApp's MP4 demuxer to drop the AAC audio track silently.
 */
export function extractRawAudioSpecificConfig(description) {
  if (!description) return undefined;
  const bytes = toUint8Array(description);
  if (bytes.byteLength === 0) return undefined;
  if (bytes[0] !== 0x03) return bytes;

  for (let i = 0; i < bytes.byteLength - 2; i++) {
    if (bytes[i] === 0x05) {
      let j = i + 1;
      let len = 0;
      let count = 0;
      while (j < bytes.byteLength && count < 4) {
        const b = bytes[j++];
        len = (len << 7) | (b & 0x7f);
        count++;
        if ((b & 0x80) === 0) break;
      }
      if (len > 0 && len <= 64 && j + len <= bytes.byteLength && bytes[j] !== 0x03) {
        return bytes.slice(j, j + len);
      }
    }
  }
  return undefined;
}

export function sanitizeMp4AudioChunkMeta(meta) {
  if (!meta?.decoderConfig) return meta;
  const rawAsc = extractRawAudioSpecificConfig(meta.decoderConfig.description);
  if (rawAsc !== undefined) {
    return {
      ...meta,
      decoderConfig: {
        ...meta.decoderConfig,
        description: rawAsc
      }
    };
  }
  const { description: _omitted, ...restConfig } = meta.decoderConfig;
  return {
    ...meta,
    decoderConfig: restConfig
  };
}

function getVideoCandidates(targetVideoBitrate) {
  return [
    {
      codec: 'avc1.42001E',
      width: SIZE,
      height: SIZE,
      bitrate: targetVideoBitrate,
      framerate: FPS,
      avc: { format: 'avc' }
    },
    {
      codec: 'avc1.42E01E',
      width: SIZE,
      height: SIZE,
      bitrate: targetVideoBitrate,
      framerate: FPS,
      avc: { format: 'avc' }
    },
    {
      codec: 'avc1.4D401E',
      width: SIZE,
      height: SIZE,
      bitrate: targetVideoBitrate,
      framerate: FPS,
      avc: { format: 'avc' }
    },
    {
      codec: 'avc1.42001f',
      width: SIZE,
      height: SIZE,
      bitrate: targetVideoBitrate,
      framerate: FPS,
      avc: { format: 'avc' }
    },
    {
      codec: 'avc1.42001E',
      width: SIZE,
      height: SIZE,
      bitrate: targetVideoBitrate,
      framerate: FPS
    }
  ];
}

async function pickSupportedCodecs(targetVideoBitrate = 1_200_000) {
  if (typeof window.VideoEncoder !== 'function' || typeof window.AudioEncoder !== 'function') {
    return null;
  }
  try {
    let chosenVideoConfig = null;
    for (const candidate of getVideoCandidates(targetVideoBitrate)) {
      const vSupport = await window.VideoEncoder.isConfigSupported(candidate);
      if (vSupport.supported) {
        chosenVideoConfig = candidate;
        break;
      }
    }

    let chosenAudioConfig = null;
    for (const bitrate of [96_000, 64_000, 128_000]) {
      const candidate = {
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 1,
        bitrate
      };
      const aSupport = await window.AudioEncoder.isConfigSupported(candidate);
      if (aSupport.supported) {
        chosenAudioConfig = candidate;
        break;
      }
    }

    if (chosenVideoConfig && chosenAudioConfig) {
      return { videoConfig: chosenVideoConfig, audioConfig: chosenAudioConfig };
    }
  } catch {
    // fall through
  }
  return null;
}

export async function detectBestVideoExportMode() {
  const picked = await pickSupportedCodecs(1_200_000);
  if (picked) {
    return { mode: 'webcodecs', label: 'MP4 (H.264/AAC)' };
  }
  return { mode: 'mediarecorder', label: 'Video (Fallback)' };
}

function seekVideoTo(video, targetSec) {
  return new Promise((resolve) => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
    const clamped = Math.max(0, Math.min(targetSec, Math.max(0, dur - 0.02)));
    if (Math.abs(video.currentTime - clamped) < 0.004 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      clearTimeout(timer);
      resolve();
    };

    const onSeeked = () => {
      // Wait one rAF/vFC tick so the browser commits the decoded frame texture before canvas drawImage
      if (typeof video.requestVideoFrameCallback === 'function') {
        let rvfcDone = false;
        const cap = setTimeout(() => {
          if (!rvfcDone) {
            rvfcDone = true;
            finish();
          }
        }, 80);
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

    const timer = setTimeout(finish, 1500);
    video.addEventListener('seeked', onSeeked);
    video.currentTime = clamped;
  });
}

function padPcmToExactDuration(audioBuffer, durationSec) {
  const sampleRate = 48000;
  const targetSamples = Math.max(1024, Math.round(durationSec * sampleRate));
  const padded = new Float32Array(targetSamples);
  if (audioBuffer) {
    const raw = audioBuffer.getChannelData(0);
    padded.set(raw.subarray(0, Math.min(raw.length, targetSamples)), 0);
  }
  return padded;
}

async function encodeViaWebCodecs({
  renderer,
  state,
  bgRemover,
  audioBuffer,
  durationSec,
  onProgress
}) {
  // Fit comfortably under 2.5 MB server cap even at 10s
  const targetVideoBitrate = Math.min(1_400_000, Math.max(550_000, Math.floor((1.85 * 8 * 1024 * 1024) / durationSec)));
  const codecs = await pickSupportedCodecs(targetVideoBitrate);
  if (!codecs) {
    throw new Error('WebCodecs H.264/AAC tidak tersedia.');
  }

  // Always include a valid 48kHz mono AAC track so WhatsApp recognizes the MP4 as a sound video/sticker
  const pcmSamples = padPcmToExactDuration(audioBuffer, durationSec);

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width: SIZE,
      height: SIZE
    },
    audio: {
      codec: 'aac',
      numberOfChannels: 1,
      sampleRate: 48000
    },
    fastStart: 'in-memory'
  });

  let encoderErr = null;
  const videoEncoder = new window.VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderErr = e;
    }
  });

  videoEncoder.configure(codecs.videoConfig);

  const audioEncoder = new window.AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, sanitizeMp4AudioChunkMeta(meta)),
    error: (e) => {
      encoderErr = e;
    }
  });
  audioEncoder.configure(codecs.audioConfig);

  const workCanvas = document.createElement('canvas');
  workCanvas.width = SIZE;
  workCanvas.height = SIZE;
  const workCtx = workCanvas.getContext('2d');

  const totalFrames = Math.max(6, Math.round(durationSec * FPS));
  const frameDurUs = Math.round(1_000_000 / FPS);

  if (state.visual?.type === 'video' && state.visual.videoEl) {
    state.visual.videoEl.pause();
    state.visual.videoEl.playbackRate = 1.0;
  }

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
    videoEncoder.encode(vf, { keyFrame: i % 24 === 0 });
    vf.close();

    while (videoEncoder.encodeQueueSize > 6) {
      await new Promise((r) => setTimeout(r, 4));
    }

    if (i % 3 === 0 || i === totalFrames - 1) {
      onProgress(Math.round(((i + 1) / totalFrames) * 82));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // 4096 = 4 * 1024 AAC frames (matches SilverFeit/StikSound WebCodecs pipeline)
  const chunkSamples = 4096;
  for (let offset = 0; offset < pcmSamples.length; offset += chunkSamples) {
    if (encoderErr) throw encoderErr;
    const slice = pcmSamples.subarray(offset, Math.min(pcmSamples.length, offset + chunkSamples));
    const audioData = new window.AudioData({
      format: 'f32-planar',
      sampleRate: 48000,
      numberOfFrames: slice.length,
      numberOfChannels: 1,
      timestamp: Math.round((offset / 48000) * 1_000_000),
      data: slice.slice()
    });
    audioEncoder.encode(audioData);
    audioData.close();
  }

  onProgress(93);
  await videoEncoder.flush();
  await audioEncoder.flush();
  videoEncoder.close();
  audioEncoder.close();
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
  const videoTrack = stream.getVideoTracks()[0];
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
    const intervalMs = Math.round(1000 / FPS);
    const timer = setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1000;
      renderer.render(workCtx, state, Math.min(elapsed, durationSec), {
        opaqueBackground: true,
        showGuides: false,
        bgRemover
      });
      videoTrack?.requestFrame?.();
      onProgress(Math.min(96, Math.round((elapsed / durationSec) * 96)));
      if (elapsed >= durationSec) {
        clearInterval(timer);
        resolve();
      }
    }, intervalMs);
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
