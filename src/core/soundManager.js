/**
 * Lightweight zero-dependency Web Audio API engine:
 * - Gentle pentatonic marimba/kalimba ambient BGM
 * - Tactile step & backtrack ticks
 * - Ascending chime when hitting numbered nodes (1 -> N)
 * - Soft error double-tone, undo/hint chimes
 * - Festive victory fanfare + firecracker/firework crackles
 */
const PENTATONIC_HZ = [
  261.63, 293.66, 329.63, 392.0, 440.0, // C4 D4 E4 G4 A4
  523.25, 587.33, 659.25, 783.99, 880.0, // C5 D5 E5 G5 A5
  1046.5, 1174.66, 1318.51 // C6 D6 E6
];

const BGM_MELODY = [
  0, 2, 4, 5, 4, 2, 3, 1,
  0, 3, 5, 7, 5, 4, 2, -1,
  1, 3, 4, 6, 5, 4, 3, 2,
  0, 2, 4, 5, 7, 5, 4, -1
];

export class SoundManager {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.muted = false;
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.lastStepSoundTime = 0;
  }

  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 1;
    this.masterGain.connect(this.ctx.destination);

    this.bgmGain = this.ctx.createGain();
    this.bgmGain.gain.value = 0.16;
    this.bgmGain.connect(this.masterGain);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.42;
    this.sfxGain.connect(this.masterGain);

    this.startBgmLoop();
    return true;
  }

  unlock() {
    this.ensureContext();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, now, 0.03);
    }
    if (!this.muted) {
      this.ensureContext();
    }
    return this.muted;
  }

  startBgmLoop() {
    if (this.bgmTimer) return;
    // Gentle 110 BPM eighth-note chill puzzle groove
    const intervalMs = 460;
    this.bgmTimer = setInterval(() => {
      if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
      const noteIdx = BGM_MELODY[this.bgmStep % BGM_MELODY.length];
      const step = this.bgmStep;
      this.bgmStep++;

      const now = this.ctx.currentTime;
      if (noteIdx >= 0) {
        const freq = PENTATONIC_HZ[noteIdx];
        this.playSoftPluck(freq, now, 0.36, 0.24, this.bgmGain);
      }
      // Subtle warm bass pulse every 4 beats
      if (step % 4 === 0) {
        const bassFreq = step % 8 === 0 ? 130.81 : 146.83; // C3 / D3
        this.playSoftPluck(bassFreq, now, 0.7, 0.22, this.bgmGain, 'sine');
      }
    }, intervalMs);
  }

  playSoftPluck(freq, startTime, duration, volume, dest, type = 'triangle') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  /**
   * Subtle tactile tick when sliding onto an empty cell.
   */
  playStep(pathLen = 1) {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastStepSoundTime < 0.032) return; // avoid audio spam on ultra-fast multi-cell swipe
    this.lastStepSoundTime = now;

    const baseFreq = 320 + Math.min(pathLen, 49) * 5.2;
    this.playSoftPluck(baseFreq, now, 0.075, 0.16, this.sfxGain, 'sine');
  }

  /**
   * Soft downward tick when backtracking along the pipe.
   */
  playBacktrack() {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;
    if (now - this.lastStepSoundTime < 0.035) return;
    this.lastStepSoundTime = now;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.065);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  /**
   * Bright ascending bell chime when connecting a numbered anchor (1 -> N).
   */
  playAnchorHit(anchorNum, maxNum = 12) {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;
    const idx = Math.min(
      PENTATONIC_HZ.length - 1,
      Math.floor(((anchorNum - 1) / Math.max(1, maxNum - 1)) * (PENTATONIC_HZ.length - 3)) + 2
    );
    const freq = PENTATONIC_HZ[idx];
    this.playSoftPluck(freq, now, 0.24, 0.36, this.sfxGain, 'triangle');
    this.playSoftPluck(freq * 2, now + 0.012, 0.16, 0.14, this.sfxGain, 'sine');
  }

  /**
   * Gentle double low tone on pause order/fill error.
   */
  playError() {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;
    this.playSoftPluck(220, now, 0.14, 0.28, this.sfxGain, 'triangle');
    this.playSoftPluck(185, now + 0.12, 0.22, 0.30, this.sfxGain, 'triangle');
  }

  playUndo() {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;
    this.playSoftPluck(420, now, 0.09, 0.18, this.sfxGain, 'sine');
    this.playSoftPluck(330, now + 0.05, 0.11, 0.16, this.sfxGain, 'sine');
  }

  playHint() {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;
    this.playSoftPluck(523.25, now, 0.14, 0.22, this.sfxGain, 'sine');
    this.playSoftPluck(659.25, now + 0.07, 0.18, 0.24, this.sfxGain, 'sine');
    this.playSoftPluck(783.99, now + 0.14, 0.22, 0.26, this.sfxGain, 'triangle');
  }

  /**
   * Synthesized festive firecracker/firework pop + sparkle crackle burst.
   */
  playFirecrackerPop(delaySec = 0, intensity = 1) {
    if (!this.ctx || this.muted) return;
    const start = this.ctx.currentTime + delaySec;

    // Short filtered noise burst for crisp firecracker snap
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.14);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.18));
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100 + Math.random() * 900, start);
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.42 * intensity, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(start);

    // Warm low thump of firework shell
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, start);
    osc.frequency.exponentialRampToValueAtTime(48, start + 0.12);
    oGain.gain.setValueAtTime(0.28 * intensity, start);
    oGain.gain.exponentialRampToValueAtTime(0.001, start + 0.13);
    osc.connect(oGain);
    oGain.connect(this.sfxGain);
    osc.start(start);
    osc.stop(start + 0.14);
  }

  /**
   * Joyful victory fanfare + staggered festive firecrackers!
   */
  playVictory(isAllCleared = false) {
    if (this.muted || !this.ensureContext()) return;
    const now = this.ctx.currentTime;

    // Bright major victory arpeggio
    const notes = isAllCleared
      ? [523.25, 659.25, 783.99, 1046.5, 880.0, 1046.5, 1318.51]
      : [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((hz, i) => {
      const t = now + i * 0.085;
      this.playSoftPluck(hz, t, 0.45, 0.34, this.sfxGain, 'triangle');
      this.playSoftPluck(hz * 0.5, t, 0.4, 0.16, this.sfxGain, 'sine');
    });

    // Festive firecracker pops!
    const popDelays = isAllCleared
      ? [0.12, 0.24, 0.38, 0.52, 0.72, 0.88, 1.08]
      : [0.14, 0.30, 0.48];
    popDelays.forEach((d, idx) => {
      this.playFirecrackerPop(d, idx % 2 === 0 ? 1.0 : 0.75);
    });
  }
}
