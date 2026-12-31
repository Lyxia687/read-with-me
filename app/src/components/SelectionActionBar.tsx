import React, { useEffect } from 'react';
import { Copy, BookOpenText, Highlighter, PenLine, Quote, X } from 'lucide-react';
import type { RwmAnnotation } from '../types/rwm';
import { isAndroidNativePlatform } from '../lib/nativeBridge';

export interface ActiveTextSelection {
  text: string;
  rect: {
    top: number;
    bottom: number;
    left: number;
    width: number;
  };
  annotation: RwmAnnotation | null;
  blockId?: string;
  startOffset?: number;
  endOffset?: number;
}

export interface SelectionActionBarProps {
  selection: ActiveTextSelection | null;
  docked?: boolean;
  onCopyText: () => void;
  onCopyWithNote?: () => void;
  onHighlight?: () => void;
  onAddNote?: () => void;
  onCreateQuoteCard: () => void;
  onDismiss: () => void;
}

function closestElement(node: Node | null): HTMLElement | null {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE
    ? (node as HTMLElement)
    : node.parentElement;
}

function rangeIntersectsElement(range: Range, el: HTMLElement): boolean {
  if (typeof range.intersectsNode === 'function') {
    try {
      return range.intersectsNode(el);
    } catch {
      // Fallback below
    }
  }
  const elRange = document.createRange();
  elRange.selectNodeContents(el);
  return (
    range.compareBoundaryPoints(Range.END_TO_START, elRange) < 0 &&
    range.compareBoundaryPoints(Range.START_TO_END, elRange) > 0
  );
}

function getTokenRange(span: HTMLElement): { start: number; end: number } | null {
  const base = Number(span.dataset.textStart);
  if (!Number.isFinite(base)) return null;
  const len = span.textContent?.length ?? 0;
  return { start: base, end: base + len };
}

function findFirstTokenIn(node: Node): HTMLElement | null {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement;
    if (el.hasAttribute('data-text-start')) return el;
    return el.querySelector<HTMLElement>('[data-text-start]');
  }
  return null;
}

function findLastTokenIn(node: Node): HTMLElement | null {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement;
    if (el.hasAttribute('data-text-start')) return el;
    const all = el.querySelectorAll<HTMLElement>('[data-text-start]');
    return all.length > 0 ? all[all.length - 1] : null;
  }
  return null;
}

function computeOffsetInBlock(
  node: Node,
  offset: number,
  blockEl: HTMLElement,
): number | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const tokenSpan = node.parentElement?.closest<HTMLElement>('[data-text-start]');
    if (tokenSpan && blockEl.contains(tokenSpan)) {
      const base = Number(tokenSpan.dataset.textStart);
      if (Number.isFinite(base)) return base + offset;
    }
    return null;
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement;
    const directSpan = el.closest<HTMLElement>('[data-text-start]');
    if (directSpan && blockEl.contains(directSpan)) {
      const r = getTokenRange(directSpan);
      if (!r) return null;
      if (offset <= 0) return r.start;
      if (offset >= el.childNodes.length) return r.end;
      let acc = 0;
      for (let i = 0; i < offset; i += 1) {
        acc += el.childNodes[i]?.textContent?.length ?? 0;
      }
      return r.start + acc;
    }

    // Container element endpoint (e.g. triple-click selecting a whole <p> or block)
    if (blockEl.contains(el)) {
      const children = el.childNodes;
      for (let i = Math.max(0, offset); i < children.length; i += 1) {
        const firstTok = findFirstTokenIn(children[i]);
        if (firstTok) {
          const r = getTokenRange(firstTok);
          if (r) return r.start;
        }
      }
      for (let i = Math.min(offset - 1, children.length - 1); i >= 0; i -= 1) {
        const lastTok = findLastTokenIn(children[i]);
        if (lastTok) {
          const r = getTokenRange(lastTok);
          if (r) return r.end;
        }
      }
    }
  }
  return null;
}

/**
 * Inspects a live DOM `Selection` inside the reading container.
 * Returns null if collapsed, whitespace-only, or outside the reading body.
 * Resolves exact character offsets within a single paragraph block for personal highlights,
 * and detects overlapping AI annotations even across token boundaries.
 */
export function resolveSelectionInReader(
  selection: Selection | null,
  container: HTMLElement | null,
  annotationMap: Map<string, RwmAnnotation>,
): ActiveTextSelection | null {
  if (!selection || !container || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }

  const text = selection.toString().trim();
  if (!text) return null;

  const range = selection.getRangeAt(0);
  const startEl = closestElement(range.startContainer);
  const endEl = closestElement(range.endContainer);
  if (!startEl || !endEl) return null;
  if (!container.contains(startEl) || !container.contains(endEl)) return null;
  if (startEl.closest('button') && endEl.closest('button')) return null;

  let matchedAnnotation: RwmAnnotation | null = null;
  const directStart = startEl.closest<HTMLElement>('[data-annotation-id]')?.dataset.annotationId;
  const directEnd = endEl.closest<HTMLElement>('[data-annotation-id]')?.dataset.annotationId;
  if (directStart && annotationMap.has(directStart)) {
    matchedAnnotation = annotationMap.get(directStart) ?? null;
  } else if (directEnd && annotationMap.has(directEnd)) {
    matchedAnnotation = annotationMap.get(directEnd) ?? null;
  } else if (annotationMap.size > 0) {
    const spans = container.querySelectorAll<HTMLElement>('[data-annotation-id]');
    for (const span of spans) {
      const id = span.dataset.annotationId;
      if (id && annotationMap.has(id) && rangeIntersectsElement(range, span)) {
        matchedAnnotation = annotationMap.get(id) ?? null;
        break;
      }
    }
  }

  // Resolve exact block offsets when selection stays inside a single paragraph block (not inside a slip)
  let blockId: string | undefined;
  let startOffset: number | undefined;
  let endOffset: number | undefined;
  if (!startEl.closest('[data-slip-id]') && !endEl.closest('[data-slip-id]')) {
    const startBlock = startEl.closest<HTMLElement>('[data-block-id]');
    const endBlock = endEl.closest<HTMLElement>('[data-block-id]');
    if (startBlock && endBlock && startBlock === endBlock && startBlock.dataset.blockId) {
      const sOff = computeOffsetInBlock(range.startContainer, range.startOffset, startBlock);
      const eOff = computeOffsetInBlock(range.endContainer, range.endOffset, startBlock);
      if (sOff !== null && eOff !== null && eOff > sOff) {
        blockId = startBlock.dataset.blockId;
        startOffset = sOff;
        endOffset = eOff;
      }
    }
  }

  const rawRect =
    typeof range.getBoundingClientRect === 'function'
      ? range.getBoundingClientRect()
      : startEl.getBoundingClientRect();

  return {
    text,
    rect: {
      top: rawRect.top,
      bottom: rawRect.bottom,
      left: rawRect.left,
      width: rawRect.width,
    },
    annotation: matchedAnnotation,
    blockId,
    startOffset,
    endOffset,
  };
}

function shouldDockToBottom(explicitDocked?: boolean): boolean {
  if (typeof explicitDocked === 'boolean') return explicitDocked;
  if (isAndroidNativePlatform()) return true;
  if (typeof window !== 'undefined') {
    if (window.innerWidth > 0 && window.innerWidth <= 520) return true;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(pointer: coarse)').matches;
    }
  }
  return false;
}

export const SelectionActionBar: React.FC<SelectionActionBarProps> = ({
  selection,
  docked,
  onCopyText,
  onCopyWithNote,
  onHighlight,
  onAddNote,
  onCreateQuoteCard,
  onDismiss,
}) => {
  useEffect(() => {
    if (!selection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onDismiss();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selection, onDismiss]);

  if (!selection) return null;

  const canHighlight = Boolean(
    selection.blockId &&
      typeof selection.startOffset === 'number' &&
      typeof selection.endOffset === 'number' &&
      selection.endOffset > selection.startOffset,
  );

  const isDocked = shouldDockToBottom(docked);
  let floatingStyle: React.CSSProperties | undefined;

  if (!isDocked && typeof window !== 'undefined') {
    const vw = window.innerWidth || 800;
    const actionCount =
      3 +
      (selection.annotation && onCopyWithNote ? 1 : 0) +
      (canHighlight && onHighlight ? 1 : 0) +
      (canHighlight && onAddNote ? 1 : 0);
    const estHalfWidth = Math.min(
      Math.max(120, vw / 2 - 12),
      Math.max(180, actionCount * 40),
    );
    const centerX = selection.rect.left + selection.rect.width / 2;
    const clampedX = Math.min(vw - estHalfWidth, Math.max(estHalfWidth, centerX));
    const placeBelow = selection.rect.top < 78;
    const topPx = placeBelow
      ? Math.min((window.innerHeight || 720) - 64, selection.rect.bottom + 10)
      : Math.max(12, selection.rect.top - 52);
    floatingStyle = {
      left: `${clampedX}px`,
      top: `${topPx}px`,
    };
  }

  return (
    <div
      className={`rwm-selection-bar ${isDocked ? 'is-docked' : 'is-floating'}`}
      style={floatingStyle}
      role="toolbar"
      aria-label="选中文字操作"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="rwm-selection-btn"
        data-action="copy-text"
        onClick={onCopyText}
      >
        <Copy size={14} strokeWidth={1.7} />
        <span>复制</span>
      </button>

      {selection.annotation && onCopyWithNote && (
        <>
          <span className="rwm-selection-divider" aria-hidden="true" />
          <button
            type="button"
            className="rwm-selection-btn"
            data-action="copy-with-note"
            onClick={onCopyWithNote}
          >
            <BookOpenText size={14} strokeWidth={1.7} />
            <span>含解读</span>
          </button>
        </>
      )}

      {canHighlight && onHighlight && (
        <>
          <span className="rwm-selection-divider" aria-hidden="true" />
          <button
            type="button"
            className="rwm-selection-btn"
            data-action="highlight"
            onClick={onHighlight}
          >
            <Highlighter size={14} strokeWidth={1.7} />
            <span>划线</span>
          </button>
        </>
      )}

      {canHighlight && onAddNote && (
        <>
          <span className="rwm-selection-divider" aria-hidden="true" />
          <button
            type="button"
            className="rwm-selection-btn"
            data-action="add-note"
            onClick={onAddNote}
          >
            <PenLine size={14} strokeWidth={1.7} />
            <span>记一笔</span>
          </button>
        </>
      )}

      <span className="rwm-selection-divider" aria-hidden="true" />

      <button
        type="button"
        className="rwm-selection-btn"
        data-action="quote-card"
        onClick={onCreateQuoteCard}
      >
        <Quote size={14} strokeWidth={1.7} />
        <span>书摘卡</span>
      </button>

      <span className="rwm-selection-divider" aria-hidden="true" />

      <button
        type="button"
        className="rwm-selection-btn is-icon-only"
        aria-label="关闭选中工具条"
        onClick={onDismiss}
      >
        <X size={14} strokeWidth={1.8} />
      </button>
    </div>
  );
};

export default SelectionActionBar;
