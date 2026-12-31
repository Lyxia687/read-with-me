import type { RwmChapter, UserNote } from '../types/rwm';

export type BookSearchHitKind = 'text' | 'annotation' | 'note';

export interface BookSearchHit {
  id: string;
  kind: BookSearchHitKind;
  chapterId: string;
  chapterTitle: string;
  blockId: string;
  matchOffset: number;
  snippet: string;
  matchStart: number;
  matchLength: number;
  badgeLabel: string;
  annotationId?: string;
  userNoteId?: string;
}

export interface BookSearchOptions {
  kind?: 'all' | BookSearchHitKind;
  maxResults?: number;
}

const DEFAULT_MAX_RESULTS = 80;

function buildContextSnippet(
  source: string,
  index: number,
  matchLen: number,
  radius = 28,
): { snippet: string; matchStart: number; matchLength: number } {
  const start = Math.max(0, index - radius);
  const end = Math.min(source.length, index + matchLen + radius + 12);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  const snippet = `${prefix}${source.slice(start, end)}${suffix}`;
  return {
    snippet,
    matchStart: index - start + prefix.length,
    matchLength: matchLen,
  };
}

export function searchBook(
  chapters: RwmChapter[],
  userNotes: UserNote[],
  rawQuery: string,
  options?: BookSearchOptions,
): BookSearchHit[] {
  const query = rawQuery.trim();
  if (!query) return [];

  const qLower = query.toLowerCase();
  const filterKind = options?.kind ?? 'all';
  const limit = Math.max(1, options?.maxResults ?? DEFAULT_MAX_RESULTS);
  const hits: BookSearchHit[] = [];

  for (const chapter of chapters) {
    for (const block of chapter.blocks ?? []) {
      if (hits.length >= limit) return hits;

      if ((filterKind === 'all' || filterKind === 'text') && block.text) {
        const textLower = block.text.toLowerCase();
        const idx = textLower.indexOf(qLower);
        if (idx >= 0) {
          const ctx = buildContextSnippet(block.text, idx, query.length);
          hits.push({
            id: `text:${chapter.id}:${block.id}:${idx}`,
            kind: 'text',
            chapterId: chapter.id,
            chapterTitle: chapter.title,
            blockId: block.id,
            matchOffset: idx,
            badgeLabel: '原文',
            ...ctx,
          });
        }
      }

      if (filterKind === 'all' || filterKind === 'annotation') {
        for (const ann of block.annotations ?? []) {
          if (hits.length >= limit) return hits;
          const combined = [ann.layer1Title, ann.layer1, ann.layer2 ?? '']
            .filter(Boolean)
            .join(' · ');
          const idx = combined.toLowerCase().indexOf(qLower);
          if (idx >= 0) {
            const ctx = buildContextSnippet(combined, idx, query.length);
            hits.push({
              id: `ann:${chapter.id}:${ann.id}`,
              kind: 'annotation',
              chapterId: chapter.id,
              chapterTitle: chapter.title,
              blockId: block.id,
              matchOffset: ann.startOffset,
              badgeLabel: '夹笺',
              annotationId: ann.id,
              ...ctx,
            });
          }
        }
      }
    }
  }

  if (filterKind === 'all' || filterKind === 'note') {
    for (const note of userNotes) {
      if (hits.length >= limit) break;
      const combined = [note.note ?? '', note.quote].filter(Boolean).join(' · ');
      const idx = combined.toLowerCase().indexOf(qLower);
      if (idx >= 0) {
        const ctx = buildContextSnippet(combined, idx, query.length);
        hits.push({
          id: `note:${note.id}`,
          kind: 'note',
          chapterId: note.chapterId,
          chapterTitle: note.chapterTitle,
          blockId: note.blockId,
          matchOffset: note.startOffset,
          badgeLabel: '笔记',
          userNoteId: note.id,
          ...ctx,
        });
      }
    }
  }

  return hits;
}
