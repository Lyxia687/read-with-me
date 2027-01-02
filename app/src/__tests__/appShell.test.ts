import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { zipSync, strToU8 } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BookshelfView } from '../components/BookshelfView';
import { GuidebookDrawer } from '../components/GuidebookDrawer';
import { TocBookmarkDrawer } from '../components/TocBookmarkDrawer';
import { QuoteCardModal } from '../components/QuoteCardModal';
import { App } from '../App';
import { deleteBook, listBooks } from '../lib/db';
import type {
  DogEarBookmark,
  RwmGuidebook,
  StoredBookSummary,
} from '../types/rwm';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const PRELOADED_RWM_PATH = path.resolve(
  __dirname,
  '../../public/preloaded/tao-te-ching.rwm',
);

function mountComponent(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    rerender: (next: React.ReactElement) => {
      act(() => {
        root.render(next);
      });
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function makeBook(overrides?: Partial<StoredBookSummary>): StoredBookSummary {
  return {
    bookId: 'book-alpha',
    hasGuidebook: true,
    importedAt: 1700000000000,
    manifest: {
      schemaVersion: '1.0',
      bookId: 'book-alpha',
      title: '理想国',
      author: '柏拉图',
      chapters: [
        { id: 'c1', title: '第一卷 正义之辩', order: 1, wordCount: 5000, hasRecap: true },
        { id: 'c2', title: '第二卷 城邦蓝图', order: 2, wordCount: 5000, hasRecap: false },
      ],
    },
    ...overrides,
  };
}

describe('BookshelfView, GuidebookDrawer, TocBookmarkDrawer & QuoteCardModal', () => {
  it('opens the correct reading panel and remembers the bookshelf layout', () => {
    const book = makeBook({ hasGuidebook: true });
    const onOpenBook = vi.fn();
    const onChangeTheme = vi.fn();
    const props = {
      books: [book], progressMap: {}, bookmarkCountMap: {}, theme: 'parchment' as const,
      onOpenBook, onChangeTheme, onImportFile: vi.fn(), onDeleteBook: vi.fn(),
      onRestorePreloaded: vi.fn(),
    };
    localStorage.removeItem('rwm-shelf-view');
    const mounted = mountComponent(React.createElement(BookshelfView, props));
    try {
      // Open Dossier to access TOC / Bookmarks / Guidebook shortcuts
      const detailTrigger = mounted.container.querySelector<HTMLButtonElement>('[data-detent-target="detail"]');
      if (detailTrigger) act(() => detailTrigger.click());
      const links = mounted.container.querySelectorAll<HTMLButtonElement>('.rwm-shelf-links button');
      expect(links).toHaveLength(3);
      act(() => links.forEach(button => button.click()));
      expect(onOpenBook.mock.calls).toEqual([[book, 'toc'], [book, 'bookmarks'], [book, 'guide']]);
      act(() => mounted.container.querySelector<HTMLButtonElement>('.rwm-layout-button')!.click());
      expect(mounted.container.querySelector('.rwm-book-list')).not.toBeNull();
      expect(localStorage.getItem('rwm-shelf-view')).toBe('list');
      act(() => mounted.container.querySelector<HTMLButtonElement>('.dot-night')!.click());
      expect(onChangeTheme).toHaveBeenCalledWith('night');
      mounted.rerender(React.createElement(BookshelfView, {
        ...props, books: [{ ...book, hasGuidebook: false }],
      }));
      expect(mounted.container.querySelectorAll('.rwm-shelf-links button')).toHaveLength(2);
    } finally {
      mounted.unmount();
      localStorage.removeItem('rwm-shelf-view');
    }
  });

  it('renders BookshelfView with hero continue-reading card, cloth-bound fallback cover, accept filter, delete confirmation, and empty restore button', () => {
    const bookA = makeBook({ bookId: 'book-a' });
    const bookB = makeBook({
      bookId: 'book-b',
      manifest: {
        ...makeBook().manifest,
        bookId: 'book-b',
        title: '沉思录',
        author: '马可·奥勒留',
      },
    });
    const onOpenBook = vi.fn();
    const onDeleteBook = vi.fn();
    const onRestorePreloaded = vi.fn();

    localStorage.setItem('rwm-shelf-view', 'list');
    const mounted = mountComponent(
      React.createElement(BookshelfView, {
        books: [bookA, bookB],
        progressMap: {
          'book-b': {
            bookId: 'book-b',
            chapterId: 'c2',
            anchorBlockId: 'b-1',
            pageRatio: 0.5,
            updatedAt: 1700000005000,
          },
        },
        bookmarkCountMap: { 'book-b': 2 },
        theme: 'parchment',
        onOpenBook,
        onImportFile: vi.fn(),
        onDeleteBook,
        onRestorePreloaded,
        onChangeTheme: vi.fn(),
      }),
    );

    try {
      // File picker accept attribute supports .rwm, .epub, and .zip on HarmonyOS/Android/iOS
      const fileInput = mounted.container.querySelector<HTMLInputElement>('input[type="file"]');
      expect(fileInput?.getAttribute('accept')).toBe(
        '.rwm,.epub,.zip,application/epub+zip,application/zip,application/octet-stream',
      );

      // Hero editorial chooses book-b (most recently read, progress = (5000 + 2500)/10000 = 75%)
      const hero = mounted.container.querySelector<HTMLElement>('.rwm-hero-editorial');
      expect(hero?.textContent).toContain('沉思录');
      expect(hero?.textContent).toContain('已读 75%');

      // Artistic cloth-bound fallback cover rendered in compact list view when no coverDataUrl
      expect(
        mounted.container.querySelector('[data-testid="cloth-cover-book-a"]'),
      ).not.toBeNull();

      // Remove-book confirmation dialog prevents immediate deletion
      const removeBtn = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="移除《理想国》"]',
      );
      expect(removeBtn).not.toBeNull();
      act(() => {
        removeBtn!.click();
      });
      expect(onDeleteBook).not.toHaveBeenCalled();
      expect(mounted.container.textContent).toContain('确定要从书架移除《理想国》吗');
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
      expect(mounted.container.querySelector('[role="dialog"]')).toBeNull();
      expect(onDeleteBook).not.toHaveBeenCalled();
      act(() => removeBtn!.click());

      const confirmBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('确认移除'),
      );
      act(() => {
        confirmBtn!.click();
      });
      expect(onDeleteBook).toHaveBeenCalledWith('book-a');

      // Empty bookshelf displays gentle "恢复预置藏书" button
      mounted.rerender(
        React.createElement(BookshelfView, {
          books: [],
          progressMap: {},
          bookmarkCountMap: {},
          theme: 'parchment',
          isBootstrapping: false,
          onOpenBook,
          onImportFile: vi.fn(),
          onDeleteBook,
          onRestorePreloaded,
          onChangeTheme: vi.fn(),
        }),
      );
      const restoreBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('恢复预置藏书'),
      );
      expect(restoreBtn).not.toBeUndefined();
      act(() => {
        restoreBtn!.click();
      });
      expect(onRestorePreloaded).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });

  it('renders universal GuidebookDrawer with fallback title, section tabs, and instant search across term/tag/summary/detail', () => {
    const guidebook: RwmGuidebook = {
      sections: [
        {
          id: 'people',
          title: '出场人物',
          items: [
            {
              term: '苏格拉底',
              tag: '对话主讲',
              summary: '以追问拆解常识的雅典哲人。',
              detail: '擅长产婆术，用层层反诘检验定义。',
            },
          ],
        },
        {
          id: 'concepts',
          title: '核心概念',
          items: [
            {
              term: '洞穴寓言',
              tag: '隐喻',
              summary: '描绘从幻影走向理念之光的认知跃升。',
              detail: '出自第七卷，象征哲学教育。',
            },
          ],
        },
      ],
    };

    const mounted = mountComponent(
      React.createElement(GuidebookDrawer, {
        isOpen: true,
        bookTitle: '理想国',
        guidebook,
        onClose: vi.fn(),
      }),
    );

    try {
      // Falls back to "随书小手账" when neither manifestGuidebookTitle nor guidebook.title is set
      expect(mounted.container.querySelector('.rwm-drawer-title')?.textContent).toBe(
        '随书小手账',
      );
      expect(mounted.container.textContent).toContain('苏格拉底');
      expect(mounted.container.textContent).toContain('洞穴寓言');

      // Filter by section tab
      const conceptTab = Array.from(
        mounted.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ).find((el) => el.textContent?.includes('核心概念'));
      act(() => {
        conceptTab!.click();
      });
      expect(mounted.container.textContent).not.toContain('苏格拉底');
      expect(mounted.container.textContent).toContain('洞穴寓言');

      // Switch back to 全部 & search matching detail field ("产婆术")
      const allTab = mounted.container.querySelector<HTMLButtonElement>('[role="tab"]');
      act(() => {
        allTab!.click();
      });
      const searchInput = mounted.container.querySelector<HTMLInputElement>(
        'input[type="search"]',
      )!;
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      act(() => {
        nativeValueSetter?.call(searchInput, '产婆术');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });

      expect(mounted.container.textContent).toContain('苏格拉底');
      expect(mounted.container.textContent).toContain('擅长产婆术');
      expect(mounted.container.textContent).not.toContain('洞穴寓言');

      // Uses manifestGuidebookTitle when provided
      mounted.rerender(
        React.createElement(GuidebookDrawer, {
          isOpen: true,
          bookTitle: '理想国',
          manifestGuidebookTitle: '雅典导览小册',
          guidebook,
          onClose: vi.fn(),
        }),
      );
      expect(mounted.container.querySelector('.rwm-drawer-title')?.textContent).toBe(
        '雅典导览小册',
      );
    } finally {
      mounted.unmount();
    }
  });

  it('renders TocBookmarkDrawer with TOC highlight + recap badge and Dog-Ear bookmark jump/delete', () => {
    const bookmarks: DogEarBookmark[] = [
      {
        id: 'bm-1',
        bookId: 'book-alpha',
        chapterId: 'c2',
        chapterTitle: '第二卷 城邦蓝图',
        anchorBlockId: 'p-9',
        previewText: '让我们在思想中建造一座城邦。',
        createdAt: 1700000000000,
      },
    ];
    const onSelectChapter = vi.fn();
    const onSelectBookmark = vi.fn();
    const onDeleteBookmark = vi.fn();

    const mounted = mountComponent(
      React.createElement(TocBookmarkDrawer, {
        isOpen: true,
        bookTitle: '理想国',
        chapters: makeBook().manifest.chapters,
        currentChapterId: 'c1',
        bookmarks,
        onClose: vi.fn(),
        onSelectChapter,
        onSelectBookmark,
        onDeleteBookmark,
      }),
    );

    try {
      // TOC tab highlights current chapter and displays recap badge
      expect(mounted.container.textContent).toContain('正在读');
      expect(mounted.container.textContent).toContain('茶歇小结');

      // Switch to 书签 tab
      const bookmarkTab = Array.from(
        mounted.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ).find((b) => b.textContent?.includes('书签'));
      act(() => {
        bookmarkTab!.click();
      });
      expect(mounted.container.textContent).toContain('让我们在思想中建造一座城邦。');

      // Deleting bookmark does NOT trigger jump
      const delBtn = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="删除书签"]',
      )!;
      act(() => {
        delBtn.click();
      });
      expect(onDeleteBookmark).toHaveBeenCalledWith(bookmarks[0]);
      expect(onSelectBookmark).not.toHaveBeenCalled();

      // Clicking bookmark card jumps to bookmark
      const bmCard = mounted.container.querySelector<HTMLElement>('.rwm-bookmark-item')!;
      act(() => {
        bmCard.click();
      });
      expect(onSelectBookmark).toHaveBeenCalledWith(bookmarks[0]);
    } finally {
      mounted.unmount();
    }
  });

  it('toggles QuoteCardModal between quote-only and quote+commentary modes and invokes onSavePng', async () => {
    const drawnCalls: string[][] = [];
    let currentDraws: string[] = [];

    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      quadraticCurveTo: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn((t: string) => currentDraws.push(t)),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textBaseline: 'alphabetic',
      textAlign: 'left',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;

    const origCreate = document.createElement.bind(document);
    const createSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation(((tag: string, opts?: ElementCreationOptions) => {
        if (tag.toLowerCase() === 'canvas') {
          currentDraws = [];
          drawnCalls.push(currentDraws);
          return {
            width: 0,
            height: 0,
            getContext: () => fakeCtx,
            toDataURL: () => `data:image/png;base64,card-${drawnCalls.length}`,
          } as unknown as HTMLCanvasElement;
        }
        return origCreate(tag, opts);
      }) as typeof document.createElement);

    const onSavePng = vi.fn().mockResolvedValue(undefined);
    const mounted = mountComponent(
      React.createElement(QuoteCardModal, {
        request: {
          bookTitle: '理想国',
          author: '柏拉图',
          chapterTitle: '第一卷',
          quote: '未经审视的生活不值得过。',
          commentary: '把习以为常的前提重新拉回聚光灯下。',
          commentaryTitle: '✨ 三秒人话',
        },
        theme: 'parchment',
        onClose: vi.fn(),
        onSavePng,
      }),
    );

    try {
      await act(async () => {
        await Promise.resolve();
      });

      // Initially renders quote + commentary
      expect(drawnCalls[0].join('')).toContain('把习以为常的前提');

      // Toggle to "仅摘录原文"
      const quoteOnlyBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('仅摘录原文'),
      )!;
      await act(async () => {
        quoteOnlyBtn.click();
        await Promise.resolve();
      });
      expect(drawnCalls[drawnCalls.length - 1].join('')).not.toContain('把习以为常的前提');

      // Save PNG calls custom onSavePng hook
      const saveBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('保存 PNG 卡片'),
      )!;
      await act(async () => {
        saveBtn.click();
        await Promise.resolve();
      });
      expect(onSavePng).toHaveBeenCalledTimes(1);
      expect(onSavePng.mock.calls[0][0]).toMatch(/^data:image\/png;base64,/);
      expect(onSavePng.mock.calls[0][1]).toMatch(/\.png$/);
    } finally {
      mounted.unmount();
      createSpy.mockRestore();
    }
  });
});

describe('App bootstrap & universal import pipeline', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    const existing = await listBooks();
    for (const b of existing) {
      await deleteBook(b.bookId);
    }
  });

  it('auto-imports preloaded tao-te-ching.rwm on first launch, sets rwm_preload_initialized, and imports a guide-less book via importRwmBytes without guidebook button', async () => {
    const preloadedBytes = new Uint8Array(fs.readFileSync(PRELOADED_RWM_PATH));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        preloadedBytes.buffer.slice(
          preloadedBytes.byteOffset,
          preloadedBytes.byteOffset + preloadedBytes.byteLength,
        ),
    } as Response);

    let registeredImporter:
      | ((bytes: Uint8Array, sourceName?: string) => Promise<StoredBookSummary | null>)
      | null = null;

    const mounted = mountComponent(
      React.createElement(App, {
        onRegisterImportHandler: (fn) => {
          registeredImporter = fn;
        },
      }),
    );

    try {
      // Wait for async IndexedDB bootstrap & fetch
      for (let i = 0; i < 12; i += 1) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        if (mounted.container.textContent?.includes('道德经')) break;
      }

      expect(fetchSpy).toHaveBeenCalledWith('./preloaded/tao-te-ching.rwm');
      expect(window.localStorage.getItem('rwm_preload_initialized')).toBe('1');
      expect(mounted.container.textContent).toContain('道德经');
      expect(registeredImporter).not.toBeNull();

      // Build a minimal second `.rwm` WITHOUT guidebook.json and import via importRwmBytes
      const noGuideZip = zipSync({
        'manifest.json': strToU8(
          JSON.stringify({
            schemaVersion: '1.0',
            bookId: 'book-noguide',
            title: '简明随笔',
            author: '佚名',
            chapters: [
              { id: 'c1', title: '第一章 开篇', order: 1, wordCount: 50, hasRecap: false },
            ],
          }),
        ),
        'chapters/c1.json': strToU8(
          JSON.stringify({
            id: 'c1',
            title: '第一章 开篇',
            blocks: [
              { type: 'paragraph', id: 'p1', text: '这是一段没有随书手账的测试正文。' },
            ],
          }),
        ),
      });

      let imported: StoredBookSummary | null = null;
      await act(async () => {
        imported = await registeredImporter!(noGuideZip, 'plain.rwm');
      });
      expect(imported).not.toBeNull();
      expect(imported!.hasGuidebook).toBe(false);
      expect(mounted.container.textContent).toContain('简明随笔');

      // Open the guide-less book -> ReaderView hides guidebook button completely
      const openActionBtn = Array.from(mounted.container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('立即阅读'),
      )!;
      await act(async () => {
        openActionBtn.click();
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(mounted.container.textContent).toContain('这是一段没有随书手账的测试正文。');
      expect(mounted.container.textContent).not.toContain('导读手册');
      await act(async () => { await registeredImporter!(strToU8('bad'), 'bad.rwm'); });
      expect(mounted.container.querySelector('[role="alert"]')?.textContent).toContain('bad.rwm');
      const escape = () => act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      });
      escape();
      expect(mounted.container.querySelector('[role="alert"]')).toBeNull();
      expect(mounted.container.querySelector('.rwm-reader-root')).not.toBeNull();
      escape();
      expect(mounted.container.querySelector('.rwm-shelf-page')).not.toBeNull();
    } finally {
      mounted.unmount();
      fetchSpy.mockRestore();
    }
  });
});
