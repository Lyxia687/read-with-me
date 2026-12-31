import React, { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Quote, X, Feather } from 'lucide-react';
import type { RwmAnnotation } from '../types/rwm';

export interface TuckedSlipProps {
  annotation: RwmAnnotation;
  isLayer2Open: boolean;
  onToggleLayer2: (annotationId: string) => void;
  onClose: (annotationId: string) => void;
  onRequestQuoteCard: (annotation: RwmAnnotation) => void;
}

const LONG_PRESS_MS = 520;
const LONG_PRESS_SLOP_PX = 10;
const LONG_PRESS_DEDUPE_MS = 650;

export const TuckedSlip: React.FC<TuckedSlipProps> = ({
  annotation,
  isLayer2Open,
  onToggleLayer2,
  onClose,
  onRequestQuoteCard,
}) => {
  const longPressTimerRef = useRef<number | null>(null);
  const pointerOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredAtRef = useRef<number>(0);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerOriginRef.current = null;
  };

  const triggerDedupedQuoteCard = () => {
    const now = Date.now();
    if (now - longPressFiredAtRef.current < LONG_PRESS_DEDUPE_MS) {
      return;
    }
    longPressFiredAtRef.current = now;
    onRequestQuoteCard(annotation);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    clearLongPress();
    pointerOriginRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      pointerOriginRef.current = null;
      triggerDedupedQuoteCard();
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!pointerOriginRef.current) return;
    const dx = Math.abs(e.clientX - pointerOriginRef.current.x);
    const dy = Math.abs(e.clientY - pointerOriginRef.current.y);
    if (dx > LONG_PRESS_SLOP_PX || dy > LONG_PRESS_SLOP_PX) {
      clearLongPress();
    }
  };

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const title = annotation.layer1Title.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '') || '伴读夹笺';

  return (
    <aside
      className={`rwm-tucked-slip ${isLayer2Open ? 'is-layer2-open' : ''}`}
      data-slip-id={annotation.id}
      data-source-offset={annotation.startOffset}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={handlePointerDown}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
      onPointerMove={handlePointerMove}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        clearLongPress();
        triggerDedupedQuoteCard();
      }}
    >
      <div className="rwm-slip-header">
        <span className="rwm-slip-title"><Feather size={16} />{title}</span>
        <div className="rwm-slip-actions">
          <button
            type="button"
            className="rwm-slip-btn"
            onClick={(e) => {
              e.stopPropagation();
              onRequestQuoteCard(annotation);
            }}
            aria-label="生成摘录卡片"
          >
            <Quote size={16} />
          </button>
          <button
            type="button"
            className="rwm-slip-btn"
            onClick={(e) => {
              e.stopPropagation();
              onClose(annotation.id);
            }}
            aria-label="收起夹笺"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      <p className="rwm-slip-layer1">{annotation.layer1}</p>

      {annotation.layer2 && (
        <>
          <button
            type="button"
            className="rwm-slip-layer2-toggle"
            onClick={(e) => {
              e.stopPropagation();
              onToggleLayer2(annotation.id);
            }}
            aria-expanded={isLayer2Open}
          >
            <span>{isLayer2Open ? '收起延伸' : annotation.layer2Label || '展开深读'}</span>
            {isLayer2Open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          {isLayer2Open && (
            <div className="rwm-slip-layer2-body">{annotation.layer2}</div>
          )}
        </>
      )}

      {annotation.sourceNote && (
        <div className="rwm-slip-source-note">
          原书原注：{annotation.sourceNote}
        </div>
      )}
    </aside>
  );
};
