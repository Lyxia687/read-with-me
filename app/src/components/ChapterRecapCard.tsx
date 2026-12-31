import React from 'react';
import type { RwmRecap } from '../types/rwm';

export interface ChapterRecapCardProps {
  recap: RwmRecap;
  hasNextChapter?: boolean;
  onNextChapter?: () => void;
  onBackToShelf?: () => void;
}

const STEP_NUMERALS = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾'];

export const ChapterRecapCard: React.FC<ChapterRecapCardProps> = ({
  recap,
  hasNextChapter = false,
  onNextChapter,
  onBackToShelf,
}) => {
  return (
    <section
      className="rwm-recap-card"
      data-block-id="__chapter_recap__"
      aria-label={recap.title || '章末茶歇'}
    >
      <div className="rwm-recap-kicker">章末回望</div>
      <h3 className="rwm-recap-title">{recap.title}</h3>
      {recap.intro && <p className="rwm-recap-intro">{recap.intro}</p>}

      {recap.steps.length > 0 && (
        <ol className="rwm-recap-steps">
          {recap.steps.map((step, idx) => (
            <li key={idx} className="rwm-recap-step-item">
              <span className="rwm-recap-step-badge">
                {STEP_NUMERALS[idx] ?? String(idx + 1).padStart(2, '0')}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}

      {recap.nextHook && (
        <div className="rwm-recap-hook">
          {hasNextChapter && <strong>下章引子：</strong>}
          {recap.nextHook}
        </div>
      )}

      {(hasNextChapter ? onNextChapter : onBackToShelf) && (
        <button
          type="button"
          className="rwm-recap-next-btn"
          onClick={(e) => {
            e.stopPropagation();
            if (hasNextChapter) onNextChapter?.();
            else onBackToShelf?.();
          }}
        >
          {hasNextChapter ? '翻入下一章 →' : '读完了，返回书架'}
        </button>
      )}
    </section>
  );
};
