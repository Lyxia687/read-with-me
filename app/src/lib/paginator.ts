export type SpreadMode = 'auto' | 'dual' | 'single' | 'scroll';
export type EffectiveSpread = 'dual' | 'single';

export interface BlockSpreadOffset {
  id: string;
  spreadIndex: number;
  endSpreadIndex?: number;
}

export interface SpreadMetrics {
  effectiveSpread: EffectiveSpread;
  columnCount: 1 | 2;
  columnGap: number;
  columnWidth: number;
  usableWidth: number;
  stridePx: number;
}

/**
 * Resolves whether the reader should display a dual-page book spread or single page.
 *
 * In `'auto'` mode, returns `'dual'` iff `viewportWidth >= 600` and the aspect ratio
 * `viewportWidth / Math.max(viewportHeight, 1) >= 0.72` — matching Huawei Mate X5's
 * 7.85" ~8:7.1 unfolded inner display while keeping the tall ~20.9:9 outer display `'single'`.
 */
export function resolveEffectiveSpread(
  viewportWidth: number,
  viewportHeight: number,
  mode: SpreadMode,
): EffectiveSpread {
  if (mode === 'dual') return 'dual';
  if (mode === 'single' || mode === 'scroll') return 'single';

  const ratio = viewportWidth / Math.max(viewportHeight, 1);
  if (viewportWidth >= 600 && ratio >= 0.72) {
    return 'dual';
  }
  return 'single';
}

/**
 * Finds the exact spread containing `anchorBlockId` after a layout reflow
 * (such as Mate X5 fold/unfold, font-size change, or inline slip expansion),
 * preserving within-block sub-spread position for multi-spread paragraphs,
 * falling back to `fallbackRatio` and clamping safely within `[0, totalSpreads - 1]`.
 */
export function computeAnchoredSpreadIndex(
  blockOffsets: BlockSpreadOffset[],
  anchorBlockId: string | null,
  fallbackRatio: number,
  totalSpreads: number,
  anchorSubSpreadRatio = 0,
): number {
  const maxIndex = Math.max(0, Math.floor(totalSpreads) - 1);
  if (maxIndex === 0) {
    return 0;
  }

  if (anchorBlockId) {
    const matched = blockOffsets.find((entry) => entry.id === anchorBlockId);
    if (matched && Number.isFinite(matched.spreadIndex)) {
      const start = Math.min(maxIndex, Math.max(0, Math.floor(matched.spreadIndex)));
      const rawEnd =
        matched.endSpreadIndex !== undefined && Number.isFinite(matched.endSpreadIndex)
          ? Math.min(maxIndex, Math.max(start, Math.floor(matched.endSpreadIndex)))
          : start;
      const span = rawEnd - start;
      if (span > 0 && Number.isFinite(anchorSubSpreadRatio) && anchorSubSpreadRatio > 0) {
        const clampedSub = Math.min(1, Math.max(0, anchorSubSpreadRatio));
        return Math.min(maxIndex, Math.max(start, start + Math.round(clampedSub * span)));
      }
      return start;
    }
  }

  const safeRatio = Number.isFinite(fallbackRatio)
    ? Math.min(1, Math.max(0, fallbackRatio))
    : 0;
  return Math.min(maxIndex, Math.max(0, Math.round(safeRatio * maxIndex)));
}

/**
 * Computes exact integer pixel column geometry so translating by `-spreadIndex * stridePx`
 * never accumulates sub-pixel drift across 80+ spreads.
 */
export function computeSpreadMetrics(
  availableWidth: number,
  effectiveSpread: EffectiveSpread,
  columnGap: number,
): SpreadMetrics {
  const safeGap = Math.max(0, Math.floor(columnGap));
  const fallbackWidth = effectiveSpread === 'dual' ? 756 : 360;
  const rawWidth =
    Number.isFinite(availableWidth) && availableWidth > 0
      ? availableWidth
      : fallbackWidth;

  if (effectiveSpread === 'dual') {
    const columnWidth = Math.max(120, Math.floor((rawWidth - safeGap) / 2));
    const usableWidth = columnWidth * 2 + safeGap;
    return {
      effectiveSpread,
      columnCount: 2,
      columnGap: safeGap,
      columnWidth,
      usableWidth,
      stridePx: usableWidth + safeGap,
    };
  }

  const columnWidth = Math.max(160, Math.floor(rawWidth));
  return {
    effectiveSpread,
    columnCount: 1,
    columnGap: safeGap,
    columnWidth,
    usableWidth: columnWidth,
    stridePx: columnWidth + safeGap,
  };
}

/**
 * Estimates total spreads from the multi-column track's `scrollWidth` while tolerating
 * minor sub-pixel/shadow overhang without creating phantom trailing blank spreads.
 */
export function estimateTotalSpreads(
  scrollWidth: number,
  metrics: SpreadMetrics,
): number {
  const tolerancePx = 8;
  if (
    metrics.stridePx <= 0 ||
    !Number.isFinite(scrollWidth) ||
    scrollWidth <= metrics.usableWidth + tolerancePx
  ) {
    return 1;
  }

  const adjustedWidth = Math.max(0, scrollWidth - tolerancePx);
  return Math.max(
    1,
    Math.ceil((adjustedWidth + metrics.columnGap) / metrics.stridePx),
  );
}

/**
 * Maps a block's untransformed horizontal offset within the multi-column track
 * to its 0-based spread index.
 */
export function offsetLeftToSpreadIndex(
  localOffsetLeft: number,
  stridePx: number,
): number {
  if (stridePx <= 0 || !Number.isFinite(localOffsetLeft)) {
    return 0;
  }
  return Math.max(0, Math.floor((localOffsetLeft + 6) / stridePx));
}
