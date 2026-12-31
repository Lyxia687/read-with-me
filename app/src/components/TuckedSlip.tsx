import React from 'react';
import { ChevronDown, ChevronUp, Copy, Quote, X, Feather } from 'lucide-react';
import type { RwmAnnotation } from '../types/rwm';

export interface TuckedSlipProps {
  annotation: RwmAnnotation;
  isLayer2Open: boolean;
  onToggleLayer2: (annotationId: string) => void;
  onClose: (annotationId: string) => void;
  onRequestQuoteCard: (annotation: RwmAnnotation) => void;
  onCopyNote?: (annotation: RwmAnnotation) => void;
}

export const TuckedSlip: React.FC<TuckedSlipProps> = ({
  annotation,
  isLayer2Open,
  onToggleLayer2,
  onClose,
  onRequestQuoteCard,
  onCopyNote,
}) => {
  const title =
    annotation.layer1Title.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '') ||
    '伴读夹笺';

  return (
    <aside
      className={`rwm-tucked-slip ${isLayer2Open ? 'is-layer2-open' : ''}`}
      data-slip-id={annotation.id}
      data-source-offset={annotation.startOffset}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="rwm-slip-header">
        <span className="rwm-slip-title">
          <Feather size={16} />
          {title}
        </span>
        <div className="rwm-slip-actions">
          {onCopyNote && (
            <button
              type="button"
              className="rwm-slip-btn"
              onClick={(e) => {
                e.stopPropagation();
                onCopyNote(annotation);
              }}
              aria-label="复制解读"
              title="复制原文与解读"
            >
              <Copy size={15} />
            </button>
          )}
          <button
            type="button"
            className="rwm-slip-btn"
            onClick={(e) => {
              e.stopPropagation();
              onRequestQuoteCard(annotation);
            }}
            aria-label="生成摘录卡片"
            title="制作书摘卡"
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
            <span>
              {isLayer2Open ? '收起延伸' : annotation.layer2Label || '展开深读'}
            </span>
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
