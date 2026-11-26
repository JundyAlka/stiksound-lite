/**
 * Client-side Web Audio engine: decoding, mic recording, waveform peaks,
 * live synced playback, and deterministic 48kHz mono OfflineAudioContext rendering.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.activeNodes = [];
    this.mediaRecorder = null;
    this.recStream = null;
    this.recInterval = null;
  }

  ensureContext() {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  async decodeArrayBuffer(arrayBuffer) {
    const ctx = this.ensureContext();
    // Copy slice because decodeAudioData detaches the buffer
    const copy = arrayBuffer.slice(0);
    return ctx.decodeAudioData(copy);
  }

  async decodeFile(file) {
    const ab = await file.arrayBuffer();
    return this.decodeArrayBuffer(ab);
  }

  /**
   * Compute normalized waveform bar peaks (0..1) from an AudioBuffer.
   * @param {AudioBuffer} buffer
   * @param {number} [bars]
   */
  computePeaks(buffer, bars = 140) {
    if (!buffer || buffer.length === 0) return new Float32Array(bars);
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    const step = Math.max(1, Math.floor(ch0.length / bars));
    const peaks = new Float32Array(bars);
    let globalMax = 0.001;

    for (let i = 0; i < bars; i++) {
      const start = i * step;
      const end = Math.min(ch0.length, start + step);
      let maxVal = 0;
      const stride = Math.max(1, Math.floor((end - start) / 32));
      for (let j = start; j < end; j += stride) {
        const v = ch1 ? (Math.abs(ch0[j]) + Math.abs(ch1[j])) * 0.5 : Math.abs(ch0[j]);
        if (v > maxVal) maxVal = v;
      }
      peaks[i] = maxVal;
      if (maxVal > globalMax) globalMax = maxVal;
    }

    for (let i = 0; i < bars; i++) {
      peaks[i] = peaks[i] / globalMax;
    }
    return peaks;
  }

  stopPlayback() {
    for (const node of this.activeNodes) {
      try {
        node.stop?.();
      } catch {
        // ignore already stopped
      }
      try {
        node.disconnect?.();
      } catch {
        // ignore
      }
    }
    this.activeNodes = [];
  }

  /**
   * Schedule one full playback cycle on the live AudioContext.
   * @param {object} audioCfg
   * @param {number} cycleDurationSec
   * @param {number} [startOffsetInCycle]
   */
  scheduleCycle(audioCfg, cycleDurationSec, startOffsetInCycle = 0) {
    this.stopPlayback();
    if (audioCfg.muted) return;

    const ctx = this.ensureContext();
    const now = ctx.currentTime + 0.015;

    const scheduleTrack = (buffer, gainWeight, trimStart, trimEnd, speed, fadeIn, fadeOut, offsetSec) => {
      if (!buffer || gainWeight <= 0) return;

      const rawClipLen = Math.max(0.05, trimEnd - trimStart);
      const effectiveDur = rawClipLen / speed;

      // Apply offset relative to cycle start
      let delay = offsetSec - startOffsetInCycle;
      let bufStart = trimStart;
      let playDur = effectiveDur;

      if (delay < 0) {
        const skipEffective = -delay;
        if (skipEffective >= playDur) return;
        bufStart += skipEffective * speed;
        playDur -= skipEffective;
        delay = 0;
      }

      const remainingCycle = Math.max(0, cycleDurationSec - startOffsetInCycle - delay);
      playDur = Math.min(playDur, remainingCycle);
      if (playDur <= 0.02) return;

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = speed;

      const gain = ctx.createGain();
      const targetGain = Math.min(2.0, (audioCfg.volume / 100) * gainWeight);
      const t0 = now + delay;
      const tEnd = t0 + playDur;

      const safeFadeIn = Math.min(fadeIn, playDur * 0.45);
      const safeFadeOut = Math.min(fadeOut, playDur * 0.45);

      gain.gain.setValueAtTime(safeFadeIn > 0.005 ? 0.0001 : targetGain, t0);
      if (safeFadeIn > 0.005) {
        gain.gain.linearRampToValueAtTime(targetGain, t0 + safeFadeIn);
      }
      if (safeFadeOut > 0.005) {
        gain.gain.setValueAtTime(targetGain, Math.max(t0 + safeFadeIn, tEnd - safeFadeOut));
        gain.gain.linearRampToValueAtTime(0.0001, tEnd);
      }

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 12;
      limiter.ratio.value = 6;

      src.connect(gain);
      gain.connect(limiter);
      limiter.connect(ctx.destination);

      src.start(t0, bufStart, playDur * speed);
      this.activeNodes.push(src, gain, limiter);
    };

    const mode = audioCfg.videoAudioMode; // 'original' | 'replace' | 'mix' | 'mute'
    const hasCustom = Boolean(audioCfg.customBuffer);
    const hasVideoAudio = Boolean(audioCfg.videoBuffer);

    if (mode === 'mute') return;

    if (mode === 'original' && hasVideoAudio) {
      scheduleTrack(
        audioCfg.videoBuffer,
        1.0,
        audioCfg.trimStart,
        audioCfg.trimEnd,
        audioCfg.speed,
        audioCfg.fadeIn,
        audioCfg.fadeOut,
        audioCfg.offsetSec
      );
    } else if (mode === 'replace' && hasCustom) {
      scheduleTrack(
        audioCfg.customBuffer,
        1.0,
        audioCfg.trimStart,
        audioCfg.trimEnd,
        audioCfg.speed,
        audioCfg.fadeIn,
        audioCfg.fadeOut,
        audioCfg.offsetSec
      );
    } else if (mode === 'mix') {
      const mixPct = audioCfg.mixBalance / 100; // 0 = all video, 1 = all custom
      if (hasVideoAudio) {
        scheduleTrack(
          audioCfg.videoBuffer,
          1 - mixPct * 0.7,
          0,
          Math.min(audioCfg.videoBuffer.duration, cycleDurationSec),
          1.0,
          0.03,
          0.05,
          0
        );
      }
      if (hasCustom) {
        scheduleTrack(
          audioCfg.customBuffer,
          0.3 + mixPct * 0.7,
          audioCfg.trimStart,
          audioCfg.trimEnd,
          audioCfg.speed,
          audioCfg.fadeIn,
          audioCfg.fadeOut,
          audioCfg.offsetSec
        );
      }
    } else if (hasCustom) {
      scheduleTrack(
        audioCfg.customBuffer,
        1.0,
        audioCfg.trimStart,
        audioCfg.trimEnd,
        audioCfg.speed,
        audioCfg.fadeIn,
        audioCfg.fadeOut,
        audioCfg.offsetSec
      );
    }
  }

  /**
   * Render deterministic 48kHz mono AudioBuffer for MP4/WebM export.
   * @param {object} audioCfg
   * @param {number} targetDurationSec
   * @returns {Promise<AudioBuffer | null>}
   */
  async renderOfflineAudio(audioCfg, targetDurationSec) {
    if (audioCfg.muted || audioCfg.videoAudioMode === 'mute') return null;

    const hasCustom = Boolean(audioCfg.customBuffer);
    const hasVideoAudio = Boolean(audioCfg.videoBuffer);
    const mode = audioCfg.videoAudioMode;
    if ((mode === 'original' && !hasVideoAudio) || (mode === 'replace' && !hasCustom) || (!hasCustom && !hasVideoAudio)) {
      return null;
    }

    const sampleRate = 48000;
    const totalSamples = Math.max(1, Math.ceil(targetDurationSec * sampleRate));
    const offline = new OfflineAudioContext(1, totalSamples, sampleRate);

    const limiter = offline.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.connect(offline.destination);

    const addTrack = (buffer, gainWeight, trimStart, trimEnd, speed, fadeIn, fadeOut, offsetSec) => {
      if (!buffer || gainWeight <= 0) return;
      const rawLen = Math.max(0.05, trimEnd - trimStart);
      const effectiveDur = rawLen / speed;

      let t0 = offsetSec;
      let bufStart = trimStart;
      let playDur = effectiveDur;

      if (t0 < 0) {
        const skip = -t0;
        if (skip >= playDur) return;
        bufStart += skip * speed;
        playDur -= skip;
        t0 = 0;
      }

      playDur = Math.min(playDur, Math.max(0, targetDurationSec - t0));
      if (playDur <= 0.02) return;

      const src = offline.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = speed;

      const gain = offline.createGain();
      const targetGain = Math.min(2.0, (audioCfg.volume / 100) * gainWeight);
      const safeFadeIn = Math.min(fadeIn, playDur * 0.45);
      const safeFadeOut = Math.min(fadeOut, playDur * 0.45);

      gain.gain.setValueAtTime(safeFadeIn > 0.005 ? 0.0001 : targetGain, t0);
      if (safeFadeIn > 0.005) {
        gain.gain.linearRampToValueAtTime(targetGain, t0 + safeFadeIn);
      }
      if (safeFadeOut > 0.005) {
        gain.gain.setValueAtTime(targetGain, Math.max(t0 + safeFadeIn, t0 + playDur - safeFadeOut));
        gain.gain.linearRampToValueAtTime(0.0001, t0 + playDur);
      }

      src.connect(gain);
      gain.connect(limiter);
      src.start(t0, bufStart, playDur * speed);
    };

    if (mode === 'original' && hasVideoAudio) {
      addTrack(audioCfg.videoBuffer, 1.0, audioCfg.trimStart, audioCfg.trimEnd, audioCfg.speed, audioCfg.fadeIn, audioCfg.fadeOut, audioCfg.offsetSec);
    } else if (mode === 'replace' && hasCustom) {
      addTrack(audioCfg.customBuffer, 1.0, audioCfg.trimStart, audioCfg.trimEnd, audioCfg.speed, audioCfg.fadeIn, audioCfg.fadeOut, audioCfg.offsetSec);
    } else if (mode === 'mix') {
      const mixPct = audioCfg.mixBalance / 100;
      if (hasVideoAudio) {
        addTrack(audioCfg.videoBuffer, 1 - mixPct * 0.7, 0, Math.min(audioCfg.videoBuffer.duration, targetDurationSec), 1.0, 0.03, 0.05, 0);
      }
      if (hasCustom) {
        addTrack(audioCfg.customBuffer, 0.3 + mixPct * 0.7, audioCfg.trimStart, audioCfg.trimEnd, audioCfg.speed, audioCfg.fadeIn, audioCfg.fadeOut, audioCfg.offsetSec);
      }
    } else if (hasCustom) {
      addTrack(audioCfg.customBuffer, 1.0, audioCfg.trimStart, audioCfg.trimEnd, audioCfg.speed, audioCfg.fadeIn, audioCfg.fadeOut, audioCfg.offsetSec);
    }

    return offline.startRendering();
  }

  /**
   * Start microphone recording (auto-stops at 10s).
   * @param {(elapsedSec: number) => void} onTick
   * @param {(blob: Blob) => void} onDone
   * @param {(err: Error) => void} onError
   */
  async startRecording(onTick, onDone, onError) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Browser tidak mendukung rekaman mikrofon.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }
    });
    this.recStream = stream;

    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];
    const mimeType = mimeCandidates.find((m) => window.MediaRecorder?.isTypeSupported(m)) || '';
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    this.mediaRecorder = recorder;

    const chunks = [];
    const startedAt = performance.now();

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = () => {
      clearInterval(this.recInterval);
      stream.getTracks().forEach((t) => t.stop());
      this.recStream = null;
      this.mediaRecorder = null;
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      onDone(blob);
    };

    recorder.onerror = () => {
      clearInterval(this.recInterval);
      stream.getTracks().forEach((t) => t.stop());
      onError(new Error('Gagal merekam suara.'));
    };

    recorder.start(150);
    this.recInterval = setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1000;
      onTick(elapsed);
      if (elapsed >= 10.0) {
        this.stopRecording();
      }
    }, 80);
  }

  stopRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }
}
