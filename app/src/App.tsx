import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnchorDetail,
  BookReadingStats,
  DogEarBookmark,
  QuoteCardRequest,
  ReaderSettings,
  ReadingProgress,
  RwmChapter,
  RwmGuidebook,
  StoredBookSummary,
  UserNote,
} from './types/rwm';
import {
  DEFAULT_READER_SETTINGS,
  deleteBook,
  deleteUserNote,
  getAssetUrl,
  getChapter,
  getGuidebook,
  getProgress,
  getReadingStats,
  getSettings,
  importRwmIntoDb,
  listBooks,
  listChaptersForBook,
  listDogEars,
  listUserNotes,
  recordReadingSeconds,
  saveProgress,
  saveSettings,
  saveUserNote,
  toggleDogEar,
  type SaveUserNoteInput,
  type ToggleDogEarInput,
} from './lib/db';
import { MAX_IMPORT_BYTES, parseRwmArchive } from './lib/rwmArchive';
import { parseBookArchive } from './lib/epubImport';
import { importLibraryBackupJson, shareOrDownloadLibraryBackup } from './lib/backupRestore';
import { initNativeImportBridge, registerHardwareBackHandler, setReadingFullscreen, syncSystemBarStyle } from './lib/nativeBridge';
import {
  BookshelfView,
  computeBookReadingStats,
  type BookshelfNotice,
  type OpenBookTrigger,
  type ReadingPanel,
} from './components/BookshelfView';
import { ReaderView } from './components/ReaderView';
import { GuidebookDrawer } from './components/GuidebookDrawer';
import { TocBookmarkDrawer, type TocDrawerTab } from './components/TocBookmarkDrawer';
import { SearchDrawer } from './components/SearchDrawer';
import { QuoteCardModal } from './components/QuoteCardModal';
import { SoundscapeSheet } from './components/SoundscapeSheet';
import {
  BookOpenTransition,
  type BookOpenTransitionRequest,
} from './components/BookOpenTransition';
import { soundscapeEngine } from './lib/soundscape';
import { getSpinePalette } from './lib/spineGeometry';
import { clearDossierCache } from './lib/bookDossierStats';
import { shareOrCopyNotesMarkdown } from './lib/notesExport';
import type { BookSearchHit } from './lib/bookSearch';
import type { SpineOpenMeta } from './components/BookSpineShelf';
import './styles/book-themes.css';
import './styles/app-shell.css';

const PRELOAD_FLAG_KEY = 'rwm_preload_initialized';
const PRELOAD_BOOK_SPECS = [
  { url: './preloaded/renjian-cihua.rwm', optional: true },
  { url: './preloaded/xiaoyaoyou.rwm', optional: true },
  { url: './preloaded/tao-te-ching.rwm', optional: false },
] as const;

export interface AppProps {
  /**
   * Optional custom PNG saver hook for native gallery export (Task 9 Capacitor MediaStore bridge).
   */
  onSaveQuotePng?: (dataUrl: string, filename: string) => Promise<void>;
  /**
   * Optional registration hook exposing `importRwmBytes` to native intent listeners (Task 9).
   */
  onRegisterImportHandler?: (
    handler: (
      bytes: Uint8Array,
      sourceName?: string,
    ) => Promise<StoredBookSummary | null>,
  ) => void;
}

function readPreloadFlag(): boolean {
  try {
    return window.localStorage.getItem(PRELOAD_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function writePreloadFlag(): void {
  try {
    window.localStorage.setItem(PRELOAD_FLAG_KEY, '1');
  } catch {
    // Ignore storage quota / private-mode restrictions
  }
}

async function fetchPreloadedRwmPackages(): Promise<ReturnType<typeof parseRwmArchive>[]> {
  const results = await Promise.all(
    PRELOAD_BOOK_SPECS.map(async (spec) => {
      try {
        const response = await fetch(spec.url);
        if (!response.ok) {
          if (spec.optional) return null;
          throw new Error(`无法加载预置藏书（HTTP ${response.status}）。`);
        }
        const buffer = await response.arrayBuffer();
        return parseRwmArchive(new Uint8Array(buffer));
      } catch (err) {
        if (spec.optional) return null;
        throw err instanceof Error
          ? err
          : new Error('无法加载预置藏书，请检查应用资源完整性。');
      }
    }),
  );

  // Deduplicate by bookId while preserving last occurrence so primary stays newest/hero
  const deduped = new Map<string, ReturnType<typeof parseRwmArchive>>();
  for (const pkg of results) {
    if (!pkg) continue;
    deduped.delete(pkg.manifest.bookId);
    deduped.set(pkg.manifest.bookId, pkg);
  }
  const packages = Array.from(deduped.values());
  if (packages.length === 0) {
    throw new Error('无法加载预置藏书，请检查应用资源完整性。');
  }
  return packages;
}

export const App: React.FC<AppProps> = ({
  onSaveQuotePng,
  onRegisterImportHandler,
}) => {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [books, setBooks] = useState<StoredBookSummary[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, ReadingProgress>>({});
  const [bookmarkCountMap, setBookmarkCountMap] = useState<Record<string, number>>({});
  const [readingStatsMap, setReadingStatsMap] = useState<Record<string, BookReadingStats>>({});
  const [isBootstrapping, setIsBootstrapping] = useState<boolean>(true);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [notice, setNotice] = useState<BookshelfNotice | null>(null);

  // Active reader state
  const [activeBook, setActiveBook] = useState<StoredBookSummary | null>(null);
  const [activeChapter, setActiveChapter] = useState<RwmChapter | null>(null);
  const [activeGuidebook, setActiveGuidebook] = useState<RwmGuidebook | null>(null);
  const [activeBookmarks, setActiveBookmarks] = useState<DogEarBookmark[]>([]);
  const [activeUserNotes, setActiveUserNotes] = useState<UserNote[]>([]);
  const [readerTarget, setReaderTarget] = useState<AnchorDetail & {
    anchorBlockId: string | null;
    navigationId?: number;
    pageRatio: number;
  }>({ anchorBlockId: null, pageRatio: 0 });

  const isReading = Boolean(activeBook && activeChapter);
  useEffect(() => {
    if (!isReading) return;
    setReadingFullscreen(true);
    return () => setReadingFullscreen(false);
  }, [isReading]);

  // Drawers, Search, Soundscape & ASMR Transition
  const [tocTab, setTocTab] = useState<TocDrawerTab>('toc');
  const [tocOpen, setTocOpen] = useState(false);
  const [guidebookOpen, setGuidebookOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quoteRequest, setQuoteRequest] = useState<QuoteCardRequest | null>(null);
  const [soundscapeOpen, setSoundscapeOpen] = useState(false);
  const [soundActive, setSoundActive] = useState(() => soundscapeEngine.getState().masterActive);
  const [transitionReq, setTransitionReq] = useState<BookOpenTransitionRequest | null>(null);

  // Quiet background reading-time accumulator (flushes every 30s and on leave/hide)
  useEffect(() => {
    if (!isReading || !activeBook) return;
    const bookId = activeBook.bookId;
    let lastTick = Date.now();
    let pendingSec = 0;
    let wasVisible = document.visibilityState === 'visible';

    const flush = (forceCapture = false) => {
      if (forceCapture || document.visibilityState === 'visible') {
        const now = Date.now();
        const elapsed = Math.floor((now - lastTick) / 1000);
        if (elapsed > 0 && elapsed < 300) {
          pendingSec += elapsed;
        }
        lastTick = now;
      }
      if (pendingSec >= 5) {
        const toRecord = pendingSec;
        pendingSec = 0;
        void recordReadingSeconds(bookId, toRecord)
          .then((stats) => {
            setReadingStatsMap((prev) => ({ ...prev, [bookId]: stats }));
          })
          .catch(() => {});
      }
    };

    const interval = window.setInterval(() => flush(false), 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (wasVisible) {
          flush(true);
        }
        wasVisible = false;
      } else {
        wasVisible = true;
        lastTick = Date.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      flush(wasVisible);
    };
  }, [isReading, activeBook]);

  useEffect(() => {
    setSoundActive(soundscapeEngine.getState().masterActive);
    return soundscapeEngine.subscribe((st) => setSoundActive(st.masterActive));
  }, []);

  const openSeqRef = useRef(0);
  const activeBookRef = useRef<StoredBookSummary | null>(null);

  useEffect(() => {
    activeBookRef.current = activeBook;
  }, [activeBook]);

  useEffect(() => {
    syncSystemBarStyle(settings.theme);
  }, [settings.theme]);

  // One cancelable event lets the topmost dialog, reading controls or book
  // handle Back. Only an unhandled press on the shelf minimizes the activity.
  useEffect(() => registerHardwareBackHandler(() =>
    !window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })),
  ), []);

  const refreshLibraryState = useCallback(async (): Promise<StoredBookSummary[]> => {
    const storedBooks = await listBooks();
    const nextProgress: Record<string, ReadingProgress> = {};
    const nextCounts: Record<string, number> = {};
    const nextStats: Record<string, BookReadingStats> = {};

    await Promise.all(
      storedBooks.map(async (b) => {
        const [prog, bms, stats] = await Promise.all([
          getProgress(b.bookId),
          listDogEars(b.bookId),
          getReadingStats(b.bookId),
        ]);
        if (prog) {
          nextProgress[b.bookId] = prog;
        }
        if (stats) {
          nextStats[b.bookId] = stats;
        }
        nextCounts[b.bookId] = bms.length;
      }),
    );

    setBooks(storedBooks);
    setProgressMap(nextProgress);
    setBookmarkCountMap(nextCounts);
    setReadingStatsMap(nextStats);
    return storedBooks;
  }, []);

  const reportStorageError = useCallback(() => {
    setNotice({ type: 'error', message: '无法读写本地书架，请检查存储空间后重试。' });
  }, []);

  const openBook = useCallback(
    async (
      book: StoredBookSummary,
      panel?: ReadingPanel,
      trigger?: OpenBookTrigger,
      transitionMeta?: Partial<SpineOpenMeta>,
    ) => {
    const seq = ++openSeqRef.current;
    const orderedChapters = [...(book.manifest.chapters ?? [])].sort(
      (a, b) => a.order - b.order,
    );
    if (orderedChapters.length === 0) {
      setNotice({
        type: 'error',
        message: `《${book.manifest.title}》缺少可阅读的章节内容。`,
      });
      return;
    }

    const resolvedTrigger: OpenBookTrigger = panel
      ? 'shortcut'
      : trigger ?? 'shortcut';
    const allowAsmr =
      settings.bookOpenAnimation !== false &&
      (resolvedTrigger === 'spine' || resolvedTrigger === 'cover');

    if (allowAsmr) {
      const pal = getSpinePalette(book.bookId);
      const stats = computeBookReadingStats(book, progressMap[book.bookId]);
      setTransitionReq({
        mode: resolvedTrigger === 'spine' ? 'open-spine' : 'open-cover',
        book,
        leanDeg: transitionMeta?.leanDeg ?? 0,
        coverGradient: transitionMeta?.coverGradient ?? pal.coverGradient,
        isLightCover: transitionMeta?.isLightCover ?? pal.isLight,
        progressPercent: stats.percent,
      });
    }

    let chapter: RwmChapter | null = null;
    let savedProgress: ReadingProgress | null = null;
    let savedBookmarks: DogEarBookmark[] = [];
    let savedUserNotes: UserNote[] = [];
    let savedGuidebook: RwmGuidebook | null = null;

    try {
      const [prog, bms, notes, guide] = await Promise.all([
        getProgress(book.bookId),
        listDogEars(book.bookId),
        listUserNotes(book.bookId),
        book.hasGuidebook ? getGuidebook(book.bookId) : Promise.resolve(null),
        // Measure text once with the bundled typeface, including on a cold start.
        document.fonts?.load('17px "Rwm Serif"').catch(() => undefined),
      ]);
      savedProgress = prog;
      savedBookmarks = bms;
      savedUserNotes = notes;
      savedGuidebook = guide;

      const targetChapterId =
        savedProgress &&
        orderedChapters.some((ch) => ch.id === savedProgress!.chapterId)
          ? savedProgress.chapterId
          : orderedChapters[0].id;

      chapter = await getChapter(book.bookId, targetChapterId);
    } catch (err) {
      if (allowAsmr) setTransitionReq(null);
      throw err;
    }

    if (seq !== openSeqRef.current) {
      if (allowAsmr) setTransitionReq(null);
      return;
    }

    if (!chapter) {
      if (allowAsmr) setTransitionReq(null);
      setNotice({
        type: 'error',
        message: `无法读取《${book.manifest.title}》的章节内容，请尝试重新导入伴读包。`,
      });
      return;
    }

    const saved = savedProgress?.chapterId === chapter.id ? savedProgress : null;
    const initialAnchor = saved?.anchorBlockId ?? null;
    const initialRatio = saved?.pageRatio ?? 0;
    const detail = {
      anchorOffset: saved?.anchorOffset, anchorSubSpreadRatio: saved?.anchorSubSpreadRatio,
      scrollState: saved?.scrollState,
    };
    const touchedProgress: ReadingProgress = {
      bookId: book.bookId,
      chapterId: chapter.id,
      anchorBlockId: initialAnchor ?? chapter.blocks[0]?.id ?? null,
      ...detail,
      pageRatio: initialRatio,
      updatedAt: Date.now(),
    };

    setActiveBook(book);
    setActiveChapter(chapter);
    setActiveGuidebook(savedGuidebook);
    setActiveBookmarks(savedBookmarks);
    setActiveUserNotes(savedUserNotes);
    setSearchOpen(false);
    setReaderTarget({
      navigationId: seq,
      anchorBlockId: initialAnchor,
      ...detail,
      pageRatio: initialRatio,
    });
    setProgressMap((prev) => ({ ...prev, [book.bookId]: touchedProgress }));
    void saveProgress(touchedProgress).catch(reportStorageError);
    setTocTab(panel === 'bookmarks' ? 'bookmarks' : 'toc');
    setTocOpen(panel === 'toc' || panel === 'bookmarks');
    setGuidebookOpen(panel === 'guide' && Boolean(savedGuidebook?.sections.length));
    setQuoteRequest(null);
    setNotice(null);
  }, [progressMap, reportStorageError, settings.bookOpenAnimation]);

  /**
   * Core raw-byte `.rwm` / `.rwm.zip` import pipeline.
   * Cleanly decoupled from `<input type="file">` so Task 9's WeChat / File-Manager
   * Android intent listener can feed raw bytes directly into this handler.
   */
  const importRwmBytes = useCallback(
    async (
      bytes: Uint8Array,
      sourceName?: string,
      openAfterImport = false,
    ): Promise<StoredBookSummary | null> => {
      setIsImporting(true);
      setNotice(null);
      try {
        const { pkg, format } = parseBookArchive(bytes, sourceName);
        const summary = await importRwmIntoDb(pkg);
        await refreshLibraryState();

        if (openAfterImport || activeBookRef.current?.bookId === summary.bookId) {
          await openBook(summary);
          return summary;
        }
        setNotice({
          type: 'info',
          message:
            format === 'epub'
              ? `已导入纯享版《${summary.manifest.title}》（可用电脑端伴读工具升级为双层夹笺版）`
              : `已导入《${summary.manifest.title}》`,
          actionLabel: '立即阅读',
          onAction: () => {
            void openBook(summary).catch(reportStorageError);
          },
        });
        return summary;
      } catch (err) {
        const reason =
          err instanceof Error
            ? err.message
            : '导入书籍失败，请确认文件完整无损。';
        const prefix =
          sourceName && !reason.includes(sourceName) ? `「${sourceName}」` : '';
        setNotice({
          type: 'error',
          message: `${prefix}${reason}`,
        });
        return null;
      } finally {
        setIsImporting(false);
      }
    },
    [openBook, refreshLibraryState, reportStorageError],
  );

  const handleExportBackup = useCallback(async () => {
    const outcome = await shareOrDownloadLibraryBackup();
    if (outcome === 'cancelled') return;
    setNotice({
      type: outcome === 'failed' ? 'error' : 'info',
      message:
        outcome === 'shared'
          ? '已打开系统分享，可保存或发送本地备份 JSON'
          : outcome === 'downloaded'
            ? '已导出本地进度、书签与笔记备份文件'
            : '导出备份失败，请重试',
    });
  }, []);

  const handleImportBackupFile = useCallback(
    async (file: File) => {
      try {
        if (file.size > 20 * 1024 * 1024) {
          setNotice({ type: 'error', message: '备份文件体积过大（超过 20 MB），无法导入。' });
          return;
        }
        const rawText = await file.text();
        const summary = await importLibraryBackupJson(rawText);
        const [loadedSettings] = await Promise.all([
          getSettings(),
          refreshLibraryState(),
        ]);
        setSettings(loadedSettings);
        setNotice({
          type: 'info',
          message: `已恢复备份：${summary.progressCount} 条进度、${summary.bookmarkCount} 条书签、${summary.noteCount} 条个人笔记`,
        });
      } catch (err) {
        setNotice({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : '恢复备份失败，请确认选择的是伴读导出的 JSON 备份文件。',
        });
      }
    },
    [refreshLibraryState],
  );

  // Expose importRwmBytes to optional native integration hook (Task 9)
  useEffect(() => {
    onRegisterImportHandler?.(importRwmBytes);
  }, [importRwmBytes, onRegisterImportHandler]);

  // Listen for WeChat / HarmonyOS File Manager `.rwm` intents on Capacitor Android
  useEffect(() => {
    if (isBootstrapping) return;
    return initNativeImportBridge(
      (bytes, sourceName) => importRwmBytes(bytes, sourceName, true),
      {
        onError: (message, sourceName) => {
          const prefix =
            sourceName && !message.includes(sourceName) ? `「${sourceName}」` : '';
          setNotice({
            type: 'error',
            message: `${prefix}${message}`,
          });
        },
      },
    );
  }, [importRwmBytes, isBootstrapping]);

  // First-launch bootstrap: load settings, bookshelf, and auto-import preloaded book when empty
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      setIsBootstrapping(true);
      try {
        const [loadedSettings, initialBooks] = await Promise.all([
          getSettings(),
          refreshLibraryState(),
        ]);
        if (cancelled) return;
        setSettings(loadedSettings);

        if (initialBooks.length === 0 && !readPreloadFlag()) {
          try {
            const packages = await fetchPreloadedRwmPackages();
            if (cancelled) return;
            const baseTs = Date.now();
            for (let i = 0; i < packages.length; i += 1) {
              if (cancelled) return;
              await importRwmIntoDb(packages[i], { importedAt: baseTs + i });
            }
            writePreloadFlag();
            if (!cancelled) {
              await refreshLibraryState();
            }
          } catch (preloadErr) {
            if (!cancelled) {
              setNotice({
                type: 'error',
                message:
                  preloadErr instanceof Error
                    ? preloadErr.message
                    : '首次载入预置藏书失败，您可以手动点击“恢复预置藏书”或导入本地伴读包。',
              });
            }
          }
        }
      } catch {
        if (!cancelled) setNotice({ type: 'error', message: '无法读取本地书架，请检查可用存储空间后重试。' });
      } finally {
        if (!cancelled) {
          setIsBootstrapping(false);
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [refreshLibraryState]);

  const handleUpdateSettings = useCallback((next: ReaderSettings) => {
    setSettings(next);
    void saveSettings(next).catch(reportStorageError);
  }, [reportStorageError]);

  const handleChangeTheme = useCallback((theme: ReaderSettings['theme']) => {
    handleUpdateSettings({ ...settings, theme });
  }, [settings, handleUpdateSettings]);

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        if (file.size > MAX_IMPORT_BYTES) {
          setNotice({ type: 'error', message: '文件体积超过 50 MB，无法导入。' });
          return;
        }
        const buffer = await file.arrayBuffer();
        await importRwmBytes(new Uint8Array(buffer), file.name);
      } catch {
        setNotice({
          type: 'error',
          message: `无法读取文件「${file.name}」，请重试。`,
        });
      }
    },
    [importRwmBytes],
  );

  const handleRestorePreloaded = useCallback(async () => {
    setIsImporting(true);
    setNotice(null);
    try {
      const packages = await fetchPreloadedRwmPackages();
      const baseTs = Date.now();
      const restored: StoredBookSummary[] = [];
      for (let i = 0; i < packages.length; i += 1) {
        restored.push(await importRwmIntoDb(packages[i], { importedAt: baseTs + i }));
      }
      await refreshLibraryState();
      const primary = restored[restored.length - 1];
      if (primary) {
        writePreloadFlag();
        setNotice({
          type: 'info',
          message:
            restored.length > 1
              ? `已恢复 ${restored.length} 本预置藏书（含《${primary.manifest.title}》等）`
              : `已恢复预置藏书《${primary.manifest.title}》`,
          actionLabel: '开始阅读',
          onAction: () => {
            void openBook(primary).catch(reportStorageError);
          },
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : '恢复预置藏书失败，请检查应用资源完整性。',
      });
    } finally {
      setIsImporting(false);
    }
  }, [openBook, refreshLibraryState, reportStorageError]);

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      await deleteBook(bookId);
      clearDossierCache(bookId);
      if (activeBookRef.current?.bookId === bookId) {
        setActiveBook(null);
        setActiveChapter(null);
        setActiveGuidebook(null);
        setActiveBookmarks([]);
      }
      await refreshLibraryState();
    },
    [refreshLibraryState],
  );

  const handleProgressChange = useCallback(
    (progress: Omit<ReadingProgress, 'bookId' | 'updatedAt'>) => {
      if (!activeBook) return;
      const record = { ...progress, bookId: activeBook.bookId, updatedAt: Date.now() };
      setProgressMap((prev) => ({ ...prev, [record.bookId]: record }));
      void saveProgress(record).catch(reportStorageError);
    },
    [activeBook, reportStorageError],
  );

  const handleNavigateChapter = useCallback(
    async (targetChapterId: string, goToEnd = false, targetBlockId?: string, detail?: AnchorDetail) => {
      if (!activeBook) return;
      const seq = ++openSeqRef.current;
      const nextChapter = await getChapter(activeBook.bookId, targetChapterId);
      if (seq !== openSeqRef.current) return;
      if (!nextChapter) {
        setNotice({ type: 'error', message: '这本书中已找不到对应章节。' });
        return;
      }
      const target = {
        anchorBlockId: targetBlockId ?? null,
        anchorOffset: detail?.anchorOffset,
        anchorSubSpreadRatio: detail?.anchorSubSpreadRatio,
        scrollState: detail?.scrollState,
        pageRatio: goToEnd ? 1 : 0,
      };
      setActiveChapter(nextChapter);
      setReaderTarget({ ...target, navigationId: seq });
      // The reader resolves the actual page ratio after measuring the jump.
      handleProgressChange({ chapterId: nextChapter.id, ...target });
    },
    [activeBook, handleProgressChange],
  );

  const handleToggleDogEar = useCallback(
    async (payload: Omit<ToggleDogEarInput, 'bookId'>) => {
      if (!activeBook) return;
      const result = await toggleDogEar({ ...payload, bookId: activeBook.bookId });
      if (activeBookRef.current?.bookId === activeBook.bookId) setActiveBookmarks(result.bookmarks);
      setBookmarkCountMap((prev) => ({ ...prev, [activeBook.bookId]: result.bookmarks.length }));
    },
    [activeBook],
  );

  const handleSaveUserNote = useCallback(
    async (payload: Omit<SaveUserNoteInput, 'bookId'>): Promise<boolean> => {
      if (!activeBook) return false;
      try {
        await saveUserNote({ ...payload, bookId: activeBook.bookId });
        const updated = await listUserNotes(activeBook.bookId);
        if (activeBookRef.current?.bookId === activeBook.bookId) {
          setActiveUserNotes(updated);
        }
        return true;
      } catch {
        reportStorageError();
        return false;
      }
    },
    [activeBook, reportStorageError],
  );

  const handleDeleteUserNote = useCallback(
    async (noteId: string): Promise<boolean> => {
      if (!activeBook) return false;
      try {
        await deleteUserNote(noteId);
        const updated = await listUserNotes(activeBook.bookId);
        if (activeBookRef.current?.bookId === activeBook.bookId) {
          setActiveUserNotes(updated);
        }
        return true;
      } catch {
        reportStorageError();
        return false;
      }
    },
    [activeBook, reportStorageError],
  );

  const handleExportActiveNotes = useCallback(() => {
    if (!activeBook) return;
    void shareOrCopyNotesMarkdown(activeBook, activeUserNotes).then((outcome) => {
      setNotice({
        type: outcome === 'failed' ? 'error' : 'info',
        message:
          outcome === 'copied'
            ? '已复制整本 Markdown 读书笔记到剪贴板'
            : outcome === 'shared'
              ? '已打开系统分享，可保存或发送 Markdown 笔记'
              : outcome === 'downloaded'
                ? '已导出 Markdown 读书笔记文件'
                : '导出笔记失败，请重试',
      });
    });
  }, [activeBook, activeUserNotes]);

  const handleSelectSearchHit = useCallback(
    (hit: BookSearchHit) => {
      const detail: AnchorDetail = {
        anchorOffset: hit.matchOffset,
        ...(hit.annotationId
          ? {
              scrollState: {
                openNotes: [hit.annotationId],
                expandedNotes: [],
                inset: 62,
                noteId: hit.annotationId,
                bulk: false,
              },
            }
          : {}),
      };
      void handleNavigateChapter(hit.chapterId, false, hit.blockId, detail).catch(
        reportStorageError,
      );
    },
    [handleNavigateChapter, reportStorageError],
  );

  const loadActiveBookChapters = useCallback(async (): Promise<RwmChapter[]> => {
    if (!activeBook) return [];
    const list = await listChaptersForBook(activeBook.bookId);
    const orderMap = new Map(
      (activeBook.manifest.chapters ?? []).map((c) => [c.id, c.order]),
    );
    return list.sort((a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999));
  }, [activeBook]);

  const commitLeaveReader = useCallback(() => {
    openSeqRef.current += 1;
    setTocOpen(false);
    setGuidebookOpen(false);
    setSearchOpen(false);
    setQuoteRequest(null);
    setActiveBook(null);
    setActiveChapter(null);
    setActiveGuidebook(null);
    setActiveBookmarks([]);
    setActiveUserNotes([]);
  }, []);

  const handleBackToShelf = useCallback(() => {
    const leavingBook = activeBookRef.current;
    const shouldAnimateClose =
      settings.bookOpenAnimation !== false && Boolean(leavingBook);
    const pal = leavingBook ? getSpinePalette(leavingBook.bookId) : null;
    const stats = leavingBook
      ? computeBookReadingStats(leavingBook, progressMap[leavingBook.bookId])
      : null;

    commitLeaveReader();

    if (shouldAnimateClose && leavingBook && pal && stats) {
      setTransitionReq({
        mode: 'close-cover',
        book: leavingBook,
        coverGradient: pal.coverGradient,
        isLightCover: pal.isLight,
        progressPercent: stats.percent,
      });
    }
  }, [commitLeaveReader, progressMap, settings.bookOpenAnimation]);

  const handleTransitionComplete = useCallback(() => {
    setTransitionReq(null);
  }, []);

  useEffect(() => {
    if (!activeBook || notice?.type !== 'error') return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setNotice(null);
    };
    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [activeBook, notice]);

  const orderedActiveChapters = useMemo(() => {
    if (!activeBook) return [];
    return [...(activeBook.manifest.chapters ?? [])].sort(
      (a, b) => a.order - b.order,
    );
  }, [activeBook]);

  const activeChapterIndex = useMemo(() => {
    if (!activeChapter) return 0;
    const idx = orderedActiveChapters.findIndex((c) => c.id === activeChapter.id);
    return idx >= 0 ? idx : 0;
  }, [orderedActiveChapters, activeChapter]);

  const resolveActiveAssetUrl = useCallback(
    (assetPath: string): Promise<string | null> => {
      return activeBook ? getAssetUrl(activeBook.bookId, assetPath) : Promise.resolve(null);
    },
    [activeBook],
  );

  const hasUsableGuidebook = Boolean(
    activeBook?.hasGuidebook &&
      activeGuidebook &&
      activeGuidebook.sections.length > 0,
  );

  return (
    <div className="rwm-app-shell" data-rwm-theme={settings.theme}>
      {activeBook && activeChapter ? (
        <>
          <ReaderView
            key={JSON.stringify([activeBook.bookId, activeBook.importedAt, activeChapter.id, readerTarget.navigationId])}
            overlayOpen={Boolean(
              tocOpen ||
                guidebookOpen ||
                searchOpen ||
                quoteRequest ||
                soundscapeOpen ||
                transitionReq ||
                notice?.type === 'error',
            )}
            book={activeBook}
            chapter={activeChapter}
            chapterIndex={activeChapterIndex}
            totalChapters={orderedActiveChapters.length}
            settings={settings}
            initialAnchorBlockId={readerTarget.anchorBlockId}
            initialPageRatio={readerTarget.pageRatio}
            initialAnchorOffset={readerTarget.anchorOffset}
            initialSubSpreadRatio={readerTarget.anchorSubSpreadRatio}
            initialScrollState={readerTarget.scrollState}
            navigationId={readerTarget.navigationId}
            bookmarks={activeBookmarks}
            userNotes={activeUserNotes}
            onUpdateSettings={handleUpdateSettings}
            onProgressChange={handleProgressChange}
            onNavigateChapter={(targetChapterId, goToEnd, targetBlockId) =>
              void handleNavigateChapter(targetChapterId, goToEnd, targetBlockId).catch(reportStorageError)
            }
            onToggleDogEar={(payload) => void handleToggleDogEar(payload).catch(reportStorageError)}
            onSaveUserNote={handleSaveUserNote}
            onDeleteUserNote={handleDeleteUserNote}
            onOpenToc={() => { setTocTab('toc'); setTocOpen(true); }}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenGuidebook={
              hasUsableGuidebook ? () => setGuidebookOpen(true) : undefined
            }
            onRequestQuoteCard={(req) => setQuoteRequest(req)}
            onBackToShelf={handleBackToShelf}
            resolveAssetUrl={resolveActiveAssetUrl}
            soundActive={soundActive}
            onOpenSoundscape={() => setSoundscapeOpen(true)}
            onPageTurnFoley={() => soundscapeEngine.playPaperFoley('turn')}
          />

          {notice && (
            <div
              className={`rwm-reader-notice rwm-status-banner ${notice.type === 'error' ? 'is-error' : ''}`}
              role={notice.type === 'error' ? 'alert' : 'status'}
            >
              <span>{notice.message}</span>
              <button type="button" className="rwm-btn-secondary" onClick={() => setNotice(null)}>
                关闭
              </button>
            </div>
          )}

          <TocBookmarkDrawer
            isOpen={tocOpen}
            initialTab={tocTab}
            bookTitle={activeBook.manifest.title}
            chapters={orderedActiveChapters}
            currentChapterId={activeChapter.id}
            bookmarks={activeBookmarks}
            userNotes={activeUserNotes}
            onClose={() => setTocOpen(false)}
            onSelectChapter={(chapterId) =>
              void handleNavigateChapter(chapterId, false).catch(reportStorageError)
            }
            onSelectBookmark={(bm) =>
              void handleNavigateChapter(bm.chapterId, false, bm.anchorBlockId, bm).catch(reportStorageError)
            }
            onDeleteBookmark={(bm) => void handleToggleDogEar(bm).catch(reportStorageError)}
            onSelectUserNote={(note) =>
              void handleNavigateChapter(note.chapterId, false, note.blockId, {
                anchorOffset: note.startOffset,
              }).catch(reportStorageError)
            }
            onDeleteUserNote={(note) => void handleDeleteUserNote(note.id).catch(reportStorageError)}
            onExportNotes={handleExportActiveNotes}
          />

          <SearchDrawer
            isOpen={searchOpen}
            bookTitle={activeBook.manifest.title}
            loadChapters={loadActiveBookChapters}
            userNotes={activeUserNotes}
            onSelectHit={handleSelectSearchHit}
            onClose={() => setSearchOpen(false)}
          />

          {hasUsableGuidebook && (
            <GuidebookDrawer
              isOpen={guidebookOpen}
              bookTitle={activeBook.manifest.title}
              manifestGuidebookTitle={activeBook.manifest.guidebookTitle}
              guidebook={activeGuidebook}
              onClose={() => setGuidebookOpen(false)}
            />
          )}

          <QuoteCardModal
            request={quoteRequest}
            theme={settings.theme}
            onClose={() => setQuoteRequest(null)}
            onSavePng={onSaveQuotePng}
          />
        </>
      ) : (
        <BookshelfView
          books={books}
          progressMap={progressMap}
          bookmarkCountMap={bookmarkCountMap}
          readingStatsMap={readingStatsMap}
          theme={settings.theme}
          isBootstrapping={isBootstrapping}
          isImporting={isImporting}
          notice={notice}
          soundActive={soundActive}
          onOpenSoundscape={() => setSoundscapeOpen(true)}
          onDismissNotice={() => setNotice(null)}
          onOpenBook={(book, panel, trigger, meta) =>
            void openBook(book, panel, trigger, meta).catch(reportStorageError)
          }
          onImportFile={(file) => void handleImportFile(file)}
          onExportBackup={() => void handleExportBackup()}
          onImportBackup={(file) => void handleImportBackupFile(file)}
          onDeleteBook={(id) => handleDeleteBook(id).catch(reportStorageError)}
          onRestorePreloaded={handleRestorePreloaded}
          onChangeTheme={handleChangeTheme}
        />
      )}

      <SoundscapeSheet
        isOpen={soundscapeOpen}
        onClose={() => setSoundscapeOpen(false)}
      />

      <BookOpenTransition
        request={transitionReq}
        reducedMotion={settings.bookOpenAnimation === false}
        onTriggerFoley={() => soundscapeEngine.playPaperFoley('pull')}
        onComplete={handleTransitionComplete}
      />
    </div>
  );
};

export default App;
