export type SoundTrackId =
  | 'rain'
  | 'wind'
  | 'fire'
  | 'stream'
  | 'night'
  | 'bamboo'
  | 'bowl'
  | 'pad';

export type SoundPresetId = 'rain-pine' | 'zen-bowl' | 'hearth' | 'stream';
export type SleepTimerMinutes = 0 | 15 | 30 | 60;

export interface SoundTrackMeta {
  id: SoundTrackId;
  name: string;
  category: 'nature' | 'music';
}

export interface SoundPreset {
  id: SoundPresetId;
  label: string;
  levels: Partial<Record<SoundTrackId, number>>;
}

export interface SoundscapeState {
  masterActive: boolean;
  levels: Record<SoundTrackId, number>;
  activePreset: SoundPresetId | null;
  foleyEnabled: boolean;
  sleepTimerMinutes: SleepTimerMinutes;
  sleepEndsAt: number | null;
}

export const SOUND_TRACKS: readonly SoundTrackMeta[] = [
  { id: 'rain', name: '檐下细雨', category: 'nature' },
  { id: 'wind', name: '山间松风', category: 'nature' },
  { id: 'fire', name: '围炉夜读', category: 'nature' },
  { id: 'stream', name: '溪水潺潺', category: 'nature' },
  { id: 'night', name: '夏夜虫鸣', category: 'nature' },
  { id: 'bamboo', name: '竹影清音', category: 'music' },
  { id: 'bowl', name: '寺庙颂钵', category: 'music' },
  { id: 'pad', name: '深夜暖雾', category: 'music' },
] as const;

export const SOUND_PRESETS: readonly SoundPreset[] = [
  { id: 'rain-pine', label: '夜雨松窗', levels: { rain: 0.56, wind: 0.34 } },
  { id: 'zen-bowl', label: '竹林颂钵', levels: { bamboo: 0.58, bowl: 0.36 } },
  { id: 'hearth', label: '围炉温书', levels: { fire: 0.62, pad: 0.32 } },
  { id: 'stream', label: '山溪虫鸣', levels: { stream: 0.52, night: 0.38 } },
] as const;

const DEFAULT_STORAGE_KEY = 'rwm-soundscape-v1';
const MIN_AUDIBLE_THRESHOLD = 0.08;
const SLEEP_FADE_WINDOW_MS = 30_000;

const TRACK_PAN: Record<SoundTrackId, number> = {
  rain: -0.24,
  wind: -0.14,
  fire: 0.18,
  stream: -0.18,
  night: 0.32,
  bamboo: 0.0,
  bowl: 0.0,
  pad: 0.06,
};

interface TrackRuntime {
  gain: GainNode;
  dispose: () => void;
}

export interface SoundscapeEngineOptions {
  createAudioContext?: () => AudioContext;
  storageKey?: string;
}

function emptyLevels(): Record<SoundTrackId, number> {
  return {
    rain: 0,
    wind: 0,
    fire: 0,
    stream: 0,
    night: 0,
    bamboo: 0,
    bowl: 0,
    pad: 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function createPinkNoiseBuffer(ctx: AudioContext, seconds = 3): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.042;
    b6 = white * 0.115926;
  }
  return buffer;
}

function createBrownNoiseBuffer(ctx: AudioContext, seconds = 3): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i += 1) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 0.55;
  }
  return buffer;
}

function defaultCreateAudioContext(): AudioContext {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API unavailable');
  }
  return new Ctor();
}

export class SoundscapeEngine {
  private readonly createAudioContext: () => AudioContext;
  private readonly storageKey: string;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private brownBuffer: AudioBuffer | null = null;
  private tracks = new Map<SoundTrackId, TrackRuntime>();
  private pendingDisposeTimers = new Map<SoundTrackId, ReturnType<typeof setTimeout>>();
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<(state: SoundscapeState) => void>();
  private sleepFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private sleepEndTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private state: SoundscapeState;
  private readonly handleVisibilityChange: () => void;

  constructor(options?: SoundscapeEngineOptions) {
    this.createAudioContext = options?.createAudioContext ?? defaultCreateAudioContext;
    this.storageKey = options?.storageKey ?? DEFAULT_STORAGE_KEY;
    this.state = this.loadInitialState();

    this.handleVisibilityChange = () => {
      if (this.disposed || !this.ctx) return;
      if (document.visibilityState === 'hidden') {
        void this.ctx.suspend().catch(() => {});
      } else if (document.visibilityState === 'visible' && this.state.masterActive) {
        void this.ctx.resume().catch(() => {});
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private loadInitialState(): SoundscapeState {
    const base: SoundscapeState = {
      masterActive: false,
      levels: emptyLevels(),
      activePreset: null,
      foleyEnabled: true,
      sleepTimerMinutes: 0,
      sleepEndsAt: null,
    };
    try {
      if (typeof localStorage === 'undefined') return base;
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return base;
      const parsed = JSON.parse(raw) as {
        levels?: Partial<Record<SoundTrackId, unknown>>;
        activePreset?: unknown;
        foleyEnabled?: unknown;
      };
      if (parsed.levels && typeof parsed.levels === 'object') {
        for (const t of SOUND_TRACKS) {
          const val = parsed.levels[t.id];
          if (typeof val === 'number' && Number.isFinite(val)) {
            const clamped = clamp(val, 0, 1);
            base.levels[t.id] = clamped < MIN_AUDIBLE_THRESHOLD ? 0 : clamped;
          }
        }
      }
      if (
        typeof parsed.activePreset === 'string' &&
        SOUND_PRESETS.some((p) => p.id === parsed.activePreset)
      ) {
        base.activePreset = parsed.activePreset as SoundPresetId;
      }
      if (typeof parsed.foleyEnabled === 'boolean') {
        base.foleyEnabled = parsed.foleyEnabled;
      }
    } catch {
      // Ignore malformed storage payload.
    }
    return base;
  }

  private persist(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(
        this.storageKey,
        JSON.stringify({
          levels: this.state.levels,
          activePreset: this.state.activePreset,
          foleyEnabled: this.state.foleyEnabled,
        }),
      );
    } catch {
      // Ignore quota/private-mode storage errors.
    }
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  getState(): SoundscapeState {
    return {
      ...this.state,
      levels: { ...this.state.levels },
    };
  }

  subscribe(listener: (state: SoundscapeState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private ensureAudio(): AudioContext | null {
    if (this.disposed) return null;
    try {
      if (!this.ctx) {
        this.ctx = this.createAudioContext();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private getPinkBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.pinkBuffer) this.pinkBuffer = createPinkNoiseBuffer(ctx, 3);
    return this.pinkBuffer;
  }

  private getBrownBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.brownBuffer) this.brownBuffer = createBrownNoiseBuffer(ctx, 3);
    return this.brownBuffer;
  }

  private startTrackNodes(id: SoundTrackId, ctx: AudioContext): TrackRuntime {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    const dest = this.masterGain ?? ctx.destination;
    const cleanups: Array<() => void> = [];

    // Gentle spatial stereo width on headphones when StereoPannerNode is available
    let panner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      try {
        panner = ctx.createStereoPanner();
        panner.pan.value = TRACK_PAN[id];
        gain.connect(panner);
        panner.connect(dest);
        cleanups.push(() => {
          try {
            panner?.disconnect();
          } catch {}
        });
      } catch {
        panner = null;
        gain.connect(dest);
      }
    } else {
      gain.connect(dest);
    }

    const makeLoopedNoise = (buffer: AudioBuffer) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.start();
      cleanups.push(() => {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // Ignore already stopped source
        }
      });
      return src;
    };

    if (id === 'rain') {
      const src = makeLoopedNoise(this.getPinkBuffer(ctx));
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1120;
      bp.Q.value = 0.72;
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'lowpass';
      shelf.frequency.value = 3400;
      src.connect(bp);
      bp.connect(shelf);
      shelf.connect(gain);
    } else if (id === 'wind') {
      const src = makeLoopedNoise(this.getPinkBuffer(ctx));
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 360;
      bp.Q.value = 1.9;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      lfoGain.gain.value = 155;
      lfo.connect(lfoGain);
      lfoGain.connect(bp.frequency);
      lfo.start();
      cleanups.push(() => {
        try {
          lfo.stop();
          lfo.disconnect();
        } catch {}
      });
      src.connect(bp);
      bp.connect(gain);
    } else if (id === 'fire') {
      const src = makeLoopedNoise(this.getBrownBuffer(ctx));
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 280;
      lp.Q.value = 0.9;
      src.connect(lp);
      lp.connect(gain);
      const crackleTimer = setInterval(() => {
        if (!this.state.masterActive || this.state.levels.fire <= 0) return;
        const burst = ctx.createBufferSource();
        burst.buffer = this.getPinkBuffer(ctx);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1600 + Math.random() * 1400;
        bp.Q.value = 3.2;
        const eg = ctx.createGain();
        const now = ctx.currentTime;
        eg.gain.setValueAtTime(0.0001, now);
        eg.gain.linearRampToValueAtTime(0.07 * this.state.levels.fire, now + 0.008);
        eg.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
        burst.connect(bp);
        bp.connect(eg);
        eg.connect(gain);
        burst.start(now, Math.random() * 1.5, 0.06);
      }, 950);
      cleanups.push(() => clearInterval(crackleTimer));
    } else if (id === 'stream') {
      const src = makeLoopedNoise(this.getPinkBuffer(ctx));
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 640;
      bp.Q.value = 1.35;
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 0.23;
      lfoGain.gain.value = 95;
      lfo.connect(lfoGain);
      lfoGain.connect(bp.frequency);
      lfo.start();
      cleanups.push(() => {
        try {
          lfo.stop();
          lfo.disconnect();
        } catch {}
      });
      src.connect(bp);
      bp.connect(gain);
    } else if (id === 'night') {
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const subGain = ctx.createGain();
      const lp = ctx.createBiquadFilter();
      osc.type = 'sine';
      osc.frequency.value = 3980;
      lp.type = 'lowpass';
      lp.frequency.value = 4600;
      subGain.gain.value = 0.015;
      lfo.frequency.value = 3.1;
      lfoGain.gain.value = 0.012;
      lfo.connect(lfoGain);
      lfoGain.connect(subGain.gain);
      osc.connect(lp);
      lp.connect(subGain);
      subGain.connect(gain);
      osc.start();
      lfo.start();
      cleanups.push(() => {
        try {
          osc.stop();
          lfo.stop();
        } catch {}
      });
    } else if (id === 'bamboo') {
      const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
      const strike = () => {
        if (!this.state.masterActive || this.state.levels.bamboo <= 0) return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const eg = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = scale[Math.floor(Math.random() * scale.length)];
        eg.gain.setValueAtTime(0.0001, now);
        eg.gain.linearRampToValueAtTime(0.085, now + 0.055);
        eg.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
        osc.connect(eg);
        if (panner) {
          panner.pan.value = (Math.random() - 0.5) * 0.9;
        }
        eg.connect(gain);
        osc.start(now);
        osc.stop(now + 3.5);
      };
      strike();
      const timer = setInterval(strike, 2600);
      cleanups.push(() => clearInterval(timer));
    } else if (id === 'bowl') {
      const freqs = [174, 348.4, 522.2];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const partialGain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = f;
        partialGain.gain.value = 0.06 / (idx + 1);
        osc.connect(partialGain);
        partialGain.connect(gain);
        osc.start();
        cleanups.push(() => {
          try {
            osc.stop();
          } catch {}
        });
      });
    } else if (id === 'pad') {
      const chord = [130.81, 196.0, 246.94, 293.66];
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 620;
      lp.connect(gain);
      chord.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = f;
        g.gain.value = 0.04 / (idx * 0.45 + 1);
        osc.connect(g);
        g.connect(lp);
        osc.start();
        cleanups.push(() => {
          try {
            osc.stop();
          } catch {}
        });
      });
    }

    return {
      gain,
      dispose: () => {
        for (const fn of cleanups) fn();
        try {
          gain.disconnect();
        } catch {}
      },
    };
  }

  private cancelSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private cancelTrackDispose(id: SoundTrackId): void {
    const timer = this.pendingDisposeTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.pendingDisposeTimers.delete(id);
    }
  }

  private scheduleTrackDispose(id: SoundTrackId, rt: TrackRuntime): void {
    if (this.pendingDisposeTimers.has(id)) return;
    const timer = setTimeout(() => {
      this.pendingDisposeTimers.delete(id);
      if (this.tracks.get(id) === rt && this.state.levels[id] <= 0) {
        rt.dispose();
        this.tracks.delete(id);
      }
    }, 900);
    this.pendingDisposeTimers.set(id, timer);
  }

  private syncAudioGraph(): void {
    const anyNonZero = SOUND_TRACKS.some((t) => this.state.levels[t.id] > 0);
    if (!this.state.masterActive || !anyNonZero) {
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.25);
        this.cancelSuspendTimer();
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          if (!this.disposed && this.ctx && !this.state.masterActive) {
            void this.ctx.suspend().catch(() => {});
          }
        }, 950);
      }
      // Schedule deferred disposal for zeroed tracks after fade-out completes
      for (const [id, rt] of this.tracks.entries()) {
        if (this.state.levels[id] <= 0) {
          this.scheduleTrackDispose(id, rt);
        }
      }
      return;
    }

    this.cancelSuspendTimer();
    const ctx = this.ensureAudio();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.85, now, 0.35);

    for (const track of SOUND_TRACKS) {
      const level = this.state.levels[track.id];
      const existing = this.tracks.get(track.id);
      if (level > 0) {
        this.cancelTrackDispose(track.id);
        const rt = existing ?? this.startTrackNodes(track.id, ctx);
        if (!existing) this.tracks.set(track.id, rt);
        rt.gain.gain.cancelScheduledValues(now);
        rt.gain.gain.setTargetAtTime(level * 0.68, now, 0.32);
      } else if (existing) {
        existing.gain.gain.cancelScheduledValues(now);
        existing.gain.gain.setTargetAtTime(0.0001, now, 0.22);
        this.scheduleTrackDispose(track.id, existing);
      }
    }
  }

  private clearSleepTimers(): void {
    if (this.sleepFadeTimer !== null) {
      clearTimeout(this.sleepFadeTimer);
      this.sleepFadeTimer = null;
    }
    if (this.sleepEndTimer !== null) {
      clearTimeout(this.sleepEndTimer);
      this.sleepEndTimer = null;
    }
  }

  setTrackLevel(id: SoundTrackId, rawLevel: number): void {
    const clamped = clamp(rawLevel, 0, 1);
    const nextLevel = clamped < MIN_AUDIBLE_THRESHOLD ? 0 : Number(clamped.toFixed(3));
    const nextLevels = { ...this.state.levels, [id]: nextLevel };
    const anyOn = SOUND_TRACKS.some((t) => nextLevels[t.id] > 0);
    this.state = {
      ...this.state,
      levels: nextLevels,
      activePreset: null,
      masterActive: nextLevel > 0 ? true : anyOn ? this.state.masterActive : false,
    };
    if (!this.state.masterActive) {
      this.clearSleepTimers();
      this.state.sleepTimerMinutes = 0;
      this.state.sleepEndsAt = null;
    }
    this.persist();
    this.syncAudioGraph();
    this.emit();
  }

  applyPreset(presetId: SoundPresetId): void {
    const preset = SOUND_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const nextLevels = emptyLevels();
    for (const [k, v] of Object.entries(preset.levels)) {
      if (typeof v === 'number') {
        nextLevels[k as SoundTrackId] = clamp(v, 0, 1);
      }
    }
    this.state = {
      ...this.state,
      levels: nextLevels,
      activePreset: presetId,
      masterActive: true,
    };
    this.persist();
    this.syncAudioGraph();
    this.emit();
  }

  clearAll(): void {
    this.clearSleepTimers();
    this.state = {
      ...this.state,
      levels: emptyLevels(),
      activePreset: null,
      masterActive: false,
      sleepTimerMinutes: 0,
      sleepEndsAt: null,
    };
    this.persist();
    this.syncAudioGraph();
    this.emit();
  }

  setMasterActive(active: boolean): void {
    if (active) {
      const anyNonZero = SOUND_TRACKS.some((t) => this.state.levels[t.id] > 0);
      if (!anyNonZero) {
        this.applyPreset('rain-pine');
        return;
      }
    } else {
      this.clearSleepTimers();
    }
    this.state = {
      ...this.state,
      masterActive: active,
      sleepTimerMinutes: active ? this.state.sleepTimerMinutes : 0,
      sleepEndsAt: active ? this.state.sleepEndsAt : null,
    };
    this.syncAudioGraph();
    this.emit();
  }

  toggleMaster(): void {
    this.setMasterActive(!this.state.masterActive);
  }

  setFoleyEnabled(enabled: boolean): void {
    this.state = {
      ...this.state,
      foleyEnabled: enabled,
    };
    this.persist();
    this.emit();
  }

  setSleepTimer(minutes: SleepTimerMinutes): void {
    this.clearSleepTimers();
    if (minutes === 0 || !this.state.masterActive) {
      this.state = {
        ...this.state,
        sleepTimerMinutes: 0,
        sleepEndsAt: null,
      };
      this.emit();
      return;
    }

    const durationMs = minutes * 60_000;
    const endsAt = Date.now() + durationMs;
    this.state = {
      ...this.state,
      sleepTimerMinutes: minutes,
      sleepEndsAt: endsAt,
    };

    const fadeDelay = Math.max(0, durationMs - SLEEP_FADE_WINDOW_MS);
    this.sleepFadeTimer = setTimeout(() => {
      if (this.ctx && this.masterGain && this.state.masterActive) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(
          Math.max(0.0001, this.masterGain.gain.value || 0.85),
          now,
        );
        this.masterGain.gain.linearRampToValueAtTime(
          0.0001,
          now + Math.min(SLEEP_FADE_WINDOW_MS, durationMs) / 1000,
        );
      }
    }, fadeDelay);

    this.sleepEndTimer = setTimeout(() => {
      this.clearSleepTimers();
      this.state = {
        ...this.state,
        masterActive: false,
        sleepTimerMinutes: 0,
        sleepEndsAt: null,
      };
      this.syncAudioGraph();
      this.emit();
    }, durationMs);

    this.emit();
  }

  /**
   * Synthesizes a subtle paper brush foley ONLY when Bandu audio is actively opted in
   * (`masterActive && foleyEnabled`) so cold-start taps never steal Android AudioFocus
   * from the user's external music/podcast apps.
   */
  playPaperFoley(kind: 'pull' | 'turn'): void {
    if (!this.state.masterActive || !this.state.foleyEnabled) return;
    const ctx = this.ensureAudio();
    if (!ctx) return;
    try {
      const src = ctx.createBufferSource();
      src.buffer = this.getPinkBuffer(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const now = ctx.currentTime;
      const duration = kind === 'pull' ? 0.48 : 0.2;
      bp.frequency.setValueAtTime(kind === 'pull' ? 1550 : 1950, now);
      bp.frequency.exponentialRampToValueAtTime(kind === 'pull' ? 720 : 980, now + duration);
      bp.Q.value = kind === 'pull' ? 1.55 : 2.1;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(kind === 'pull' ? 0.13 : 0.085, now + (kind === 'pull' ? 0.11 : 0.04));
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain ?? ctx.destination);
      src.start(now, 0, duration + 0.04);
      src.stop(now + duration + 0.05);
    } catch {
      // Ignore synthesis failure on locked audio contexts.
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearSleepTimers();
    this.cancelSuspendTimer();
    for (const timer of this.pendingDisposeTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingDisposeTimers.clear();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    for (const rt of this.tracks.values()) {
      rt.dispose();
    }
    this.tracks.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
    this.listeners.clear();
  }
}

export const soundscapeEngine = new SoundscapeEngine();
