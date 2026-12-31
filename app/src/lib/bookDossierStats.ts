import type { ReadingProgress, RwmChapter, StoredBookSummary } from '../types/rwm';
import { getChapter, listChaptersForBook } from './db';
import { getBookWordCount } from './spineGeometry';

export interface BookDossierMetrics {
  totalWords: number;
  totalChapters: number;
  totalAnnotations: number;
  totalRecaps: number;
  lastExcerpt: string;
  lastChapterTitle: string;
}

const MAX_EXCERPT_CHARS = 84;
const dossierCache = new Map<string, BookDossierMetrics>();
const annotationCountCache = new Map<string, number>();

export function clearDossierCache(bookId?: string): void {
  if (!bookId) {
    dossierCache.clear();
    annotationCountCache.clear();
    return;
  }
  const prefix = `${bookId}:`;
  for (const key of dossierCache.keys()) {
    if (key.startsWith(prefix)) {
      dossierCache.delete(key);
    }
  }
  for (const key of annotationCountCache.keys()) {
    if (key.startsWith(prefix)) {
      annotationCountCache.delete(key);
    }
  }
}

function cleanSnippet(raw: string, startOffset = 0): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= MAX_EXCERPT_CHARS) return normalized;

  const safeStart = Math.min(
    Math.max(0, startOffset),
    Math.max(0, normalized.length - 36),
  );
  let slice = normalized.slice(safeStart, safeStart + MAX_EXCERPT_CHARS);

  // Trim cleanly to a natural Chinese/Western sentence stop if present in the second half.
  const minStop = Math.floor(MAX_EXCERPT_CHARS * 0.45);
  const stopMatch = slice.slice(minStop).search(/[。！？!?；;]/);
  if (stopMatch >= 0) {
    slice = slice.slice(0, minStop + stopMatch + 1);
  } else {
    slice = `${slice.replace(/[，、,：:\s]+$/, '')}…`;
  }

  return safeStart > 0 ? `…${slice}` : slice;
}

export function extractExcerptFromChapter(
  chapter: RwmChapter,
  anchorBlockId?: string | null,
  anchorOffset = 0,
): string {
  const blocks = chapter.blocks ?? [];
  const textBlocks = blocks.filter(
    (b) => (b.type === 'paragraph' || b.type === 'epigraph') && b.text.trim().length > 0,
  );

  if (anchorBlockId) {
    const exact = blocks.find(
      (b) => b.id === anchorBlockId && b.text.trim().length > 0,
    );
    if (exact && exact.type !== 'heading') {
      return cleanSnippet(exact.text, anchorOffset);
    }
  }

  const opening = textBlocks[0] ?? blocks.find((b) => b.text.trim().length > 0);
  if (!opening) return '';
  return cleanSnippet(opening.text, 0);
}

export async function loadBookDossierMetrics(
  book: StoredBookSummary,
  progress?: ReadingProgress,
): Promise<BookDossierMetrics> {
  const orderedChapters = [...(book.manifest.chapters ?? [])].sort(
    (a, b) => a.order - b.order,
  );
  const targetChapterSummary =
    (progress && orderedChapters.find((c) => c.id === progress.chapterId)) ||
    orderedChapters[0];

  const cacheKey = [
    book.bookId,
    book.importedAt,
    targetChapterSummary?.id ?? '',
    progress?.anchorBlockId ?? '',
    progress?.anchorOffset ?? 0,
  ].join(':');

  const cached = dossierCache.get(cacheKey);
  if (cached) return cached;

  const totalWords = getBookWordCount(book);
  const totalChapters = orderedChapters.length;
  const totalRecaps = orderedChapters.filter((c) => c.hasRecap).length;

  const countKey = `${book.bookId}:${book.importedAt}`;
  let totalAnnotations = annotationCountCache.get(countKey) ?? -1;
  let lastExcerpt = '';

  try {
    let activeChapter: RwmChapter | null = null;
    if (totalAnnotations < 0) {
      const allChapters = await listChaptersForBook(book.bookId);
      totalAnnotations = 0;
      for (const ch of allChapters) {
        for (const block of ch.blocks ?? []) {
          totalAnnotations += block.annotations?.length ?? 0;
        }
      }
      annotationCountCache.set(countKey, totalAnnotations);
      activeChapter =
        (targetChapterSummary &&
          allChapters.find((c) => c.id === targetChapterSummary.id)) ||
        null;
    }

    if (!activeChapter && targetChapterSummary) {
      activeChapter = await getChapter(book.bookId, targetChapterSummary.id);
    }

    if (activeChapter) {
      lastExcerpt = extractExcerptFromChapter(
        activeChapter,
        progress?.anchorBlockId,
        progress?.anchorOffset ?? 0,
      );
    }
  } catch {
    if (totalAnnotations < 0) totalAnnotations = 0;
    // Graceful fallback if IndexedDB read is temporarily unavailable.
  }

  if (!lastExcerpt && book.manifest.subtitle) {
    lastExcerpt = cleanSnippet(book.manifest.subtitle, 0);
  }

  const metrics: BookDossierMetrics = {
    totalWords,
    totalChapters,
    totalAnnotations,
    totalRecaps,
    lastExcerpt,
    lastChapterTitle: targetChapterSummary?.title ?? '',
  };

  dossierCache.set(cacheKey, metrics);
  return metrics;
}
