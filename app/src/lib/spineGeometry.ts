import type { StoredBookSummary } from '../types/rwm';

export interface SpinePalette {
  id: string;
  bgGradient: string;
  coverGradient: string;
  isLight: boolean;
}

export interface SpineLayoutItem {
  bookId: string;
  widthPx: number;
  heightPx: number;
  palette: SpinePalette;
  leanDeg: number;
  transformOrigin: 'center bottom' | 'right bottom' | 'left bottom';
  marginLeftPx: number;
  marginRightPx: number;
}

/**
 * Eight museum-grade cloth/leather bookbinding tones matching the Apple Books
 * quiet-luxury shelf palette (6 dark with subtle gold foil, 2 light linen with dark deboss).
 */
export const SPINE_PALETTES: readonly SpinePalette[] = [
  {
    id: 'espresso-leather',
    bgGradient: 'linear-gradient(90deg, #3C281E 0%, #5A3F30 44%, #2D1C14 100%)',
    coverGradient: 'linear-gradient(135deg, #4E372A 0%, #2B1C14 100%)',
    isLight: false,
  },
  {
    id: 'celadon-linen',
    bgGradient: 'linear-gradient(90deg, #98ACA0 0%, #B7C7BD 46%, #81968A 100%)',
    coverGradient: 'linear-gradient(135deg, #526E61 0%, #2E463C 100%)',
    isLight: true,
  },
  {
    id: 'prussian-slate',
    bgGradient: 'linear-gradient(90deg, #2B4055 0%, #3E5A74 45%, #1F2F40 100%)',
    coverGradient: 'linear-gradient(135deg, #355069 0%, #1D2E3F 100%)',
    isLight: false,
  },
  {
    id: 'moss-cloth',
    bgGradient: 'linear-gradient(90deg, #3E5549 0%, #557263 45%, #2C3E35 100%)',
    coverGradient: 'linear-gradient(135deg, #476153 0%, #283A30 100%)',
    isLight: false,
  },
  {
    id: 'terracotta-cloth',
    bgGradient: 'linear-gradient(90deg, #6E3236 0%, #8C4449 45%, #522327 100%)',
    coverGradient: 'linear-gradient(135deg, #7C3B3F 0%, #4C2124 100%)',
    isLight: false,
  },
  {
    id: 'warm-taupe',
    bgGradient: 'linear-gradient(90deg, #665B50 0%, #817568 45%, #4E453D 100%)',
    coverGradient: 'linear-gradient(135deg, #6F6458 0%, #473F37 100%)',
    isLight: false,
  },
  {
    id: 'ivory-linen',
    bgGradient: 'linear-gradient(90deg, #D8D0C0 0%, #EBE5D8 46%, #C1B8A5 100%)',
    coverGradient: 'linear-gradient(135deg, #E8E1D2 0%, #CFC5B2 100%)',
    isLight: true,
  },
  {
    id: 'charcoal-slate',
    bgGradient: 'linear-gradient(90deg, #3D4952 0%, #546470 45%, #2C353C 100%)',
    coverGradient: 'linear-gradient(135deg, #475560 0%, #28323A 100%)',
    isLight: false,
  },
] as const;

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getSpinePalette(bookId: string): SpinePalette {
  return SPINE_PALETTES[hashString(bookId) % SPINE_PALETTES.length];
}

export function getBookWordCount(book: StoredBookSummary): number {
  return (book.manifest.chapters ?? []).reduce(
    (sum, ch) => sum + (ch.wordCount > 0 ? ch.wordCount : 0),
    0,
  );
}

export function formatWordCount(count: number): string {
  const safe = Math.max(0, Math.round(count));
  if (safe >= 10_000) {
    const wan = (safe / 10_000).toFixed(1).replace(/\.0$/, '');
    return `${wan}万字`;
  }
  return `${safe.toLocaleString('en-US')}字`;
}

function computeSpineWidthPx(wordCount: number): number {
  // Smooth logarithmic curve: ~3k words -> ~39px, ~100k words -> ~51px, ~300k+ -> 58px
  const normalized = Math.log10(Math.max(1500, wordCount) / 1500);
  const raw = 38 + normalized * 8.2;
  return Math.round(Math.min(58, Math.max(38, raw)));
}

function computeSpineHeightPx(bookId: string): number {
  // Subtle organic hardcover variation between 150px and 168px
  const offset = hashString(`${bookId}:height`) % 19;
  return 150 + offset;
}

/**
 * Computes physical layout geometry for a shelf tier.
 *
 * Anti-clipping invariants:
 * - Single-book tiers never lean (leanDeg === 0).
 * - Leaning books only appear on secondary tiers (rowIndex >= 1) when 2..5 books sit on the row.
 * - Positive leanDeg (leaning right toward neighbor) pivots strictly at `right bottom` so the
 *   bottom corner never sinks into the plank, and adds `marginRightPx = ceil(height * sin(θ))`
 *   so the upper edge rests flush against the neighbor with 0px penetration.
 * - Negative leanDeg (leaning left toward neighbor) mirrors this with `left bottom` + `marginLeftPx`.
 */
export function computeSpineRowLayout(
  books: StoredBookSummary[],
  rowIndex: number,
): SpineLayoutItem[] {
  const count = books.length;
  const allowLean = rowIndex >= 1 && count >= 2 && count <= 5;
  const leanFirstRight = allowLean && rowIndex % 2 === 1;
  const leanLastLeft = allowLean && rowIndex % 2 === 0;

  return books.map((book, idx) => {
    const widthPx = computeSpineWidthPx(getBookWordCount(book));
    const heightPx = computeSpineHeightPx(book.bookId);
    const palette = getSpinePalette(book.bookId);

    let leanDeg = 0;
    let transformOrigin: SpineLayoutItem['transformOrigin'] = 'center bottom';
    let marginLeftPx = 0;
    let marginRightPx = 0;

    if (leanFirstRight && idx === 0) {
      leanDeg = 6;
      transformOrigin = 'right bottom';
      marginRightPx = Math.ceil(heightPx * Math.sin((leanDeg * Math.PI) / 180));
    } else if (leanLastLeft && idx === count - 1) {
      leanDeg = -6;
      transformOrigin = 'left bottom';
      marginLeftPx = Math.ceil(heightPx * Math.sin((Math.abs(leanDeg) * Math.PI) / 180));
    }

    return {
      bookId: book.bookId,
      widthPx,
      heightPx,
      palette,
      leanDeg,
      transformOrigin,
      marginLeftPx,
      marginRightPx,
    };
  });
}
