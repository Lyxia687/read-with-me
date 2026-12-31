import type {
  HighlightColor,
  ParagraphToken,
  RwmAnnotation,
  StyleSpan,
  UserNote,
} from '../types/rwm';

function clampOffset(offset: number, length: number): number {
  if (!Number.isFinite(offset)) return 0;
  const intOffset = Math.trunc(offset);
  if (intOffset < 0) return 0;
  if (intOffset > length) return length;
  return intOffset;
}

/**
 * Segment a paragraph string into non-overlapping contiguous tokens using a
 * boundary-point sweep across inline `StyleSpan`s, `RwmAnnotation` ranges,
 * and optional personal `UserNote` highlights.
 */
export function segmentParagraph(
  text: string,
  styles?: StyleSpan[],
  annotations?: RwmAnnotation[],
  userNotes?: UserNote[],
): ParagraphToken[] {
  const len = text.length;
  if (len === 0) {
    return [];
  }

  const boundaries = new Set<number>([0, len]);

  const validStyles: Array<{ start: number; end: number; bold: boolean; italic: boolean }> = [];
  if (styles) {
    for (const span of styles) {
      const start = clampOffset(span.start, len);
      const end = clampOffset(span.end, len);
      if (start < end && (span.bold || span.italic)) {
        validStyles.push({
          start,
          end,
          bold: Boolean(span.bold),
          italic: Boolean(span.italic),
        });
        boundaries.add(start);
        boundaries.add(end);
      }
    }
  }

  const validAnnotations: Array<{ id: string; start: number; end: number }> = [];
  if (annotations) {
    for (const ann of annotations) {
      const start = clampOffset(ann.startOffset, len);
      const end = clampOffset(ann.endOffset, len);
      if (start < end) {
        validAnnotations.push({ id: ann.id, start, end });
        boundaries.add(start);
        boundaries.add(end);
      }
    }
  }

  const validNotes: Array<{ id: string; color: HighlightColor; start: number; end: number }> = [];
  if (userNotes) {
    for (const note of userNotes) {
      const start = clampOffset(note.startOffset, len);
      const end = clampOffset(note.endOffset, len);
      if (start < end) {
        validNotes.push({ id: note.id, color: note.color, start, end });
        boundaries.add(start);
        boundaries.add(end);
      }
    }
  }

  const sortedPoints = Array.from(boundaries).sort((a, b) => a - b);
  const tokens: ParagraphToken[] = [];

  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const start = sortedPoints[i];
    const end = sortedPoints[i + 1];
    if (start >= end) {
      continue;
    }

    let bold = false;
    let italic = false;
    for (const s of validStyles) {
      if (s.start <= start && end <= s.end) {
        if (s.bold) bold = true;
        if (s.italic) italic = true;
      }
    }

    let annotationId: string | undefined;
    for (const a of validAnnotations) {
      if (a.start <= start && end <= a.end) {
        annotationId = a.id;
        break;
      }
    }

    let userNoteId: string | undefined;
    let userNoteColor: HighlightColor | undefined;
    for (const n of validNotes) {
      if (n.start <= start && end <= n.end) {
        userNoteId = n.id;
        userNoteColor = n.color;
        break;
      }
    }

    tokens.push({
      text: text.slice(start, end),
      start,
      end,
      bold,
      italic,
      annotationId,
      userNoteId,
      userNoteColor,
    });
  }

  return tokens;
}
