import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookshelfView } from '../components/BookshelfView';
import { BookOpenTransition, type BookOpenTransitionRequest } from '../components/BookOpenTransition';
import { App } from '../App';
import { soundscapeEngine } from '../lib/soundscape';
import type { ReadingProgress, StoredBookSummary } from '../types/rwm';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function mount(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    rerender: (next: React.ReactElement) => {
      act(() => root.render(next));
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function makeBook(id: string, title: string, author = '作者'): StoredBookSummary {
  return {
    bookId: id,
    hasGuidebook: true,
    importedAt: 1700000000000,
    manifest: {
      schemaVersion: '1.0',
      bookId: id,
      title,
      author,
      chapters: [
        { id: 'c1', title: '第一章 开篇', order: 1, wordCount: 4200, hasRecap: true },
        { id: 'c2', title: '第二章 展开', order: 2, wordCount: 5800, hasRecap: false },
      ],
    },
  };
}

describe('BookshelfView v1.3, BookOpenTransition & App Escape stacking', () => {
  beforeEach(() => {
    localStorage.removeItem('rwm-shelf-view');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
  });

  afterEach(() => {
    vi.useRealTimers();
    soundscapeEngine.clearAll();
  });

  it('defaults to mid detent, switches cleanly between shelf/mid/detail, and renders single-book import slot', () => {
    const solo = makeBook('tao', '道德经', '老子');
    const progressMap: Record<string, ReadingProgress> = {
      tao: {
        bookId: 'tao',
        chapterId: 'c1',
        anchorBlockId: null,
        pageRatio: 0.4,
        updatedAt: 1700000001000,
      },
    };
    const mounted = mount(
      React.createElement(BookshelfView, {
        books: [solo],
        progressMap,
        bookmarkCountMap: { tao: 2 },
        theme: 'parchment',
        onOpenBook: vi.fn(),
        onImportFile: vi.fn(),
        onDeleteBook: vi.fn(),
        onRestorePreloaded: vi.fn(),
        onChangeTheme: vi.fn(),
      }),
    );

    try {
      const root = mounted.container.querySelector<HTMLElement>('.rwm-study-shell')!;
      expect(root.dataset.detent).toBe('mid');

      // Single-book shelf displays graceful dashed import placeholder slot
      expect(mounted.container.querySelector('.rwm-spine-import-slot')).not.toBeNull();

      // Switch to full shelf detent -> Liquid Glass mini capsule becomes visible
      const shelfBtn = mounted.container.querySelector<HTMLButtonElement>('[data-detent-target="shelf"]')!;
      act(() => shelfBtn.click());
      expect(root.dataset.detent).toBe('shelf');
      const capsule = mounted.container.querySelector<HTMLElement>('.rwm-glass-mini-capsule')!;
      expect(capsule.classList.contains('is-visible')).toBe(true);
      expect(capsule.textContent).toContain('道德经');

      // Switch to detail detent -> BookDossier visible & bottom peek label visible
      const detailBtn = mounted.container.querySelector<HTMLButtonElement>('[data-detent-target="detail"]')!;
      act(() => detailBtn.click());
      expect(root.dataset.detent).toBe('detail');
      expect(mounted.container.querySelector('.rwm-dossier-card')).not.toBeNull();
      expect(mounted.container.querySelector('.rwm-sheet-peek-label')?.textContent).toContain('我的藏书柜');
    } finally {
      mounted.unmount();
    }
  });

  it('distinguishes 450ms spine long-press dossier inspection from >8px vertical drag', () => {
    vi.useFakeTimers();
    const bookA = makeBook('book-a', '道德经', '老子');
    const bookB = makeBook('book-b', '理想国', '柏拉图');
    const onOpenBook = vi.fn();

    const mounted = mount(
      React.createElement(BookshelfView, {
        books: [bookA, bookB],
        progressMap: {
          'book-a': {
            bookId: 'book-a',
            chapterId: 'c1',
            anchorBlockId: null,
            pageRatio: 0.5,
            updatedAt: 2000,
          },
          'book-b': {
            bookId: 'book-b',
            chapterId: 'c1',
            anchorBlockId: null,
            pageRatio: 0.1,
            updatedAt: 1000,
          },
        },
        bookmarkCountMap: {},
        theme: 'parchment',
        onOpenBook,
        onImportFile: vi.fn(),
        onDeleteBook: vi.fn(),
        onRestorePreloaded: vi.fn(),
        onChangeTheme: vi.fn(),
      }),
    );

    try {
      const root = mounted.container.querySelector<HTMLElement>('.rwm-study-shell')!;
      const spineB = mounted.container.querySelector<HTMLElement>('[data-spine-book-id="book-b"]')!;

      // Moving > 8px during press must cancel long-press
      act(() => {
        spineB.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 300 }));
        spineB.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 100, clientY: 320 }));
        vi.advanceTimersByTime(500);
        spineB.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 320 }));
      });
      expect(root.dataset.detent).toBe('mid');

      // Steady 460ms hold inspects non-hero bookB inside BookDossier without opening ReaderView
      act(() => {
        spineB.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 300 }));
        vi.advanceTimersByTime(470);
        spineB.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 300 }));
      });
      expect(onOpenBook).not.toHaveBeenCalled();
      expect(root.dataset.detent).toBe('detail');
      expect(mounted.container.querySelector('.rwm-dossier-title')?.textContent).toBe('理想国');
    } finally {
      mounted.unmount();
    }
  });

  it('switches between spine shelf and compact list view with persistence and direct remove buttons', () => {
    const bookA = makeBook('book-a', '道德经', '老子');
    const bookB = makeBook('book-b', '沉思录', '马可·奥勒留');
    const mounted = mount(
      React.createElement(BookshelfView, {
        books: [bookA, bookB],
        progressMap: {},
        bookmarkCountMap: {},
        theme: 'parchment',
        onOpenBook: vi.fn(),
        onImportFile: vi.fn(),
        onDeleteBook: vi.fn(),
        onRestorePreloaded: vi.fn(),
        onChangeTheme: vi.fn(),
      }),
    );

    try {
      expect(mounted.container.querySelector('.rwm-spine-shelf')).not.toBeNull();
      const toggle = mounted.container.querySelector<HTMLButtonElement>('.rwm-layout-button')!;
      act(() => toggle.click());
      expect(localStorage.getItem('rwm-shelf-view')).toBe('list');
      expect(mounted.container.querySelector('.rwm-book-list')).not.toBeNull();
      expect(mounted.container.querySelectorAll('.rwm-book-remove-btn')).toHaveLength(2);
    } finally {
      mounted.unmount();
    }
  });

  it('runs 4-stage straighten->pull->rotate->open ASMR transition, triggers foley, supports fast-forward & reducedMotion', () => {
    vi.useFakeTimers();
    const book = makeBook('b1', '查拉图斯特拉如是说', '尼采');
    const req: BookOpenTransitionRequest = {
      mode: 'open-spine',
      book,
      leanDeg: 6,
      coverGradient: 'linear-gradient(135deg,#4E372A,#2B1C14)',
      isLightCover: false,
      progressPercent: 42,
    };
    const onFoley = vi.fn();
    const onComplete = vi.fn();

    const mounted = mount(
      React.createElement(BookOpenTransition, {
        request: req,
        onTriggerFoley: onFoley,
        onComplete,
      }),
    );

    try {
      const overlay = mounted.container.querySelector<HTMLElement>('.rwm-asmr-overlay')!;
      expect(overlay.dataset.stage).toBe('straighten');

      act(() => vi.advanceTimersByTime(230));
      expect(overlay.dataset.stage).toBe('pull');
      expect(onFoley).toHaveBeenCalledTimes(1);

      act(() => vi.advanceTimersByTime(370));
      expect(overlay.dataset.stage).toBe('rotate');

      act(() => vi.advanceTimersByTime(430));
      expect(overlay.dataset.stage).toBe('open');

      act(() => vi.advanceTimersByTime(500));
      expect(onComplete).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }

    // Fast-forward on click
    const onFastComplete = vi.fn();
    const m2 = mount(
      React.createElement(BookOpenTransition, {
        request: req,
        onComplete: onFastComplete,
      }),
    );
    try {
      const overlay = m2.container.querySelector<HTMLElement>('.rwm-asmr-overlay')!;
      act(() => overlay.click());
      expect(onFastComplete).toHaveBeenCalledTimes(1);
    } finally {
      m2.unmount();
    }

    // Reduced motion completes immediately without timed animation
    const onReducedComplete = vi.fn();
    const m3 = mount(
      React.createElement(BookOpenTransition, {
        request: req,
        reducedMotion: true,
        onComplete: onReducedComplete,
      }),
    );
    try {
      act(() => vi.advanceTimersByTime(20));
      expect(onReducedComplete).toHaveBeenCalledTimes(1);
    } finally {
      m3.unmount();
    }
  });

  it('closes topmost SoundscapeSheet on Escape inside App without leaking downward', async () => {
    localStorage.setItem('rwm_preload_initialized', '1');
    const mounted = mount(React.createElement(App));
    try {
      await act(async () => {
        await Promise.resolve();
      });
      const soundBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="离线音景"]');
      expect(soundBtn).not.toBeNull();
      act(() => soundBtn!.click());
      expect(mounted.container.querySelector('[aria-label="离线音景混音器"]')).not.toBeNull();

      const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      act(() => window.dispatchEvent(esc));
      expect(esc.defaultPrevented).toBe(true);
      expect(mounted.container.querySelector('[aria-label="离线音景混音器"]')).toBeNull();
    } finally {
      mounted.unmount();
      localStorage.removeItem('rwm_preload_initialized');
    }
  });

  it('resets double padding on .rwm-study-shell and caps Mate X5 800px wide shelf to 4 spines per tier with flex:none (Important #5 & #6)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(
      path.resolve(__dirname, '../styles/app-shell.css'),
      'utf-8',
    );
    const studyShellRule = css.slice(
      css.indexOf('.rwm-study-shell {'),
      css.indexOf('}', css.indexOf('.rwm-study-shell {')) + 1,
    );
    expect(studyShellRule).toContain('padding: 0;');

    const spineRule = css.slice(
      css.indexOf('.rwm-book-spine {'),
      css.indexOf('}', css.indexOf('.rwm-book-spine {')) + 1,
    );
    expect(spineRule).toContain('flex: none;');

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    const fiveBooks = [1, 2, 3, 4, 5].map((n) => makeBook(`w-${n}`, `第${n}本书`));
    const mounted = mount(
      React.createElement(BookshelfView, {
        books: fiveBooks,
        progressMap: {},
        bookmarkCountMap: {},
        theme: 'parchment',
        onOpenBook: vi.fn(),
        onImportFile: vi.fn(),
        onDeleteBook: vi.fn(),
        onRestorePreloaded: vi.fn(),
        onChangeTheme: vi.fn(),
      }),
    );
    try {
      const tiers = mounted.container.querySelectorAll('.rwm-spine-tier');
      expect(tiers).toHaveLength(2);
      expect(tiers[0].querySelectorAll('.rwm-book-spine')).toHaveLength(4);
      expect(tiers[1].querySelectorAll('.rwm-book-spine')).toHaveLength(1);
    } finally {
      mounted.unmount();
    }
  });

  it('clears spine click suppression after pointercancel and ignores pointercancel/hero-tap detent snaps (Important #7 & #8)', () => {
    vi.useFakeTimers();
    const bookA = makeBook('book-a', '道德经', '老子');
    const bookB = makeBook('book-b', '理想国', '柏拉图');
    const onOpenBook = vi.fn();

    const mounted = mount(
      React.createElement(BookshelfView, {
        books: [bookA, bookB],
        progressMap: {},
        bookmarkCountMap: {},
        theme: 'parchment',
        onOpenBook,
        onImportFile: vi.fn(),
        onDeleteBook: vi.fn(),
        onRestorePreloaded: vi.fn(),
        onChangeTheme: vi.fn(),
      }),
    );

    try {
      const root = mounted.container.querySelector<HTMLElement>('.rwm-study-shell')!;
      const handle = mounted.container.querySelector<HTMLElement>('.rwm-sheet-handle-zone')!;
      const hero = mounted.container.querySelector<HTMLElement>('.rwm-hero-editorial')!;

      // pointercancel on handle must NOT advance detent from mid -> shelf
      act(() => {
        handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 180, clientY: 380 }));
        handle.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true, clientX: 180, clientY: 380 }));
      });
      expect(root.dataset.detent).toBe('mid');

      // Plain tap on empty hero backdrop must NOT advance detent from mid -> shelf
      act(() => {
        hero.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 180, clientY: 160 }));
        hero.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 180, clientY: 160 }));
      });
      expect(root.dataset.detent).toBe('mid');

      // Long-press on spine followed by pointercancel (no click): suppression must expire so next tap opens book
      const spineB = mounted.container.querySelector<HTMLButtonElement>('[data-spine-book-id="book-b"]')!;
      act(() => {
        spineB.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 440 }));
        vi.advanceTimersByTime(470);
        spineB.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true, clientX: 100, clientY: 440 }));
      });
      expect(onOpenBook).not.toHaveBeenCalled();

      // Advance past suppression expiry, then click spine normally -> must open book!
      act(() => {
        vi.advanceTimersByTime(900);
        spineB.click();
      });
      expect(onOpenBook).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });

  it('cancels BookOpenTransition overlay if chapter loading fails in App (Important #9)', async () => {
    const { importRwmIntoDb, deleteBook } = await import('../lib/db');
    localStorage.setItem('rwm_preload_initialized', '1');
    await deleteBook('corrupt-book');
    // Import a book whose manifest claims c1 exists, but chapters map omits c1
    await importRwmIntoDb({
      manifest: {
        schemaVersion: '1.0',
        bookId: 'corrupt-book',
        title: '缺章测试书',
        author: '测试',
        chapters: [{ id: 'missing-c1', title: '第一章', order: 1, wordCount: 500, hasRecap: false }],
      },
      chapters: {},
      assets: {},
    });

    const mounted = mount(React.createElement(App));
    try {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      const spine = mounted.container.querySelector<HTMLButtonElement>('[data-spine-book-id="corrupt-book"]');
      expect(spine).not.toBeNull();

      await act(async () => {
        spine!.click();
        await new Promise((r) => setTimeout(r, 40));
      });

      // Transition overlay must have been canceled cleanly when chapter was missing
      expect(mounted.container.querySelector('.rwm-asmr-overlay')).toBeNull();
      expect(mounted.container.textContent).toContain('无法读取《缺章测试书》的章节内容');
    } finally {
      mounted.unmount();
      await deleteBook('corrupt-book');
      localStorage.removeItem('rwm_preload_initialized');
    }
  });

  it('uses theme-aware ASMR crease token, webkit backdrop filter, and loading placeholder in BookDossier (v1.4 polish)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(__dirname, '../styles/app-shell.css'), 'utf-8');
    const insideRule = css.slice(
      css.indexOf('.rwm-asmr-inside-page {'),
      css.indexOf('}', css.indexOf('.rwm-asmr-inside-page {')) + 1,
    );
    expect(insideRule).not.toContain('#eae3d5');
    expect(insideRule).toContain('var(--desk-bg-accent)');

    const badgeRule = css.slice(
      css.indexOf('.rwm-hero-progress-badge {'),
      css.indexOf('}', css.indexOf('.rwm-hero-progress-badge {')) + 1,
    );
    expect(badgeRule).toContain('-webkit-backdrop-filter');

    const { BookDossier } = await import('../components/BookDossier');
    const mounted = mount(
      React.createElement(BookDossier, {
        book: makeBook('loading-b', '测试书'),
        bookmarkCount: 0,
        metrics: null,
        progressPercent: 0,
        hasStarted: false,
        onOpenBook: vi.fn(),
        onRequestDelete: vi.fn(),
      }),
    );
    try {
      const cells = mounted.container.querySelectorAll('.rwm-metric-cell strong');
      expect(cells[1].textContent).toBe('—');
    } finally {
      mounted.unmount();
    }
  });
});
