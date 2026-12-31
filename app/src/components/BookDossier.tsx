import React from 'react';
import { Bookmark, Compass, List, Trash2 } from 'lucide-react';
import type { BookReadingStats, ReadingProgress, StoredBookSummary } from '../types/rwm';
import type { BookDossierMetrics } from '../lib/bookDossierStats';
import { formatWordCount, getBookWordCount, getSpinePalette } from '../lib/spineGeometry';
import { formatReadingDuration } from '../lib/notesExport';
import type { OpenBookTrigger, ReadingPanel } from './BookshelfView';

export interface BookDossierProps {
  book: StoredBookSummary;
  progress?: ReadingProgress;
  readingStats?: BookReadingStats | null;
  bookmarkCount: number;
  metrics: BookDossierMetrics | null;
  progressPercent: number;
  hasStarted: boolean;
  onOpenBook: (
    book: StoredBookSummary,
    panel?: ReadingPanel,
    trigger?: OpenBookTrigger,
  ) => void;
  onRequestDelete: (book: StoredBookSummary) => void;
}

export const BookDossier: React.FC<BookDossierProps> = ({
  book,
  readingStats,
  bookmarkCount,
  metrics,
  progressPercent,
  hasStarted,
  onOpenBook,
  onRequestDelete,
}) => {
  const [mainTitle, subtitle] = book.manifest.title.split(/[：:](.+)/);
  const palette = getSpinePalette(book.bookId);
  const totalWords = metrics?.totalWords ?? getBookWordCount(book);
  const totalChapters = metrics?.totalChapters ?? (book.manifest.chapters?.length ?? 0);
  const totalAnnotations = metrics?.totalAnnotations ?? 0;
  const totalRecaps =
    metrics?.totalRecaps ??
    (book.manifest.chapters ?? []).filter((c) => c.hasRecap).length;

  const metaParts = [
    book.manifest.author,
    book.manifest.translator ? `${book.manifest.translator} 译` : null,
    book.manifest.publisher,
  ].filter(Boolean);

  const excerptText =
    metrics?.lastExcerpt ||
    subtitle?.trim() ||
    '轻触封面或下方入口，继续你的离线伴读之旅。';

  return (
    <div className="rwm-dossier-card" aria-label="书籍详细资料">
      <button
        type="button"
        className="rwm-dossier-book-btn"
        onClick={() => onOpenBook(book, undefined, 'cover')}
        aria-label={`打开《${book.manifest.title}》`}
      >
        <div
          className={`rwm-dossier-hardcover ${
            book.coverDataUrl ? 'has-image' : palette.isLight ? 'is-light-cloth' : ''
          }`}
          style={
            book.coverDataUrl
              ? undefined
              : { background: palette.coverGradient }
          }
        >
          {book.coverDataUrl ? (
            <img
              src={book.coverDataUrl}
              alt={book.manifest.title}
              className="rwm-dossier-cover-img"
            />
          ) : (
            <>
              <span className="rwm-hc-rule" aria-hidden="true" />
              <span className="rwm-hc-title">{mainTitle}</span>
              {book.manifest.author && (
                <span className="rwm-hc-author">{book.manifest.author}</span>
              )}
            </>
          )}
          <span className="rwm-hc-ribbon" aria-hidden="true" />
        </div>
      </button>

      <h2 className="rwm-dossier-title">{mainTitle}</h2>
      {metaParts.length > 0 && (
        <p className="rwm-dossier-meta">{metaParts.join(' · ')}</p>
      )}

      <div className="rwm-dossier-metrics">
        <div className="rwm-metric-cell">
          <strong>{formatWordCount(totalWords)}</strong>
          <span>全书篇幅</span>
        </div>
        <div className="rwm-metric-cell">
          <strong>
            {metrics === null ? '—' : `${totalAnnotations}条`}
          </strong>
          <span>双层夹笺</span>
        </div>
        <div className="rwm-metric-cell">
          <strong>
            {hasStarted ? `${progressPercent}%` : `${totalChapters}章`}
          </strong>
          <span>
            {hasStarted
              ? `${totalChapters}章${bookmarkCount > 0 ? ` · ${bookmarkCount}书签` : ''}`
              : '尚未开读'}
          </span>
        </div>
      </div>

      <div className="rwm-dossier-quote-card">
        <div className="rwm-dq-head">
          <span>{hasStarted ? '上次停在这里' : '开篇一瞥'}</span>
          {metrics?.lastChapterTitle && (
            <span className="rwm-dq-chapter">{metrics.lastChapterTitle}</span>
          )}
        </div>
        <p className="rwm-dq-text">“{excerptText}”</p>
        <nav className="rwm-dq-actions rwm-shelf-links" aria-label="当前书籍快捷入口">
          <button
            type="button"
            className="rwm-hairline-pill"
            onClick={() => onOpenBook(book, 'toc', 'shortcut')}
          >
            <List size={14} strokeWidth={1.65} />
            <span>目录</span>
          </button>
          <button
            type="button"
            className="rwm-hairline-pill"
            onClick={() => onOpenBook(book, 'bookmarks', 'shortcut')}
          >
            <Bookmark size={14} strokeWidth={1.65} />
            <span>书签</span>
          </button>
          {book.hasGuidebook && (
            <button
              type="button"
              className="rwm-hairline-pill"
              onClick={() => onOpenBook(book, 'guide', 'shortcut')}
            >
              <Compass size={14} strokeWidth={1.65} />
              <span>导读</span>
            </button>
          )}
        </nav>
      </div>

      <div className="rwm-dossier-footer">
        <span>
          {readingStats && formatReadingDuration(readingStats.totalSeconds)
            ? `已静读 ${formatReadingDuration(readingStats.totalSeconds)}${
                readingStats.activeDays.length > 0
                  ? ` · 陪伴 ${readingStats.activeDays.length} 天`
                  : ''
              }`
            : totalRecaps > 0
              ? `含 ${totalRecaps} 张章末茶歇页 · 已离线缓存`
              : '100% 离线缓存于本地书架'}
        </span>
        <button
          type="button"
          className="rwm-dossier-remove-btn"
          onClick={() => onRequestDelete(book)}
        >
          <Trash2 size={13} strokeWidth={1.6} />
          <span>移出书架</span>
        </button>
      </div>
    </div>
  );
};

export default BookDossier;
