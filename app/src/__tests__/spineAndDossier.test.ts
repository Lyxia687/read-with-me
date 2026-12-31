import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  computeSpineRowLayout,
  formatWordCount,
  getBookWordCount,
  getSpinePalette,
} from '../lib/spineGeometry';
import {
  clearDossierCache,
  extractExcerptFromChapter,
  loadBookDossierMetrics,
} from '../lib/bookDossierStats';
import { deleteBook, importRwmIntoDb } from '../lib/db';
import type { ParsedRwmPackage, RwmChapter, StoredBookSummary } from '../types/rwm';

function makeSummary(
  id: string,
  title: string,
  wordCounts: number[],
): StoredBookSummary {
  return {
    bookId: id,
    hasGuidebook: true,
    importedAt: 1700000000000,
    manifest: {
      schemaVersion: '1.0',
      bookId: id,
      title,
      author: '测试作者',
      chapters: wordCounts.map((wc, idx) => ({
        id: `c${idx + 1}`,
        title: `第${idx + 1}章`,
        order: idx + 1,
        wordCount: wc,
        hasRecap: idx === 0,
      })),
    },
  };
}

describe('spineGeometry & bookDossierStats', () => {
  beforeEach(() => {
    clearDossierCache();
  });

  it('never leans a single-book row and keeps zero horizontal overhang', () => {
    const solo = [makeSummary('solo-1', '道德经', [5200])];
    const row0 = computeSpineRowLayout(solo, 0);
    const row1 = computeSpineRowLayout(solo, 1);

    for (const row of [row0, row1]) {
      expect(row).toHaveLength(1);
      expect(row[0].leanDeg).toBe(0);
      expect(row[0].transformOrigin).toBe('center bottom');
      expect(row[0].marginLeftPx).toBe(0);
      expect(row[0].marginRightPx).toBe(0);
    }
  });

  it('guarantees zero-clipping pivot and exact sin(theta) clearance on leaning end books', () => {
    const books = [
      makeSummary('b1', '查拉图斯特拉', [90000]),
      makeSummary('b2', '传习录', [45000]),
      makeSummary('b3', '存在与时间', [120000]),
      makeSummary('b4', '坛经', [15000]),
    ];

    // Row 1 leans first book right toward neighbor; Row 2 leans last book left toward neighbor
    const row1 = computeSpineRowLayout(books, 1);
    const row2 = computeSpineRowLayout(books, 2);

    const checkRow = (row: ReturnType<typeof computeSpineRowLayout>) => {
      for (const item of row) {
        expect(item.widthPx).toBeGreaterThanOrEqual(38);
        expect(item.widthPx).toBeLessThanOrEqual(58);
        expect(item.heightPx).toBeGreaterThanOrEqual(150);
        expect(item.heightPx).toBeLessThanOrEqual(168);

        if (item.leanDeg > 0) {
          expect(item.transformOrigin).toBe('right bottom');
          const minClearance = Math.ceil(
            item.heightPx * Math.sin((Math.abs(item.leanDeg) * Math.PI) / 180),
          );
          expect(item.marginRightPx).toBeGreaterThanOrEqual(minClearance);
          expect(item.marginLeftPx).toBe(0);
        } else if (item.leanDeg < 0) {
          expect(item.transformOrigin).toBe('left bottom');
          const minClearance = Math.ceil(
            item.heightPx * Math.sin((Math.abs(item.leanDeg) * Math.PI) / 180),
          );
          expect(item.marginLeftPx).toBeGreaterThanOrEqual(minClearance);
          expect(item.marginRightPx).toBe(0);
        } else {
          expect(item.transformOrigin).toBe('center bottom');
          expect(item.marginLeftPx).toBe(0);
          expect(item.marginRightPx).toBe(0);
        }
      }
    };

    checkRow(row1);
    checkRow(row2);
    expect(row1.some((i) => i.leanDeg > 0)).toBe(true);
    expect(row2.some((i) => i.leanDeg < 0)).toBe(true);
  });

  it('scales spine widths monotonically with word count and hashes deterministic cloth palettes', () => {
    const slim = makeSummary('slim', '小册子', [3000]);
    const thick = makeSummary('thick', '巨著', [240000]);
    expect(getBookWordCount(thick)).toBe(240000);
    const [slimItem, thickItem] = computeSpineRowLayout([slim, thick], 0);
    expect(thickItem.widthPx).toBeGreaterThan(slimItem.widthPx);

    expect(getSpinePalette('tao-te-ching').id).toBe(getSpinePalette('tao-te-ching').id);
    expect(formatWordCount(5280)).toBe('5,280字');
    expect(formatWordCount(99200)).toBe('9.9万字');
  });

  it('extracts last-read excerpt cleanly and falls back gracefully on unread/missing anchorBlockId', async () => {
    const ch1: RwmChapter = {
      id: 'ch1',
      title: '第一章',
      blocks: [
        { type: 'heading', id: 'h1', text: '第一章', level: 1 },
        {
          type: 'paragraph',
          id: 'p1',
          text: '我们认识者对自己来说是陌生的。我们从未寻找过自己——又怎会有一天突然发现自己呢？',
          annotations: [
            {
              id: 'a1',
              blockId: 'p1',
              startOffset: 0,
              endOffset: 15,
              exactQuote: '我们认识者对自己来说是陌生的。',
              layer1Title: '开篇发问',
              layer1: '自省的起点。',
            },
          ],
        },
        {
          type: 'paragraph',
          id: 'p2',
          text: '豢养一种允许承诺的动物，这不正是大自然在人的问题上的两难处境吗？',
          annotations: [
            {
              id: 'a2',
              blockId: 'p2',
              startOffset: 0,
              endOffset: 12,
              exactQuote: '豢养一种允许承诺的动物',
              layer1Title: '承诺与记忆',
              layer1: '责任从记忆开始。',
            },
          ],
        },
      ],
    };

    expect(extractExcerptFromChapter(ch1, 'missing-block-id')).toContain('我们认识者对自己来说是陌生的');
    expect(extractExcerptFromChapter(ch1, 'p2', 0)).toContain('豢养一种允许承诺的动物');

    const pkg: ParsedRwmPackage = {
      manifest: {
        schemaVersion: '1.0',
        bookId: 'dossier-test-book',
        title: '测试书',
        author: '作者',
        chapters: [
          { id: 'ch1', title: '第一章', order: 1, wordCount: 12000, hasRecap: true },
        ],
      },
      chapters: { ch1 },
      assets: {},
    };

    await deleteBook('dossier-test-book');
    const summary = await importRwmIntoDb(pkg);

    // Unread book (no progress)
    const unreadMetrics = await loadBookDossierMetrics(summary, undefined);
    expect(unreadMetrics.totalWords).toBe(12000);
    expect(unreadMetrics.totalChapters).toBe(1);
    expect(unreadMetrics.totalAnnotations).toBe(2);
    expect(unreadMetrics.totalRecaps).toBe(1);
    expect(unreadMetrics.lastExcerpt).toContain('我们认识者对自己来说是陌生的');

    // Progress pointing to p2
    const activeMetrics = await loadBookDossierMetrics(summary, {
      bookId: summary.bookId,
      chapterId: 'ch1',
      anchorBlockId: 'p2',
      pageRatio: 0.5,
      updatedAt: Date.now(),
    });
    expect(activeMetrics.lastExcerpt).toContain('豢养一种允许承诺的动物');
    await deleteBook('dossier-test-book');
  });
});
