import type { ReaderSettings } from '../types/rwm';

export interface QuoteCardLayoutParams {
  quote: string;
  commentary?: string;
  commentaryTitle?: string;
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  maxCharsPerLine: number;
}

export interface RenderQuoteCardParams {
  quote: string;
  commentary?: string;
  commentaryTitle?: string;
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  maxCharsPerLine?: number;
  theme?: ReaderSettings['theme'];
}

export interface QuoteCardLayout {
  canvasWidth: number;
  canvasHeight: number;
  paddingX: number;
  quoteFontSize: number;
  quoteLineHeight: number;
  quoteStartY: number;
  quoteLines: string[];
  quoteBottomY: number;
  commentaryTitle?: string;
  commentaryFontSize: number;
  commentaryLineHeight: number;
  commentaryBoxY: number;
  commentaryBoxHeight: number;
  commentaryStartY: number;
  commentaryLines: string[];
  bodyBottomY: number;
  footerY: number;
  bookTitleLines: string[];
  chapterTitleLines: string[];
}

// Kinsoku (行首禁则): closing, pause, dash, and stop punctuation that must not begin a wrapped line
const LINE_START_FORBIDDEN = new Set(
  Array.from('，。！？；：”’）—、》】」』〕〉…·.,!?;:)]}%'),
);

// Kinsoku (行尾禁则): opening brackets/quotes that should not dangle at line end
const LINE_END_FORBIDDEN = new Set(
  Array.from('“‘（《【「『〔〈([{'),
);

const CANVAS_WIDTH = 960;
const CONTENT_PADDING_X = 86;
const DEFAULT_MAX_CHARS_PER_LINE = 20;

const QUOTE_FONT_SIZE = 34;
const QUOTE_LINE_HEIGHT = 58;
const COMMENTARY_FONT_SIZE = 26;
const COMMENTARY_LINE_HEIGHT = 44;

function getCharVisualWeight(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  return code <= 0x7f ? 0.55 : 1;
}

function wrapSingleParagraph(paragraph: string, maxCharsPerLine: number): string[] {
  const chars = Array.from(paragraph);
  if (chars.length === 0) {
    return [];
  }

  const limit = Math.max(4, Math.floor(maxCharsPerLine));
  const lines: string[] = [];
  let i = 0;

  while (i < chars.length) {
    let end = i;
    let weight = 0;

    while (end < chars.length) {
      const nextWeight = getCharVisualWeight(chars[end]);
      if (end > i && weight + nextWeight > limit) {
        break;
      }
      weight += nextWeight;
      end += 1;
    }

    if (end < chars.length) {
      // Don't break Latin words unless a single word exceeds a whole line.
      const latin = /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/;
      if (latin.test(chars[end])) {
        let start = end;
        while (start > i && latin.test(chars[start - 1])) start--;
        if (start > i && chars.slice(i, start).join('').trim()) end = start;
      }
      // Check kinsoku: avoid starting the next line with forbidden punctuation
      let runEnd = end;
      while (runEnd < chars.length && LINE_START_FORBIDDEN.has(chars[runEnd])) {
        runEnd += 1;
      }
      const runLen = runEnd - end;

      if (runLen > 0) {
        if (runLen <= 2) {
          // Hang up to 2 punctuation chars (e.g. `，`, `。”`, `——`) cleanly on current line
          end = runEnd;
        } else {
          // Push down the preceding non-forbidden char so the next line carries the cluster
          let cut = end - 1;
          while (cut > i && LINE_START_FORBIDDEN.has(chars[cut])) {
            cut -= 1;
          }
          if (cut > i && !LINE_START_FORBIDDEN.has(chars[cut])) {
            end = cut;
          } else {
            // Degenerate run filling the whole line: keep cluster together so next line is clean
            end = runEnd;
          }
        }
      }

      // Avoid leaving opening quotes/brackets dangling at the end of a line
      if (end < chars.length && !LINE_START_FORBIDDEN.has(chars[end])) {
        let openCut = end;
        while (openCut - 1 > i && LINE_END_FORBIDDEN.has(chars[openCut - 1])) {
          openCut -= 1;
        }
        if (openCut > i && openCut < end) {
          end = openCut;
        }
      }
    }

    lines.push(chars.slice(i, end).join(''));
    i = end;
  }

  return lines;
}

function wrapCjkText(text: string, maxCharsPerLine: number): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const paragraphs = normalized.split('\n');
  if (paragraphs.length === 1) {
    return wrapSingleParagraph(paragraphs[0], maxCharsPerLine);
  }

  const allLines: string[] = [];
  paragraphs.forEach((para, idx) => {
    if (para.length > 0) {
      allLines.push(...wrapSingleParagraph(para, maxCharsPerLine));
    }
    if (idx < paragraphs.length - 1 && para.length > 0) {
      allLines.push('');
    }
  });
  return allLines;
}

function measureLinesHeight(lines: string[], lineHeight: number): number {
  let height = 0;
  for (const line of lines) {
    height += line === '' ? Math.round(lineHeight * 0.45) : lineHeight;
  }
  return height;
}

/**
 * Pure deterministic layout engine for Parchment Quote Cards.
 * Wraps CJK quote & optional companion commentary obeying kinsoku rules
 * and computes dynamic `canvasHeight` so the footer never collides with body text.
 */
export function layoutQuoteCardLines(params: QuoteCardLayoutParams): QuoteCardLayout {
  const maxChars = Math.max(4, Math.floor(params.maxCharsPerLine));
  const quoteLines = wrapCjkText(params.quote, maxChars);

  const hasCommentary = Boolean(params.commentary && params.commentary.trim().length > 0);
  const commentaryLines = hasCommentary
    ? wrapCjkText(params.commentary!, maxChars)
    : [];

  const titleLimit = Math.min(24, Math.max(14, maxChars + 2));
  const title = `《${params.bookTitle}》`;
  const attribution = params.author ? `${title} · ${params.author}` : title;
  const lines = wrapCjkText(attribution, titleLimit);
  const bookTitleLines = params.author && lines.length > 1
    ? [...wrapCjkText(title, titleLimit), ...wrapCjkText(params.author, titleLimit)]
    : lines;
  const chapterTitleLines = params.chapterTitle
    ? wrapCjkText(params.chapterTitle, Math.min(28, Math.max(16, maxChars + 4)))
    : [];

  const topPad = 88;
  const ornamentHeight = 68;
  const quoteStartY = topPad + ornamentHeight;
  const quoteHeight = Math.max(
    QUOTE_LINE_HEIGHT,
    measureLinesHeight(quoteLines, QUOTE_LINE_HEIGHT),
  );
  const quoteBottomY = quoteStartY + quoteHeight;

  let commentaryBoxY = quoteBottomY;
  let commentaryBoxHeight = 0;
  let commentaryStartY = quoteBottomY;
  let bodyBottomY = quoteBottomY;

  if (commentaryLines.length > 0) {
    const commentaryGapTop = 44;
    const boxPadTop = 32;
    const titleBlockHeight = 42;
    const boxPadBottom = 30;
    const commentaryTextHeight = measureLinesHeight(
      commentaryLines,
      COMMENTARY_LINE_HEIGHT,
    );

    commentaryBoxY = quoteBottomY + commentaryGapTop;
    commentaryStartY = commentaryBoxY + boxPadTop + titleBlockHeight;
    commentaryBoxHeight =
      boxPadTop + titleBlockHeight + commentaryTextHeight + boxPadBottom;
    bodyBottomY = commentaryBoxY + commentaryBoxHeight;
  }

  const footerGapTop = 58;
  const footerY = Math.max(420, bodyBottomY + footerGapTop);
  const footerBookHeight = Math.max(1, bookTitleLines.length) * 38;
  const footerChapterHeight = chapterTitleLines.length * 32;
  const footerContentHeight = 32 + footerBookHeight + footerChapterHeight + 24;
  const bottomPad = 152;

  const computedHeight = footerY + footerContentHeight + bottomPad;
  const canvasHeight = Math.max(760, Math.ceil(computedHeight));

  return {
    canvasWidth: CANVAS_WIDTH,
    canvasHeight,
    paddingX: CONTENT_PADDING_X,
    quoteFontSize: QUOTE_FONT_SIZE,
    quoteLineHeight: QUOTE_LINE_HEIGHT,
    quoteStartY,
    quoteLines,
    quoteBottomY,
    commentaryTitle: params.commentaryTitle,
    commentaryFontSize: COMMENTARY_FONT_SIZE,
    commentaryLineHeight: COMMENTARY_LINE_HEIGHT,
    commentaryBoxY,
    commentaryBoxHeight,
    commentaryStartY,
    commentaryLines,
    bodyBottomY,
    footerY,
    bookTitleLines,
    chapterTitleLines,
  };
}

const CARD_PALETTES = {
  parchment: {
    bgTop: '#fffef9', bgBottom: '#f0f5ed', ink: '#19352f', secondary: '#304d46',
    muted: '#546d65', line: '#bad0c6', sun: '#e77951', slipBg: '#dfefe6',
    accent: '#146455', grainColor: 'rgba(32, 80, 60, .025)',
  },
  xuan: {
    bgTop: '#ffffff', bgBottom: '#f1f6fc', ink: '#1c2d42', secondary: '#374e69',
    muted: '#546982', line: '#c8d9ec', sun: '#ea9167', slipBg: '#e3edf8',
    accent: '#365f90', grainColor: 'rgba(39, 64, 96, .025)',
  },
  night: {
    bgTop: '#172a32', bgBottom: '#122027', ink: '#e1ebe8', secondary: '#cadad5',
    muted: '#9eb8b5', line: '#385555', sun: '#ffcd8f', slipBg: '#203c40',
    accent: '#87ceba', grainColor: 'rgba(220, 239, 229, .025)',
  },
} satisfies Record<ReaderSettings['theme'], Record<string, string>>;

const SERIF_FONT_STACK =
  '"Rwm Serif", "Songti SC", "Noto Serif CJK SC", "SimSun", Georgia, serif';
const SANS_FONT_STACK =
  '"HarmonyOS Sans SC", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawPaperGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
): void {
  // Deterministic lightweight speckled paper fiber grain (zero external assets)
  ctx.save();
  ctx.fillStyle = color;
  let seed = 18870710;
  const count = Math.min(1800, Math.floor((width * height) / 700));
  for (let n = 0; n < count; n += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = seed % width;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = seed % height;
    const size = (seed & 1) === 0 ? 2 : 1;
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}

/**
 * Render a themed quote card onto an offscreen HTMLCanvasElement
 * and return its PNG data URL.
 */
export async function renderQuoteCardDataUrl(
  params: RenderQuoteCardParams,
): Promise<string> {
  const layout = layoutQuoteCardLines({
    quote: params.quote,
    commentary: params.commentary,
    commentaryTitle: params.commentaryTitle,
    bookTitle: params.bookTitle,
    author: params.author,
    chapterTitle: params.chapterTitle,
    maxCharsPerLine: params.maxCharsPerLine ?? DEFAULT_MAX_CHARS_PER_LINE,
  });

  const palette = CARD_PALETTES[params.theme ?? 'parchment'];
  const canvas = document.createElement('canvas');
  canvas.width = layout.canvasWidth;
  canvas.height = layout.canvasHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前环境无法创建画布上下文，无法生成摘录卡片。');
  }

  // Leave the page open on all four sides.
  const bgGradient = ctx.createLinearGradient(0, 0, 0, layout.canvasHeight);
  bgGradient.addColorStop(0, palette.bgTop);
  bgGradient.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight);

  drawPaperGrain(ctx, layout.canvasWidth, layout.canvasHeight, palette.grainColor);

  ctx.save();
  ctx.fillStyle = palette.accent;
  ctx.font = `700 108px ${SERIF_FONT_STACK}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('“', layout.paddingX - 48, 57);
  ctx.font = `600 25px ${SERIF_FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('伴读   /   书摘', layout.canvasWidth - layout.paddingX, 82);
  ctx.restore();

  // Primary quote text (serif, generous book line height)
  ctx.save();
  ctx.fillStyle = palette.ink;
  ctx.font = `400 ${layout.quoteFontSize}px ${SERIF_FONT_STACK}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  let cursorY = layout.quoteStartY;
  for (const line of layout.quoteLines) {
    if (line === '') {
      cursorY += Math.round(layout.quoteLineHeight * 0.45);
      continue;
    }
    ctx.fillText(line, layout.paddingX, cursorY, layout.canvasWidth - layout.paddingX * 2);
    cursorY += layout.quoteLineHeight;
  }
  ctx.restore();

  // Optional companion commentary ("伴读夹笺")
  if (layout.commentaryLines.length > 0) {
    const boxX = layout.paddingX;
    const boxW = layout.canvasWidth - layout.paddingX * 2;
    const boxY = layout.commentaryBoxY;
    const boxH = layout.commentaryBoxHeight;

    ctx.save();
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 24);
    ctx.fillStyle = palette.slipBg;
    ctx.fill();
    // Commentary title
    const headerLabel = layout.commentaryTitle?.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '') || '伴读夹笺';
    ctx.fillStyle = palette.accent;
    ctx.font = `600 24px ${SANS_FONT_STACK}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(headerLabel, boxX + 30, boxY + 28, boxW - 56);

    // Commentary wrapped lines
    ctx.fillStyle = palette.secondary;
    ctx.font = `400 ${layout.commentaryFontSize}px ${SANS_FONT_STACK}`;
    let noteY = layout.commentaryStartY;
    for (const line of layout.commentaryLines) {
      if (line === '') {
        noteY += Math.round(layout.commentaryLineHeight * 0.45);
        continue;
      }
      ctx.fillText(line, boxX + 30, noteY, boxW - 56);
      noteY += layout.commentaryLineHeight;
    }
    ctx.restore();
  }

  // Attribution and a low skyline drawn below the last line.
  ctx.save();
  ctx.strokeStyle = palette.line;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(layout.paddingX, layout.footerY);
  ctx.lineTo(layout.canvasWidth - layout.paddingX, layout.footerY);
  ctx.stroke();

  let metaY = layout.footerY + 30;
  ctx.fillStyle = palette.ink;
  ctx.font = `600 25px ${SERIF_FONT_STACK}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  for (const line of layout.bookTitleLines) {
    if (line === '') continue;
    ctx.fillText(line, layout.paddingX, metaY, layout.canvasWidth - layout.paddingX * 2 - 72);
    metaY += 38;
  }

  ctx.fillStyle = palette.muted;
  ctx.font = `400 21px ${SANS_FONT_STACK}`;
  for (const line of layout.chapterTitleLines) {
    if (line === '') continue;
    ctx.fillText(line, layout.paddingX, metaY, layout.canvasWidth - layout.paddingX * 2 - 72);
    metaY += 32;
  }

  const bottom = layout.canvasHeight;
  ctx.fillStyle = palette.sun;
  drawRoundedRect(ctx, 714, bottom - 144, 65, 65, 32.5);
  ctx.fill();
  const hills = [
    [42, 53, 60, 40, 42, 60, 47, 67, 55, 92, 74, 88, 119],
    [83, 72, 54, 45, 61, 54, 39, 60, 47, 59, 92, 69, 80],
    [52, 64, 40, 38, 20, 36, 21, 34, 41, 26, 31, 60, 47],
  ];
  ctx.fillStyle = palette.accent;
  hills.forEach((profile, layer) => {
    ctx.globalAlpha = .10 + layer * .08;
    ctx.beginPath();
    ctx.moveTo(0, bottom);
    for (let x = 0; x <= layout.canvasWidth; x += 2) {
      const t = x / layout.canvasWidth * (profile.length - 1);
      const i = Math.min(Math.floor(t), profile.length - 2);
      const height = profile[i] + (profile[i + 1] - profile[i]) * (t - i);
      const grain = Math.sin(.09 * x + layer) * 3 + Math.cos(.48 * x + layer) * 1.3;
      ctx.lineTo(x, bottom - height + grain);
    }
    ctx.lineTo(layout.canvasWidth, bottom);
    ctx.closePath();
    ctx.fill();
  });
  ctx.restore();

  const result = canvas.toDataURL('image/png');
  if (!result.startsWith('data:image/png;base64,')) {
    throw new Error('书摘过长，请长按其中一句带虚线的原文生成卡片。');
  }
  return result;
}
