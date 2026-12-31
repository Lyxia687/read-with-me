import { describe, expect, it } from 'vitest';
import { segmentParagraph } from '../lib/segmentParagraph';
import type { RwmAnnotation, StyleSpan } from '../types/rwm';

describe('segmentParagraph', () => {
  it('splits overlapping bold spans and adjacent annotations without losing a single character', () => {
    const text = '我们这些求知者对自己是一无所知的，这是很有道理的。总有一天会明白。';
    expect(text.length).toBe(33);

    const styles: StyleSpan[] = [
      { start: 2, end: 10, bold: true },
    ];
    const annotations: RwmAnnotation[] = [
      {
        id: 'ann-1',
        blockId: 'b1',
        startOffset: 5,
        endOffset: 18,
        exactQuote: text.slice(5, 18),
        layer1Title: '✨ 三秒人话',
        layer1: '第一条批注',
      },
      {
        id: 'ann-2',
        blockId: 'b1',
        startOffset: 18,
        endOffset: 25,
        exactQuote: text.slice(18, 25),
        layer1Title: '💡 一句话点破',
        layer1: '第二条批注',
      },
    ];

    const tokens = segmentParagraph(text, styles, annotations);

    expect(tokens.map((t) => t.text).join('')).toBe(text);
    expect(tokens).toEqual([
      {
        text: text.slice(0, 2),
        start: 0,
        end: 2,
        bold: false,
        italic: false,
        annotationId: undefined,
      },
      {
        text: text.slice(2, 5),
        start: 2,
        end: 5,
        bold: true,
        italic: false,
        annotationId: undefined,
      },
      {
        text: text.slice(5, 10),
        start: 5,
        end: 10,
        bold: true,
        italic: false,
        annotationId: 'ann-1',
      },
      {
        text: text.slice(10, 18),
        start: 10,
        end: 18,
        bold: false,
        italic: false,
        annotationId: 'ann-1',
      },
      {
        text: text.slice(18, 25),
        start: 18,
        end: 25,
        bold: false,
        italic: false,
        annotationId: 'ann-2',
      },
      {
        text: text.slice(25, 33),
        start: 25,
        end: 33,
        bold: false,
        italic: false,
        annotationId: undefined,
      },
    ]);
  });

  it('handles empty text, plain text without spans, and overlapping bold+italic+annotation ranges', () => {
    expect(segmentParagraph('')).toEqual([]);

    const plain = '纯文本段落。';
    expect(segmentParagraph(plain)).toEqual([
      {
        text: plain,
        start: 0,
        end: plain.length,
        bold: false,
        italic: false,
        annotationId: undefined,
      },
    ]);

    const mixed = 'ABCDEFGHIJ';
    const tokens = segmentParagraph(
      mixed,
      [
        { start: 0, end: 6, bold: true },
        { start: 3, end: 9, italic: true },
      ],
      [
        {
          id: 'ann-x',
          blockId: 'b2',
          startOffset: 2,
          endOffset: 8,
          exactQuote: mixed.slice(2, 8),
          layer1Title: '✨',
          layer1: '解读',
        },
      ],
    );

    expect(tokens.map((t) => t.text).join('')).toBe(mixed);
    expect(tokens).toEqual([
      { text: 'AB', start: 0, end: 2, bold: true, italic: false, annotationId: undefined },
      { text: 'C', start: 2, end: 3, bold: true, italic: false, annotationId: 'ann-x' },
      { text: 'DEF', start: 3, end: 6, bold: true, italic: true, annotationId: 'ann-x' },
      { text: 'GH', start: 6, end: 8, bold: false, italic: true, annotationId: 'ann-x' },
      { text: 'I', start: 8, end: 9, bold: false, italic: true, annotationId: undefined },
      { text: 'J', start: 9, end: 10, bold: false, italic: false, annotationId: undefined },
    ]);
  });
});
