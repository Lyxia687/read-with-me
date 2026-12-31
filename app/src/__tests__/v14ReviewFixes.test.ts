import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';

const nativeExportMocks = vi.hoisted(() => ({
  writeFile: vi.fn(async () => ({ uri: 'file:///cache/notes.md' })),
  share: vi.fn(async () => ({ activityType: undefined })),
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { writeFile: nativeExportMocks.writeFile },
}));

vi.mock('@capacitor/share', () => ({
  Share: { share: nativeExportMocks.share },
}));
import { ReaderView } from '../components/ReaderView';
import {
  SelectionActionBar,
  resolveSelectionInReader,
} from '../components/SelectionActionBar';
import { App } from '../App';
import {
  DEFAULT_READER_SETTINGS,
  deleteBook,
  getReadingStats,
  importRwmIntoDb,
  listBooks,
} from '../lib/db';
import { parseRwmArchive } from '../lib/rwmArchive';
import { shareOrCopyNotesMarkdown } from '../lib/notesExport';
import type { RwmChapter, StoredBookSummary, UserNote } from '../types/rwm';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const BOOK_THEMES_CSS = fs.readFileSync(
  path.resolve(__dirname, '../styles/book-themes.css'),
  'utf-8',
);
const DB_TS_SRC = fs.readFileSync(
  path.resolve(__dirname, '../lib/db.ts'),
  'utf-8',
);
const PRELOADED_TAO = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../public/preloaded/tao-te-ching.rwm')),
);

function mount(el: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(el));
  return {
    container,
    rerender: (next: React.ReactElement) => act(() => root.render(next)),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

const sampleBook: StoredBookSummary = {
  bookId: 'rev-book',
  hasGuidebook: false,
  importedAt: 1700000000000,
  manifest: {
    schemaVersion: '1.0',
    bookId: 'rev-book',
    title: '测试书',
    author: '作者',
    chapters: [{ id: 'ch1', title: '第一章', order: 1, wordCount: 50, hasRecap: false }],
  },
};

const sampleChapter: RwmChapter = {
  id: 'ch1',
  title: '第一章',
  blocks: [
    {
      type: 'paragraph',
      id: 'b1',
      text: '零一二三四五六七八九十',
    },
  ],
};

describe('v1.4 whole-branch code review regression fixes', () => {
  it('C1: docked mobile SelectionActionBar enables horizontal scroll/wrap and desktop clamp handles 6-button width', () => {
    const dockedRule = BOOK_THEMES_CSS.match(/\.rwm-selection-bar\.is-docked\s*\{[^}]+\}/)?.[0] ?? '';
    expect(dockedRule).toMatch(/overflow-x:\s*auto|flex-wrap:\s*wrap/);

    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true });
    const mounted = mount(
      React.createElement(SelectionActionBar, {
        docked: false,
        selection: {
          text: '测试句子',
          rect: { top: 220, bottom: 244, left: 20, width: 40 },
          annotation: {
            id: 'a1',
            blockId: 'b1',
            startOffset: 0,
            endOffset: 4,
            exactQuote: '测试句子',
            layer1Title: '人话',
            layer1: '解读',
          },
          blockId: 'b1',
          startOffset: 0,
          endOffset: 4,
        },
        onCopyText: vi.fn(),
        onCopyWithNote: vi.fn(),
        onHighlight: vi.fn(),
        onAddNote: vi.fn(),
        onCreateQuoteCard: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    try {
      const bar = mounted.container.querySelector<HTMLElement>('.rwm-selection-bar')!;
      const leftPx = parseFloat(bar.style.left);
      // 6-button bar (~430px wide) needs >= 220px clearance from left edge so it isn't clipped off-screen
      expect(leftPx).toBeGreaterThanOrEqual(220);
    } finally {
      mounted.unmount();
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('I1 & I3: failed note save keeps draft open without success toast, and NoteComposerModal blocks Ctrl+F', async () => {
    const onSaveUserNote = vi.fn().mockResolvedValue(false);
    const onDeleteUserNote = vi.fn().mockResolvedValue(false);
    const onOpenSearch = vi.fn();

    const existingNote: UserNote = {
      id: 'n1',
      bookId: 'rev-book',
      chapterId: 'ch1',
      chapterTitle: '第一章',
      blockId: 'b1',
      startOffset: 0,
      endOffset: 4,
      quote: '零一二三',
      color: 'cinnabar',
      note: '旧想法',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const mounted = mount(
      React.createElement(ReaderView, {
        book: sampleBook,
        chapter: sampleChapter,
        chapterIndex: 0,
        totalChapters: 1,
        settings: DEFAULT_READER_SETTINGS,
        initialAnchorBlockId: null,
        initialPageRatio: 0,
        bookmarks: [],
        userNotes: [existingNote],
        onUpdateSettings: vi.fn(),
        onProgressChange: vi.fn(),
        onNavigateChapter: vi.fn(),
        onToggleDogEar: vi.fn(),
        onSaveUserNote,
        onDeleteUserNote,
        onOpenToc: vi.fn(),
        onOpenSearch,
        onRequestQuoteCard: vi.fn(),
        onBackToShelf: vi.fn(),
      }),
    );

    try {
      // Open NoteComposerModal via inline pin
      const pin = mounted.container.querySelector<HTMLButtonElement>('[data-edit-user-note-id="n1"]')!;
      act(() => pin.click());
      expect(mounted.container.querySelector('.rwm-note-composer')).not.toBeNull();

      // I3: Pressing Ctrl+F while NoteComposerModal is open must NOT open SearchDrawer
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
      });
      expect(onOpenSearch).not.toHaveBeenCalled();

      // I1: Saving when onSaveUserNote resolves false must NOT show success toast and must keep modal open
      const saveBtn = mounted.container.querySelector<HTMLButtonElement>('[data-testid="save-user-note"]')!;
      await act(async () => {
        saveBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onSaveUserNote).toHaveBeenCalledTimes(1);
      expect(mounted.container.querySelector('.rwm-reader-toast')).toBeNull();
      expect(mounted.container.querySelector('.rwm-note-composer')).not.toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it('I4: shareOrCopyNotesMarkdown uses Capacitor Filesystem + Share on native Android when clipboard fails', async () => {
    nativeExportMocks.writeFile.mockClear();
    nativeExportMocks.share.mockClear();
    const isNativeSpy = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    const execSpy = vi.fn().mockReturnValue(false);
    const origExec = (document as unknown as Record<string, unknown>).execCommand;
    (document as unknown as Record<string, unknown>).execCommand = execSpy;

    try {
      const outcome = await shareOrCopyNotesMarkdown(sampleBook, []);
      expect(outcome).toBe('shared');
      expect(nativeExportMocks.writeFile).toHaveBeenCalledTimes(1);
      expect(nativeExportMocks.share).toHaveBeenCalledTimes(1);
    } finally {
      isNativeSpy.mockRestore();
      Object.defineProperty(navigator, 'clipboard', { value: origClipboard, configurable: true });
      (document as unknown as Record<string, unknown>).execCommand = origExec;
    }
  });

  it('I5: reading duration tracker flushes elapsed seconds when transitioning visible -> hidden (< 30s)', async () => {
    window.localStorage.setItem('rwm_preload_initialized', '1');
    for (const b of await listBooks()) await deleteBook(b.bookId);
    const pkg = parseRwmArchive(PRELOADED_TAO);
    await importRwmIntoDb(pkg);

    let fakeNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    let visState: DocumentVisibilityState = 'visible';
    const visDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', {
      get: () => visState,
      configurable: true,
    });

    const mounted = mount(React.createElement(App));
    try {
      for (let i = 0; i < 12; i += 1) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        if (mounted.container.textContent?.includes('道德经')) break;
      }

      // Click primary continue/start reading button
      const readBtn = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.includes('开始阅读') || b.textContent?.includes('继续阅读'),
      );
      expect(readBtn).toBeDefined();
      await act(async () => {
        readBtn!.click();
        await new Promise((r) => setTimeout(r, 60));
      });
      expect(mounted.container.querySelector('.rwm-reader-root')).not.toBeNull();

      // Advance 18 seconds (< 30s interval) then switch tab / lock phone (visibility -> hidden)
      fakeNow += 18_000;
      visState = 'hidden';
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((r) => setTimeout(r, 40));
      });

      const stats = await getReadingStats(pkg.manifest.bookId);
      expect(stats?.totalSeconds ?? 0).toBeGreaterThanOrEqual(18);
    } finally {
      mounted.unmount();
      nowSpy.mockRestore();
      if (visDesc) Object.defineProperty(document, 'visibilityState', visDesc);
      else Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
  });

  it('I6: resolveSelectionInReader computes exact offsets for element-node Range endpoints (e.g. triple-click)', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<div data-block-id="b1"><p><span data-text-start="0">你好</span><span data-text-start="2">世界</span></p></div>';
    document.body.appendChild(root);

    try {
      const p = root.querySelector('p')!;
      const range = document.createRange();
      range.setStart(p, 0);
      range.setEnd(p, 2);

      const fakeSel = {
        rangeCount: 1,
        isCollapsed: false,
        toString: () => '你好世界',
        getRangeAt: () => range,
      } as unknown as Selection;

      const resolved = resolveSelectionInReader(fakeSel, root, new Map());
      expect(resolved).not.toBeNull();
      expect(resolved?.blockId).toBe('b1');
      expect(resolved?.startOffset).toBe(0);
      expect(resolved?.endOffset).toBe(4);
    } finally {
      root.remove();
    }
  });

  it('I7: overlapping personal highlights emit exactly one pin per note (including shadowed notes) and support keyboard activation', () => {
    const notes: UserNote[] = [
      {
        id: 'note-outer',
        bookId: 'rev-book',
        chapterId: 'ch1',
        chapterTitle: '第一章',
        blockId: 'b1',
        startOffset: 0,
        endOffset: 10,
        quote: '零一二三四五六七八九',
        color: 'amber',
        note: '外层笔记',
        createdAt: 1000,
        updatedAt: 1000,
      },
      {
        id: 'note-shadowed',
        bookId: 'rev-book',
        chapterId: 'ch1',
        chapterTitle: '第一章',
        blockId: 'b1',
        startOffset: 3,
        endOffset: 5,
        quote: '三四',
        color: 'jade',
        note: '被覆盖的笔记',
        createdAt: 1500,
        updatedAt: 1500,
      },
      {
        id: 'note-inner',
        bookId: 'rev-book',
        chapterId: 'ch1',
        chapterTitle: '第一章',
        blockId: 'b1',
        startOffset: 2,
        endOffset: 8,
        quote: '二三四五六七',
        color: 'cinnabar',
        note: '内层笔记',
        createdAt: 2000,
        updatedAt: 2000,
      },
    ];

    const mounted = mount(
      React.createElement(ReaderView, {
        book: sampleBook,
        chapter: sampleChapter,
        chapterIndex: 0,
        totalChapters: 1,
        settings: DEFAULT_READER_SETTINGS,
        initialAnchorBlockId: null,
        initialPageRatio: 0,
        bookmarks: [],
        userNotes: notes,
        onUpdateSettings: vi.fn(),
        onProgressChange: vi.fn(),
        onNavigateChapter: vi.fn(),
        onToggleDogEar: vi.fn(),
        onSaveUserNote: vi.fn().mockResolvedValue(true),
        onDeleteUserNote: vi.fn().mockResolvedValue(true),
        onOpenToc: vi.fn(),
        onRequestQuoteCard: vi.fn(),
        onBackToShelf: vi.fn(),
      }),
    );

    try {
      // Exactly 1 pin for outer (not 2!), 1 pin for inner, and 1 pin for shadowed note!
      expect(mounted.container.querySelectorAll('[data-edit-user-note-id="note-outer"]')).toHaveLength(1);
      expect(mounted.container.querySelectorAll('[data-edit-user-note-id="note-inner"]')).toHaveLength(1);
      expect(mounted.container.querySelectorAll('[data-edit-user-note-id="note-shadowed"]')).toHaveLength(1);

      // Standalone personal highlight span is keyboard focusable and opens modal on Enter
      const hlSpan = mounted.container.querySelector<HTMLElement>('.rwm-user-hl[data-user-note-id="note-outer"]')!;
      expect(hlSpan.getAttribute('tabindex')).toBe('0');
      act(() => {
        hlSpan.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(mounted.container.querySelector('.rwm-note-composer')).not.toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it('I8: recordReadingSeconds writes synchronously inside get().onsuccess without awaiting inside tx', () => {
    const fnBody = DB_TS_SRC.slice(
      DB_TS_SRC.indexOf('export async function recordReadingSeconds'),
      DB_TS_SRC.indexOf('export async function getSettings'),
    );
    expect(fnBody).not.toMatch(/await\s+requestToPromise\s*\(\s*store\.get/);
    expect(fnBody).toMatch(/onsuccess/);
  });
});
