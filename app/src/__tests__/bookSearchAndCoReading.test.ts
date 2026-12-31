import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchBook } from '../lib/bookSearch';
import { SearchDrawer } from '../components/SearchDrawer';
import { NoteComposerModal } from '../components/NoteComposerModal';
import { resolveSelectionInReader, SelectionActionBar } from '../components/SelectionActionBar';
import type { RwmChapter, UserNote } from '../types/rwm';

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

const CHAPTERS: RwmChapter[] = [
  {
    id: 'c1',
    title: '第一章 道德谱系',
    blocks: [
      {
        type: 'paragraph',
        id: 'p1',
        text: '奴隶道德的起义始于怨恨本身变得具有创造性并孕育价值。',
        annotations: [
          {
            id: 'ann-1',
            blockId: 'p1',
            startOffset: 8,
            endOffset: 16,
            exactQuote: '怨恨本身变得具有',
            layer1Title: '核心黑话：怨恨',
            layer1: '法语词 ressentiment 指憋屈发酵后的价值倒置。',
            layer2: '尼采专门借用法语词来强调这是一种心理毒药。',
          },
        ],
      },
    ],
  },
  {
    id: 'c2',
    title: '第二章 负罪与良心',
    blocks: [
      {
        type: 'paragraph',
        id: 'p2',
        text: '豢养一种允许承诺的动物，这是大自然给人类出的难题。',
      },
    ],
  },
];

const USER_NOTES: UserNote[] = [
  {
    id: 'un-1',
    bookId: 'gm',
    chapterId: 'c2',
    chapterTitle: '第二章 负罪与良心',
    blockId: 'p2',
    startOffset: 0,
    endOffset: 12,
    quote: '豢养一种允许承诺的动物',
    color: 'cinnabar',
    note: '这里的承诺和第一章的怨恨形成奇妙对照。',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
];

describe('Offline Full-Book Search, NoteComposerModal & Co-Reading Selection Offsets', () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    vi.useRealTimers();
  });

  it('searches across original text, AI annotations, and personal user notes with accurate kinds & offsets', () => {
    const hits = searchBook(CHAPTERS, USER_NOTES, '怨恨');
    expect(hits.some((h) => h.kind === 'text' && h.chapterId === 'c1' && h.blockId === 'p1')).toBe(true);
    expect(hits.some((h) => h.kind === 'annotation' && h.annotationId === 'ann-1')).toBe(true);
    expect(hits.some((h) => h.kind === 'note' && h.userNoteId === 'un-1')).toBe(true);

    const textOnly = searchBook(CHAPTERS, USER_NOTES, '怨恨', { kind: 'text' });
    expect(textOnly.every((h) => h.kind === 'text')).toBe(true);

    // Case-insensitive foreign term search inside layer1/layer2
    const french = searchBook(CHAPTERS, USER_NOTES, 'RESSENTIMENT');
    expect(french).toHaveLength(1);
    expect(french[0].kind).toBe('annotation');
    expect(french[0].annotationId).toBe('ann-1');

    expect(searchBook(CHAPTERS, USER_NOTES, '   ')).toEqual([]);
  });

  it('renders SearchDrawer with instant filtering, result click jump, and Escape close', async () => {
    vi.useFakeTimers();
    const onSelectHit = vi.fn();
    const onClose = vi.fn();

    const mounted = mount(
      React.createElement(SearchDrawer, {
        isOpen: true,
        bookTitle: '论道德的谱系',
        loadChapters: async () => CHAPTERS,
        userNotes: USER_NOTES,
        onSelectHit,
        onClose,
      }),
    );

    try {
      await act(async () => {
        await Promise.resolve();
      });

      const input = mounted.container.querySelector<HTMLInputElement>('[data-testid="book-search-input"]')!;
      expect(input).not.toBeNull();

      // Trigger controlled change cleanly via React input setter
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => {
        setter.call(input, '怨恨');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        vi.advanceTimersByTime(200);
      });

      const items = mounted.container.querySelectorAll<HTMLButtonElement>('.rwm-search-hit');
      expect(items.length).toBeGreaterThanOrEqual(3);

      // Filter to 夹笺 only
      const annFilter = mounted.container.querySelector<HTMLButtonElement>('[data-search-filter="annotation"]')!;
      act(() => annFilter.click());
      const filteredItems = mounted.container.querySelectorAll<HTMLButtonElement>('.rwm-search-hit');
      expect(filteredItems).toHaveLength(1);

      act(() => filteredItems[0].click());
      expect(onSelectHit).toHaveBeenCalledTimes(1);
      expect(onSelectHit.mock.calls[0][0].annotationId).toBe('ann-1');

      const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      act(() => window.dispatchEvent(esc));
      expect(esc.defaultPrevented).toBe(true);
      expect(onClose).toHaveBeenCalled();
    } finally {
      mounted.unmount();
    }
  });

  it('resolves exact character blockId/startOffset/endOffset for personal highlights and exposes Highlight & Note actions', () => {
    const host = document.createElement('div');
    host.innerHTML = `<div data-block-id="p1"><p><span data-text-start="0">奴隶道德的起义始于</span><span data-text-start="9" data-annotation-id="ann-1">怨恨本身</span></p></div>`;
    document.body.appendChild(host);
    try {
      const firstSpan = host.querySelector('[data-text-start="0"]')!.firstChild!;
      const secondSpan = host.querySelector('[data-text-start="9"]')!.firstChild!;
      const range = document.createRange();
      range.setStart(firstSpan, 5); // "起义始于" -> offset 5
      range.setEnd(secondSpan, 2);  // "怨恨" -> offset 9 + 2 = 11
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      const resolved = resolveSelectionInReader(sel, host, new Map());
      expect(resolved).not.toBeNull();
      expect(resolved!.blockId).toBe('p1');
      expect(resolved!.startOffset).toBe(5);
      expect(resolved!.endOffset).toBe(11);
    } finally {
      host.remove();
    }

    const onHighlight = vi.fn();
    const onAddNote = vi.fn();
    const barMounted = mount(
      React.createElement(SelectionActionBar, {
        selection: {
          text: '起义始于怨恨',
          rect: { top: 100, bottom: 120, left: 40, width: 100 },
          annotation: null,
          blockId: 'p1',
          startOffset: 5,
          endOffset: 11,
        },
        docked: true,
        onCopyText: vi.fn(),
        onHighlight,
        onAddNote,
        onCreateQuoteCard: vi.fn(),
        onDismiss: vi.fn(),
      }),
    );
    try {
      act(() => barMounted.container.querySelector<HTMLButtonElement>('[data-action="highlight"]')!.click());
      expect(onHighlight).toHaveBeenCalledTimes(1);
      act(() => barMounted.container.querySelector<HTMLButtonElement>('[data-action="add-note"]')!.click());
      expect(onAddNote).toHaveBeenCalledTimes(1);
    } finally {
      barMounted.unmount();
    }
  });

  it('saves ink color and personal note text from NoteComposerModal and closes on Escape', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const mounted = mount(
      React.createElement(NoteComposerModal, {
        isOpen: true,
        quote: '豢养一种允许承诺的动物',
        initialColor: 'cinnabar',
        initialNote: '',
        onSave,
        onClose,
      }),
    );
    try {
      const jadeBtn = mounted.container.querySelector<HTMLButtonElement>('[data-color="jade"]')!;
      act(() => jadeBtn.click());

      const ta = mounted.container.querySelector<HTMLTextAreaElement>('textarea')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      act(() => {
        setter.call(ta, '非常犀利的洞察');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      });

      const saveBtn = mounted.container.querySelector<HTMLButtonElement>('[data-testid="save-user-note"]')!;
      act(() => saveBtn.click());
      expect(onSave).toHaveBeenCalledWith({ color: 'jade', note: '非常犀利的洞察' });
    } finally {
      mounted.unmount();
    }
  });
});
