import { ChapterHills } from './Landscape';
import { ThemePicker } from './ThemePicker';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  Bookmark,
  Compass,
  NotebookPen,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Layers,
  List,
  Minus,
  Plus,
  AudioLines,
  Search,
} from 'lucide-react';
import type {
  AnchorDetail,
  DogEarBookmark,
  HighlightColor,
  QuoteCardRequest,
  ReaderSettings,
  RwmAnnotation,
  RwmBlock,
  RwmChapter,
  StoredBookSummary,
  UserNote,
} from '../types/rwm';
import type { SaveUserNoteInput } from '../lib/db';
import { segmentParagraph } from '../lib/segmentParagraph';
import {
  computeSpreadMetrics,
  estimateTotalSpreads,
  resolveEffectiveSpread,
} from '../lib/paginator';
import {
  anchorAtSpread,
  measureBlocks,
  spreadForAnchor,
  type MeasuredBlock,
  type ReadingAnchor,
} from '../lib/readingAnchor';
import { anchorBox, captureScrollPoint, restoreScrollPoint, scrollRatio } from '../lib/scrollAnchor';
import { TuckedSlip } from './TuckedSlip';
import { ChapterRecapCard } from './ChapterRecapCard';
import {
  SelectionActionBar,
  resolveSelectionInReader,
  type ActiveTextSelection,
} from './SelectionActionBar';
import { NoteComposerModal } from './NoteComposerModal';
import { copyPlainText, formatQuoteAndAnnotation } from '../lib/clipboard';
import '../styles/book-themes.css';

export type { QuoteCardRequest } from '../types/rwm';

export interface ReaderViewProps {
  book: StoredBookSummary;
  chapter: RwmChapter;
  chapterIndex: number;
  totalChapters: number;
  settings: ReaderSettings;
  initialAnchorBlockId?: string | null;
  initialPageRatio?: number;
  initialAnchorOffset?: number;
  initialSubSpreadRatio?: number;
  initialScrollState?: AnchorDetail['scrollState'];
  navigationId?: number;
  overlayOpen?: boolean;
  bookmarks: DogEarBookmark[];
  onUpdateSettings: (next: ReaderSettings) => void;
  onProgressChange: (progress: AnchorDetail & {
    chapterId: string;
    anchorBlockId: string;
    pageRatio: number;
  }) => void;
  onNavigateChapter: (
    targetChapterId: string,
    goToEnd?: boolean,
    targetBlockId?: string,
  ) => void;
  onToggleDogEar: (payload: AnchorDetail & {
    chapterId: string;
    chapterTitle: string;
    anchorBlockId: string;
    previewText: string;
  }) => void;
  onOpenToc: () => void;
  onOpenGuidebook?: () => void;
  onRequestQuoteCard: (req: QuoteCardRequest) => void;
  onBackToShelf: () => void;
  resolveAssetUrl?: (path: string) => Promise<string | null>;
  soundActive?: boolean;
  onOpenSoundscape?: () => void;
  onPageTurnFoley?: () => void;
  userNotes?: UserNote[];
  onSaveUserNote?: (
    input: Omit<SaveUserNoteInput, 'bookId'>,
  ) => Promise<boolean | void> | boolean | void;
  onDeleteUserNote?: (noteId: string) => Promise<boolean | void> | boolean | void;
  onOpenSearch?: () => void;
}

interface ViewportBox {
  viewportWidth: number;
  viewportHeight: number;
  stageInnerWidth: number;
  stageInnerHeight: number;
}

const RECAP_BLOCK_ID = '__chapter_recap__';
const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 28;

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  chapter,
  chapterIndex,
  totalChapters,
  settings,
  initialAnchorBlockId = null,
  initialPageRatio = 0,
  initialAnchorOffset,
  initialSubSpreadRatio,
  initialScrollState,
  navigationId,
  overlayOpen = false,
  bookmarks,
  onUpdateSettings,
  onProgressChange,
  onNavigateChapter,
  onToggleDogEar,
  onOpenToc,
  onOpenGuidebook,
  onRequestQuoteCard,
  onBackToShelf,
  resolveAssetUrl,
  soundActive = false,
  onOpenSoundscape,
  onPageTurnFoley,
  userNotes = [],
  onSaveUserNote,
  onDeleteUserNote,
  onOpenSearch,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pageClipRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [viewport, setViewport] = useState<ViewportBox>(() => {
    const vw =
      typeof window !== 'undefined' && window.innerWidth > 0
        ? window.innerWidth
        : 780;
    const vh =
      typeof window !== 'undefined' && window.innerHeight > 0
        ? window.innerHeight
        : 860;
    return {
      viewportWidth: vw,
      viewportHeight: vh,
      stageInnerWidth: Math.max(200, vw - 76),
      stageInnerHeight: Math.max(240, vh - 88),
    };
  });

  const chapterAnnotations = useMemo(
    () => chapter.blocks.flatMap(block => block.annotations ?? []), [chapter.blocks],
  );
  const chapterAnnotationMap = useMemo(() => {
    const map = new Map<string, RwmAnnotation>();
    for (const ann of chapterAnnotations) {
      map.set(ann.id, ann);
    }
    return map;
  }, [chapterAnnotations]);
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [noteComposer, setNoteComposer] = useState<{
    id?: string;
    blockId: string;
    startOffset: number;
    endOffset: number;
    quote: string;
    color: HighlightColor;
    note: string;
    createdAt?: number;
  } | null>(null);
  const [copyToast, setCopyToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const chapterUserNotesByBlock = useMemo(() => {
    const map = new Map<string, UserNote[]>();
    for (const n of userNotes) {
      if (n.chapterId !== chapter.id) continue;
      const list = map.get(n.blockId);
      if (list) list.push(n);
      else map.set(n.blockId, [n]);
    }
    return map;
  }, [chapter.id, userNotes]);

  const chapterUserNoteById = useMemo(() => {
    const map = new Map<string, UserNote>();
    for (const n of userNotes) {
      if (n.chapterId === chapter.id) map.set(n.id, n);
    }
    return map;
  }, [chapter.id, userNotes]);
  // A newer edition may no longer contain every saved note.
  const [openSlipIds, setOpenSlipIds] = useState(() => {
    const available = new Set(chapterAnnotations.map(ann => ann.id));
    return new Set(initialScrollState?.openNotes.filter(id => available.has(id)));
  });
  const [openLayer2Ids, setOpenLayer2Ids] = useState(() =>
    new Set(initialScrollState?.expandedNotes.filter(id => openSlipIds.has(id))));
  const [bulkOpen, setBulkOpen] = useState(Boolean(initialScrollState?.bulk && openSlipIds.size));
  const continuous = openSlipIds.size > 0 || settings.spreadMode === 'scroll';
  const [scrollPercent, setScrollPercent] = useState(Math.round(initialPageRatio * 100));
  const [visibleBookmark, setVisibleBookmark] = useState<DogEarBookmark>();
  const scrollInsetRef = useRef(initialScrollState?.inset ?? 62);
  const restoredTopRef = useRef<number>();
  const visibleNoteRef = useRef(initialScrollState?.noteId);
  const scrollTimerRef = useRef<number>();
  const railRef = useRef<HTMLSpanElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const [chromeOpen, setChromeOpen] = useState(false);
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [totalSpreads, setTotalSpreads] = useState(1);
  const [blockOffsets, setBlockOffsets] = useState<MeasuredBlock[]>([]);
  const [resolvedAssets, setResolvedAssets] = useState<Record<string, string>>({});
  const [imageLoadTick, setImageLoadTick] = useState(0);

  // Page-turn animation state
  const [isSlidingTurn, setIsSlidingTurn] = useState(false);

  // Anchoring & gesture refs
  const anchorRef = useRef<ReadingAnchor>({ anchorBlockId: initialAnchorBlockId });
  const fallbackRatioRef = useRef(initialPageRatio);
  const lastProgressRef = useRef('');
  const progressHandlerRef = useRef(onProgressChange);
  useLayoutEffect(() => { progressHandlerRef.current = onProgressChange; }, [onProgressChange]);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const pointerDownInfoRef = useRef<{ x: number; y: number; hadSelection: boolean } | null>(null);
  const lastPointerGestureRef = useRef<{ dragged: boolean; hadSelection: boolean; time: number } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const triggerCurlAnimation = useCallback((dir: 'next' | 'prev' | null) => {
    const el = pageClipRef.current;
    if (!el) return;
    el.classList.remove('rwm-anim-curl-next', 'rwm-anim-curl-prev');
    if (dir) {
      // Force synchronous style recalc to restart CSS animation without remounting DOM
      void el.offsetWidth;
      el.classList.add(
        dir === 'next' ? 'rwm-anim-curl-next' : 'rwm-anim-curl-prev',
      );
    }
  }, []);

  const armClickSuppression = useCallback((windowMs = 400) => {
    suppressClickUntilRef.current = Date.now() + windowMs;
  }, []);

  const consumeClickSuppression = useCallback((): boolean => {
    if (Date.now() < suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0;
      return true;
    }
    return false;
  }, []);

  // Ordered chapters from manifest for chapter-boundary navigation
  const orderedChapters = useMemo(() => {
    const list = [...(book.manifest.chapters ?? [])];
    list.sort((a, b) => a.order - b.order);
    return list;
  }, [book.manifest.chapters]);

  const resolvedChapterPos = useMemo(() => {
    const idx = orderedChapters.findIndex((c) => c.id === chapter.id);
    return idx >= 0 ? idx : chapterIndex;
  }, [orderedChapters, chapter.id, chapterIndex]);

  const prevChapterSummary =
    resolvedChapterPos > 0 ? orderedChapters[resolvedChapterPos - 1] : undefined;
  const nextChapterSummary =
    resolvedChapterPos >= 0 && resolvedChapterPos < orderedChapters.length - 1
      ? orderedChapters[resolvedChapterPos + 1]
      : undefined;

  const allSlipsOpen = bulkOpen || (chapterAnnotations.length > 0 &&
    chapterAnnotations.every((ann) => openSlipIds.has(ann.id)));

  // Block text lookup map for bookmark preview generation
  const blockById = useMemo(() => {
    const map = new Map<string, RwmBlock>();
    for (const blk of chapter.blocks) {
      map.set(blk.id, blk);
    }
    return map;
  }, [chapter.blocks]);

  // Resolve embedded image URLs in the current chapter
  useEffect(() => {
    let cancelled = false;
    setResolvedAssets({});
    const imageBlocks = chapter.blocks.filter(
      (b) => b.type === 'image' && Boolean(b.src),
    );
    if (imageBlocks.length === 0) return;

    const loadAssets = async () => {
      const updates: Record<string, string> = {};
      for (const blk of imageBlocks) {
        const src = blk.src!;
        if (
          src.startsWith('data:') ||
          src.startsWith('blob:')
        ) {
          updates[src] = src;
        } else if (resolveAssetUrl) {
          const url = await resolveAssetUrl(src);
          if (url) {
            updates[src] = url;
          }
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setResolvedAssets(updates);
      }
    };

    void loadAssets();
    return () => {
      cancelled = true;
    };
  }, [chapter.blocks, resolveAssetUrl]);

  // Only a new navigation request can reset the saved text position.
  const destination = useMemo(() => ({
    chapterId: chapter.id, navigationId, initialPageRatio, initialAnchorBlockId,
    initialAnchorOffset, initialSubSpreadRatio,
  }), [chapter.id, navigationId, initialPageRatio, initialAnchorBlockId, initialAnchorOffset, initialSubSpreadRatio]);

  useLayoutEffect(() => {
    anchorRef.current = {
      anchorBlockId: destination.initialAnchorBlockId,
      anchorOffset: destination.initialAnchorOffset,
      anchorSubSpreadRatio: destination.initialSubSpreadRatio,
    };
    fallbackRatioRef.current = destination.initialPageRatio;
    scrollInsetRef.current = initialScrollState?.inset ?? 62;
    visibleNoteRef.current = initialScrollState?.noteId;
    lastProgressRef.current = '';
    setChromeOpen(false);
    triggerCurlAnimation(null);
  }, [destination, initialScrollState, triggerCurlAnimation]);

  // Measure viewport & stage dimensions via ResizeObserver + window resize
  const measureViewport = useCallback(() => {
    const rootEl = rootRef.current;
    const stageEl = stageRef.current;

    const rootRect = rootEl?.getBoundingClientRect();
    const vw =
      rootRect && rootRect.width > 0
        ? rootRect.width
        : typeof window !== 'undefined' && window.innerWidth > 0
          ? window.innerWidth
          : 780;
    const vh =
      rootRect && rootRect.height > 0
        ? rootRect.height
        : typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerHeight
          : 860;

    const eff = resolveEffectiveSpread(vw, vh, settings.spreadMode);
    let innerW = Math.max(200, Math.floor(vw - (eff === 'dual' ? 76 : 44)));
    let innerH = Math.max(220, Math.floor(vh - 88));

    if (stageEl) {
      const stageRect = stageEl.getBoundingClientRect();
      if (stageRect.width > 0 && stageRect.height > 0) {
        const cs = window.getComputedStyle(stageEl);
        const padX =
          (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        const padY =
          (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        innerW = Math.max(180, Math.floor(stageRect.width - padX));
        innerH = Math.max(200, Math.floor(stageRect.height - padY));
      }
    }

    setViewport((prev) => {
      if (
        prev.viewportWidth === vw &&
        prev.viewportHeight === vh &&
        prev.stageInnerWidth === innerW &&
        prev.stageInnerHeight === innerH
      ) {
        return prev;
      }
      return {
        viewportWidth: vw,
        viewportHeight: vh,
        stageInnerWidth: innerW,
        stageInnerHeight: innerH,
      };
    });
  }, [settings.spreadMode]);

  useLayoutEffect(() => {
    measureViewport();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        measureViewport();
      });
      if (rootRef.current) observer.observe(rootRef.current);
      if (stageRef.current) observer.observe(stageRef.current);
    }

    window.addEventListener('resize', measureViewport);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureViewport);
    };
  }, [measureViewport]);

  const effectiveSpread = useMemo(
    () =>
      resolveEffectiveSpread(
        viewport.viewportWidth,
        viewport.viewportHeight,
        settings.spreadMode,
      ),
    [viewport.viewportWidth, viewport.viewportHeight, settings.spreadMode],
  );

  const columnGap = effectiveSpread === 'dual' ? 56 : 40;
  const metrics = useMemo(
    () =>
      computeSpreadMetrics(
        viewport.stageInnerWidth,
        effectiveSpread,
        columnGap,
      ),
    [viewport.stageInnerWidth, effectiveSpread, columnGap],
  );

  // Changing spread mode changes the stage padding even when its outer size is unchanged.
  useLayoutEffect(measureViewport, [continuous, effectiveSpread, measureViewport]);

  const scrollState = useCallback(() => ({
    openNotes: [...openSlipIds], expandedNotes: [...openLayer2Ids], bulk: bulkOpen,
    inset: scrollInsetRef.current, noteId: visibleNoteRef.current,
  }), [openSlipIds, openLayer2Ids, bulkOpen]);

  const reportPosition = useCallback((pageRatio: number) => {
    const anchor = anchorRef.current;
    const progress = {
      chapterId: chapter.id, ...anchor, anchorBlockId: anchor.anchorBlockId ?? '', pageRatio,
      ...(continuous ? { scrollState: scrollState() } : {}),
    };
    const serialized = JSON.stringify(progress);
    if (lastProgressRef.current === serialized) return;
    lastProgressRef.current = serialized;
    progressHandlerRef.current(progress);
  }, [chapter.id, continuous, scrollState]);

  const capturePosition = useCallback(() => {
    const clip = pageClipRef.current;
    const track = trackRef.current;
    if (!clip || !track || !continuous) return;
    fallbackRatioRef.current = scrollRatio(clip);
    // Reflow can put earlier characters on the same line as the anchor.
    // Only select a new line start after the reader actually scrolls.
    if (restoredTopRef.current === clip.scrollTop) return;
    restoredTopRef.current = undefined;
    const point = captureScrollPoint(clip, track);
    if (point) {
      const { inset, noteId, ...anchor } = point;
      scrollInsetRef.current = inset;
      visibleNoteRef.current = noteId;
      anchorRef.current = anchor;
    }
  }, [continuous]);

  const updateScrollPosition = useCallback(() => {
    window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = undefined;
    const clip = pageClipRef.current;
    const track = trackRef.current;
    if (!clip || !track || !continuous) return;
    capturePosition();
    const ratio = scrollRatio(clip);
    setScrollPercent(Math.round(ratio * 100));
    const bounds = clip.getBoundingClientRect();
    setVisibleBookmark(bookmarks.find(bm => {
      if (bm.chapterId !== chapter.id) return false;
      const rect = anchorBox(track, bm, bm.scrollState?.noteId);
      return rect && rect.bottom > bounds.top + 32 && rect.top < bounds.bottom - 32;
    }));
    reportPosition(ratio);
  }, [continuous, bookmarks, chapter.id, capturePosition, reportPosition]);

  const handleScroll = useCallback(() => {
    const clip = pageClipRef.current;
    if (!continuous || !clip) return;
    const ratio = scrollRatio(clip);
    if (railRef.current) railRef.current.style.transform = 'scaleX(' + ratio + ')';
    if (sliderRef.current) {
      sliderRef.current.value = String(Math.round(ratio * 1000));
      sliderRef.current.style.setProperty('--read-progress', ratio * 100 + '%');
    }
    // Keep scrolling compositor-driven, without re-rendering an entire chapter
    // or writing IndexedDB on every pointer movement.
    window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(updateScrollPosition, 130);
  }, [continuous, updateScrollPosition]);

  useLayoutEffect(() => {
    if (!continuous) return;
    const flush = () => {
      if (scrollTimerRef.current !== undefined) updateScrollPosition();
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    window.addEventListener('resize', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('resize', flush);
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = undefined;
    };
  }, [continuous, updateScrollPosition]);

  const leaveReader = useCallback(() => {
    if (scrollTimerRef.current !== undefined) updateScrollPosition();
    onBackToShelf();
  }, [updateScrollPosition, onBackToShelf]);

  useLayoutEffect(() => {
    const clip = pageClipRef.current;
    const track = trackRef.current;
    if (!continuous || !clip || !track) return;
    triggerCurlAnimation(null);
    setIsSlidingTurn(false);
    restoreScrollPoint(clip, track, {
      ...anchorRef.current, inset: scrollInsetRef.current, noteId: visibleNoteRef.current,
    }, fallbackRatioRef.current);
    restoredTopRef.current = anchorRef.current.anchorBlockId ? clip.scrollTop : undefined;
    updateScrollPosition();
  }, [
    continuous, destination, metrics, viewport.stageInnerHeight, settings.fontSize, settings.lineHeight,
    resolvedAssets, imageLoadTick, updateScrollPosition, triggerCurlAnimation,
  ]);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (continuous || !track) return;
    if (pageClipRef.current) pageClipRef.current.scrollTop = 0;
    const blocks = measureBlocks(track, metrics.stridePx);
    const count = Math.max(
      estimateTotalSpreads(track.scrollWidth, metrics),
      blocks.reduce((max, b) => Math.max(max, b.endSpreadIndex + 1), 1),
    );
    setBlockOffsets(blocks);
    setTotalSpreads(count);
    const index = spreadForAnchor(blocks, anchorRef.current, track, metrics.stridePx, fallbackRatioRef.current, count);
    setIsSlidingTurn(false);
    setSpreadIndex(index);
    if (anchorRef.current.anchorBlockId && !blocks.some(b => b.id === anchorRef.current.anchorBlockId)) {
      anchorRef.current = anchorAtSpread(blocks, index, track, metrics.stridePx);
    }
    reportPosition(count > 1 ? index / (count - 1) : 0);
  }, [
    continuous, destination, chapter.blocks, chapter.recap,
    settings.fontSize, settings.lineHeight, metrics, viewport.stageInnerHeight,
    resolvedAssets, imageLoadTick, reportPosition,
  ]);

  const activeSpreadBookmark = useMemo(() => {
    if (continuous) return visibleBookmark;
    const track = trackRef.current;
    if (!track) return undefined;
    return bookmarks.find((bm) =>
      bm.chapterId === chapter.id && blockOffsets.some(b => b.id === bm.anchorBlockId) &&
      spreadForAnchor(blockOffsets, bm, track, metrics.stridePx, 0, totalSpreads) === spreadIndex,
    );
  }, [continuous, visibleBookmark, bookmarks, chapter.id, blockOffsets, spreadIndex, metrics, totalSpreads]);

  const clearTextSelection = useCallback(() => {
    setActiveSelection(null);
    try {
      window.getSelection?.()?.removeAllRanges();
    } catch {
      // Ignore selection clear failures
    }
  }, []);

  const commitSpreadTurn = useCallback(
    (nextSpread: number, direction: 'next' | 'prev' | null) => {
      const track = trackRef.current;
      if (!track) return;
      const clamped = Math.min(Math.max(0, nextSpread), totalSpreads - 1);
      visibleNoteRef.current = undefined;
      scrollInsetRef.current = 62;
      anchorRef.current = anchorAtSpread(blockOffsets, clamped, track, metrics.stridePx);
      fallbackRatioRef.current = totalSpreads > 1 ? clamped / (totalSpreads - 1) : 0;

      if (direction && settings.pageAnimation === 'curl') {
        setIsSlidingTurn(false);
        triggerCurlAnimation(direction);
      } else if (direction && settings.pageAnimation === 'slide') {
        triggerCurlAnimation(null);
        setIsSlidingTurn(true);
      } else {
        triggerCurlAnimation(null);
        setIsSlidingTurn(false);
      }

      setSpreadIndex(clamped);
      reportPosition(fallbackRatioRef.current);
      if (direction) {
        clearTextSelection();
        onPageTurnFoley?.();
      }
    },
    [blockOffsets, clearTextSelection, metrics, onPageTurnFoley, reportPosition, settings.pageAnimation, totalSpreads, triggerCurlAnimation],
  );

  const goPrevSpread = useCallback(() => {
    if (spreadIndex > 0) {
      commitSpreadTurn(spreadIndex - 1, 'prev');
    } else if (prevChapterSummary) {
      onNavigateChapter(prevChapterSummary.id, true);
    }
  }, [spreadIndex, commitSpreadTurn, prevChapterSummary, onNavigateChapter]);

  const goNextSpread = useCallback(() => {
    if (spreadIndex < totalSpreads - 1) {
      commitSpreadTurn(spreadIndex + 1, 'next');
    } else if (nextChapterSummary) {
      onNavigateChapter(nextChapterSummary.id, false);
    }
  }, [
    spreadIndex,
    totalSpreads,
    commitSpreadTurn,
    nextChapterSummary,
    onNavigateChapter,
  ]);

  // Keyboard ArrowLeft / ArrowRight & Ctrl/Cmd+F search support
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (overlayOpen || noteComposer || e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && onOpenSearch) {
        e.preventDefault();
        onOpenSearch();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (chromeOpen) setChromeOpen(false);
        else leaveReader();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (continuous) {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) {
          const clip = pageClipRef.current;
          if (!clip) return;
          e.preventDefault();
          const step = e.key.startsWith('Page') ? clip.clientHeight * 0.8 : 48;
          if (e.key === 'Home') clip.scrollTop = 0;
          else if (e.key === 'End') clip.scrollTop = clip.scrollHeight;
          else clip.scrollTop += e.key.endsWith('Up') ? -step : step;
        }
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goPrevSpread();
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goNextSpread();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    goPrevSpread,
    goNextSpread,
    chromeOpen,
    overlayOpen,
    noteComposer,
    onOpenSearch,
    leaveReader,
    continuous,
  ]);

  const pinSource = (ann: RwmAnnotation) => {
    const track = trackRef.current;
    const clip = pageClipRef.current;
    const anchor = { anchorBlockId: ann.blockId, anchorOffset: ann.startOffset };
    const box = track && anchorBox(track, anchor);
    anchorRef.current = anchor;
    visibleNoteRef.current = undefined;
    scrollInsetRef.current = box && clip
      ? Math.max(62, box.top - clip.getBoundingClientRect().top + (continuous ? 0 : 52)) : 62;
  };

  const handleToggleAnnotation = (ann: RwmAnnotation) => {
    const opening = !openSlipIds.has(ann.id);
    const next = new Set(openSlipIds);
    if (continuous) capturePosition();
    else pinSource(ann);
    if (opening) next.add(ann.id);
    else {
      next.delete(ann.id);
      if (!next.size) setBulkOpen(false);
      if (visibleNoteRef.current === ann.id || (!next.size && settings.spreadMode !== 'scroll')) pinSource(ann);
      const layers = new Set(openLayer2Ids);
      layers.delete(ann.id);
      setOpenLayer2Ids(layers);
    }
    setOpenSlipIds(next);
  };

  const handleToggleLayer2 = (ann: RwmAnnotation) => {
    capturePosition();
    const next = new Set(openLayer2Ids);
    if (next.has(ann.id)) next.delete(ann.id);
    else next.add(ann.id);
    setOpenLayer2Ids(next);
  };

  const handleToggleAllChapterSlips = () => {
    if (continuous) capturePosition();
    else scrollInsetRef.current = 62;
    setBulkOpen(!allSlipsOpen);
    setOpenSlipIds(allSlipsOpen ? new Set() : new Set(chapterAnnotations.map(a => a.id)));
    if (allSlipsOpen) {
      setOpenLayer2Ids(new Set());
      if (visibleNoteRef.current) scrollInsetRef.current = 62;
      visibleNoteRef.current = undefined;
    }
    setChromeOpen(false);
  };

  const handleDogEarClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (activeSpreadBookmark) {
        onToggleDogEar(activeSpreadBookmark);
        return;
      }
      if (!trackRef.current) return;
      if (continuous) capturePosition();
      const anchor = continuous ? { ...anchorRef.current, scrollState: scrollState() }
        : anchorAtSpread(blockOffsets, spreadIndex, trackRef.current, metrics.stridePx);
      const anchorId = anchor.anchorBlockId ?? chapter.blocks[0]?.id ?? RECAP_BLOCK_ID;
      const blk = blockById.get(anchorId);
      const rawText = anchorId === RECAP_BLOCK_ID && chapter.recap
        ? `${chapter.recap.title} · ${chapter.recap.intro}`
        : blk?.text ?? chapter.title;
      onToggleDogEar({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        ...anchor,
        anchorBlockId: anchorId,
        previewText: rawText.slice(anchor.anchorOffset ?? 0).trim().slice(0, 56) || chapter.title,
      });
    },
    [continuous, capturePosition, scrollState, activeSpreadBookmark, blockById, blockOffsets, chapter, metrics, onToggleDogEar, spreadIndex],
  );

  const emitAnnotationQuoteCard = useCallback(
    (ann: RwmAnnotation) => {
      onRequestQuoteCard({
        bookTitle: book.manifest.title,
        author: book.manifest.author,
        chapterTitle: chapter.title,
        quote: ann.exactQuote,
        commentary: ann.layer1,
        commentaryTitle: ann.layer1Title,
      });
    },
    [book.manifest.author, book.manifest.title, chapter.title, onRequestQuoteCard],
  );

  const showToast = useCallback((message: string) => {
    setCopyToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setCopyToast(null);
    }, 1600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Dismiss SelectionActionBar whenever any drawer, modal, or soundscape sheet opens
  useEffect(() => {
    if (overlayOpen) {
      clearTextSelection();
    }
  }, [overlayOpen, clearTextSelection]);

  // Track free text selection inside the reading body (debounced ~120ms)
  useEffect(() => {
    let timer: number | null = null;
    const syncSelection = () => {
      const resolved = resolveSelectionInReader(
        window.getSelection?.() ?? null,
        trackRef.current,
        chapterAnnotationMap,
      );
      setActiveSelection(resolved);
    };
    const onSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        syncSelection();
      }, 120);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [chapterAnnotationMap]);

  const handleCopySelectedText = useCallback(() => {
    if (!activeSelection) return;
    const snippet = activeSelection.text;
    clearTextSelection();
    void copyPlainText(snippet).then((ok) => {
      showToast(ok ? '已复制' : '复制失败，请重试');
    });
  }, [activeSelection, clearTextSelection, showToast]);

  const handleCopySelectedWithNote = useCallback(() => {
    if (!activeSelection?.annotation) return;
    const ann = activeSelection.annotation;
    const formatted = formatQuoteAndAnnotation(
      activeSelection.text,
      ann,
      openLayer2Ids.has(ann.id),
    );
    clearTextSelection();
    void copyPlainText(formatted).then((ok) => {
      showToast(ok ? '已复制原文与解读' : '复制失败，请重试');
    });
  }, [activeSelection, clearTextSelection, openLayer2Ids, showToast]);

  const handleQuickHighlight = useCallback(() => {
    if (
      !activeSelection?.blockId ||
      typeof activeSelection.startOffset !== 'number' ||
      typeof activeSelection.endOffset !== 'number' ||
      !onSaveUserNote
    ) {
      return;
    }
    const payload: Omit<SaveUserNoteInput, 'bookId'> = {
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      blockId: activeSelection.blockId,
      startOffset: activeSelection.startOffset,
      endOffset: activeSelection.endOffset,
      quote: activeSelection.text,
      color: 'cinnabar',
    };
    clearTextSelection();
    void Promise.resolve(onSaveUserNote(payload))
      .then((ok) => {
        if (ok !== false) showToast('已添加划线');
      })
      .catch(() => {});
  }, [activeSelection, chapter.id, chapter.title, clearTextSelection, onSaveUserNote, showToast]);

  const handleOpenNoteComposerFromSelection = useCallback(() => {
    if (
      !activeSelection?.blockId ||
      typeof activeSelection.startOffset !== 'number' ||
      typeof activeSelection.endOffset !== 'number'
    ) {
      return;
    }
    const draft = {
      blockId: activeSelection.blockId,
      startOffset: activeSelection.startOffset,
      endOffset: activeSelection.endOffset,
      quote: activeSelection.text,
      color: 'cinnabar' as HighlightColor,
      note: '',
    };
    clearTextSelection();
    setNoteComposer(draft);
  }, [activeSelection, clearTextSelection]);

  const handleOpenExistingNote = useCallback((existing: UserNote) => {
    setNoteComposer({
      id: existing.id,
      blockId: existing.blockId,
      startOffset: existing.startOffset,
      endOffset: existing.endOffset,
      quote: existing.quote,
      color: existing.color,
      note: existing.note ?? '',
      createdAt: existing.createdAt,
    });
  }, []);

  const handleCreateSelectedQuoteCard = useCallback(() => {
    if (!activeSelection) return;
    const snippet = activeSelection.text;
    const ann = activeSelection.annotation;
    clearTextSelection();
    onRequestQuoteCard({
      bookTitle: book.manifest.title,
      author: book.manifest.author,
      chapterTitle: chapter.title,
      quote: snippet,
      commentary: ann?.layer1,
      commentaryTitle: ann?.layer1Title,
    });
  }, [
    activeSelection,
    book.manifest.author,
    book.manifest.title,
    chapter.title,
    clearTextSelection,
    onRequestQuoteCard,
  ]);

  const handleCopySlipNote = useCallback(
    (ann: RwmAnnotation) => {
      const formatted = formatQuoteAndAnnotation(
        ann.exactQuote,
        ann,
        openLayer2Ids.has(ann.id),
      );
      void copyPlainText(formatted).then((ok) => {
        showToast(ok ? '已复制原文与解读' : '复制失败，请重试');
      });
    },
    [openLayer2Ids, showToast],
  );

  // Horizontal touch swipe for page turning (disabled while user has an active selection)
  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    const selectedText = window.getSelection?.()?.toString().trim();
    if (e.touches.length !== 1 || (selectedText && selectedText.length > 0)) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  }, []);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!touchStartRef.current || e.changedTouches.length === 0) return;
      const start = touchStartRef.current;
      touchStartRef.current = null;
      const selectedText = window.getSelection?.()?.toString().trim();
      if (selectedText && selectedText.length > 0) return;
      const endTouch = e.changedTouches[0];
      const dx = endTouch.clientX - start.x;
      const dy = endTouch.clientY - start.y;

      if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        armClickSuppression(400);
        if (dx < 0) {
          goNextSpread();
        } else {
          goPrevSpread();
        }
      }
    },
    [armClickSuppression, goNextSpread, goPrevSpread],
  );

  const handleSurfacePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const hasSel = Boolean(
        activeSelection || window.getSelection?.()?.toString().trim(),
      );
      pointerDownInfoRef.current = {
        x: e.clientX,
        y: e.clientY,
        hadSelection: hasSel,
      };
      lastPointerGestureRef.current = null;
    },
    [activeSelection],
  );

  const handleSurfacePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const down = pointerDownInfoRef.current;
      pointerDownInfoRef.current = null;
      if (!down) return;
      const dragged =
        Math.abs(e.clientX - down.x) > 6 || Math.abs(e.clientY - down.y) > 6;
      lastPointerGestureRef.current = {
        dragged,
        hadSelection: down.hadSelection,
        time: Date.now(),
      };
    },
    [],
  );

  const isFreshSelectionDrag = useCallback((): boolean => {
    const gesture = lastPointerGestureRef.current;
    lastPointerGestureRef.current = null;
    if (!gesture || Date.now() - gesture.time > 400) return false;
    const hasSelectionNow = Boolean(window.getSelection?.()?.toString().trim());
    return gesture.dragged || (!gesture.hadSelection && hasSelectionNow);
  }, []);

  // Left 25% / Middle 50% / Right 25% reading stage tap handler
  const handleSurfaceClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const isDrag = isFreshSelectionDrag();
      pointerDownInfoRef.current = null;
      if (isDrag || consumeClickSuppression()) {
        return;
      }

      const selection = window.getSelection?.()?.toString().trim();
      if (activeSelection || (selection && selection.length > 0)) {
        clearTextSelection();
        return;
      }

      const rect = rootRef.current?.getBoundingClientRect();
      const width =
        rect && rect.width > 0 ? rect.width : viewport.viewportWidth;
      const left = rect ? rect.left : 0;
      const relX = width > 0 ? (e.clientX - left) / width : 0.5;

      if (continuous) {
        setChromeOpen(open => !open);
      } else if (relX < 0.25) {
        goPrevSpread();
      } else if (relX > 0.75) {
        goNextSpread();
      } else {
        setChromeOpen((open) => !open);
      }
    },
    [
      activeSelection,
      clearTextSelection,
      consumeClickSuppression,
      continuous,
      goNextSpread,
      goPrevSpread,
      isFreshSelectionDrag,
      viewport.viewportWidth,
    ],
  );

  const hasTitleHeading = chapter.blocks[0]?.type === 'heading' &&
    chapter.blocks[0].text.trim() === chapter.title.trim();
  const number = chapter.title.match(/^第[零〇一二三四五六七八九十百千0-9]+[章篇卷部节]\s+(?=\S)/)?.[0];
  const title = (
    <>
      {number && <span className="rwm-chapter-number">{number}<ChapterHills /></span>}
      {chapter.title.slice(number?.length ?? 0)}
    </>
  );
  const lineHeightValue = settings.lineHeight === 'relaxed' ? 1.96 : 1.72;
  const progress = continuous ? scrollPercent / 100 : (totalSpreads > 1 ? spreadIndex / (totalSpreads - 1) : 0);

  return (
    <div
      ref={rootRef}
      className="rwm-reader-root"
      data-rwm-theme={settings.theme}
      data-spread={continuous ? 'scroll' : effectiveSpread}
      data-bulk={bulkOpen || undefined}
    >
      {/* Bookmark location stays consistent across layouts. */}
      <button
        type="button"
        className={`rwm-dogear-corner ${activeSpreadBookmark ? 'is-folded' : ''}`}
        onClick={handleDogEarClick}
        aria-label={activeSpreadBookmark ? '移除书签' : '添加书签'}
        aria-pressed={Boolean(activeSpreadBookmark)}
        title={activeSpreadBookmark ? '移除书签' : '添加书签'}
      >
        <Bookmark size={19} strokeWidth={1.6} fill={activeSpreadBookmark ? 'currentColor' : 'none'}
          data-testid={activeSpreadBookmark ? 'dogear-folded' : undefined} />
      </button>

      {/* Minimalist Top Bar (toggled by middle-zone tap) */}
      <header
        aria-hidden={!chromeOpen}
        className={`rwm-chrome-topbar ${chromeOpen ? '' : 'is-hidden'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="rwm-chrome-btn"
          onClick={leaveReader}
          aria-label="返回书架"
        >
          <ArrowLeft size={14} />
          <span>书架</span>
        </button>

        <div className="rwm-chrome-title-group">
          <div className="rwm-chrome-book-title">{book.manifest.title}</div>
          <div className="rwm-chrome-chapter-title">{chapter.title}</div>
        </div>

        <div className="rwm-chrome-actions">
          {onOpenSearch && (
            <button
              type="button"
              className="rwm-chrome-btn"
              onClick={onOpenSearch}
              aria-label="全书搜索"
            >
              <Search size={15} />
              <span>搜索</span>
            </button>
          )}

          {onOpenSoundscape && (
            <button
              type="button"
              className={`rwm-chrome-btn ${soundActive ? 'is-active' : ''}`}
              onClick={onOpenSoundscape}
              aria-label="离线音景"
            >
              <AudioLines size={16} />
              <span>音景</span>
            </button>
          )}

          {chapterAnnotations.length > 0 && (
            <button
              type="button"
              className={`rwm-chrome-btn ${allSlipsOpen ? 'is-active' : ''}`}
              onClick={handleToggleAllChapterSlips}
            >
              <Layers size={16} />
              <span>{allSlipsOpen ? '全收夹笺' : '全开夹笺'}</span>
            </button>
          )}

          {book.hasGuidebook && onOpenGuidebook && (
            <button
              type="button"
              className="rwm-chrome-btn"
              onClick={onOpenGuidebook}
              aria-label="打开全书导读手册"
            >
              <BookOpen size={16} />
              <span>导读手册</span>
            </button>
          )}

          <button
            type="button"
            className={`rwm-chrome-btn ${activeSpreadBookmark ? 'is-active' : ''}`}
            onClick={handleDogEarClick}
            aria-pressed={Boolean(activeSpreadBookmark)}
          >
            <Bookmark size={16} />
            <span>{activeSpreadBookmark ? '已标记' : '书签'}</span>
          </button>
        </div>
      </header>

      {/* Reading surface */}
      <div
        className="rwm-book-surface"
        onPointerDown={handleSurfacePointerDown}
        onPointerUp={handleSurfacePointerUp}
        onPointerCancel={() => { pointerDownInfoRef.current = null; lastPointerGestureRef.current = null; }}
        onClick={handleSurfaceClick}
        onTouchStart={continuous ? undefined : handleTouchStart}
        onTouchEnd={continuous ? undefined : handleTouchEnd}
        onTouchCancel={() => { touchStartRef.current = null; pointerDownInfoRef.current = null; lastPointerGestureRef.current = null; }}
      >
        <div className="rwm-running-header">
          <button type="button" className="rwm-running-menu" aria-label="阅读菜单"
            onClick={event => { event.stopPropagation(); setChromeOpen(true); }}>
            <List size={17} />
            <span className="rwm-running-title">{book.manifest.title}</span>
          </button>
        </div>

        <div ref={stageRef} className="rwm-stage-area">
          <div
            ref={pageClipRef}
            className="rwm-page-clip"
            onScroll={continuous ? () => { clearTextSelection(); handleScroll(); } : undefined}
            style={continuous ? undefined : {
              width: `${metrics.usableWidth}px`,
              height: `${viewport.stageInnerHeight}px`,
            }}
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget) {
                e.currentTarget.classList.remove(
                  'rwm-anim-curl-next',
                  'rwm-anim-curl-prev',
                );
              }
            }}
          >
            <div
              ref={trackRef}
              className={`rwm-columns-track ${isSlidingTurn ? 'is-sliding' : ''}`}
              style={{
                fontSize: settings.fontSize,
                lineHeight: lineHeightValue,
                ...(!continuous && {
                  width: metrics.usableWidth,
                  height: viewport.stageInnerHeight,
                  columnCount: metrics.columnCount,
                  columnGap: metrics.columnGap,
                  transform: `translate3d(${-spreadIndex * metrics.stridePx}px, 0, 0)`,
                }),
              }}
            >
              {(!number || !hasTitleHeading) && (
                <div className="rwm-chapter-header-ornament">
                  {!number && <div className="rwm-chapter-kicker">
                    <span>{String(resolvedChapterPos + 1).padStart(2, '0')}</span>
                    <i aria-hidden="true" />
                    {String(Math.max(totalChapters, 1)).padStart(2, '0')}
                    <ChapterHills />
                  </div>}
                  {!hasTitleHeading && <h1 className="rwm-chapter-main-title">{title}</h1>}
                </div>
              )}

              {chapter.blocks.map((block, blockIndex) => {
                if (block.type === 'heading') {
                  const lvl = Math.min(4, Math.max(1, block.level ?? 2));
                  const HeadingTag = blockIndex === 0 && hasTitleHeading ? 'h1' : lvl <= 2 ? 'h2' : 'h3';
                  return (
                    <div
                      key={block.id}
                      data-block-id={block.id}
                      className="rwm-book-heading-wrap"
                    >
                      <HeadingTag className={`rwm-book-heading level-${lvl}`} data-section={/^\d+$/.test(block.text) || undefined}>
                        {HeadingTag === 'h1' ? title : block.text}
                      </HeadingTag>
                      {block.roadsign && (
                        <div className="rwm-section-roadsign">
                          <Compass size={17} aria-label="章节路标" />
                          <span>{block.roadsign}</span>
                        </div>
                      )}
                    </div>
                  );
                }

                if (block.type === 'image') {
                  const imgSrc = block.src ? resolvedAssets[block.src] : undefined;
                  return (
                    <figure
                      key={block.id}
                      data-block-id={block.id}
                      className="rwm-book-figure"
                    >
                      {imgSrc && (
                        <img
                          src={imgSrc}
                          alt={block.caption || block.text || '书中插图'}
                          className="rwm-book-image"
                          onLoad={() => setImageLoadTick((t) => t + 1)}
                        />
                      )}
                      {block.caption && (
                        <figcaption className="rwm-book-figcaption">
                          {block.caption}
                        </figcaption>
                      )}
                    </figure>
                  );
                }

                const blockUserNotes = chapterUserNotesByBlock.get(block.id);
                const tokens = segmentParagraph(
                  block.text,
                  block.styles,
                  block.annotations,
                  blockUserNotes,
                );
                const annMap = new Map(block.annotations?.map(ann => [ann.id, ann]));
                const isEpigraph = block.type === 'epigraph';
                const Container = isEpigraph ? 'blockquote' : 'div';
                const pieces: React.ReactNode[] = [];
                let line: React.ReactNode[] = [];
                const emittedPinIds = new Set<string>();

                tokens.forEach((tok, idx) => {
                  const ann = tok.annotationId ? annMap.get(tok.annotationId) : undefined;
                  const uNote = tok.userNoteId ? chapterUserNoteById.get(tok.userNoteId) : undefined;
                  const open = Boolean(ann && openSlipIds.has(ann.id));
                  const classes = [
                    tok.bold && 'rwm-token-bold',
                    tok.italic && 'rwm-token-italic',
                    ann && 'rwm-annotated-span',
                    open && 'is-open',
                    uNote && `rwm-user-hl is-hl-${uNote.color}`,
                  ].filter(Boolean).join(' ');
                  line.push(
                    <span
                      key={tok.start}
                      className={classes || undefined}
                      data-text-start={tok.start}
                      data-annotation-id={ann?.id}
                      data-user-note-id={uNote?.id}
                      role={ann || uNote ? 'button' : undefined}
                      tabIndex={ann || uNote ? 0 : undefined}
                      aria-expanded={ann ? open : undefined}
                      onClick={
                        ann
                          ? (e) => {
                              e.stopPropagation();
                              const isDrag = isFreshSelectionDrag();
                              pointerDownInfoRef.current = null;
                              if (isDrag || consumeClickSuppression()) return;
                              if (activeSelection || window.getSelection?.()?.toString().trim()) {
                                clearTextSelection();
                                return;
                              }
                              handleToggleAnnotation(ann);
                            }
                          : uNote
                            ? (e) => {
                                e.stopPropagation();
                                const isDrag = isFreshSelectionDrag();
                                pointerDownInfoRef.current = null;
                                if (isDrag || consumeClickSuppression()) return;
                                if (activeSelection || window.getSelection?.()?.toString().trim()) {
                                  clearTextSelection();
                                  return;
                                }
                                handleOpenExistingNote(uNote);
                              }
                            : undefined
                      }
                      onKeyDown={
                        ann
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                handleToggleAnnotation(ann);
                              }
                            }
                          : uNote
                            ? (e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleOpenExistingNote(uNote);
                                }
                              }
                            : undefined
                      }
                    >
                      {tok.text}
                    </span>,
                  );

                  // Emit each personal highlight's ink pin exactly once at its true endOffset
                  // (including notes shadowed by newer overlapping highlights).
                  const isLastToken = idx === tokens.length - 1;
                  const endingNotes = (blockUserNotes ?? []).filter((n) => {
                    if (emittedPinIds.has(n.id)) return false;
                    return (
                      (n.endOffset > tok.start && n.endOffset <= tok.end) ||
                      isLastToken
                    );
                  });
                  for (const pinNote of endingNotes) {
                    emittedPinIds.add(pinNote.id);
                    line.push(
                      <button
                        key={`upin-${pinNote.id}`}
                        type="button"
                        className={`rwm-user-note-pin is-${pinNote.color} ${pinNote.note ? 'has-note' : ''}`}
                        data-edit-user-note-id={pinNote.id}
                        aria-label={pinNote.note ? '查看或编辑个人批注' : '编辑个人划线'}
                        title={pinNote.note || '编辑划线'}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenExistingNote(pinNote);
                        }}
                      />,
                    );
                  }

                  // Styles can split a single quote into multiple tokens. Insert
                  // the note exactly once, directly after the last token.
                  const showSlip = ann && open && tokens[idx + 1]?.annotationId !== ann.id;
                  if (showSlip || idx === tokens.length - 1) {
                    pieces.push(
                      <p key={'text-' + tok.end} className={pieces.length ? 'is-continuation' : undefined}>
                        {line}
                      </p>,
                    );
                    line = [];
                  }
                  if (showSlip) {
                    pieces.push(
                      <TuckedSlip
                        key={'note-' + ann.id}
                        annotation={ann}
                        isLayer2Open={openLayer2Ids.has(ann.id)}
                        onToggleLayer2={() => handleToggleLayer2(ann)}
                        onClose={() => handleToggleAnnotation(ann)}
                        onRequestQuoteCard={emitAnnotationQuoteCard}
                        onCopyNote={handleCopySlipNote}
                      />,
                    );
                  }
                });

                return (
                  <Container
                    key={block.id}
                    data-block-id={block.id}
                    data-attribution={isEpigraph && /^\s*——/.test(block.text) || undefined}
                    className={isEpigraph ? 'rwm-book-epigraph' : 'rwm-book-paragraph'}
                  >
                    {pieces}
                    {isEpigraph && block.citation && (
                      <footer className="rwm-book-epigraph-cite">—— {block.citation}</footer>
                    )}
                  </Container>
                );
              })}

              {chapter.recap && (
                <ChapterRecapCard
                  recap={chapter.recap}
                  onBackToShelf={leaveReader}
                  hasNextChapter={Boolean(nextChapterSummary)}
                  onNextChapter={
                    nextChapterSummary
                      ? () => onNavigateChapter(nextChapterSummary.id, false)
                      : undefined
                  }
                />
              )}
              {continuous && !chapter.recap && (
                <button type="button" className="rwm-recap-next-btn"
                  onClick={event => {
                    event.stopPropagation();
                    if (nextChapterSummary) onNavigateChapter(nextChapterSummary.id, false);
                    else leaveReader();
                  }}>
                  {nextChapterSummary ? '下一章 · ' + nextChapterSummary.title : '读完了，返回书架'}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="rwm-running-footer">
          <span className="rwm-running-title">{chapter.title}</span>
          {openSlipIds.size > 0 && <span className="rwm-note-count">
            <NotebookPen size={13} />{openSlipIds.size} 条夹笺
          </span>}
          <span>{continuous ? scrollPercent + '%' : `第 ${spreadIndex + 1} / ${totalSpreads} 页`}</span>
        </div>
        <span ref={railRef} className="rwm-reading-rail" style={{ transform: `scaleX(${progress})` }} />
      </div>

      {/* Free-selection action bar (Copy vs Copy+Note vs Highlight vs Note vs Quote Card) */}
      <SelectionActionBar
        selection={overlayOpen || noteComposer ? null : activeSelection}
        onCopyText={handleCopySelectedText}
        onCopyWithNote={activeSelection?.annotation ? handleCopySelectedWithNote : undefined}
        onHighlight={onSaveUserNote ? handleQuickHighlight : undefined}
        onAddNote={onSaveUserNote ? handleOpenNoteComposerFromSelection : undefined}
        onCreateQuoteCard={handleCreateSelectedQuoteCard}
        onDismiss={clearTextSelection}
      />

      <NoteComposerModal
        isOpen={Boolean(noteComposer)}
        quote={noteComposer?.quote ?? ''}
        initialColor={noteComposer?.color ?? 'cinnabar'}
        initialNote={noteComposer?.note ?? ''}
        isEditing={Boolean(noteComposer?.id)}
        onSave={({ color, note }) => {
          if (!noteComposer || !onSaveUserNote) return;
          const payload: Omit<SaveUserNoteInput, 'bookId'> = {
            id: noteComposer.id,
            chapterId: chapter.id,
            chapterTitle: chapter.title,
            blockId: noteComposer.blockId,
            startOffset: noteComposer.startOffset,
            endOffset: noteComposer.endOffset,
            quote: noteComposer.quote,
            color,
            note: note || undefined,
            createdAt: noteComposer.createdAt,
          };
          void Promise.resolve(onSaveUserNote(payload))
            .then((ok) => {
              if (ok !== false) {
                setNoteComposer(null);
                showToast(note ? '已保存批注' : '已更新划线');
              }
            })
            .catch(() => {});
        }}
        onDelete={
          noteComposer?.id && onDeleteUserNote
            ? () => {
                const delId = noteComposer.id!;
                void Promise.resolve(onDeleteUserNote(delId))
                  .then((ok) => {
                    if (ok !== false) {
                      setNoteComposer(null);
                      showToast('已移除划线');
                    }
                  })
                  .catch(() => {});
              }
            : undefined
        }
        onClose={() => setNoteComposer(null)}
      />

      {copyToast && (
        <div className="rwm-reader-toast" role="status" aria-live="polite">
          {copyToast}
        </div>
      )}

      {/* Minimalist Bottom Bar (TOC/Bookmarks, Progress Slider, Paper Themes, Typography & Spread Mode) */}
      <footer
        aria-hidden={!chromeOpen}
        className={`rwm-chrome-bottombar ${chromeOpen ? '' : 'is-hidden'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rwm-bottom-row">
          <button
            type="button"
            className="rwm-chrome-btn"
            onClick={onOpenToc}
            aria-label="打开目录与书签"
          >
            <List size={14} />
            <span>目录·书签</span>
          </button>

          <button
            type="button"
            className="rwm-chrome-btn"
            disabled={!prevChapterSummary}
            onClick={() =>
              prevChapterSummary &&
              onNavigateChapter(prevChapterSummary.id, false)
            }
          >
            <ChevronLeft size={14} />
            <span>上一章</span>
          </button>

          <div className="rwm-progress-slider-wrap">
            <input
              type="range"
              className="rwm-progress-slider"
              style={{ '--read-progress': (progress * 100) + '%' } as React.CSSProperties}
              ref={sliderRef}
              aria-label={continuous ? '本章滚动进度' : '本章页码进度'}
              min={0}
              max={continuous ? 1000 : Math.max(0, totalSpreads - 1)}
              value={continuous ? scrollPercent * 10 : Math.min(spreadIndex, Math.max(0, totalSpreads - 1))}
              onChange={(e) => {
                const target = Number(e.target.value);
                if (continuous) {
                  const clip = pageClipRef.current;
                  if (clip) clip.scrollTop = (target / 1000) * (clip.scrollHeight - clip.clientHeight);
                  return;
                }
                commitSpreadTurn(
                  target,
                  target >= spreadIndex ? 'next' : 'prev',
                );
              }}
            />
            <span className="rwm-progress-label">
              {continuous ? scrollPercent + '%' : `${spreadIndex + 1} / ${totalSpreads}`}
            </span>
          </div>

          <button
            type="button"
            className="rwm-chrome-btn"
            disabled={!nextChapterSummary}
            onClick={() =>
              nextChapterSummary &&
              onNavigateChapter(nextChapterSummary.id, false)
            }
          >
            <span>下一章</span>
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="rwm-bottom-row rwm-reader-settings">
          <ThemePicker theme={settings.theme} label="阅读主题" showNames
            onChange={theme => onUpdateSettings({ ...settings, theme })} />
          {/* Font Size - / + */}
          <div className="rwm-setting-group" role="group" aria-label="字号调整">
            <button
              type="button"
              className="rwm-seg-btn"
              aria-label="减小字号"
              onClick={() =>
                onUpdateSettings({
                  ...settings,
                  fontSize: Math.max(MIN_FONT_SIZE, settings.fontSize - 1),
                })
              }
            >
              <Minus size={12} />
            </button>
            <span className="rwm-progress-label" style={{ padding: '0 6px' }}>
              {settings.fontSize}px
            </span>
            <button
              type="button"
              className="rwm-seg-btn"
              aria-label="增大字号"
              onClick={() =>
                onUpdateSettings({
                  ...settings,
                  fontSize: Math.min(MAX_FONT_SIZE, settings.fontSize + 1),
                })
              }
            >
              <Plus size={12} />
            </button>
          </div>

          {/* Line Height */}
          <div className="rwm-setting-group" role="group" aria-label="行距">
            <button
              type="button"
              className={`rwm-seg-btn ${
                settings.lineHeight === 'normal' ? 'is-active' : ''
              }`}
              onClick={() =>
                onUpdateSettings({ ...settings, lineHeight: 'normal' })
              }
            >
              适中
            </button>
            <button
              type="button"
              className={`rwm-seg-btn ${
                settings.lineHeight === 'relaxed' ? 'is-active' : ''
              }`}
              onClick={() =>
                onUpdateSettings({ ...settings, lineHeight: 'relaxed' })
              }
            >
              疏朗
            </button>
          </div>

          {/* Spread Mode */}
          {openSlipIds.size === 0 && <div className="rwm-setting-group rwm-layout-group" role="group" aria-label="阅读方式">
            {(
              [
                { key: 'auto', label: '自动' },
                { key: 'single', label: '单栏' },
                { key: 'dual', label: '双栏' },
                { key: 'scroll', label: '滚动' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                className={`rwm-seg-btn ${
                  settings.spreadMode === item.key ? 'is-active' : ''
                }`}
                onClick={() =>
                  onUpdateSettings({ ...settings, spreadMode: item.key })
                }
              >
                {item.label}
              </button>
            ))}
          </div>}

          {/* Page-Turn Animation */}
          {!continuous && <div className="rwm-setting-group rwm-animation-group" role="group" aria-label="翻页动效">
            {(
              [
                { key: 'curl', label: '掀页' },
                { key: 'slide', label: '平移' },
                { key: 'none', label: '无' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                className={`rwm-seg-btn ${
                  settings.pageAnimation === item.key ? 'is-active' : ''
                }`}
                onClick={() =>
                  onUpdateSettings({ ...settings, pageAnimation: item.key })
                }
              >
                {item.label}
              </button>
            ))}
          </div>}

          {/* ASMR Book-Open Animation Toggle */}
          <div className="rwm-setting-group" role="group" aria-label="抽书动效">
            <button
              type="button"
              className={`rwm-seg-btn ${
                settings.bookOpenAnimation !== false ? 'is-active' : ''
              }`}
              onClick={() =>
                onUpdateSettings({ ...settings, bookOpenAnimation: true })
              }
            >
              抽书开
            </button>
            <button
              type="button"
              className={`rwm-seg-btn ${
                settings.bookOpenAnimation === false ? 'is-active' : ''
              }`}
              onClick={() =>
                onUpdateSettings({ ...settings, bookOpenAnimation: false })
              }
            >
              抽书关
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default ReaderView;
