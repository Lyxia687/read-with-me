import React, { useEffect, useRef, useState } from 'react';
import {
  CloudRain,
  Wind,
  Flame,
  Waves,
  Moon,
  Music2,
  CircleDot,
  Cloud,
  Play,
  Pause,
  X,
  Volume2,
} from 'lucide-react';
import {
  SOUND_PRESETS,
  SOUND_TRACKS,
  soundscapeEngine,
  type SleepTimerMinutes,
  type SoundscapeEngine,
  type SoundscapeState,
  type SoundTrackId,
} from '../lib/soundscape';

export interface SoundscapeSheetProps {
  isOpen: boolean;
  onClose: () => void;
  engine?: SoundscapeEngine;
}

const TIMER_OPTIONS: readonly { minutes: SleepTimerMinutes; label: string }[] = [
  { minutes: 0, label: '关闭' },
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '60m' },
];

function renderTrackIcon(id: SoundTrackId) {
  switch (id) {
    case 'rain':
      return <CloudRain size={18} strokeWidth={1.65} />;
    case 'wind':
      return <Wind size={18} strokeWidth={1.65} />;
    case 'fire':
      return <Flame size={18} strokeWidth={1.65} />;
    case 'stream':
      return <Waves size={18} strokeWidth={1.65} />;
    case 'night':
      return <Moon size={18} strokeWidth={1.65} />;
    case 'bamboo':
      return <Music2 size={18} strokeWidth={1.65} />;
    case 'bowl':
      return <CircleDot size={18} strokeWidth={1.65} />;
    case 'pad':
      return <Cloud size={18} strokeWidth={1.65} />;
  }
}

export const SoundscapeSheet: React.FC<SoundscapeSheetProps> = ({
  isOpen,
  onClose,
  engine = soundscapeEngine,
}) => {
  const [state, setState] = useState<SoundscapeState>(() => engine.getState());
  const tapOriginRef = useRef<{ id: SoundTrackId; y: number; wasOff: boolean } | null>(null);

  useEffect(() => {
    setState(engine.getState());
    return engine.subscribe(setState);
  }, [engine]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const updateTrackFromPointer = (
    id: SoundTrackId,
    bar: HTMLDivElement,
    clientY: number,
  ) => {
    const rect = bar.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = 1 - Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    engine.setTrackLevel(id, ratio);
  };

  return (
    <div
      className="rwm-sound-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="离线音景混音器"
      onClick={onClose}
    >
      <div
        className="rwm-sound-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rwm-sound-head">
          <div>
            <h3 className="rwm-sound-title">离线音景</h3>
            <p className="rwm-sound-sub">100% 本地实时合成 · 可自由叠加混音</p>
          </div>
          <div className="rwm-sound-head-actions">
            <button
              type="button"
              className={`rwm-sound-master-btn ${state.masterActive ? 'is-playing' : ''}`}
              aria-label={state.masterActive ? '暂停全部音景' : '继续播放音景'}
              aria-pressed={state.masterActive}
              data-testid="sound-master-toggle"
              onClick={() => engine.toggleMaster()}
            >
              {state.masterActive ? <Pause size={15} /> : <Play size={15} />}
              <span>{state.masterActive ? '播放中' : '播放'}</span>
            </button>
            <button
              type="button"
              className="rwm-sound-close-btn"
              aria-label="关闭音景面板"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="rwm-sound-presets" role="group" aria-label="意境预设">
          {SOUND_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-preset-id={preset.id}
              className={`rwm-sound-preset-chip ${
                state.masterActive && state.activePreset === preset.id ? 'is-active' : ''
              }`}
              onClick={() => engine.applyPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            className="rwm-sound-preset-chip is-clear"
            data-testid="sound-clear-all"
            onClick={() => engine.clearAll()}
          >
            全部归零
          </button>
        </div>

        <div className="rwm-pillar-grid">
          {SOUND_TRACKS.map((track) => {
            const level = state.levels[track.id];
            const isOn = level > 0 && state.masterActive;
            const pct = Math.round(level * 100);
            return (
              <div key={track.id} className="rwm-pillar-tile">
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label={track.name}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  data-track-id={track.id}
                  className={`rwm-pillar-bar ${isOn ? 'is-on' : level > 0 ? 'is-paused' : ''}`}
                  onPointerDown={(e) => {
                    const bar = e.currentTarget;
                    try {
                      bar.setPointerCapture(e.pointerId);
                    } catch {
                      // jsdom / fallback
                    }
                    tapOriginRef.current = { id: track.id, y: e.clientY, wasOff: level === 0 };
                    if (level === 0) {
                      engine.setTrackLevel(track.id, 0.55);
                    } else {
                      updateTrackFromPointer(track.id, bar, e.clientY);
                    }
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons === 0 && e.pointerType === 'mouse') return;
                    if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
                    const origin = tapOriginRef.current;
                    if (origin && origin.id === track.id && origin.wasOff && Math.abs(e.clientY - origin.y) <= 6) {
                      return;
                    }
                    updateTrackFromPointer(track.id, e.currentTarget, e.clientY);
                  }}
                  onPointerUp={() => { tapOriginRef.current = null; }}
                  onPointerCancel={() => { tapOriginRef.current = null; }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      engine.setTrackLevel(track.id, Math.min(1, (level || 0.1) + 0.1));
                    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      engine.setTrackLevel(track.id, Math.max(0, level - 0.1));
                    } else if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      engine.setTrackLevel(track.id, level > 0 ? 0 : 0.55);
                    }
                  }}
                >
                  <div
                    className="rwm-pillar-fill"
                    style={{ height: `${pct}%` }}
                  />
                  <span className="rwm-pillar-icon" aria-hidden="true">
                    {renderTrackIcon(track.id)}
                  </span>
                </div>
                <span className="rwm-pillar-name">{track.name}</span>
              </div>
            );
          })}
        </div>

        <div className="rwm-sound-footer">
          <button
            type="button"
            className={`rwm-foley-toggle ${state.foleyEnabled ? 'is-on' : ''}`}
            aria-pressed={state.foleyEnabled}
            data-testid="foley-toggle"
            onClick={() => engine.setFoleyEnabled(!state.foleyEnabled)}
          >
            <Volume2 size={14} />
            <span>ASMR 纸页拟音</span>
          </button>

          <div className="rwm-sleep-group" role="group" aria-label="睡眠渐弱定时">
            <span className="rwm-sleep-label">定时</span>
            {TIMER_OPTIONS.map((opt) => (
              <button
                key={opt.minutes}
                type="button"
                data-timer-min={opt.minutes}
                disabled={opt.minutes !== 0 && !state.masterActive}
                className={`rwm-timer-pill ${
                  state.sleepTimerMinutes === opt.minutes ? 'is-active' : ''
                }`}
                onClick={() => engine.setSleepTimer(opt.minutes)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SoundscapeSheet;
