import type { ReadingAnchor } from './readingAnchor';

export interface ScrollPoint extends ReadingAnchor {
  inset: number;
  noteId?: string;
}

export function scrollRatio(clip: HTMLElement): number {
  const distance = clip.scrollHeight - clip.clientHeight;
  return distance > 0 ? Math.min(1, Math.max(0, clip.scrollTop / distance)) : 0;
}

function firstMatch(length: number, matches: (index: number) => boolean): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (matches(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

function characterBox(text: Text, index: number): DOMRect | undefined {
  const range = document.createRange();
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  return range.getClientRects?.()[0];
}

// Measure a real source character, not a fraction of the chapter. Opening
// many notes changes the height above that character by thousands of pixels.
export function captureScrollPoint(clip: HTMLElement, track: HTMLElement): ScrollPoint | null {
  if (!clip.clientHeight) return null;
  const top = clip.getBoundingClientRect().top;
  const line = top + 62;
  const blocks = track.querySelectorAll<HTMLElement>('[data-block-id]');
  const block = blocks[firstMatch(blocks.length, i => blocks[i].getBoundingClientRect().bottom > line)];
  if (!block) return null;
  const anchorBlockId = block.dataset.blockId!;
  const parts = block.querySelectorAll<HTMLElement>('[data-text-start], [data-slip-id]');
  const part = parts[firstMatch(parts.length, i => parts[i].getBoundingClientRect().bottom > line)];
  if (part?.dataset.slipId) {
    return {
      anchorBlockId, anchorOffset: Number(part.dataset.sourceOffset),
      noteId: part.dataset.slipId, inset: part.getBoundingClientRect().top - top,
    };
  }
  const text = part?.firstChild;
  if (text instanceof Text && text.length) {
    const i = firstMatch(text.length, pos => (characterBox(text, pos)?.bottom ?? 0) > line);
    if (i < text.length) {
      const box = characterBox(text, i);
      if (box) return { anchorBlockId, anchorOffset: Number(part.dataset.textStart) + i, inset: box.top - top };
    }
  }
  return { anchorBlockId, inset: block.getBoundingClientRect().top - top };
}

export function anchorBox(track: HTMLElement, anchor: ReadingAnchor, noteId?: string): DOMRect | undefined {
  const block = Array.from(track.querySelectorAll<HTMLElement>('[data-block-id]'))
    .find(node => node.dataset.blockId === anchor.anchorBlockId);
  if (!block) return undefined;
  if (noteId) {
    const note = Array.from(block.querySelectorAll<HTMLElement>('[data-slip-id]'))
      .find(node => node.dataset.slipId === noteId);
    if (note) return note.getBoundingClientRect();
  }
  if (anchor.anchorOffset != null) {
    for (const token of block.querySelectorAll<HTMLElement>('[data-text-start]')) {
      const text = token.firstChild;
      const local = anchor.anchorOffset - Number(token.dataset.textStart);
      if (text instanceof Text && local >= 0 && local < text.length) return characterBox(text, local);
    }
  }
  return block.getBoundingClientRect();
}

export function restoreScrollPoint(
  clip: HTMLElement, track: HTMLElement, point: ScrollPoint, ratio: number,
): void {
  const rect = anchorBox(track, point, point.noteId);
  if (!rect || (ratio === 0 && point.anchorBlockId === track.querySelector<HTMLElement>('[data-block-id]')?.dataset.blockId &&
    !point.anchorOffset && !point.noteId)) {
    clip.scrollTop = ratio * (clip.scrollHeight - clip.clientHeight);
    return;
  }
  // After unfolding, a long card may be shorter than the previous inset.
  const inset = point.noteId
    ? Math.max(86 - rect.height, Math.min(point.inset, clip.clientHeight - 72))
    : Math.min(point.inset, clip.clientHeight - 72);
  clip.scrollTop += rect.top - clip.getBoundingClientRect().top - inset;
}
