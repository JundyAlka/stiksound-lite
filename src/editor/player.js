/**
 * Master synced playback controller for preview canvas + Web Audio + Loop + Mini-Player.
 */
export class SyncedPlayer {
  constructor({ renderer, audioEngine, bgRemover, getState, onTick, onStateChange }) {
    this.renderer = renderer;
    this.audioEngine = audioEngine;
    this.bgRemover = bgRemover;
    this.getState = getState;
    this.onTick = onTick;
    this.onStateChange = onStateChange;

    this.playing = false;
    this.rafId = null;
    this.cycleStartedAt = 0;
    this.currentTime = 0;
  }

  /**
   * Compute effective sticker output duration (0.2s .. maxDuration).
   */
  getEffectiveDuration() {
    const st = this.getState();
    const maxAllowed = st.audioCfg.maxDuration;
    const ac = st.audioCfg;

    // Check active audio duration
    let audioDur = 0;
    if (!ac.muted && ac.videoAudioMode !== 'mute') {
      const hasOrig = ac.videoAudioMode === 'original' && ac.videoBuffer;
      const hasCustom = ac.videoAudioMode !== 'original' && ac.customBuffer;
      if (hasOrig || hasCustom || (ac.videoAudioMode === 'mix' && (ac.videoBuffer || ac.customBuffer))) {
        audioDur = Math.max(0.2, (ac.trimEnd - ac.trimStart) / ac.speed);
      }
    }

    let visualDur = 0;
    if (st.visual) {
      if (st.visual.type === 'image') {
        visualDur = audioDur > 0 ? audioDur : 3.0;
      } else {
        const span = Math.max(0.2, st.visualCfg.clipEnd - st.visualCfg.clipStart);
        visualDur = span / st.visualCfg.visualSpeed;
      }
    }

    let total = audioDur > 0 ? audioDur : visualDur;
    if (st.visual && st.visual.type !== 'image' && audioDur === 0) {
      total = visualDur;
    }
    return Math.max(0.2, Math.min(maxAllowed, total || 3.0));
  }

  renderStaticFrame(ctx, showGuides = false) {
    const st = this.getState();
    this.renderer.render(ctx, st, this.currentTime, {
      opaqueBackground: false,
      showGuides,
      bgRemover: this.bgRemover
    });
  }

  play(ctx, { triggerPop = false } = {}) {
    const st = this.getState();
    if (!st.visual) return;

    this.stop({ resetTime: false });
    this.playing = true;
    const dur = this.getEffectiveDuration();
    if (this.currentTime >= dur) this.currentTime = 0;

    if (triggerPop) {
      const mat = document.getElementById('sticker-mat');
      if (mat) {
        mat.classList.remove('pop-bounce');
        void mat.offsetWidth;
        mat.classList.add('pop-bounce');
      }
    }

    this._startCycle(ctx, this.currentTime);
    this.onStateChange?.(true);
  }

  _startCycle(ctx, offsetSec = 0) {
    const st = this.getState();
    const dur = this.getEffectiveDuration();
    this.cycleStartedAt = performance.now() - offsetSec * 1000;

    if (st.visual?.type === 'video' && st.visual.videoEl) {
      const vid = st.visual.videoEl;
      const mapped = this.renderer.mapVisualTime(st.visual, st.visualCfg, offsetSec);
      vid.playbackRate = st.visualCfg.visualSpeed;
      vid.currentTime = Math.min(mapped, Math.max(0, vid.duration - 0.03));
      vid.play().catch(() => {});
    }

    this.audioEngine.scheduleCycle(st.audioCfg, dur, offsetSec);

    const tick = () => {
      if (!this.playing) return;
      const curState = this.getState();
      const totalDur = this.getEffectiveDuration();
      const elapsed = (performance.now() - this.cycleStartedAt) / 1000;

      if (elapsed >= totalDur) {
        if (curState.loop) {
          this.currentTime = 0;
          this.onTick?.(0, totalDur);
          this._startCycle(ctx, 0);
          return;
        } else {
          this.currentTime = 0;
          this.stop({ resetTime: true });
          this.renderStaticFrame(ctx);
          return;
        }
      }

      this.currentTime = elapsed;

      // Keep video synced inside trimmed clip window
      if (curState.visual?.type === 'video' && curState.visual.videoEl) {
        const vid = curState.visual.videoEl;
        const expected = this.renderer.mapVisualTime(curState.visual, curState.visualCfg, elapsed);
        if (Math.abs(vid.currentTime - expected) > 0.22) {
          vid.currentTime = Math.min(expected, Math.max(0, vid.duration - 0.03));
        }
        if (vid.paused && (curState.visualCfg.visualAutoLoop || elapsed * curState.visualCfg.visualSpeed < (curState.visualCfg.clipEnd - curState.visualCfg.clipStart))) {
          vid.play().catch(() => {});
        }
      }

      this.renderer.render(ctx, curState, elapsed, {
        opaqueBackground: false,
        showGuides: false,
        bgRemover: this.bgRemover
      });
      this.onTick?.(elapsed, totalDur);
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stop({ resetTime = false } = {}) {
    this.playing = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.audioEngine.stopPlayback();
    const st = this.getState();
    if (st.visual?.type === 'video' && st.visual.videoEl) {
      st.visual.videoEl.pause();
    }
    if (resetTime) {
      this.currentTime = 0;
      this.onTick?.(0, this.getEffectiveDuration());
    }
    this.onStateChange?.(false);
  }
}
