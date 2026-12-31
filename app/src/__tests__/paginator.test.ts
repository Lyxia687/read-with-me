import { describe, expect, it } from 'vitest';
import {
  computeAnchoredSpreadIndex,
  computeSpreadMetrics,
  estimateTotalSpreads,
  resolveEffectiveSpread,
} from '../lib/paginator';

describe('resolveEffectiveSpread', () => {
  it('resolves Huawei Mate X5 unfolded inner screen dimensions to dual in auto mode', () => {
    // Mate X5 7.85" ~8:7.1 inner screen portrait & landscape orientations
    expect(resolveEffectiveSpread(780, 860, 'auto')).toBe('dual');
    expect(resolveEffectiveSpread(820, 740, 'auto')).toBe('dual');
  });

  it('resolves Huawei Mate X5 folded outer screen dimensions to single in auto mode', () => {
    // Mate X5 6.4" ~20.9:9 tall outer screen
    expect(resolveEffectiveSpread(384, 892, 'auto')).toBe('single');
    expect(resolveEffectiveSpread(412, 915, 'auto')).toBe('single');
  });

  it('enforces both width >= 600 and aspect ratio >= 0.72 thresholds in auto mode', () => {
    // Wide enough (>= 600), aspect ratio 600 / 833 = 0.7202 >= 0.72 -> dual
    expect(resolveEffectiveSpread(600, 833, 'auto')).toBe('dual');
    // Wide enough (>= 600), but too tall (620 / 920 = 0.6739 < 0.72) -> single
    expect(resolveEffectiveSpread(620, 920, 'auto')).toBe('single');
    // Square/landscape ratio >= 0.72, but width < 600 -> single
    expect(resolveEffectiveSpread(580, 500, 'auto')).toBe('single');
    // Zero height guard
    expect(resolveEffectiveSpread(700, 0, 'auto')).toBe('dual');
  });

  it('respects manual dual and single mode overrides regardless of viewport dimensions', () => {
    expect(resolveEffectiveSpread(384, 892, 'dual')).toBe('dual');
    expect(resolveEffectiveSpread(412, 915, 'dual')).toBe('dual');
    expect(resolveEffectiveSpread(780, 860, 'single')).toBe('single');
    expect(resolveEffectiveSpread(820, 740, 'single')).toBe('single');
  });
});

describe('computeAnchoredSpreadIndex', () => {
  it('lands on the exact spread containing anchorBlockId when unfolding from 42 single spreads to 21 dual spreads', () => {
    const dualOffsets = Array.from({ length: 42 }, (_, idx) => ({
      id: `p-${idx + 1}`,
      spreadIndex: Math.floor(idx / 2),
    }));

    // Block p-29 was on spread 28 in 42-page single mode; now on spread 14 in 21-spread dual mode
    expect(computeAnchoredSpreadIndex(dualOffsets, 'p-29', 28 / 41, 21)).toBe(14);
    expect(computeAnchoredSpreadIndex(dualOffsets, 'p-1', 0, 21)).toBe(0);
    expect(computeAnchoredSpreadIndex(dualOffsets, 'p-42', 1, 21)).toBe(20);
  });

  it('lands on the exact spread containing anchorBlockId when expanding 3 tucked slips grows totalSpreads from 21 to 24', () => {
    // Before slip expansion: p-20 was on spread 10 of 21.
    // After opening 3 inline slips earlier/around p-20, p-20 shifted to spread 12 of 24.
    const expandedOffsets = [
      { id: 'p-1', spreadIndex: 0 },
      { id: 'p-10', spreadIndex: 5 },
      { id: 'p-19', spreadIndex: 11 },
      { id: 'p-20', spreadIndex: 12 },
      { id: 'p-35', spreadIndex: 23 },
    ];

    expect(computeAnchoredSpreadIndex(expandedOffsets, 'p-20', 10 / 20, 24)).toBe(12);
  });

  it('falls back to fallbackRatio when anchorBlockId is null or not found, and clamps within [0, totalSpreads - 1]', () => {
    const offsets = [
      { id: 'p-1', spreadIndex: -3 },
      { id: 'p-2', spreadIndex: 99 },
    ];

    // Clamps out-of-range spreadIndex values safely
    expect(computeAnchoredSpreadIndex(offsets, 'p-1', 0.5, 24)).toBe(0);
    expect(computeAnchoredSpreadIndex(offsets, 'p-2', 0.5, 24)).toBe(23);

    // Fallback ratio when anchorBlockId is null or unknown
    expect(computeAnchoredSpreadIndex(offsets, null, 0.5, 21)).toBe(10);
    expect(computeAnchoredSpreadIndex(offsets, 'missing-block', 1.4, 21)).toBe(20);
    expect(computeAnchoredSpreadIndex(offsets, null, -0.3, 21)).toBe(0);

    // Edge case: 0 or 1 spread
    expect(computeAnchoredSpreadIndex([], 'p-1', 0.8, 1)).toBe(0);
    expect(computeAnchoredSpreadIndex([], null, 0.8, 0)).toBe(0);
  });
});

describe('computeSpreadMetrics & estimateTotalSpreads', () => {
  it('computes exact integer column widths and stridePx without sub-pixel drift across spreads', () => {
    // Odd available width 753px in dual mode with 56px gap:
    // (753 - 56) = 697 -> floor(697 / 2) = 348 -> usableWidth = 348*2 + 56 = 752, stridePx = 808
    const dual = computeSpreadMetrics(753, 'dual', 56);
    expect(dual.columnCount).toBe(2);
    expect(dual.columnWidth).toBe(348);
    expect(dual.usableWidth).toBe(752);
    expect(dual.stridePx).toBe(808);

    const single = computeSpreadMetrics(393.7, 'single', 40);
    expect(single.columnCount).toBe(1);
    expect(single.columnWidth).toBe(393);
    expect(single.usableWidth).toBe(393);
    expect(single.stridePx).toBe(433);
  });

  it('estimates total spreads accurately for full dual spreads, half-filled trailing dual spreads, and minor browser overhang', () => {
    const metrics = computeSpreadMetrics(756, 'dual', 56); // col=350, usable=756, stride=812
    // 1 spread (1 or 2 columns)
    expect(estimateTotalSpreads(350, metrics)).toBe(1);
    expect(estimateTotalSpreads(756, metrics)).toBe(1);
    // Minor 2px overhang on 2nd column must NOT create phantom 2nd spread
    expect(estimateTotalSpreads(758, metrics)).toBe(1);
    // 3 columns (2nd spread left column filled -> scrollWidth = 812 + 350 = 1162) -> 2 spreads
    expect(estimateTotalSpreads(1162, metrics)).toBe(2);
    // 4 columns (2 full spreads -> scrollWidth = 812 + 756 = 1568, or 1570 with 2px overhang) -> 2 spreads
    expect(estimateTotalSpreads(1568, metrics)).toBe(2);
    expect(estimateTotalSpreads(1570, metrics)).toBe(2);
  });
});

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';
import { ChapterRecapCard } from '../components/ChapterRecapCard';
import { ReaderView, type ReaderViewProps } from '../components/ReaderView';
import * as scrollAnchor from '../lib/scrollAnchor';
import type { ReaderSettings, RwmChapter, StoredBookSummary } from '../types/rwm';

// Enable React 18 act environment in Vitest jsdom
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeFixture(): {
  book: StoredBookSummary;
  chapter: RwmChapter;
  settings: ReaderSettings;
} {
  const paraText = '我们这些求知者对自己是一无所知的，这是很有道理的。真正的思考从怀疑开始。';
  const chapter: RwmChapter = {
    id: 'ch-2',
    title: '第二章 认识你自己',
    blocks: [
      {
        type: 'heading',
        id: 'h-1',
        level: 2,
        text: '第一节 求知者的盲区',
        roadsign: '本节揭示人类为何最容易忽视近在眼前的自我。',
      },
      {
        type: 'paragraph',
        id: 'p-1',
        text: paraText,
        styles: [{ start: 0, end: 7, bold: true }],
        annotations: [
          {
            id: 'ann-1',
            blockId: 'p-1',
            startOffset: 0,
            endOffset: 16,
            exactQuote: paraText.slice(0, 16),
            layer1Title: '✨ 三秒人话',
            layer1: '越擅长向外探索的人，往往越看不清自己。',
            layer2Label: '展开哲学背景',
            layer2: '尼采在此呼应德尔斐神庙箴言，指出近代学者的知识异化。',
            sourceNote: '参见《道德的谱系》前言第1节。',
          },
          {
            id: 'ann-2',
            blockId: 'p-1',
            startOffset: 25,
            endOffset: paraText.length,
            exactQuote: paraText.slice(25),
            layer1Title: '💡 一句话点破',
            layer1: '把习以为常的前提重新置于问号之下。',
          },
        ],
      },
    ],
    recap: {
      title: '本章茶歇小结',
      intro: '停下来喝口热茶，回顾这两步推进：',
      steps: ['承认自我认知的天然盲区', '用怀疑撬动习以为常的成见'],
      nextHook: '下一章我们将看到价值重估的第一把锤子。',
    },
  };

  const book: StoredBookSummary = {
    bookId: 'book-nietzsche',
    hasGuidebook: false,
    importedAt: 1700000000000,
    manifest: {
      schemaVersion: '1.0',
      bookId: 'book-nietzsche',
      title: '道德的谱系',
      author: '弗里德里希·尼采',
      chapters: [
        { id: 'ch-1', title: '第一章 序言', order: 0, wordCount: 1200, hasRecap: true },
        { id: 'ch-2', title: '第二章 认识你自己', order: 1, wordCount: 1500, hasRecap: true },
        { id: 'ch-3', title: '第三章 善与恶', order: 2, wordCount: 1800, hasRecap: true },
      ],
    },
  };

  const settings: ReaderSettings = {
    theme: 'parchment',
    fontSize: 18,
    lineHeight: 'normal',
    spreadMode: 'dual',
    pageAnimation: 'curl',
  };

  return { book, chapter, settings };
}

describe('ReaderView layouts & interactions', () => {
  it('keeps the exact character when toggling all notes until the user scrolls', () => {
    const { book, chapter, settings } = makeFixture();
    const host = document.createElement('div');
    const root = createRoot(host);
    const progress = vi.fn();
    // After reflow the original character is in the middle of a line.
    const capture = vi.spyOn(scrollAnchor, 'captureScrollPoint').mockReturnValue({
      anchorBlockId: 'p-1', anchorOffset: 7, inset: 62,
    });
    try {
      act(() => root.render(React.createElement(ReaderView, {
        book, chapter, settings, chapterIndex: 1, totalChapters: 3, bookmarks: [],
        initialAnchorBlockId: 'p-1', initialAnchorOffset: 12,
        onProgressChange: progress, onUpdateSettings: vi.fn(), onNavigateChapter: vi.fn(),
        onToggleDogEar: vi.fn(), onOpenToc: vi.fn(), onRequestQuoteCard: vi.fn(), onBackToShelf: vi.fn(),
      })));
      const toggle = host.querySelector<HTMLButtonElement>('.rwm-chrome-topbar .rwm-chrome-actions button')!;
      const clip = host.querySelector<HTMLElement>('.rwm-page-clip')!;
      const latest = () => progress.mock.calls[progress.mock.calls.length - 1][0];
      act(() => toggle.click());
      expect(latest().scrollState.openNotes).toHaveLength(2);
      act(() => toggle.click());
      expect(latest().anchorOffset).toBe(12);
      expect(latest().scrollState).toBeUndefined();
      act(() => toggle.click());
      capture.mockReturnValue({ anchorBlockId: 'p-1', anchorOffset: 25, inset: 58 });
      clip.scrollTop += 120;
      act(() => toggle.click());
      expect(latest().anchorOffset).toBe(25);
    } finally {
      capture.mockRestore();
      act(() => root.unmount());
    }
  });

  it('finishes a final recap without advertising a nonexistent next chapter', () => {
    const { chapter } = makeFixture();
    const container = document.createElement('div');
    const root = createRoot(container);
    const back = vi.fn();
    try {
      act(() => root.render(React.createElement(ChapterRecapCard, {
        recap: chapter.recap!, hasNextChapter: false, onBackToShelf: back,
      })));
      expect(container.textContent).not.toContain('下章引子');
      act(() => container.querySelector('button')!.click());
      expect(back).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
    }
  });

  it('keeps the position within a long block as the page count changes', () => {
    const offsets = [{ id: 'long', spreadIndex: 3, endSpreadIndex: 9 }];
    expect(computeAnchoredSpreadIndex(offsets, 'long', 0, 12, 0.5)).toBe(6);
    expect(computeAnchoredSpreadIndex(offsets, 'long', 0, 12, 2)).toBe(9);
  });

  it('renders a slip just after its last styled token, including in epigraphs', () => {
    const { book, chapter, settings } = makeFixture();
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      for (const type of ['paragraph', 'epigraph'] as const) {
        const block = { ...chapter.blocks[1], type };
        act(() => root.render(React.createElement(ReaderView, {
          key: type, book, chapter: { ...chapter, blocks: [block] },
          chapterIndex: 1, totalChapters: 3, settings, bookmarks: [],
          onUpdateSettings: vi.fn(), onProgressChange: vi.fn(), onNavigateChapter: vi.fn(),
          onToggleDogEar: vi.fn(), onOpenToc: vi.fn(), onRequestQuoteCard: vi.fn(), onBackToShelf: vi.fn(),
        })));
        const tokens = container.querySelectorAll<HTMLElement>('[data-annotation-id="ann-1"]');
        expect(tokens).toHaveLength(2);
        act(() => tokens[0].click());
        const slip = container.querySelector('[data-slip-id="ann-1"]')!;
        const second = container.querySelector('[data-annotation-id="ann-2"]')!;
        expect(slip.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(container.querySelectorAll('[data-slip-id]')).toHaveLength(1);
      }
    } finally {
      act(() => root.unmount());
    }
  });

  it('renders annotated spans without [1]/[2] clutter, unfolds double-layer slips inline, hides guidebook when undefined, and triggers quote cards & dog-ear', () => {
    const { book, chapter, settings } = makeFixture();
    const onRequestQuoteCard = vi.fn();
    const onToggleDogEar = vi.fn();
    const onNavigateChapter = vi.fn();
    const onUpdateSettings = vi.fn();
    const onProgressChange = vi.fn();
    const onOpenToc = vi.fn();
    const onBackToShelf = vi.fn();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const baseProps: ReaderViewProps = {
      book,
      chapter,
      chapterIndex: 1,
      totalChapters: 3,
      settings,
      bookmarks: [],
      onUpdateSettings,
      onProgressChange,
      onNavigateChapter,
      onToggleDogEar,
      onOpenToc,
      onOpenGuidebook: undefined,
      onRequestQuoteCard,
      onBackToShelf,
    };

    act(() => {
      root.render(React.createElement(ReaderView, baseProps));
    });

    // 1. Zero [1], [2] academic footnote numbers anywhere in the reader DOM
    expect(container.textContent).not.toMatch(/\[\d+\]/);

    // 2. Dual mode uses whitespace between the columns, without a simulated spine.
    expect(container.querySelector('[data-testid="book-spine-shadow"]')).toBeNull();
    expect(container.textContent).toContain('本节揭示人类为何最容易忽视近在眼前的自我。');
    expect(container.textContent).toContain('本章茶歇小结');

    // 3. Guidebook button is completely absent when onOpenGuidebook is undefined
    expect(container.textContent).not.toContain('导读手册');

    // 4. Tapping an annotated span unfolds its TuckedSlip inline with Layer 1 & sourceNote
    const firstAnnSpan = container.querySelector<HTMLElement>(
      '[data-annotation-id="ann-1"]',
    );
    expect(firstAnnSpan).not.toBeNull();
    expect(container.querySelector('[data-slip-id="ann-1"]')).toBeNull();

    act(() => {
      firstAnnSpan!.click();
    });

    const slipEl = container.querySelector<HTMLElement>('[data-slip-id="ann-1"]');
    expect(slipEl).not.toBeNull();
    expect(slipEl!.textContent).toContain('越擅长向外探索的人，往往越看不清自己。');
    expect(slipEl!.textContent).toContain('原书原注：参见《道德的谱系》前言第1节。');
    expect(slipEl!.textContent).not.toContain('德尔斐神庙箴言');

    // Expand Layer 2 pill
    const layer2Btn = slipEl!.querySelector<HTMLButtonElement>(
      '.rwm-slip-layer2-toggle',
    );
    expect(layer2Btn).not.toBeNull();
    act(() => {
      layer2Btn!.click();
    });
    expect(slipEl!.textContent).toContain('德尔斐神庙箴言');

    // Request quote card from slip header button
    const quoteBtn = slipEl!.querySelector<HTMLButtonElement>(
      'button[aria-label="生成摘录卡片"]',
    );
    act(() => {
      quoteBtn!.click();
    });
    expect(onRequestQuoteCard).toHaveBeenCalledWith({
      bookTitle: '道德的谱系',
      author: '弗里德里希·尼采',
      chapterTitle: '第二章 认识你自己',
      quote: '我们这些求知者对自己是一无所知的',
      commentary: '越擅长向外探索的人，往往越看不清自己。',
      commentaryTitle: '✨ 三秒人话',
    });

    // 5. "全开夹笺" opens both slips; "全收夹笺" closes all slips
    const toggleAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('全开夹笺'),
    );
    expect(toggleAllBtn).not.toBeUndefined();
    act(() => {
      toggleAllBtn!.click();
    });
    expect(container.querySelectorAll('.rwm-tucked-slip').length).toBe(2);
    expect(toggleAllBtn!.textContent).toContain('全收夹笺');
    const track = container.querySelector<HTMLElement>('.rwm-columns-track')!;
    expect(container.querySelector('.rwm-reader-root')?.getAttribute('data-spread')).toBe('scroll');
    expect(track.style.columnCount).toBe('');
    expect(track.style.transform).toBe('');
    expect(track.style.height).toBe('');
    expect(container.querySelector('.rwm-running-footer')?.textContent).not.toContain('页');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      container.querySelector('.rwm-book-surface')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: 2 }),
      );
    });
    expect(onNavigateChapter).not.toHaveBeenCalled();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="收起夹笺"]')!.click());
    expect(container.querySelectorAll('.rwm-tucked-slip')).toHaveLength(1);
    expect(toggleAllBtn!.textContent).toContain('全收夹笺');

    act(() => {
      toggleAllBtn!.click();
    });
    expect(container.querySelectorAll('.rwm-tucked-slip').length).toBe(0);
    expect(container.querySelector('.rwm-reader-root')?.getAttribute('data-spread')).toBe('dual');

    // 6. Top-right dog-ear fold hotspot calls onToggleDogEar & reflects bookmarked state
    const dogEarCorner = container.querySelector<HTMLButtonElement>(
      '.rwm-dogear-corner',
    );
    expect(dogEarCorner).not.toBeNull();
    act(() => {
      dogEarCorner!.click();
    });
    expect(onToggleDogEar).toHaveBeenCalledTimes(1);
    expect(onToggleDogEar.mock.calls[0][0].chapterId).toBe('ch-2');

    // Spec guard: when book.hasGuidebook === false, passing onOpenGuidebook still hides the guidebook button!
    const onOpenGuidebook = vi.fn();
    act(() => {
      root.render(
        React.createElement(ReaderView, {
          ...baseProps,
          book: { ...book, hasGuidebook: false },
          onOpenGuidebook,
        }),
      );
    });
    expect(container.textContent).not.toContain('导读手册');

    // Re-render with hasGuidebook: true + matching bookmark + guidebook callback
    act(() => {
      root.render(
        React.createElement(ReaderView, {
          ...baseProps,
          book: { ...book, hasGuidebook: true },
          onOpenGuidebook,
          bookmarks: [
            {
              id: 'bm-1',
              bookId: 'book-nietzsche',
              chapterId: 'ch-2',
              chapterTitle: '第二章 认识你自己',
              anchorBlockId: 'h-1',
              previewText: '第一节 求知者的盲区',
              createdAt: 1700000001000,
            },
          ],
        }),
      );
    });
    expect(container.querySelector('[data-testid="dogear-folded"]')).not.toBeNull();
    expect(container.textContent).toContain('导读手册');

    // 7. Chapter boundary transitions (single spread in jsdom -> ArrowLeft goes to ch-1 end, ArrowRight goes to ch-3 start)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    });
    expect(onNavigateChapter).toHaveBeenCalledWith('ch-1', true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    });
    expect(onNavigateChapter).toHaveBeenCalledWith('ch-3', false);

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('preserves reading anchor on reflow/slip toggle when initialAnchorBlockId is unchanged and keeps .rwm-page-clip DOM identity across curl turns', () => {
    const { book, chapter, settings } = makeFixture();
    const stride = computeSpreadMetrics(
      (window.innerWidth || 780) - 76,
      'dual',
      56,
    ).stridePx;
    let simulatedTotalSpreads = 3;
    let p1Spread = 1;

    const scrollWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('rwm-columns-track')) {
          return simulatedTotalSpreads * stride - 56;
        }
        return 0;
      });

    const offsetLeftSpy = vi
      .spyOn(HTMLElement.prototype, 'offsetLeft', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const bid = this.dataset?.blockId;
        if (bid === 'h-1') return 0;
        if (bid === 'p-1') return p1Spread * stride;
        if (bid === '__chapter_recap__') return (simulatedTotalSpreads - 1) * stride;
        return 0;
      });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const onProgressChange = vi.fn();
    const baseProps: ReaderViewProps = {
      book,
      chapter,
      chapterIndex: 1,
      totalChapters: 3,
      // Parent supplies initial-only initialAnchorBlockId="h-1" and never updates it
      initialAnchorBlockId: 'h-1',
      initialPageRatio: 0,
      settings: { ...settings, pageAnimation: 'curl' },
      bookmarks: [],
      onUpdateSettings: vi.fn(),
      onProgressChange,
      onNavigateChapter: vi.fn(),
      onToggleDogEar: vi.fn(),
      onOpenToc: vi.fn(),
      onRequestQuoteCard: vi.fn(),
      onBackToShelf: vi.fn(),
    };

    try {
      act(() => {
        root.render(React.createElement(ReaderView, baseProps));
      });

      const footer = () =>
        container.querySelector('.rwm-running-footer')?.textContent ?? '';
      expect(footer()).toContain('第 1 / 3 页');

      const clipBefore = container.querySelector<HTMLElement>('.rwm-page-clip');
      const trackBefore = container.querySelector<HTMLElement>('.rwm-columns-track');
      expect(clipBefore).not.toBeNull();
      expect(trackBefore).not.toBeNull();

      // Turn forward in 'curl' mode to spread 1 (p-1)
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      });

      expect(footer()).toContain('第 2 / 3 页');
      expect(onProgressChange).toHaveBeenLastCalledWith({
        chapterId: 'ch-2',
        anchorBlockId: 'p-1',
        pageRatio: 0.5,
      });

      // DOM identity of .rwm-page-clip & .rwm-columns-track MUST be preserved across curl page turns
      expect(container.querySelector('.rwm-page-clip')).toBe(clipBefore);
      expect(container.querySelector('.rwm-columns-track')).toBe(trackBefore);
      expect(clipBefore!.classList.contains('rwm-anim-curl-next')).toBe(true);

      // A single expanded note also stays in the vertical flow. Closing it
      // should return to p-1 even though the initial prop still points to h-1.
      simulatedTotalSpreads = 4;
      p1Spread = 2;
      const annSpan = container.querySelector<HTMLElement>(
        '[data-annotation-id="ann-1"]',
      );
      act(() => {
        annSpan!.click();
      });
      expect(container.querySelector('.rwm-reader-root')?.getAttribute('data-spread')).toBe('scroll');
      expect(footer()).not.toContain('页');
      act(() => container.querySelector<HTMLButtonElement>('[aria-label="收起夹笺"]')!.click());

      // Must stay anchored on p-1 (spread index 2 -> 第 3 / 4 页), NOT snap back to initialAnchorBlockId 'h-1' (第 1 / 4 页)!
      expect(footer()).toContain('第 3 / 4 页');

      // Font-size reflow growing totalSpreads from 4 -> 5 with p-1 at spread 3 also stays anchored on p-1
      simulatedTotalSpreads = 5;
      p1Spread = 3;
      act(() => {
        root.render(
          React.createElement(ReaderView, {
            ...baseProps,
            settings: { ...baseProps.settings, fontSize: 21 },
          }),
        );
      });
      expect(footer()).toContain('第 4 / 5 页');
      expect(container.querySelector('.rwm-page-clip')).toBe(clipBefore);
    } finally {
      scrollWidthSpy.mockRestore();
      offsetLeftSpy.mockRestore();
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('does not swallow clicks after swipe/long-press suppression window and deduplicates long-press + contextmenu quote-card triggers', () => {
    vi.useFakeTimers();
    const { book, chapter, settings } = makeFixture();
    const onRequestQuoteCard = vi.fn();
    const onNavigateChapter = vi.fn();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          React.createElement(ReaderView, {
            book,
            chapter,
            chapterIndex: 1,
            totalChapters: 3,
            settings,
            bookmarks: [],
            onUpdateSettings: vi.fn(),
            onProgressChange: vi.fn(),
            onNavigateChapter,
            onToggleDogEar: vi.fn(),
            onOpenToc: vi.fn(),
            onRequestQuoteCard,
            onBackToShelf: vi.fn(),
          }),
        );
      });

      const surface = container.querySelector<HTMLElement>('.rwm-book-surface')!;
      const topbar = container.querySelector<HTMLElement>('.rwm-chrome-topbar')!;
      expect(topbar.classList.contains('is-hidden')).toBe(true);

      // 1. Touch swipe that does NOT emit a synthesized click
      act(() => {
        surface.dispatchEvent(
          new TouchEvent('touchstart', {
            bubbles: true,
            touches: [{ clientX: 300, clientY: 200 } as Touch],
          }),
        );
        surface.dispatchEvent(
          new TouchEvent('touchend', {
            bubbles: true,
            changedTouches: [{ clientX: 180, clientY: 205 } as Touch],
          }),
        );
      });
      expect(onNavigateChapter).toHaveBeenCalledWith('ch-3', false);

      // Advance past the 400ms suppression window; next middle tap MUST toggle chrome open (not be swallowed!)
      act(() => {
        vi.advanceTimersByTime(450);
      });
      act(() => {
        surface.dispatchEvent(
          new MouseEvent('click', { bubbles: true, clientX: 390, clientY: 300 }),
        );
      });
      expect(topbar.classList.contains('is-hidden')).toBe(false);

      // 2. Mobile touch hold on paragraph firing BOTH 520ms timer AND contextmenu must invoke onRequestQuoteCard ONLY ONCE
      const paragraph = container.querySelector<HTMLElement>(
        '[data-block-id="p-1"]',
      )!;
      act(() => {
        paragraph.dispatchEvent(
          new MouseEvent('pointerdown', {
            bubbles: true,
            clientX: 200,
            clientY: 200,
          }),
        );
        vi.advanceTimersByTime(530);
      });
      expect(onRequestQuoteCard).toHaveBeenCalledTimes(1);

      // OS fires contextmenu 30ms after long-press threshold
      act(() => {
        vi.advanceTimersByTime(30);
        paragraph.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 200,
            clientY: 200,
          }),
        );
      });
      expect(onRequestQuoteCard).toHaveBeenCalledTimes(1);

      // After suppression window expires without a synthesized click, tapping an annotation still opens its slip
      act(() => {
        vi.advanceTimersByTime(450);
      });
      const firstAnnSpan = container.querySelector<HTMLElement>(
        '[data-annotation-id="ann-1"]',
      )!;
      act(() => {
        firstAnnSpan.click();
      });
      const slipEl = container.querySelector<HTMLElement>(
        '[data-slip-id="ann-1"]',
      );
      expect(slipEl).not.toBeNull();

      // 3. TuckedSlip long-press tolerates <= 10px finger jitter and deduplicates contextmenu
      act(() => {
        vi.advanceTimersByTime(800);
        slipEl!.dispatchEvent(
          new MouseEvent('pointerdown', {
            bubbles: true,
            clientX: 150,
            clientY: 150,
          }),
        );
        // 6px jitter (< 10px slop) must NOT cancel long-press
        slipEl!.dispatchEvent(
          new MouseEvent('pointermove', {
            bubbles: true,
            clientX: 156,
            clientY: 154,
          }),
        );
        vi.advanceTimersByTime(530);
        slipEl!.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 156,
            clientY: 154,
          }),
        );
      });
      expect(onRequestQuoteCard).toHaveBeenCalledTimes(2);
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
    }
  });
});

