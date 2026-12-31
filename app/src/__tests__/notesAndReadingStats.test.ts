import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
  deleteBook,
  deleteUserNote,
  getReadingStats,
  importRwmIntoDb,
  listUserNotes,
  recordReadingSeconds,
  saveUserNote,
} from '../lib/db';
import { exportNotesToMarkdown, formatReadingDuration } from '../lib/notesExport';
import { segmentParagraph } from '../lib/segmentParagraph';
import { TocBookmarkDrawer } from '../components/TocBookmarkDrawer';
import type { ParsedRwmPackage, StoredBookSummary, UserNote } from '../types/rwm';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function mount(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

const SAMPLE_BOOK: StoredBookSummary = {
  bookId: 'notes-test-book',
  hasGuidebook: false,
  importedAt: 1700000000000,
  manifest: {
    schemaVersion: '1.0',
    bookId: 'notes-test-book',
    title: '道德经',
    author: '老子',
    chapters: [
      { id: 'c1', title: '第一章', order: 1, wordCount: 200, hasRecap: false },
      { id: 'c2', title: '第二章', order: 2, wordCount: 200, hasRecap: false },
    ],
  },
};

describe('User notes (highlights & margin thoughts), Markdown export & quiet reading stats', () => {
  it('persists, lists, updates, deletes user notes and removes them on deleteBook', async () => {
    const pkg: ParsedRwmPackage = {
      manifest: SAMPLE_BOOK.manifest,
      chapters: {
        c1: { id: 'c1', title: '第一章', blocks: [{ type: 'paragraph', id: 'p1', text: '道可道，非常道。名可名，非常名。' }] },
        c2: { id: 'c2', title: '第二章', blocks: [{ type: 'paragraph', id: 'p2', text: '天下皆知美之为美，斯恶已。' }] },
      },
      assets: {},
    };
    await deleteBook(SAMPLE_BOOK.bookId);
    await importRwmIntoDb(pkg);

    const saved = await saveUserNote({
      bookId: SAMPLE_BOOK.bookId,
      chapterId: 'c1',
      chapterTitle: '第一章',
      blockId: 'p1',
      startOffset: 0,
      endOffset: 7,
      quote: '道可道，非常道',
      color: 'cinnabar',
      note: '语言本身就是边界。',
    });

    expect(saved.id).toBeTruthy();
    const list1 = await listUserNotes(SAMPLE_BOOK.bookId);
    expect(list1).toHaveLength(1);
    expect(list1[0].note).toBe('语言本身就是边界。');
    expect(list1[0].color).toBe('cinnabar');

    // Update existing note
    await saveUserNote({ ...saved, note: '更新后的随想', color: 'jade' });
    const list2 = await listUserNotes(SAMPLE_BOOK.bookId);
    expect(list2).toHaveLength(1);
    expect(list2[0].note).toBe('更新后的随想');
    expect(list2[0].color).toBe('jade');

    // Delete individual note
    await deleteUserNote(saved.id);
    expect(await listUserNotes(SAMPLE_BOOK.bookId)).toHaveLength(0);

    // Re-add then verify deleteBook cascades cleanup
    await saveUserNote({
      bookId: SAMPLE_BOOK.bookId,
      chapterId: 'c1',
      chapterTitle: '第一章',
      blockId: 'p1',
      startOffset: 0,
      endOffset: 7,
      quote: '道可道，非常道',
      color: 'amber',
    });
    await deleteBook(SAMPLE_BOOK.bookId);
    expect(await listUserNotes(SAMPLE_BOOK.bookId)).toHaveLength(0);
  });

  it('tracks quiet reading duration and distinct local days per book and formats cleanly', async () => {
    const bookId = 'reading-timer-book';
    await deleteBook(bookId);

    const s1 = await recordReadingSeconds(bookId, 180, '2027-01-01');
    expect(s1.totalSeconds).toBe(180);
    expect(s1.activeDays).toEqual(['2027-01-01']);

    const s2 = await recordReadingSeconds(bookId, 4320, '2027-01-01');
    expect(s2.totalSeconds).toBe(4500);
    expect(s2.activeDays).toEqual(['2027-01-01']);

    const s3 = await recordReadingSeconds(bookId, 120, '2027-01-02');
    expect(s3.totalSeconds).toBe(4620);
    expect(s3.activeDays).toEqual(['2027-01-01', '2027-01-02']);

    const loaded = await getReadingStats(bookId);
    expect(loaded?.totalSeconds).toBe(4620);

    expect(formatReadingDuration(45)).toBe('');
    expect(formatReadingDuration(300)).toBe('5 分钟');
    expect(formatReadingDuration(4500)).toBe('1 小时 15 分');

    await deleteBook(bookId);
    expect(await getReadingStats(bookId)).toBeNull();
  });

  it('exports personal highlights and margin notes into clean Markdown grouped by chapter', () => {
    const notes: UserNote[] = [
      {
        id: 'n1',
        bookId: SAMPLE_BOOK.bookId,
        chapterId: 'c1',
        chapterTitle: '第一章',
        blockId: 'p1',
        startOffset: 0,
        endOffset: 7,
        quote: '道可道，非常道',
        color: 'cinnabar',
        note: '语言无法穷尽流动之道。',
        createdAt: 1700000001000,
        updatedAt: 1700000001000,
      },
      {
        id: 'n2',
        bookId: SAMPLE_BOOK.bookId,
        chapterId: 'c2',
        chapterTitle: '第二章',
        blockId: 'p2',
        startOffset: 0,
        endOffset: 10,
        quote: '天下皆知美之为美',
        color: 'jade',
        createdAt: 1700000002000,
        updatedAt: 1700000002000,
      },
    ];

    const md = exportNotesToMarkdown(SAMPLE_BOOK, notes);
    expect(md).toContain('# 《道德经》读书笔记');
    expect(md).toContain('## 第一章');
    expect(md).toContain('> 道可道，非常道');
    expect(md).toContain('语言无法穷尽流动之道。');
    expect(md).toContain('## 第二章');
    expect(md).toContain('> 天下皆知美之为美');
  });

  it('segments paragraph tokens with both AI annotations and personal highlights non-destructively', () => {
    const text = '道可道，非常道。名可名，非常名。';
    const tokens = segmentParagraph(
      text,
      undefined,
      [
        {
          id: 'ai-1',
          blockId: 'p1',
          startOffset: 0,
          endOffset: 8,
          exactQuote: '道可道，非常道。',
          layer1Title: '道',
          layer1: '解读',
        },
      ],
      [
        {
          id: 'un-1',
          bookId: 'b',
          chapterId: 'c1',
          chapterTitle: '第一章',
          blockId: 'p1',
          startOffset: 4,
          endOffset: 12,
          quote: '非常道。名可名，',
          color: 'cinnabar',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    );

    expect(tokens.map((t) => t.text).join('')).toBe(text);
    const overlap = tokens.find((t) => t.text === '非常道。');
    expect(overlap?.annotationId).toBe('ai-1');
    expect(overlap?.userNoteId).toBe('un-1');
    expect(overlap?.userNoteColor).toBe('cinnabar');
  });

  it('renders the 3rd Notes tab in TocBookmarkDrawer with jump, delete and Markdown export actions', () => {
    const note: UserNote = {
      id: 'n1',
      bookId: SAMPLE_BOOK.bookId,
      chapterId: 'c1',
      chapterTitle: '第一章',
      blockId: 'p1',
      startOffset: 0,
      endOffset: 7,
      quote: '道可道，非常道',
      color: 'cinnabar',
      note: '第一句就很有力量',
      createdAt: 1700000001000,
      updatedAt: 1700000001000,
    };
    const onSelectUserNote = vi.fn();
    const onDeleteUserNote = vi.fn();
    const onExportNotes = vi.fn();

    const mounted = mount(
      React.createElement(TocBookmarkDrawer, {
        isOpen: true,
        initialTab: 'notes',
        bookTitle: '道德经',
        chapters: SAMPLE_BOOK.manifest.chapters,
        currentChapterId: 'c1',
        bookmarks: [],
        userNotes: [note],
        onClose: vi.fn(),
        onSelectChapter: vi.fn(),
        onSelectBookmark: vi.fn(),
        onDeleteBookmark: vi.fn(),
        onSelectUserNote,
        onDeleteUserNote,
        onExportNotes,
      }),
    );

    try {
      expect(mounted.container.textContent).toContain('笔记 (1)');
      expect(mounted.container.textContent).toContain('道可道，非常道');
      expect(mounted.container.textContent).toContain('第一句就很有力量');

      const exportBtn = mounted.container.querySelector<HTMLButtonElement>('[data-testid="export-notes-md"]')!;
      expect(exportBtn).not.toBeNull();
      act(() => exportBtn.click());
      expect(onExportNotes).toHaveBeenCalledTimes(1);

      const noteCard = mounted.container.querySelector<HTMLElement>('.rwm-note-item')!;
      act(() => noteCard.click());
      expect(onSelectUserNote).toHaveBeenCalledWith(note);

      const delBtn = mounted.container.querySelector<HTMLButtonElement>('[aria-label="删除笔记"]')!;
      act(() => delBtn.click());
      expect(onDeleteUserNote).toHaveBeenCalledWith(note);
    } finally {
      mounted.unmount();
    }
  });
});
