import type { AnchorDetail } from '../types/rwm';
import { computeAnchoredSpreadIndex, offsetLeftToSpreadIndex, type BlockSpreadOffset } from './paginator';

export interface ReadingAnchor extends AnchorDetail {
  anchorBlockId: string | null;
}

export interface MeasuredBlock extends BlockSpreadOffset {
  node: HTMLElement;
  endSpreadIndex: number;
}

// Use track-relative coordinates even while the track is translated on a later page.
export function measureBlocks(track: HTMLElement, stride: number): MeasuredBlock[] {
  const origin = track.getBoundingClientRect();
  return Array.from(track.querySelectorAll<HTMLElement>('[data-block-id]'), (node) => {
    const rects = node.getClientRects();
    const first = rects[0] ?? node.getBoundingClientRect();
    const last = rects[rects.length - 1] ?? first;
    const spreadIndex = offsetLeftToSpreadIndex(origin.width ? first.left - origin.left : node.offsetLeft, stride);
    return {
      id: node.dataset.blockId!,
      node,
      spreadIndex,
      endSpreadIndex: Math.max(spreadIndex, offsetLeftToSpreadIndex(last.left - origin.left, stride)),
    };
  });
}

function characterSpread(text: Text, index: number, left: number, stride: number): number {
  const range = document.createRange();
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  const rect = range.getClientRects()[0];
  return rect ? offsetLeftToSpreadIndex(rect.left - left, stride) : -1;
}

// Binary search only the token straddling the page break. A chapter can have
// tens of thousands of characters, so avoid splitting it into per-character DOM nodes.
export function anchorAtSpread(
  blocks: MeasuredBlock[], spread: number, track: HTMLElement, stride: number,
): ReadingAnchor {
  const block = blocks.find(b => b.spreadIndex <= spread && b.endSpreadIndex >= spread);
  if (!block) return { anchorBlockId: null };
  const anchor = { anchorBlockId: block.id };
  if (spread === block.spreadIndex) return anchor;
  const left = track.getBoundingClientRect().left;
  for (const token of block.node.querySelectorAll<HTMLElement>('[data-text-start]')) {
    const text = token.firstChild;
    if (!(text instanceof Text) || !text.length) continue;
    const rects = token.getClientRects();
    if (!rects.length || offsetLeftToSpreadIndex(rects[rects.length - 1].left - left, stride) < spread) continue;
    if (offsetLeftToSpreadIndex(rects[0].left - left, stride) > spread) break;
    let low = 0;
    let high = text.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (characterSpread(text, mid, left, stride) < spread) low = mid + 1;
      else high = mid;
    }
    if (characterSpread(text, low, left, stride) === spread) {
      return { ...anchor, anchorOffset: Number(token.dataset.textStart) + low };
    }
  }
  // Recaps and very long slips can occupy an entire page without any source text.
  return { ...anchor, anchorSubSpreadRatio: (spread - block.spreadIndex) / (block.endSpreadIndex - block.spreadIndex) };
}

export function spreadForAnchor(
  blocks: MeasuredBlock[], anchor: ReadingAnchor, track: HTMLElement, stride: number,
  pageRatio: number, count: number,
): number {
  const { anchorBlockId, anchorOffset, anchorSubSpreadRatio } = anchor;
  if (anchorOffset) {
    const block = blocks.find(b => b.id === anchorBlockId);
    if (block && block.endSpreadIndex > block.spreadIndex) {
      for (const token of block.node.querySelectorAll<HTMLElement>('[data-text-start]')) {
        const text = token.firstChild;
        const local = anchorOffset - Number(token.dataset.textStart);
        if (!(text instanceof Text) || local < 0 || local >= text.length) continue;
        const spread = characterSpread(text, local, track.getBoundingClientRect().left, stride);
        if (spread >= 0) return Math.min(count - 1, spread);
      }
    }
  }
  return computeAnchoredSpreadIndex(blocks, anchorBlockId, pageRatio, count, anchorSubSpreadRatio);
}
