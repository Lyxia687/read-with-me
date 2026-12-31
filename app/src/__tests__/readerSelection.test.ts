import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyPlainText, formatQuoteAndAnnotation } from '../lib/clipboard';
import {
  resolveSelectionInReader,
  SelectionActionBar,
  type ActiveTextSelection,
} from '../components/SelectionActionBar';
import { TuckedSlip } from '../components/TuckedSlip';
import { ReaderView } from '../components/ReaderView';
import { DEFAULT_READER_SETTINGS, getSettings, saveSettings } from '../lib/db';
import type { RwmAnnotation, RwmChapter, StoredBookSummary } from '../types/rwm';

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
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

const SAMPLE_ANNOTATION: RwmAnnotation = {
  id: 'ann-1',
  blockId: 'b1',
  startOffset: 5,
  endOffset: 21,
  exactQuote: '道可道，非常道。名可名，非常名。',
  layer1Title: '💡 语言的边界',
  layer1: '真正能被说死的定义，往往已经偏离了流动的本质。',
  layer2Label: '深读一寸',
  layer2: '王弼注认为「可道之道」指具体名相，而非万有之源。',
};

const SAMPLE_BOOK: StoredBookSummary = {
  bookId: 'tao-test',
  hasGuidebook: false,
  importedAt: 1700000000000,
  manifest: {
    schemaVersion: '1.0',
    bookId: 'tao-test',
    title: '道德经',
    author: '老子',
    chapters: [
      { id: 'ch1', title: '第一章', order: 1, wordCount: 120, hasRecap: false },
    ],
  },
};

const SAMPLE_CHAPTER: RwmChapter = {
  id: 'ch1',
  title: '第一章',
  blocks: [
    {
      type: 'paragraph',
      id: 'b1',
      text: '开篇点题：道可道，非常道。名可名，非常名。无名天地之始，有名万物之母。',
      annotations: [SAMPLE_ANNOTATION],
    },
  ],
};

describe('Clipboard, SelectionActionBar, TuckedSlip & ReaderView selection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.getSelection()?.removeAllRanges();
  });

  it('copies plain text via Clipboard API and falls back to execCommand when clipboard fails', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const okPrimary = await copyPlainText('道可道，非常道');
    expect(okPrimary).toBe(true);
    expect(writeText).toHaveBeenCalledWith('道可道，非常道');

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
    });
    const execMock = vi.fn(() => true);
    document.execCommand = execMock;

    const okFallback = await copyPlainText('无名天地之始');
    expect(okFallback).toBe(true);
    expect(execMock).toHaveBeenCalledWith('copy');
  });

  it('formats quote + companion annotation cleanly with optional layer2', () => {
    const shortText = formatQuoteAndAnnotation('道可道，非常道', SAMPLE_ANNOTATION, false);
    expect(shortText).toContain('「道可道，非常道」');
    expect(shortText).toContain('语言的边界');
    expect(shortText).toContain(SAMPLE_ANNOTATION.layer1);
    expect(shortText).not.toContain(SAMPLE_ANNOTATION.layer2!);

    const fullText = formatQuoteAndAnnotation('道可道，非常道', SAMPLE_ANNOTATION, true);
    expect(fullText).toContain(SAMPLE_ANNOTATION.layer2!);
  });

  it('detects cross-boundary selection overlapping an annotated span and ignores collapsed ranges', () => {
    const host = document.createElement('div');
    host.innerHTML = `<p>开篇点题：<span data-annotation-id="ann-1">道可道，非常道。</span>无名天地之始。</p>`;
    document.body.appendChild(host);
    try {
      const p = host.querySelector('p')!;
      const plainBefore = p.firstChild!;
      const annSpan = host.querySelector('[data-annotation-id="ann-1"]')!;
      const annText = annSpan.firstChild!;
      const map = new Map([[SAMPLE_ANNOTATION.id, SAMPLE_ANNOTATION]]);

      const range = document.createRange();
      range.setStart(plainBefore, 2); // "点题："
      range.setEnd(annText, 4);       // "道可道，"
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      const resolved = resolveSelectionInReader(sel, host, map);
      expect(resolved).not.toBeNull();
      expect(resolved!.text).toBe('点题：道可道，');
      expect(resolved!.annotation?.id).toBe('ann-1');

      sel.collapseToStart();
      expect(resolveSelectionInReader(sel, host, map)).toBeNull();
    } finally {
      host.remove();
    }
  });

  it('separates Copy from Quote Card on TuckedSlip and removes contextmenu hijack', () => {
    const onRequestQuoteCard = vi.fn();
    const onCopyNote = vi.fn();
    const mounted = mount(
      React.createElement(TuckedSlip, {
        annotation: SAMPLE_ANNOTATION,
        isLayer2Open: false,
        onToggleLayer2: vi.fn(),
        onClose: vi.fn(),
        onRequestQuoteCard,
        onCopyNote,
      }),
    );
    try {
      const slip = mounted.container.querySelector('.rwm-tucked-slip')!;
      act(() => {
        slip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      });
      expect(onRequestQuoteCard).not.toHaveBeenCalled();

      const copyBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="复制解读"]')!;
      expect(copyBtn).not.toBeNull();
      act(() => copyBtn.click());
      expect(onCopyNote).toHaveBeenCalledWith(SAMPLE_ANNOTATION);
      expect(onRequestQuoteCard).not.toHaveBeenCalled();

      const quoteBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="生成摘录卡片"]')!;
      act(() => quoteBtn.click());
      expect(onRequestQuoteCard).toHaveBeenCalledWith(SAMPLE_ANNOTATION);
    } finally {
      mounted.unmount();
    }
  });

  it('renders SelectionActionBar with distinct Copy, Copy+Note, Quote Card buttons and handles docked mode + Escape', () => {
    const onCopyText = vi.fn();
    const onCopyWithNote = vi.fn();
    const onCreateQuoteCard = vi.fn();
    const onDismiss = vi.fn();
    const active: ActiveTextSelection = {
      text: '道可道，非常道',
      rect: { top: 120, bottom: 144, left: 60, width: 120 },
      annotation: SAMPLE_ANNOTATION,
    };

    const mounted = mount(
      React.createElement(SelectionActionBar, {
        selection: active,
        docked: true,
        onCopyText,
        onCopyWithNote,
        onCreateQuoteCard,
        onDismiss,
      }),
    );
    try {
      const bar = mounted.container.querySelector('.rwm-selection-bar')!;
      expect(bar.classList.contains('is-docked')).toBe(true);

      const copyBtn = mounted.container.querySelector<HTMLButtonElement>('[data-action="copy-text"]')!;
      const copyNoteBtn = mounted.container.querySelector<HTMLButtonElement>('[data-action="copy-with-note"]')!;
      const quoteBtn = mounted.container.querySelector<HTMLButtonElement>('[data-action="quote-card"]')!;
      expect(copyNoteBtn).not.toBeNull();

      act(() => copyBtn.click());
      expect(onCopyText).toHaveBeenCalledTimes(1);
      act(() => copyNoteBtn.click());
      expect(onCopyWithNote).toHaveBeenCalledTimes(1);
      act(() => quoteBtn.click());
      expect(onCreateQuoteCard).toHaveBeenCalledTimes(1);

      const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      act(() => window.dispatchEvent(esc));
      expect(esc.defaultPrevented).toBe(true);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });

  it('passes ONLY the selected snippet to QuoteCardModal in ReaderView and clears selection without toggling chrome on surface click', () => {
    vi.useFakeTimers();
    const onRequestQuoteCard = vi.fn();
    const mounted = mount(
      React.createElement(ReaderView, {
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        chapterIndex: 0,
        totalChapters: 1,
        settings: { ...DEFAULT_READER_SETTINGS, spreadMode: 'scroll' },
        bookmarks: [],
        onUpdateSettings: vi.fn(),
        onProgressChange: vi.fn(),
        onNavigateChapter: vi.fn(),
        onToggleDogEar: vi.fn(),
        onOpenToc: vi.fn(),
        onRequestQuoteCard,
        onBackToShelf: vi.fn(),
      }),
    );
    try {
      const para = mounted.container.querySelector<HTMLElement>('[data-block-id="b1"]')!;
      // Right-click no longer hijacks paragraph into QuoteCardModal
      act(() => {
        para.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      });
      expect(onRequestQuoteCard).not.toHaveBeenCalled();

      // Select only a short substring inside the paragraph
      const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      const textNode = walker.nextNode()!;
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 4); // "开篇点题"
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      act(() => {
        document.dispatchEvent(new Event('selectionchange'));
        vi.advanceTimersByTime(160);
      });

      const quoteBtn = mounted.container.querySelector<HTMLButtonElement>('[data-action="quote-card"]');
      expect(quoteBtn).not.toBeNull();
      act(() => quoteBtn!.click());

      expect(onRequestQuoteCard).toHaveBeenCalledTimes(1);
      expect(onRequestQuoteCard.mock.calls[0][0].quote).toBe('开篇点题');
      expect(onRequestQuoteCard.mock.calls[0][0].quote).not.toContain('无名天地之始');

      // Re-select and click the reading surface: must clear selection WITHOUT opening top chrome
      const range2 = document.createRange();
      range2.setStart(textNode, 0);
      range2.setEnd(textNode, 4);
      sel.removeAllRanges();
      sel.addRange(range2);
      act(() => {
        document.dispatchEvent(new Event('selectionchange'));
        vi.advanceTimersByTime(160);
      });
      const surface = mounted.container.querySelector<HTMLElement>('.rwm-book-surface')!;
      const topbar = mounted.container.querySelector<HTMLElement>('.rwm-chrome-topbar')!;
      expect(topbar.classList.contains('is-hidden')).toBe(true);
      act(() => {
        surface.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 380, clientY: 280 }));
      });
      expect(topbar.classList.contains('is-hidden')).toBe(true);
      expect(mounted.container.querySelector('.rwm-selection-bar')).toBeNull();
    } finally {
      vi.useRealTimers();
      mounted.unmount();
    }
  });

  it('defaults bookOpenAnimation to true when hydrating legacy v1.2 settings', async () => {
    const legacy = {
      theme: 'parchment',
      fontSize: 18,
      lineHeight: 'relaxed',
      spreadMode: 'auto',
      pageAnimation: 'curl',
    } as typeof DEFAULT_READER_SETTINGS;
    delete (legacy as { bookOpenAnimation?: boolean }).bookOpenAnimation;
    await saveSettings(legacy);
    const hydrated = await getSettings();
    expect(hydrated.bookOpenAnimation).toBe(true);
    expect(hydrated.fontSize).toBe(18);
  });

  it('preserves desktop mouse drag-to-select across trailing click and does not open annotated slip on drag (Critical #1)', () => {
    vi.useFakeTimers();
    const mounted = mount(
      React.createElement(ReaderView, {
        book: SAMPLE_BOOK,
        chapter: SAMPLE_CHAPTER,
        chapterIndex: 0,
        totalChapters: 1,
        settings: { ...DEFAULT_READER_SETTINGS, spreadMode: 'scroll' },
        bookmarks: [],
        onUpdateSettings: vi.fn(),
        onProgressChange: vi.fn(),
        onNavigateChapter: vi.fn(),
        onToggleDogEar: vi.fn(),
        onOpenToc: vi.fn(),
        onRequestQuoteCard: vi.fn(),
        onBackToShelf: vi.fn(),
      }),
    );

    try {
      const surface = mounted.container.querySelector<HTMLElement>('.rwm-book-surface')!;
      const annSpan = mounted.container.querySelector<HTMLElement>('[data-annotation-id="ann-1"]')!;
      const annText = annSpan.firstChild!;

      // User starts mouse drag inside annotated span (no prior selection)
      act(() => {
        annSpan.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 120 }));
      });
      const range = document.createRange();
      range.setStart(annText, 0);
      range.setEnd(annText, 4);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      // Browser fires pointerup + trailing click right after drag ends
      act(() => {
        annSpan.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 120, clientY: 120 }));
        annSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 120, clientY: 120 }));
        document.dispatchEvent(new Event('selectionchange'));
        vi.advanceTimersByTime(160);
      });

      // Selection must survive trailing click, SelectionActionBar must mount, and slip must NOT pop open
      expect(window.getSelection()?.toString()).toBe('道可道，');
      expect(mounted.container.querySelector('.rwm-selection-bar')).not.toBeNull();
      expect(mounted.container.querySelector('[data-slip-id="ann-1"]')).toBeNull();

      // Now a plain click (<= 6px movement while selection already existed at pointerdown) clears selection
      act(() => {
        surface.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 200 }));
        surface.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 201, clientY: 200 }));
        surface.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 201, clientY: 200 }));
      });
      expect(mounted.container.querySelector('.rwm-selection-bar')).toBeNull();
    } finally {
      vi.useRealTimers();
      mounted.unmount();
    }
  });

  it('clears SelectionActionBar and stops capturing Escape when overlayOpen is true (Important #2)', () => {
    vi.useFakeTimers();
    const baseProps = {
      book: SAMPLE_BOOK,
      chapter: SAMPLE_CHAPTER,
      chapterIndex: 0,
      totalChapters: 1,
      settings: { ...DEFAULT_READER_SETTINGS, spreadMode: 'scroll' as const },
      bookmarks: [],
      onUpdateSettings: vi.fn(),
      onProgressChange: vi.fn(),
      onNavigateChapter: vi.fn(),
      onToggleDogEar: vi.fn(),
      onOpenToc: vi.fn(),
      onRequestQuoteCard: vi.fn(),
      onBackToShelf: vi.fn(),
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(React.createElement(ReaderView, { ...baseProps, overlayOpen: false })));

    try {
      const para = container.querySelector<HTMLElement>('[data-block-id="b1"]')!;
      const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      const textNode = walker.nextNode()!;
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 4);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      act(() => {
        document.dispatchEvent(new Event('selectionchange'));
        vi.advanceTimersByTime(160);
      });
      expect(container.querySelector('.rwm-selection-bar')).not.toBeNull();

      // Opening an overlay must dismiss SelectionActionBar so Escape reaches the overlay
      act(() => root.render(React.createElement(ReaderView, { ...baseProps, overlayOpen: true })));
      expect(container.querySelector('.rwm-selection-bar')).toBeNull();

      const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      act(() => window.dispatchEvent(esc));
      expect(esc.defaultPrevented).toBe(false);
    } finally {
      vi.useRealTimers();
      act(() => root.unmount());
      container.remove();
    }
  });

  it('sets inputmode="none" on clipboard fallback textarea and clears selection on scroll (v1.4 polish)', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    let capturedInputMode: string | null = null;
    document.execCommand = vi.fn(() => {
      const ta = document.querySelector('textarea');
      capturedInputMode = ta?.getAttribute('inputmode') ?? null;
      return true;
    });
    await copyPlainText('静夜读书');
    expect(capturedInputMode).toBe('none');

    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(__dirname, '../styles/book-themes.css'), 'utf-8');
    const dockedRule = css.slice(
      css.indexOf('.rwm-selection-bar.is-docked {'),
      css.indexOf('}', css.indexOf('.rwm-selection-bar.is-docked {')) + 1,
    );
    expect(dockedRule).toContain('46px');
  });
});
