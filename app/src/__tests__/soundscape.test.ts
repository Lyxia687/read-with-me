import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SOUND_PRESETS,
  SOUND_TRACKS,
  SoundscapeEngine,
  type SoundTrackId,
} from '../lib/soundscape';
import { SoundscapeSheet } from '../components/SoundscapeSheet';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function createMockAudioContext() {
  let state: AudioContextState = 'running';
  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });
  const makeNode = () => {
    const node = {
      connect: vi.fn(() => node),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      loop: false,
      buffer: null as AudioBuffer | null,
      type: 'sine',
      gain: makeParam(0),
      frequency: makeParam(440),
      Q: makeParam(1),
    };
    return node;
  };
  const createdNodes: ReturnType<typeof makeNode>[] = [];
  const ctx = {
    get state() {
      return state;
    },
    currentTime: 0,
    sampleRate: 44100,
    destination: makeNode(),
    createGain: vi.fn(() => {
      const n = makeNode();
      createdNodes.push(n);
      return n;
    }),
    createBiquadFilter: vi.fn(() => {
      const n = makeNode();
      createdNodes.push(n);
      return n;
    }),
    createOscillator: vi.fn(() => {
      const n = makeNode();
      createdNodes.push(n);
      return n;
    }),
    createBuffer: vi.fn((_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    })),
    createBufferSource: vi.fn(() => {
      const n = makeNode();
      createdNodes.push(n);
      return n;
    }),
    suspend: vi.fn(async () => {
      state = 'suspended';
    }),
    resume: vi.fn(async () => {
      state = 'running';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
  };
  return { ctx: ctx as unknown as AudioContext, spy: ctx, createdNodes };
}

function mount(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('SoundscapeEngine & SoundscapeSheet', () => {
  const STORAGE_KEY = 'rwm-soundscape-test';

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEY);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.removeItem(STORAGE_KEY);
  });

  it('keeps AudioContext cold and silences foley on cold start even with saved levels', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        levels: { rain: 0.6, wind: 0.35 },
        activePreset: 'rain-pine',
        foleyEnabled: true,
      }),
    );
    const factory = vi.fn(() => createMockAudioContext().ctx);
    const engine = new SoundscapeEngine({
      createAudioContext: factory,
      storageKey: STORAGE_KEY,
    });

    const state = engine.getState();
    expect(state.masterActive).toBe(false);
    expect(state.levels.rain).toBeCloseTo(0.6);
    expect(state.levels.wind).toBeCloseTo(0.35);

    engine.playPaperFoley('pull');
    engine.playPaperFoley('turn');
    expect(factory).not.toHaveBeenCalled();

    engine.dispose();
  });

  it('activates preset tracks, synthesizes foley only when masterActive && foleyEnabled', () => {
    const mock = createMockAudioContext();
    const factory = vi.fn(() => mock.ctx);
    const engine = new SoundscapeEngine({
      createAudioContext: factory,
      storageKey: STORAGE_KEY,
    });

    engine.applyPreset('rain-pine');
    const state = engine.getState();
    expect(state.masterActive).toBe(true);
    expect(state.activePreset).toBe('rain-pine');
    expect(state.levels.rain).toBeGreaterThan(0);
    expect(state.levels.wind).toBeGreaterThan(0);
    expect(factory).toHaveBeenCalledTimes(1);

    const beforeSources = mock.spy.createBufferSource.mock.calls.length;
    engine.playPaperFoley('pull');
    expect(mock.spy.createBufferSource.mock.calls.length).toBeGreaterThan(beforeSources);

    engine.setFoleyEnabled(false);
    const afterDisable = mock.spy.createBufferSource.mock.calls.length;
    engine.playPaperFoley('turn');
    expect(mock.spy.createBufferSource.mock.calls.length).toBe(afterDisable);

    engine.dispose();
  });

  it('separates master play/pause (preserves levels) from clearAll (zeroes levels)', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });

    engine.applyPreset('hearth');
    const savedFire = engine.getState().levels.fire;
    expect(savedFire).toBeGreaterThan(0);

    engine.setMasterActive(false);
    expect(engine.getState().masterActive).toBe(false);
    expect(engine.getState().levels.fire).toBe(savedFire);

    engine.toggleMaster();
    expect(engine.getState().masterActive).toBe(true);
    expect(engine.getState().levels.fire).toBe(savedFire);

    engine.clearAll();
    const cleared = engine.getState();
    expect(cleared.masterActive).toBe(false);
    expect(cleared.activePreset).toBeNull();
    for (const track of SOUND_TRACKS) {
      expect(cleared.levels[track.id]).toBe(0);
    }

    engine.dispose();
  });

  it('snaps sub-8% levels to 0 and deactivates master when last track turns off', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });

    engine.setTrackLevel('rain', 0.5);
    expect(engine.getState().masterActive).toBe(true);

    engine.setTrackLevel('rain', 0.05);
    expect(engine.getState().levels.rain).toBe(0);
    expect(engine.getState().masterActive).toBe(false);

    engine.dispose();
  });

  it('fades out and pauses via sleep timer while preserving slider levels', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });

    engine.applyPreset('zen-bowl');
    const savedBamboo = engine.getState().levels.bamboo;
    engine.setSleepTimer(15);
    expect(engine.getState().sleepTimerMinutes).toBe(15);
    expect(engine.getState().sleepEndsAt).not.toBeNull();

    vi.advanceTimersByTime(15 * 60 * 1000 + 50);

    const after = engine.getState();
    expect(after.masterActive).toBe(false);
    expect(after.sleepTimerMinutes).toBe(0);
    expect(after.sleepEndsAt).toBeNull();
    expect(after.levels.bamboo).toBe(savedBamboo);

    engine.dispose();
  });

  it('suspends AudioContext when document becomes hidden and resumes on return', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });
    engine.applyPreset('stream');

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(mock.spy.suspend).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(mock.spy.resume).toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    engine.dispose();
  });

  it('renders 8 pillars, presets, foley toggle, sleep timer and closes on Escape', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });
    const onClose = vi.fn();
    const mounted = mount(
      React.createElement(SoundscapeSheet, { isOpen: true, onClose, engine }),
    );
    try {
      const pillars = mounted.container.querySelectorAll('[data-track-id]');
      expect(pillars).toHaveLength(8);
      const trackIds = Array.from(pillars).map((el) => el.getAttribute('data-track-id')) as SoundTrackId[];
      expect(trackIds).toEqual(SOUND_TRACKS.map((t) => t.id));

      const presetButtons = mounted.container.querySelectorAll('[data-preset-id]');
      expect(presetButtons).toHaveLength(SOUND_PRESETS.length);

      act(() => {
        (presetButtons[0] as HTMLButtonElement).click();
      });
      expect(engine.getState().masterActive).toBe(true);

      const foleyBtn = mounted.container.querySelector<HTMLButtonElement>('[data-testid="foley-toggle"]')!;
      expect(foleyBtn.getAttribute('aria-pressed')).toBe('true');
      act(() => foleyBtn.click());
      expect(engine.getState().foleyEnabled).toBe(false);

      const timer30 = mounted.container.querySelector<HTMLButtonElement>('[data-timer-min="30"]')!;
      act(() => timer30.click());
      expect(engine.getState().sleepTimerMinutes).toBe(30);

      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      act(() => {
        window.dispatchEvent(escEvent);
      });
      expect(escEvent.defaultPrevented).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
      engine.dispose();
    }
  });

  it('suspends AudioContext after fade-out when paused or sleep timer expires (Important #3)', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });

    engine.applyPreset('rain-pine');
    expect(mock.spy.suspend).not.toHaveBeenCalled();

    engine.setMasterActive(false);
    // Still fading immediately after pause
    expect(mock.spy.suspend).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1200);
    expect(mock.spy.suspend).toHaveBeenCalledTimes(1);

    // Resuming cancels any pending suspend
    engine.setMasterActive(true);
    engine.setMasterActive(false);
    vi.advanceTimersByTime(300);
    engine.setMasterActive(true);
    vi.advanceTimersByTime(1200);
    expect(mock.spy.suspend).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it('defers track node disposal until after fade-out ramp to prevent audio clicks (Important #4)', () => {
    const mock = createMockAudioContext();
    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });

    engine.setTrackLevel('rain', 0.6);
    const rainSource = mock.spy.createBufferSource.mock.results[0].value;
    expect(rainSource.stop).not.toHaveBeenCalled();

    // Turning rain off must NOT synchronously stop the buffer source on the same tick
    engine.setTrackLevel('rain', 0);
    expect(rainSource.stop).not.toHaveBeenCalled();

    // After fade-out window, node stops and cleans up
    vi.advanceTimersByTime(1100);
    expect(rainSource.stop).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it('ignores sleep timer while paused, routes foley through masterGain, and applies stereo panning when supported', () => {
    const mock = createMockAudioContext();
    const panners: Array<{ pan: { value: number }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
    (mock.spy as Record<string, unknown>).createStereoPanner = vi.fn(() => {
      const p = {
        pan: { value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn() },
        connect: vi.fn(function (this: unknown) { return this; }),
        disconnect: vi.fn(),
      };
      panners.push(p);
      return p;
    });

    const engine = new SoundscapeEngine({
      createAudioContext: () => mock.ctx,
      storageKey: STORAGE_KEY,
    });

    // Starting sleep timer while paused must be a no-op
    engine.setSleepTimer(15);
    expect(engine.getState().sleepTimerMinutes).toBe(0);
    expect(engine.getState().sleepEndsAt).toBeNull();

    // Activating rain + night attaches stereo panners on opposite sides
    engine.setTrackLevel('rain', 0.5);
    engine.setTrackLevel('night', 0.4);
    expect(panners.length).toBeGreaterThanOrEqual(2);
    expect(panners.some((p) => p.pan.value < 0)).toBe(true);
    expect(panners.some((p) => p.pan.value > 0)).toBe(true);

    // Master gain is the very first GainNode created; foley should connect to masterGain, not destination
    const masterGain = mock.spy.createGain.mock.results[0].value;
    const gainCountBefore = mock.spy.createGain.mock.results.length;
    engine.playPaperFoley('pull');
    const foleyGain = mock.spy.createGain.mock.results[gainCountBefore].value;
    expect(foleyGain.connect).toHaveBeenCalledWith(masterGain);

    engine.dispose();
  });
});
