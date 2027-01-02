import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  AudioLines,
  BookMarked,
  BookPlus,
  ChevronDown,
  ChevronUp,
  Download,
  HardDrive,
  Library,
  Plus,
  RotateCcw,
  Rows3,
  BookCopy,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import heroAtmosphereUrl from '../assets/hero-atmosphere.jpg';
import { ThemePicker } from './ThemePicker';
import { BookSpineShelf, type SpineOpenMeta } from './BookSpineShelf';
import { BookDossier } from './BookDossier';
import { loadBookDossierMetrics, type BookDossierMetrics } from '../lib/bookDossierStats';
import { getSpinePalette } from '../lib/spineGeometry';
import type {
  BookReadingStats,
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
export type OpenBookTrigger = 'spine' | 'cover' | 'shortcut' | 'external';
export type ShelfDetent = 'shelf' | 'mid' | 'detail';

export interface BookshelfViewProps {
  books: StoredBookSummary[];
  progressMap: Record<string, ReadingProgress>;
  bookmarkCountMap: Record<string, number>;
  readingStatsMap?: Record<string, BookReadingStats>;
  theme: ReaderSettings['theme'];
  isBootstrapping?: boolean;
  isImporting?: boolean;
  notice?: BookshelfNotice | null;
  soundActive?: boolean;
  onOpenSoundscape?: () => void;
  onDismissNotice?: () => void;
  onOpenBook: (
    book: StoredBookSummary,
    panel?: ReadingPanel,
    trigger?: OpenBookTrigger,
    transitionMeta?: Partial<SpineOpenMeta>,
  ) => void;
  onImportFile: (file: File) => void;
  onExportBackup?: () => Promise<void> | void;
  onImportBackup?: (file: File) => Promise<void> | void;
  onDeleteBook: (bookId: string) => Promise<void> | void;
  onRestorePreloaded: () => Promise<void> | void;
  onChangeTheme: (theme: ReaderSettings['theme']) => void;
}

const SHELF_VIEW_STORAGE_KEY = 'rwm-shelf-view';
const WIDE_BREAKPOINT_PX = 760;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function getOrderedChapters(book: StoredBookSummary): RwmChapterSummary[] {
  return [...(book.manifest.chapters ?? [])].sort((a, b) => a.order - b.order);
}

export function computeBookReadingStats(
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
  const clampedRatio = clamp(progress.pageRatio ?? 0, 0, 1);

  const weights = chapters.map((ch) => (ch.wordCount > 0 ? ch.wordCount : 1));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let completedWeight = 0;
  for (let i = 0; i < resolvedIdx; i += 1) {
    completedWeight += weights[i];
  }
  completedWeight += weights[resolvedIdx] * clampedRatio;

  const percent =
    totalWeight > 0
      ? clamp(Math.round((completedWeight / totalWeight) * 100), 0, 100)
      : 0;

  return {
    percent,
    lastChapterTitle: chapters[resolvedIdx].title,
    hasStarted: true,
  };
}

const CompactBookCover: React.FC<{ book: StoredBookSummary }> = ({ book }) => {
  const palette = useMemo(() => getSpinePalette(book.bookId), [book.bookId]);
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
          className={`rwm-cloth-cover ${palette.isLight ? 'is-light-cloth' : ''}`}
          style={{ background: palette.coverGradient }}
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
  readingStatsMap = {},
  theme,
  isBootstrapping = false,
  isImporting = false,
  notice = null,
  soundActive = false,
  onOpenSoundscape,
  onDismissNotice,
  onOpenBook,
  onImportFile,
  onExportBackup,
  onImportBackup,
  onDeleteBook,
  onRestorePreloaded,
  onChangeTheme,
}) => {
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? window.innerHeight : 844,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isWide = viewport.width >= WIDE_BREAKPOINT_PX;

  const [viewMode, setViewMode] = useState<'spine' | 'list'>(() => {
    try {
      return localStorage.getItem(SHELF_VIEW_STORAGE_KEY) === 'list' ? 'list' : 'spine';
    } catch {
      return 'spine';
    }
  });

  const toggleViewMode = () => {
    const next = viewMode === 'spine' ? 'list' : 'spine';
    setViewMode(next);
    try {
      localStorage.setItem(SHELF_VIEW_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures
    }
  };

  // 3-detent continuous pull state (mobile / folded screen)
  const [detent, setDetent] = useState<ShelfDetent>('mid');
  const [wideDossierOpen, setWideDossierOpen] = useState(false);
  const [inspectedBookId, setInspectedBookId] = useState<string | null>(null);
  const [dragY, setDragY] = useState<number | null>(null);

  const dragRef = useRef<{
    active: boolean;
    startPointerY: number;
    startSheetY: number;
    lastPointerY: number;
    lastTime: number;
    velocityY: number;
  }>({
    active: false,
    startPointerY: 0,
    startSheetY: 0,
    lastPointerY: 0,
    lastTime: 0,
    velocityY: 0,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StoredBookSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Pick the most recently read book for the hero stage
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

  const dossierBook = useMemo(() => {
    if (inspectedBookId) {
      const found = books.find((b) => b.bookId === inspectedBookId);
      if (found) return found;
    }
    return heroBook;
  }, [books, heroBook, inspectedBookId]);

  const heroStats = useMemo(
    () => (heroBook ? computeBookReadingStats(heroBook, progressMap[heroBook.bookId]) : null),
    [heroBook, progressMap],
  );

  const dossierStats = useMemo(
    () =>
      dossierBook
        ? computeBookReadingStats(dossierBook, progressMap[dossierBook.bookId])
        : null,
    [dossierBook, progressMap],
  );

  const [dossierMetrics, setDossierMetrics] = useState<BookDossierMetrics | null>(null);

  useEffect(() => {
    if (!dossierBook) {
      setDossierMetrics(null);
      return;
    }
    let cancelled = false;
    void loadBookDossierMetrics(dossierBook, progressMap[dossierBook.bookId]).then(
      (metrics) => {
        if (!cancelled) setDossierMetrics(metrics);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [dossierBook, progressMap]);

  // Escape dismissal for delete confirmation / backup modals
  useEffect(() => {
    if (!pendingDelete && !backupOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (pendingDelete && !isDeleting) setPendingDelete(null);
      else if (backupOpen) setBackupOpen(false);
    };
    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [pendingDelete, isDeleting, backupOpen]);

  // Compute detent Y offsets relative to viewport height
  const detentY = useMemo(() => {
    const h = Math.max(540, viewport.height);
    return {
      shelf: 0,
      mid: Math.round(h * 0.45),
      detail: Math.max(Math.round(h * 0.45) + 120, h - 76),
    };
  }, [viewport.height]);

  const snapToDetent = useCallback(
    (next: ShelfDetent) => {
      setDetent(next);
      setDragY(null);
      if (next !== 'detail') {
        setInspectedBookId(null);
      }
    },
    [],
  );

  const currentY = dragY !== null ? dragY : detentY[detent];
  const upT = clamp((detentY.mid - currentY) / Math.max(1, detentY.mid - detentY.shelf), 0, 1);
  const downT = clamp((currentY - detentY.mid) / Math.max(1, detentY.detail - detentY.mid), 0, 1);

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (isWide || books.length === 0) return;
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    dragRef.current = {
      active: true,
      startPointerY: e.clientY,
      startSheetY: detentY[detent],
      lastPointerY: e.clientY,
      lastTime: performance.now(),
      velocityY: 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom fallback
    }
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current.active) return;
    const now = performance.now();
    const dt = Math.max(8, now - dragRef.current.lastTime);
    dragRef.current.velocityY = (e.clientY - dragRef.current.lastPointerY) / dt;
    dragRef.current.lastPointerY = e.clientY;
    dragRef.current.lastTime = now;

    let nextY = dragRef.current.startSheetY + (e.clientY - dragRef.current.startPointerY);
    if (nextY < detentY.shelf) {
      nextY = detentY.shelf + (nextY - detentY.shelf) * 0.18;
    } else if (nextY > detentY.detail) {
      nextY = detentY.detail + (nextY - detentY.detail) * 0.18;
    }
    setDragY(nextY);
  };

  const handleSheetPointerCancel = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setDragY(null);
  };

  const handleSheetPointerEnd = (
    e: React.PointerEvent<HTMLElement>,
    allowTapToggle: boolean,
  ) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    const moved = Math.abs(e.clientY - dragRef.current.startPointerY);
    if (moved < 6) {
      setDragY(null);
      if (!allowTapToggle) return;
      if (detent === 'detail') snapToDetent('mid');
      else if (detent === 'mid') snapToDetent('shelf');
      else snapToDetent('mid');
      return;
    }

    const projected = currentY + dragRef.current.velocityY * 180;
    const candidates: ShelfDetent[] = ['shelf', 'mid', 'detail'];
    let best: ShelfDetent = 'mid';
    let minDist = Infinity;
    for (const c of candidates) {
      const d = Math.abs(detentY[c] - projected);
      if (d < minDist) {
        minDist = d;
        best = c;
      }
    }
    snapToDetent(best);
  };

  const handleLongPressSpine = useCallback(
    (book: StoredBookSummary) => {
      setInspectedBookId(book.bookId);
      if (isWide) {
        setWideDossierOpen(true);
      } else {
        setDetent('detail');
        setDragY(null);
      }
    },
    [isWide],
  );

  const handleSelectSpine = useCallback(
    (book: StoredBookSummary, meta: SpineOpenMeta) => {
      onOpenBook(book, undefined, 'spine', meta);
    },
    [onOpenBook],
  );

  const handleOpenFromDossier = useCallback(
    (book: StoredBookSummary, panel?: ReadingPanel, trigger?: OpenBookTrigger) => {
      if (panel) {
        onOpenBook(book, panel);
      } else {
        const pal = getSpinePalette(book.bookId);
        onOpenBook(book, undefined, trigger ?? 'cover', {
          leanDeg: 0,
          coverGradient: pal.coverGradient,
          isLightCover: pal.isLight,
        });
      }
    },
    [onOpenBook],
  );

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

  const handleBackupFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && onImportBackup) {
      setBackupOpen(false);
      void onImportBackup(file);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const deletedId = pendingDelete.bookId;
      await onDeleteBook(deletedId);
      if (inspectedBookId === deletedId) {
        setInspectedBookId(null);
      }
      setPendingDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const [heroMainTitle, heroSubtitle] = (heroBook?.manifest.title ?? '').split(/[：:](.+)/);
  const columnsPerTier = isWide
    ? viewport.width >= 1140
      ? 6
      : viewport.width >= 940
        ? 5
        : 4
    : viewport.width >= 430
      ? 5
      : 4;

  const renderShelfBody = () => {
    if (viewMode === 'list') {
      return (
        <div className="rwm-book-list">
          {books.map((book) => {
            const stats = computeBookReadingStats(book, progressMap[book.bookId]);
            const pal = getSpinePalette(book.bookId);
            return (
              <article key={book.bookId} className="rwm-book-card">
                <button
                  type="button"
                  className="rwm-book-card-trigger"
                  onClick={() =>
                    onOpenBook(book, undefined, 'cover', {
                      leanDeg: 0,
                      coverGradient: pal.coverGradient,
                      isLightCover: pal.isLight,
                    })
                  }
                >
                  <CompactBookCover book={book} />
                  <div className="rwm-book-card-meta">
                    <div className="rwm-book-card-title">{book.manifest.title}</div>
                    {book.manifest.author && (
                      <div className="rwm-book-card-author">{book.manifest.author}</div>
                    )}
                    <div className="rwm-book-card-stats">
                      <span>{stats.hasStarted ? `已读 ${stats.percent}%` : '未读'}</span>
                      <span>{book.manifest.chapters.length} 章</span>
                      {book.hasGuidebook && (
                        <span>
                          <BookMarked size={13} />
                          含导读
                        </span>
                      )}
                    </div>
                    {stats.hasStarted && (
                      <div
                        className="rwm-progress-track"
                        role="progressbar"
                        aria-label="全书阅读进度"
                        aria-valuenow={stats.percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div style={{ width: `${stats.percent}%` }} />
                      </div>
                    )}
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
      );
    }

    return (
      <BookSpineShelf
        books={books}
        heroBookId={heroBook?.bookId ?? null}
        progressMap={progressMap}
        columnsPerTier={columnsPerTier}
        onSelectBook={handleSelectSpine}
        onLongPressBook={handleLongPressSpine}
        onRequestImport={triggerFilePicker}
      />
    );
  };

  return (
    <div
      className={`rwm-study-shell rwm-shelf-page ${isWide ? 'is-wide' : 'is-narrow'}`}
      data-detent={isWide ? (wideDossierOpen ? 'detail' : 'mid') : detent}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".rwm,.epub,.zip,application/epub+zip,application/zip,application/octet-stream"
        style={{ display: 'none' }}
        onChange={handleFileChange}
        aria-label="选择伴读包或 EPUB 文件"
      />
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={handleBackupFileChange}
        aria-label="选择备份 JSON 文件"
      />

      {/* Atmospheric Mist Canvas */}
      <div className="rwm-atmo-canvas" aria-hidden="true">
        <img
          src={heroAtmosphereUrl}
          alt=""
          className="rwm-atmo-photo"
          style={
            isWide
              ? undefined
              : {
                  transform: `translateY(${(-upT * 22 + downT * 12).toFixed(1)}px) scale(${(
                    1 +
                    downT * 0.03
                  ).toFixed(4)})`,
                }
          }
        />
        <div className="rwm-atmo-theme-tint" />
        <div
          className="rwm-atmo-dossier-veil"
          style={{ opacity: isWide ? (wideDossierOpen ? 0.88 : 0.14) : clamp(downT * 1.12, 0, 1) }}
        />
      </div>

      {/* Floating Minimal Top Bar */}
      <header
        className="rwm-study-topbar"
        style={
          !isWide && books.length > 0
            ? {
                opacity: clamp(1 - upT * 1.65, 0, 1),
                pointerEvents: upT > 0.45 ? 'none' : 'auto',
              }
            : undefined
        }
      >
        <h1 className="rwm-study-brand">伴读</h1>
        <div className="rwm-study-top-actions">
          <ThemePicker theme={theme} onChange={onChangeTheme} label="应用主题" />
          {onOpenSoundscape && (
            <button
              type="button"
              className={`rwm-glass-circle-btn ${soundActive ? 'is-playing' : ''}`}
              aria-label="离线音景"
              aria-pressed={soundActive}
              title="离线白噪音与轻音乐"
              onClick={onOpenSoundscape}
            >
              <span className="rwm-sound-ring" aria-hidden="true" />
              <AudioLines size={16} strokeWidth={1.65} />
            </button>
          )}
          <button
            type="button"
            className="rwm-glass-circle-btn"
            aria-label="导入伴读包或 EPUB"
            title="导入 .rwm 伴读包或 .epub 电子书"
            onClick={triggerFilePicker}
            disabled={isImporting || isBootstrapping}
          >
            <Plus size={17} strokeWidth={1.7} />
          </button>
        </div>
      </header>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`rwm-study-notice rwm-status-banner ${notice.type === 'error' ? 'is-error' : ''}`}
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

      {/* Bootstrapping / Empty Bookshelf States */}
      {isBootstrapping && books.length === 0 && (
        <div className="rwm-study-empty-wrap">
          <section className="rwm-empty-shelf" aria-live="polite">
            <div className="rwm-empty-icon">
              <Library size={26} />
            </div>
            <h2 className="rwm-empty-title">正在加载书架…</h2>
            <p className="rwm-empty-desc">正在载入预置藏书，请稍候。</p>
          </section>
        </div>
      )}

      {!isBootstrapping && books.length === 0 && (
        <div className="rwm-study-empty-wrap">
          <section className="rwm-empty-shelf">
            <div className="rwm-empty-icon">
              <Library size={26} />
            </div>
            <h2 className="rwm-empty-title">书架还是空的</h2>
            <p className="rwm-empty-desc">
              导入任意 <code>.rwm</code> 伴读包或标准 <code>.epub</code>{' '}
              电子书即可离线阅读，也可以恢复随应用附带的预置典籍。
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
        </div>
      )}

      {/* ====== POPULATED BOOKSHELF: WIDE DUAL-COLUMN (Mate X5 / Tablet) OR NARROW 3-DETENT ====== */}
      {books.length > 0 && heroBook && heroStats && (
        isWide ? (
          <main className="rwm-wide-gallery">
            <section className="rwm-wide-left" aria-label="当前书籍">
              {wideDossierOpen && dossierBook && dossierStats ? (
                <div className="rwm-wide-dossier-wrap">
                  <button
                    type="button"
                    className="rwm-subtle-detent-btn"
                    onClick={() => {
                      setWideDossierOpen(false);
                      setInspectedBookId(null);
                    }}
                  >
                    <ChevronUp size={14} />
                    <span>返回晨雾概览</span>
                  </button>
                  <BookDossier
                    book={dossierBook}
                    progress={progressMap[dossierBook.bookId]}
                    readingStats={readingStatsMap[dossierBook.bookId]}
                    bookmarkCount={bookmarkCountMap[dossierBook.bookId] ?? 0}
                    metrics={dossierMetrics}
                    progressPercent={dossierStats.percent}
                    hasStarted={dossierStats.hasStarted}
                    onOpenBook={handleOpenFromDossier}
                    onRequestDelete={setPendingDelete}
                  />
                </div>
              ) : (
                <div className="rwm-hero-editorial is-wide">
                  <h2 className="rwm-hero-editorial-title" title={heroBook.manifest.title}>
                    {heroMainTitle}
                    {heroSubtitle && <small>{heroSubtitle}</small>}
                  </h2>
                  <p className="rwm-hero-editorial-meta">
                    {heroBook.manifest.author && <span>{heroBook.manifest.author}</span>}
                    {heroBook.manifest.author && heroStats.lastChapterTitle && (
                      <span className="rwm-meta-dot" aria-hidden="true" />
                    )}
                    <span>{heroStats.lastChapterTitle}</span>
                  </p>
                  <div className="rwm-hero-cta-row">
                    <button
                      type="button"
                      className="rwm-apple-cta rwm-open-book"
                      onClick={() => handleOpenFromDossier(heroBook, undefined, 'cover')}
                    >
                      <span>{heroStats.hasStarted ? '继续阅读' : '开始阅读'}</span>
                      <ArrowRight size={15} strokeWidth={1.85} />
                    </button>
                    <span className="rwm-hero-progress-badge">
                      {heroStats.hasStarted
                        ? `已读 ${heroStats.percent}%`
                        : `共 ${heroBook.manifest.chapters.length} 章`}
                    </span>
                  </div>
                  <div className="rwm-wide-quick-row">
                    <button
                      type="button"
                      className="rwm-subtle-detent-btn"
                      data-detent-target="detail"
                      onClick={() => setWideDossierOpen(true)}
                    >
                      <ChevronDown size={14} />
                      <span>展开本书详档与摘句</span>
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="rwm-wide-right" aria-label="我的书架">
              <div className="rwm-sheet-toolbar">
                <div className="rwm-sheet-toolbar-left">
                  <h2 className="rwm-sheet-heading">我的藏书柜</h2>
                  <span className="rwm-sheet-count">{books.length} 本</span>
                </div>
                <div className="rwm-sheet-toolbar-right">
                  {(onExportBackup || onImportBackup) && (
                    <button
                      type="button"
                      className="rwm-layout-button"
                      onClick={() => setBackupOpen(true)}
                      aria-label="本地备份与恢复"
                      title="备份或恢复阅读进度与笔记"
                    >
                      <HardDrive size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="rwm-layout-button"
                    onClick={toggleViewMode}
                    aria-label={viewMode === 'spine' ? '切换为紧凑列表' : '切换为竖脊书柜'}
                    title={viewMode === 'spine' ? '切换为紧凑列表' : '切换为竖脊书柜'}
                  >
                    {viewMode === 'spine' ? <Rows3 size={17} /> : <BookCopy size={17} />}
                  </button>
                </div>
              </div>
              <div className="rwm-wide-shelf-scroll">{renderShelfBody()}</div>
            </section>
          </main>
        ) : (
          <div className="rwm-narrow-stage">
            {/* Upper Editorial Hero (Mid Detent) */}
            <section
              className="rwm-hero-editorial is-narrow"
              aria-label="当前书籍"
              aria-hidden={detent !== 'mid'}
              style={{
                opacity: clamp(1 - Math.max(upT * 1.8, downT * 1.9), 0, 1),
                transform: `translateY(${(-upT * 26 + downT * 16).toFixed(1)}px) scale(${(
                  1 -
                  Math.max(upT, downT) * 0.04
                ).toFixed(4)})`,
                pointerEvents:
                  clamp(1 - Math.max(upT * 1.8, downT * 1.9), 0, 1) > 0.5 ? 'auto' : 'none',
              }}
              onPointerDown={handleSheetPointerDown}
              onPointerMove={handleSheetPointerMove}
              onPointerUp={(e) => handleSheetPointerEnd(e, false)}
              onPointerCancel={handleSheetPointerCancel}
            >
              <h2 className="rwm-hero-editorial-title" title={heroBook.manifest.title}>
                {heroMainTitle}
                {heroSubtitle && <small>{heroSubtitle}</small>}
              </h2>
              <p className="rwm-hero-editorial-meta">
                {heroBook.manifest.author && <span>{heroBook.manifest.author}</span>}
                {heroBook.manifest.author && heroStats.lastChapterTitle && (
                  <span className="rwm-meta-dot" aria-hidden="true" />
                )}
                <span>{heroStats.lastChapterTitle}</span>
              </p>
              <div className="rwm-hero-cta-row">
                <button
                  type="button"
                  className="rwm-apple-cta rwm-open-book"
                  onClick={() => handleOpenFromDossier(heroBook, undefined, 'cover')}
                >
                  <span>{heroStats.hasStarted ? '继续阅读' : '开始阅读'}</span>
                  <ArrowRight size={15} strokeWidth={1.85} />
                </button>
                <span className="rwm-hero-progress-badge">
                  {heroStats.hasStarted
                    ? `已读 ${heroStats.percent}%`
                    : `共 ${heroBook.manifest.chapters.length} 章`}
                </span>
              </div>
              <button
                type="button"
                className="rwm-subtle-detent-btn"
                data-detent-target="detail"
                onClick={() => snapToDetent('detail')}
              >
                <ChevronDown size={13} />
                <span>下滑查看本书详档</span>
              </button>
            </section>

            {/* Expandable Apple Gallery Dossier (Pull DOWN Detent) */}
            {dossierBook && dossierStats && (
              <section
                className="rwm-dossier-stage"
                aria-hidden={detent !== 'detail'}
                style={{
                  opacity: clamp((downT - 0.16) / 0.72, 0, 1),
                  transform: `translateY(${((1 - clamp((downT - 0.16) / 0.72, 0, 1)) * 24).toFixed(
                    1,
                  )}px) scale(${(0.96 + clamp((downT - 0.16) / 0.72, 0, 1) * 0.04).toFixed(4)})`,
                  pointerEvents: downT > 0.55 ? 'auto' : 'none',
                }}
              >
                <BookDossier
                  book={dossierBook}
                  progress={progressMap[dossierBook.bookId]}
                  readingStats={readingStatsMap[dossierBook.bookId]}
                  bookmarkCount={bookmarkCountMap[dossierBook.bookId] ?? 0}
                  metrics={dossierMetrics}
                  progressPercent={dossierStats.percent}
                  hasStarted={dossierStats.hasStarted}
                  onOpenBook={handleOpenFromDossier}
                  onRequestDelete={setPendingDelete}
                />
              </section>
            )}

            {/* Sliding 3-Detent Architectural Bookshelf Sheet */}
            <section
              className={`rwm-shelf-sheet ${dragY === null ? 'is-snapping' : ''}`}
              aria-label="我的书架"
              style={{
                transform: `translateY(${currentY}px)`,
                borderTopLeftRadius: `${Math.round(32 * (1 - upT))}px`,
                borderTopRightRadius: `${Math.round(32 * (1 - upT))}px`,
              }}
            >
              <div
                className="rwm-sheet-handle-zone"
                onPointerDown={handleSheetPointerDown}
                onPointerMove={handleSheetPointerMove}
                onPointerUp={(e) => handleSheetPointerEnd(e, true)}
                onPointerCancel={handleSheetPointerCancel}
              >
                <span className="rwm-sheet-grab-bar" aria-hidden="true" />
                <span
                  className={`rwm-sheet-peek-label ${downT > 0.6 ? 'is-visible' : ''}`}
                >
                  我的藏书柜 · {books.length} 本
                </span>
              </div>

              {/* Liquid Glass Floating Mini Capsule (Full Bookshelf Detent) */}
              <button
                type="button"
                className={`rwm-glass-mini-capsule ${upT > 0.55 ? 'is-visible' : ''}`}
                onClick={() => handleOpenFromDossier(heroBook, undefined, 'cover')}
              >
                <div className="rwm-capsule-row">
                  <strong>{heroMainTitle}</strong>
                  <span>
                    {heroStats.hasStarted ? `${heroStats.percent}% · 继续阅读 →` : '开始阅读 →'}
                  </span>
                </div>
                <div className="rwm-capsule-track">
                  <div
                    className="rwm-capsule-fill"
                    style={{ width: `${heroStats.percent}%` }}
                  />
                </div>
              </button>

              {/* Quiet Shelf Toolbar */}
              <div
                className="rwm-sheet-toolbar"
                style={{ opacity: clamp(1 - downT * 1.8, 0, 1) }}
              >
                <div className="rwm-sheet-toolbar-left">
                  <h2 className="rwm-sheet-heading">藏书柜</h2>
                  <span className="rwm-sheet-count">{books.length} 本</span>
                </div>
                <div className="rwm-sheet-toolbar-right">
                  {detent !== 'shelf' ? (
                    <button
                      type="button"
                      className="rwm-sheet-detent-chip"
                      data-detent-target="shelf"
                      onClick={() => snapToDetent('shelf')}
                    >
                      <ChevronUp size={13} />
                      <span>展开</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="rwm-sheet-detent-chip"
                      data-detent-target="mid"
                      onClick={() => snapToDetent('mid')}
                    >
                      <ChevronDown size={13} />
                      <span>收起</span>
                    </button>
                  )}
                  {(onExportBackup || onImportBackup) && (
                    <button
                      type="button"
                      className="rwm-layout-button"
                      onClick={() => setBackupOpen(true)}
                      aria-label="本地备份与恢复"
                      title="备份或恢复阅读进度与笔记"
                    >
                      <HardDrive size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="rwm-layout-button"
                    onClick={toggleViewMode}
                    aria-label={viewMode === 'spine' ? '切换为紧凑列表' : '切换为竖脊书柜'}
                    title={viewMode === 'spine' ? '切换为紧凑列表' : '切换为竖脊书柜'}
                  >
                    {viewMode === 'spine' ? <Rows3 size={17} /> : <BookCopy size={17} />}
                  </button>
                </div>
              </div>

              <div className="rwm-sheet-scroll">{renderShelfBody()}</div>
            </section>
          </div>
        )
      )}

      {/* Local Backup & Restore Modal */}
      {backupOpen && (
        <div
          className="rwm-overlay-backdrop align-center"
          onClick={() => setBackupOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="本地数据备份与恢复"
        >
          <div
            className="rwm-modal-card is-compact"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rwm-modal-header">
              <h3 className="rwm-modal-title">本地备份与恢复</h3>
              <button
                type="button"
                className="rwm-icon-close-btn"
                onClick={() => setBackupOpen(false)}
                aria-label="关闭备份弹窗"
              >
                <X size={16} />
              </button>
            </div>
            <div className="rwm-confirm-body">
              所有阅读进度、折角书签、四色划线批注与阅读时长仅存储在您的设备本地。导出轻量 JSON 备份即可随时防丢失或跨设备无损迁移。
            </div>
            <div className="rwm-modal-footer">
              {onImportBackup && (
                <button
                  type="button"
                  className="rwm-btn-secondary"
                  onClick={() => backupInputRef.current?.click()}
                >
                  <Upload size={14} />
                  <span>导入备份恢复</span>
                </button>
              )}
              {onExportBackup && (
                <button
                  type="button"
                  className="rwm-btn-primary"
                  onClick={() => {
                    setBackupOpen(false);
                    void onExportBackup();
                  }}
                >
                  <Download size={14} />
                  <span>导出备份 JSON</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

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
