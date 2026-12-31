import { ThemePicker } from './ThemePicker';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  ArrowRight,
  BookOpen,
  Bookmark,
  Compass,
  List,
  LayoutGrid,
  Rows3,
  Plus,
  BookPlus,
  Library,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { Landscape, ReadingMark } from './Landscape';
import type {
  ReaderSettings,
  ReadingProgress,
  RwmChapterSummary,
  StoredBookSummary,
} from '../types/rwm';

export interface BookshelfNotice {
  type: 'info' | 'error';
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export type ReadingPanel = 'toc' | 'bookmarks' | 'guide';

export interface BookshelfViewProps {
  books: StoredBookSummary[];
  progressMap: Record<string, ReadingProgress>;
  bookmarkCountMap: Record<string, number>;
  theme: ReaderSettings['theme'];
  isBootstrapping?: boolean;
  isImporting?: boolean;
  notice?: BookshelfNotice | null;
  onDismissNotice?: () => void;
  onOpenBook: (book: StoredBookSummary, panel?: ReadingPanel) => void;
  onImportFile: (file: File) => void;
  onDeleteBook: (bookId: string) => Promise<void> | void;
  onRestorePreloaded: () => Promise<void> | void;
  onChangeTheme: (theme: ReaderSettings['theme']) => void;
}

interface ClothPalette {
  top: string;
  bottom: string;
}

const CLOTH_PALETTES: ClothPalette[] = [
  { top: '#5D4031', bottom: '#362319' }, // Saddle umber
  { top: '#31495E', bottom: '#1D2D3B' }, // Prussian slate
  { top: '#3E5341', bottom: '#243326' }, // Pine moss
  { top: '#63353B', bottom: '#3C1E22' }, // Claret linen
  { top: '#4B445A', bottom: '#2B2636' }, // Dusk plum
];

function getClothPalette(bookId: string): ClothPalette {
  let hash = 0;
  for (let i = 0; i < bookId.length; i += 1) {
    hash = (hash * 31 + bookId.charCodeAt(i)) >>> 0;
  }
  return CLOTH_PALETTES[hash % CLOTH_PALETTES.length];
}

function getOrderedChapters(book: StoredBookSummary): RwmChapterSummary[] {
  return [...(book.manifest.chapters ?? [])].sort((a, b) => a.order - b.order);
}

function computeBookReadingStats(
  book: StoredBookSummary,
  progress?: ReadingProgress,
): {
  percent: number;
  lastChapterTitle: string;
  hasStarted: boolean;
} {
  const chapters = getOrderedChapters(book);
  if (chapters.length === 0) {
    return { percent: 0, lastChapterTitle: '', hasStarted: false };
  }

  if (!progress) {
    return {
      percent: 0,
      lastChapterTitle: chapters[0].title,
      hasStarted: false,
    };
  }

  const chapterIdx = chapters.findIndex((ch) => ch.id === progress.chapterId);
  const resolvedIdx = chapterIdx >= 0 ? chapterIdx : 0;
  const clampedRatio = Math.min(1, Math.max(0, progress.pageRatio ?? 0));

  const weights = chapters.map((ch) => (ch.wordCount > 0 ? ch.wordCount : 1));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let completedWeight = 0;
  for (let i = 0; i < resolvedIdx; i += 1) {
    completedWeight += weights[i];
  }
  completedWeight += weights[resolvedIdx] * clampedRatio;

  const percent =
    totalWeight > 0
      ? Math.min(100, Math.max(0, Math.round((completedWeight / totalWeight) * 100)))
      : 0;

  return {
    percent,
    lastChapterTitle: chapters[resolvedIdx].title,
    hasStarted: true,
  };
}

const BookCoverArt: React.FC<{ book: StoredBookSummary }> = ({ book }) => {
  const palette = useMemo(() => getClothPalette(book.bookId), [book.bookId]);

  return (
    <div className="rwm-book-cover">
      {book.coverDataUrl ? (
        <img
          src={book.coverDataUrl}
          alt={book.manifest.title}
          className="rwm-book-cover-img"
        />
      ) : (
        <div
          className="rwm-cloth-cover"
          style={
            {
              '--cloth-top': palette.top,
              '--cloth-bottom': palette.bottom,
            } as React.CSSProperties
          }
          data-testid={`cloth-cover-${book.bookId}`}
        >
          <div className="rwm-cloth-frame">
            <div className="rwm-cloth-title">{book.manifest.title}</div>
            {book.manifest.author && (
              <div className="rwm-cloth-author">{book.manifest.author}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const BookshelfView: React.FC<BookshelfViewProps> = ({
  books,
  progressMap,
  bookmarkCountMap,
  theme,
  isBootstrapping = false,
  isImporting = false,
  notice = null,
  onDismissNotice,
  onOpenBook,
  onImportFile,
  onDeleteBook,
  onRestorePreloaded,
  onChangeTheme,
}) => {
  const [grid, setGrid] = useState(() => {
    try { return localStorage.getItem('rwm-shelf-layout') === 'grid'; }
    catch { return false; }
  });
  const switchLayout = () => {
    setGrid(!grid);
    try { localStorage.setItem('rwm-shelf-layout', grid ? 'list' : 'grid'); }
    catch { /* The layout remains available for this visit. */ }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingDelete, setPendingDelete] = useState<StoredBookSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!pendingDelete) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!isDeleting) setPendingDelete(null);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [pendingDelete, isDeleting]);

  // Pick the most recently read book for the top "继续阅读" hero card
  const heroBook = useMemo(() => {
    if (books.length === 0) return null;
    let best: StoredBookSummary = books[0];
    let bestTime = progressMap[best.bookId]?.updatedAt ?? -1;

    for (const candidate of books) {
      const updatedAt = progressMap[candidate.bookId]?.updatedAt ?? -1;
      if (updatedAt > bestTime) {
        best = candidate;
        bestTime = updatedAt;
      }
    }
    return best;
  }, [books, progressMap]);

  const heroStats = useMemo(
    () =>
      heroBook
        ? computeBookReadingStats(heroBook, progressMap[heroBook.bookId])
        : null,
    [heroBook, progressMap],
  );

  const [mainTitle, subtitle] = (heroBook?.manifest.title ?? '').split(/：(.+)/);
  const triggerFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      onImportFile(file);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onDeleteBook(pendingDelete.bookId);
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="rwm-shelf-page">
      <input
        ref={fileInputRef}
        type="file"
        accept=".rwm,.zip,application/zip,application/octet-stream"
        style={{ display: 'none' }}
        onChange={handleFileChange}
        aria-label="选择伴读包文件"
      />

      <div className="rwm-shelf-container">
        <header className="rwm-shelf-header">
          <h1 className="rwm-brand-title"><ReadingMark />伴读</h1>
          <div className="rwm-shelf-header-actions">
            <ThemePicker theme={theme} onChange={onChangeTheme} label="应用主题" />
            <button
              type="button"
              className="rwm-btn-primary rwm-import-btn"
              aria-label="导入伴读包"
              onClick={triggerFilePicker}
              disabled={isImporting || isBootstrapping}
            >
              <Plus size={17} />
              <span>{isImporting ? '导入中' : '导入'}</span>
            </button>
          </div>
        </header>

        {/* Feedback / Error Notice Banner */}
        {notice && (
          <div
            className={`rwm-status-banner ${notice.type === 'error' ? 'is-error' : ''}`}
            role="status"
          >
            <span>{notice.message}</span>
            <div className="rwm-status-banner-actions">
              {notice.actionLabel && notice.onAction && (
                <button
                  type="button"
                  className="rwm-btn-secondary"
                  onClick={notice.onAction}
                >
                  {notice.actionLabel}
                </button>
              )}
              {onDismissNotice && (
                <button
                  type="button"
                  className="rwm-icon-close-btn"
                  onClick={onDismissNotice}
                  aria-label="关闭提示"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Loading Bootstrap State */}
        {isBootstrapping && books.length === 0 && (
          <section className="rwm-empty-shelf" aria-live="polite">
            <div className="rwm-empty-icon">
              <Library size={26} />
            </div>
            <h2 className="rwm-empty-title">正在加载书架…</h2>
            <p className="rwm-empty-desc">
              正在载入预置藏书，请稍候。
            </p>
          </section>
        )}

        {/* Empty Bookshelf State (with gentle "恢复预置藏书" option) */}
        {!isBootstrapping && books.length === 0 && (
          <section className="rwm-empty-shelf">
            <div className="rwm-empty-icon">
              <Library size={26} />
            </div>
            <h2 className="rwm-empty-title">书架还是空的</h2>
            <p className="rwm-empty-desc">
              导入任意 <code>.rwm</code> 或 <code>.rwm.zip</code>{' '}
              伴读包即可离线阅读，也可以恢复随应用附带的预置藏书。
            </p>
            <div className="rwm-empty-actions">
              <button
                type="button"
                className="rwm-btn-primary"
                onClick={triggerFilePicker}
                disabled={isImporting || isBootstrapping}
              >
                <BookPlus size={16} />
                <span>导入伴读包</span>
              </button>
              <button
                type="button"
                className="rwm-btn-secondary"
                onClick={() => void onRestorePreloaded()}
                disabled={isImporting || isBootstrapping}
              >
                <RotateCcw size={15} />
                <span>恢复预置藏书</span>
              </button>
            </div>
          </section>
        )}

        {heroBook && heroStats && (
          <section className="rwm-current" aria-label="当前书籍">
            <div className="rwm-hero-card">
              <Landscape />
              <div className="rwm-hero-heading">
                <div className="rwm-hero-kicker">
                  <BookOpen size={15} />{heroStats.hasStarted ? '最近阅读' : '从这里读起'}
                </div>
                <h2 className="rwm-hero-title" title={heroBook.manifest.title}>
                  {mainTitle}{subtitle && <small>{subtitle}</small>}
                </h2>
                {heroBook.manifest.author && <p className="rwm-hero-author">{heroBook.manifest.author}</p>}
              </div>
              <div className="rwm-hero-meta-row">
                <button type="button" className="rwm-open-book" onClick={() => onOpenBook(heroBook)}>
                  {heroStats.hasStarted ? '继续阅读' : '开始阅读'}<ArrowRight size={17}/>
                </button>
                <div className="rwm-hero-info">
                  <div className="rwm-hero-chapter">{heroStats.lastChapterTitle}</div>
                  <span className="rwm-hero-percent">
                    {heroStats.hasStarted ? `全书进度 ${heroStats.percent}%` : `共 ${heroBook.manifest.chapters.length} 章`}
                  </span>
                  {!!bookmarkCountMap[heroBook.bookId] && (
                    <span className="rwm-hero-bookmarks"> · {bookmarkCountMap[heroBook.bookId]} 枚书签</span>
                  )}
                </div>
              </div>
            </div>
            <nav className="rwm-shelf-links" aria-label="当前书籍快捷入口">
              <button type="button" onClick={() => onOpenBook(heroBook, 'toc')}><List />目录</button>
              <button type="button" onClick={() => onOpenBook(heroBook, 'bookmarks')}><Bookmark />书签</button>
              {heroBook.hasGuidebook && <button type="button" onClick={() => onOpenBook(heroBook, 'guide')}>
                <Compass />导读
              </button>}
            </nav>
          </section>
        )}

        {books.length > 0 && (
          <section className="rwm-library" aria-label="我的书架">
            <div className="rwm-shelf-section-head">
              <h2 className="rwm-shelf-section-title">我的书架</h2>
              <span className="rwm-shelf-section-count">{books.length} 本</span>
              <button type="button" className="rwm-layout-button" onClick={switchLayout}
                aria-label={grid ? '切换为列表' : '切换为网格'}>
                {grid ? <Rows3 size={19} /> : <LayoutGrid size={19} />}
              </button>
            </div>
            <div className={grid ? 'rwm-book-grid' : 'rwm-book-list'}>
              {books.map((book) => {
                const stats = computeBookReadingStats(book, progressMap[book.bookId]);
                return (
                  <article key={book.bookId} className="rwm-book-card">
                    <button
                      type="button"
                      className="rwm-book-card-trigger"
                      onClick={() => onOpenBook(book)}
                    >
                      <BookCoverArt book={book} />
                      <div className="rwm-book-card-meta">
                        <div className="rwm-book-card-title">
                          {book.manifest.title}
                        </div>
                        {book.manifest.author && (
                          <div className="rwm-book-card-author">
                            {book.manifest.author}
                          </div>
                        )}
                        <div className="rwm-book-card-stats">
                          <span>{stats.hasStarted ? `已读 ${stats.percent}%` : '未读'}</span>
                          <span>{book.manifest.chapters.length} 章</span>
                          {book.hasGuidebook && <span><BookMarked size={13} />含导读</span>}
                        </div>
                        {stats.hasStarted && <div className="rwm-progress-track" role="progressbar"
                          aria-label="全书阅读进度" aria-valuenow={stats.percent} aria-valuemin={0} aria-valuemax={100}>
                          <div style={{ width: stats.percent + '%' }} />
                        </div>}
                      </div>
                    </button>

                    <div className="rwm-book-card-footer">
                      <button
                        type="button"
                        className="rwm-book-remove-btn"
                        onClick={() => setPendingDelete(book)}
                        aria-label={`移除《${book.manifest.title}》`}
                        title="从书架移除"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Remove-Book Confirmation Modal */}
      {pendingDelete && (
        <div
          className="rwm-overlay-backdrop align-center"
          onClick={() => !isDeleting && setPendingDelete(null)}
          role="dialog"
          aria-modal="true"
          aria-label="确认移除书籍"
        >
          <div
            className="rwm-modal-card is-compact"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rwm-modal-header">
              <h3 className="rwm-modal-title">移出书架</h3>
              <button
                type="button"
                className="rwm-icon-close-btn"
                onClick={() => !isDeleting && setPendingDelete(null)}
                aria-label="关闭弹窗"
              >
                <X size={16} />
              </button>
            </div>
            <div className="rwm-confirm-body">
              确定要从书架移除《{pendingDelete.manifest.title}
              》吗？移除后将同时清除本书的本地阅读进度与书签。
            </div>
            <div className="rwm-modal-footer">
              <button
                type="button"
                className="rwm-btn-secondary"
                onClick={() => setPendingDelete(null)}
                disabled={isDeleting}
              >
                取消
              </button>
              <button
                type="button"
                className="rwm-btn-danger"
                onClick={() => void handleConfirmDelete()}
                disabled={isDeleting}
              >
                {isDeleting ? '正在移除…' : '确认移除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BookshelfView;
