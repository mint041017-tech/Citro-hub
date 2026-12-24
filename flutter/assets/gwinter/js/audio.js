(function () {
  'use strict';

  const W = (window.Winter = window.Winter || {});

  const SCALE = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99];
  const CHORDS = [
    [146.83, 220.0, 261.63],
    [116.54, 174.61, 220.0],
    [130.81, 196.0, 246.94],
    [98.0, 146.83, 196.0]
  ];

  W.AudioEngine = class AudioEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.sfxBus = null;
      this.musicBus = null;
      this.windGain = null;
      this.windFilter = null;
      this.muted = Boolean(W.storage.get('muted', false));
      this.beatTimer = 0;
      this.beatIndex = 0;
      this.chordTimer = 0;
      this.chordIndex = 0;
      this.crackleTimer = 0.2;
      this.lights = 0;
      this.mode = 'title';
      this.noiseBuffer = null;
    }

    unlock() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return;
      }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      try {
        this.ctx = new Ctx();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.ratio.value = 4;
        comp.connect(this.ctx.destination);

        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.75;
        this.master.connect(comp);

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 0.85;
        this.sfxBus.connect(this.master);

        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = 0.42;
        this.musicBus.connect(this.master);

        this.noiseBuffer = this.makeNoiseBuffer(2.0);
        this.startWind();
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      } catch (_) {
        this.ctx = null;
      }
    }

    makeNoiseBuffer(seconds) {
      const len = Math.floor(this.ctx.sampleRate * seconds);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
      return buf;
    }

    startWind() {
      if (!this.ctx || !this.noiseBuffer) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'lowpass';
      this.windFilter.frequency.value = 360;
      this.windFilter.Q.value = 1.2;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.05;
      src.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.master);
      src.start();
    }

    setMuted(value) {
      this.muted = Boolean(value);
      W.storage.set('muted', this.muted);
      if (this.ctx && this.master) {
        this.master.gain.setTargetAtTime(this.muted ? 0 : 0.75, this.ctx.currentTime, 0.05);
      }
    }

    toggleMuted() {
      this.unlock();
      this.setMuted(!this.muted);
      return this.muted;
    }

    tone(opts) {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime + (opts.delay || 0);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = opts.type || 'sine';
      osc.frequency.setValueAtTime(opts.freq, now);
      if (opts.toFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.toFreq), now + (opts.dur || 0.3));
      const vol = opts.vol || 0.15;
      const attack = opts.attack || 0.008;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (opts.dur || 0.3));
      osc.connect(gain);
      gain.connect(opts.bus || this.sfxBus);
      osc.start(now);
      osc.stop(now + (opts.dur || 0.3) + 0.05);
    }

    bell(freq, vol, dur, delay) {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime + (delay || 0);
      const carrier = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      const gain = this.ctx.createGain();
      carrier.type = 'sine';
      mod.type = 'sine';
      carrier.frequency.setValueAtTime(freq, now);
      mod.frequency.setValueAtTime(freq * 2.756, now);
      modGain.gain.setValueAtTime(freq * 1.2, now);
      modGain.gain.exponentialRampToValueAtTime(1, now + dur * 0.7);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(gain);
      gain.connect(this.sfxBus);
      mod.start(now);
      carrier.start(now);
      mod.stop(now + dur + 0.05);
      carrier.stop(now + dur + 0.05);
    }

    noiseBurst(dur, freq, vol, delay, filterType) {
      if (!this.ctx || this.muted || !this.noiseBuffer) return;
      const now = this.ctx.currentTime + (delay || 0);
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType || 'bandpass';
      filter.frequency.setValueAtTime(freq, now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.35), now + dur);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxBus);
      src.start(now, Math.random() * 0.8);
      src.stop(now + dur + 0.05);
    }

    ui() {
      this.tone({ freq: 660, toFreq: 880, dur: 0.11, vol: 0.08, type: 'triangle' });
    }

    pickup(combo) {
      const idx = Math.min(SCALE.length - 1, Math.floor((combo || 0) % SCALE.length));
      const octave = Math.floor((combo || 0) / 24) > 0 ? 2 : 1;
      this.bell(SCALE[idx] * octave, 0.085, 0.42);
    }

    dash() {
      this.noiseBurst(0.28, 1400, 0.2);
      this.tone({ freq: 320, toFreq: 120, dur: 0.22, vol: 0.13, type: 'triangle' });
    }

    pulse() {
      this.bell(293.66, 0.24, 1.5);
      this.bell(440, 0.13, 1.2, 0.04);
      this.tone({ freq: 110, toFreq: 52, dur: 0.55, vol: 0.2, type: 'sine' });
      this.noiseBurst(0.35, 900, 0.1);
    }

    smash() {
      this.noiseBurst(0.16, 2400, 0.16);
      this.bell(1046, 0.06, 0.22);
    }

    enemyDie() {
      this.tone({ freq: 260, toFreq: 90, dur: 0.16, vol: 0.1, type: 'triangle' });
      this.noiseBurst(0.14, 1200, 0.09);
    }

    hurt() {
      this.tone({ freq: 180, toFreq: 68, dur: 0.32, vol: 0.22, type: 'sawtooth' });
      this.noiseBurst(0.24, 420, 0.2, 0, 'lowpass');
    }

    shieldBreak() {
      this.bell(880, 0.16, 0.6);
      this.noiseBurst(0.2, 3600, 0.12);
    }

    beacon() {
      const notes = [293.66, 349.23, 440, 587.33, 698.46];
      notes.forEach((n, i) => this.bell(n, 0.17, 1.8, i * 0.085));
      this.tone({ freq: 73.42, toFreq: 146.83, dur: 1.2, vol: 0.16, type: 'triangle' });
      this.noiseBurst(0.6, 700, 0.14, 0, 'lowpass');
    }

    upgrade() {
      [440, 523.25, 587.33, 880].forEach((n, i) =>
        this.tone({ freq: n, dur: 0.35, vol: 0.1, type: 'triangle', delay: i * 0.07 })
      );
    }

    bossRoar() {
      this.tone({ freq: 92, toFreq: 38, dur: 1.6, vol: 0.26, type: 'sawtooth' });
      this.tone({ freq: 97, toFreq: 41, dur: 1.6, vol: 0.2, type: 'sawtooth' });
      this.noiseBurst(1.4, 260, 0.28, 0, 'lowpass');
    }

    win() {
      const seq = [293.66, 349.23, 440, 587.33, 698.46, 880, 1174.66];
      seq.forEach((n, i) => this.bell(n, 0.16, 1.9, i * 0.12));
    }

    lose() {
      [587.33, 523.25, 440, 349.23, 293.66].forEach((n, i) => this.bell(n, 0.12, 1.4, i * 0.18));
      this.noiseBurst(1.2, 300, 0.1, 0, 'lowpass');
    }

    update(dt, params) {
      if (!this.ctx || this.muted) return;
      this.lights = params.lights || 0;
      const windLevel = 0.035 + (params.wind || 0) * 0.11 + (params.blizzard ? 0.07 : 0);
      this.windGain.gain.setTargetAtTime(windLevel, this.ctx.currentTime, 0.25);
      this.windFilter.frequency.setTargetAtTime(280 + (params.wind || 0) * 700 + (params.blizzard ? 500 : 0), this.ctx.currentTime, 0.3);

      if ((params.fireProximity || 0) > 0.1) {
        this.crackleTimer -= dt;
        if (this.crackleTimer <= 0) {
          this.crackleTimer = 0.07 + Math.random() * 0.24;
          this.noiseBurst(0.035, 1800 + Math.random() * 2200, 0.03 * params.fireProximity);
        }
      }

      const playing = params.playing;
      const step = playing ? 0.36 : 0.58;
      this.beatTimer -= dt;
      if (this.beatTimer <= 0) {
        this.beatTimer += step;
        const density = 0.24 + this.lights * 0.1 + (playing ? 0.08 : 0);
        if (Math.random() < density) {
          const pattern = [0, 2, 4, 3, 5, 2, 1, 4];
          const note = SCALE[(pattern[this.beatIndex % pattern.length] + (this.lights > 2 && this.beatIndex % 3 === 0 ? 2 : 0)) % SCALE.length];
          this.bell(note, 0.045 + this.lights * 0.004, 1.4);
          if (!this._musicNodes) this._musicNodes = [];
        }
        this.beatIndex++;
      }

      this.chordTimer -= dt;
      if (this.chordTimer <= 0) {
        this.chordTimer += 4.6;
        const chord = CHORDS[this.chordIndex % CHORDS.length];
        this.chordIndex++;
        chord.forEach((freq) => {
          this.tone({ freq, dur: 4.4, attack: 1.1, vol: 0.026, type: 'sine', bus: this.musicBus });
          this.tone({ freq: freq * 1.003, dur: 4.4, attack: 1.3, vol: 0.016, type: 'triangle', bus: this.musicBus });
        });
      }
    }
  };
})();
