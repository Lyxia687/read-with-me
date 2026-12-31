import React, { useEffect, useMemo, useRef } from 'react';
import { Plus } from 'lucide-react';
import type { ReadingProgress, StoredBookSummary } from '../types/rwm';
import { computeSpineRowLayout } from '../lib/spineGeometry';

export interface SpineOpenMeta {
  leanDeg: number;
  coverGradient: string;
  isLightCover: boolean;
}

export interface BookSpineShelfProps {
  books: StoredBookSummary[];
  heroBookId: string | null;
  progressMap: Record<string, ReadingProgress>;
  columnsPerTier: number;
  onSelectBook: (book: StoredBookSummary, meta: SpineOpenMeta) => void;
  onLongPressBook: (book: StoredBookSummary) => void;
  onRequestImport: () => void;
}

const LONG_PRESS_MS = 450;
const DRAG_CANCEL_SLOP_PX = 8;

function computeSimplePercent(
  book: StoredBookSummary,
  progress?: ReadingProgress,
): number | null {
  if (!progress) return null;
  const chapters = [...(book.manifest.chapters ?? [])].sort((a, b) => a.order - b.order);
  if (chapters.length === 0) return null;
  const idx = Math.max(
    0,
    chapters.findIndex((c) => c.id === progress.chapterId),
  );
  const weights = chapters.map((c) => (c.wordCount > 0 ? c.wordCount : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let done = 0;
  for (let i = 0; i < idx; i += 1) done += weights[i];
  done += weights[idx] * Math.min(1, Math.max(0, progress.pageRatio ?? 0));
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

export const BookSpineShelf: React.FC<BookSpineShelfProps> = ({
  books,
  heroBookId,
  progressMap,
  columnsPerTier,
  onSelectBook,
  onLongPressBook,
  onRequestImport,
}) => {
  const holdTimerRef = useRef<number | null>(null);
  const holdOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickIdRef = useRef<string | null>(null);
  const suppressTimerRef = useRef<number | null>(null);

  const armClickSuppression = (bookId: string) => {
    suppressClickIdRef.current = bookId;
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
    }
    suppressTimerRef.current = window.setTimeout(() => {
      suppressTimerRef.current = null;
      if (suppressClickIdRef.current === bookId) {
        suppressClickIdRef.current = null;
      }
    }, 750);
  };

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdOriginRef.current = null;
  };

  useEffect(
    () => () => {
      clearHold();
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
    },
    [],
  );

  const tiers = useMemo(() => {
    const perTier = Math.max(2, columnsPerTier);
    const result: StoredBookSummary[][] = [];
    for (let i = 0; i < books.length; i += perTier) {
      result.push(books.slice(i, i + perTier));
    }
    return result;
  }, [books, columnsPerTier]);

  const showImportSlot = books.length === 1;

  return (
    <div className="rwm-spine-shelf" role="list" aria-label="竖脊藏书柜">
      {tiers.map((tierBooks, tierIdx) => {
        const layout = computeSpineRowLayout(tierBooks, tierIdx);
        return (
          <div key={`tier-${tierIdx}`} className="rwm-spine-tier">
            <div className="rwm-spine-row">
              {tierBooks.map((book, idx) => {
                const item = layout[idx];
                const isHero = book.bookId === heroBookId;
                const percent = computeSimplePercent(book, progressMap[book.bookId]);
                const [shortTitle] = book.manifest.title.split(/[：:]/);

                const spineStyle: React.CSSProperties = {
                  width: `${item.widthPx}px`,
                  height: `${item.heightPx}px`,
                  background: item.palette.bgGradient,
                  transformOrigin: item.transformOrigin,
                  marginLeft: item.marginLeftPx ? `${item.marginLeftPx}px` : undefined,
                  marginRight: item.marginRightPx ? `${item.marginRightPx}px` : undefined,
                  ['--spine-lean' as string]: `${item.leanDeg}deg`,
                };

                return (
                  <button
                    key={book.bookId}
                    type="button"
                    role="listitem"
                    data-spine-book-id={book.bookId}
                    data-lean-deg={item.leanDeg}
                    className={`rwm-book-spine ${item.palette.isLight ? 'is-light-cloth' : ''} ${
                      isHero ? 'is-hero-spine' : ''
                    } ${item.leanDeg !== 0 ? 'is-leaning' : ''}`}
                    style={spineStyle}
                    aria-label={`${book.manifest.title}${percent !== null ? `，已读 ${percent}%` : '，未读'}，长按查看详档`}
                    onPointerDown={(e) => {
                      clearHold();
                      holdOriginRef.current = { x: e.clientX, y: e.clientY };
                      holdTimerRef.current = window.setTimeout(() => {
                        holdTimerRef.current = null;
                        holdOriginRef.current = null;
                        armClickSuppression(book.bookId);
                        onLongPressBook(book);
                      }, LONG_PRESS_MS);
                    }}
                    onPointerMove={(e) => {
                      if (!holdOriginRef.current) return;
                      const dx = Math.abs(e.clientX - holdOriginRef.current.x);
                      const dy = Math.abs(e.clientY - holdOriginRef.current.y);
                      if (dx > DRAG_CANCEL_SLOP_PX || dy > DRAG_CANCEL_SLOP_PX) {
                        clearHold();
                      }
                    }}
                    onPointerUp={clearHold}
                    onPointerCancel={clearHold}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      clearHold();
                      armClickSuppression(book.bookId);
                      onLongPressBook(book);
                    }}
                    onClick={() => {
                      if (suppressClickIdRef.current === book.bookId) {
                        suppressClickIdRef.current = null;
                        return;
                      }
                      onSelectBook(book, {
                        leanDeg: item.leanDeg,
                        coverGradient: item.palette.coverGradient,
                        isLightCover: item.palette.isLight,
                      });
                    }}
                  >
                    <span className="rwm-spine-top-pages" aria-hidden="true" />
                    <span className="rwm-spine-band" aria-hidden="true" />
                    <span className="rwm-spine-title">{shortTitle}</span>
                    <span className="rwm-spine-foot" aria-hidden="true">
                      {percent !== null && percent > 0 ? (
                        <span className="rwm-spine-pct">{percent}%</span>
                      ) : (
                        <span className="rwm-spine-dot" />
                      )}
                    </span>
                    {isHero && (
                      <span className="rwm-silk-ribbon-drape" aria-hidden="true" />
                    )}
                  </button>
                );
              })}

              {showImportSlot && tierIdx === 0 && (
                <button
                  type="button"
                  className="rwm-spine-import-slot"
                  onClick={onRequestImport}
                  aria-label="导入新书到书柜"
                >
                  <Plus size={16} strokeWidth={1.6} />
                  <span>导入新书</span>
                </button>
              )}
            </div>
            <div className="rwm-walnut-plank" aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
};

export default BookSpineShelf;
