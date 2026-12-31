import { describe, expect, it, vi } from 'vitest';
import {
  layoutQuoteCardLines,
  renderQuoteCardDataUrl,
} from '../lib/quoteCardCanvas';

const FORBIDDEN_LINE_START = /^[，。！？；：”’）—、》】]/;

// 460+ character unspaced Nietzsche-style passage rich in CJK punctuation (，。！？；：”’）—、》】)
const LONG_NIETZSCHE_QUOTE =
  '我们这些求知者对自己是一无所知的，这是很有道理的：我们从来没有寻找过自己——那么我们有朝一日又怎么可能发现自己呢？人们说得很有道理：“你的财宝在哪里，你的心也在哪里”；我们的财宝就在我们认识的蜂巢里。我们作为天生的带翼动物与精神采蜜者，始终只向着那个方向飞去，心里真正挂念的只有一件事——把某些东西“带回家里去”。至于生活中的其余一切，也就是所谓“经历”，我们中间有谁对此真正认真过呢？或者说，有谁为此留出过足够的时间呢？我担心，对于这些事情，我们从来就没有真正“专心致志”过：我们的心恰恰不在那里——甚至连耳朵也不在那里！相反，正如一个沉浸于神圣沉思中的人，当正午十二点的洪亮钟声在耳边震响时，猛然惊醒过来，忍不住问自己：“刚才到底敲了什么钟？”——同样，我们有时也会在事后揉着耳朵，带着几分惊愕、几分窘迫自问道：“我们刚才究竟经历了什么？更进一步说：我们究竟是谁？”于是，我们在事后才开始数那十二下颤抖的钟声（那是我们生命、我们存在、我们感受的钟声）——唉，偏偏还数错了！我们必然对自己保持陌生，我们无法理解自己，我们不得不在自己身上弄错，这句话对我们永远适用：“每个人都离自己最远”——对于我们自己，我们从来都不是“求知者”！';

// 120+ character companion layer1 commentary with CJK punctuation
const LAYER1_COMMENTARY =
  '尼采一开篇就把矛头对准了我们最容易忽略的盲区：现代人忙着收集知识、分析世界（就像勤劳却健忘的采蜜人），却偏偏忘了停下来反问一句“我手里这些习以为常的道德尺子究竟是从哪儿来的？”——读这本书，先别急着点头或反驳，试着把善恶标签轻轻撕开一角再细看。';

describe('layoutQuoteCardLines', () => {
  it('keeps Latin words and author names together when wrapping Chinese text', () => {
    const quote = '全书译自1980年Walter de Gruyter德国口袋书出版社（Deutscher Taschenbuch Verlag）出版的15卷本';
    const layout = layoutQuoteCardLines({
      quote, author: 'Friedrich Nietzsche 尼采', bookTitle: '论道德的谱系：一篇论战檄文',
      chapterTitle: '再版序言', maxCharsPerLine: 20,
    });
    expect(layout.quoteLines.join('')).toBe(quote);
    expect(layout.quoteLines.join('\n')).toContain('Verlag');
    expect(layout.bookTitleLines.join('\n')).toContain('Friedrich Nietzsche');
  });

  it('wraps a 460+ char unspaced CJK quote and 120+ char commentary obeying kinsoku with zero character loss and dynamic height > 900px', () => {
    expect(Array.from(LONG_NIETZSCHE_QUOTE).length).toBeGreaterThanOrEqual(460);
    expect(Array.from(LAYER1_COMMENTARY).length).toBeGreaterThanOrEqual(120);

    for (const maxCharsPerLine of [18, 20, 22, 24]) {
      const layout = layoutQuoteCardLines({
        quote: LONG_NIETZSCHE_QUOTE,
        commentary: LAYER1_COMMENTARY,
        bookTitle: '论道德的谱系：一篇论战檄文',
        chapterTitle: '前言',
        maxCharsPerLine,
      });

      // Every wrapped quote & commentary line must NOT begin with forbidden closing/comma punctuation
      expect(layout.quoteLines.length).toBeGreaterThan(15);
      for (const line of layout.quoteLines) {
        expect(line.length).toBeGreaterThan(0);
        expect(line).not.toMatch(FORBIDDEN_LINE_START);
      }

      expect(layout.commentaryLines.length).toBeGreaterThan(3);
      for (const line of layout.commentaryLines) {
        expect(line.length).toBeGreaterThan(0);
        expect(line).not.toMatch(FORBIDDEN_LINE_START);
      }

      // Every single character of quote and commentary is preserved verbatim without truncation
      expect(layout.quoteLines.join('')).toBe(LONG_NIETZSCHE_QUOTE);
      expect(layout.commentaryLines.join('')).toBe(LAYER1_COMMENTARY);

      // Canvas height scales dynamically (> 900px) and footer never overlaps body text
      expect(layout.canvasHeight).toBeGreaterThan(900);
      expect(layout.commentaryBoxY).toBeGreaterThan(layout.quoteBottomY);
      expect(layout.footerY).toBeGreaterThan(layout.bodyBottomY);
      expect(layout.canvasHeight).toBeGreaterThan(layout.footerY);
    }
  });

  it('produces a compact quote-only layout when commentary is omitted and still scales height safely', () => {
    const withCommentary = layoutQuoteCardLines({
      quote: LONG_NIETZSCHE_QUOTE,
      commentary: LAYER1_COMMENTARY,
      bookTitle: '论道德的谱系：一篇论战檄文',
      chapterTitle: '前言',
      maxCharsPerLine: 20,
    });

    const quoteOnly = layoutQuoteCardLines({
      quote: LONG_NIETZSCHE_QUOTE,
      bookTitle: '论道德的谱系：一篇论战檄文',
      chapterTitle: '前言',
      maxCharsPerLine: 20,
    });

    expect(quoteOnly.commentaryLines).toEqual([]);
    expect(quoteOnly.commentaryBoxHeight).toBe(0);
    expect(quoteOnly.quoteLines.join('')).toBe(LONG_NIETZSCHE_QUOTE);
    expect(quoteOnly.canvasHeight).toBeGreaterThan(900);
    expect(quoteOnly.canvasHeight).toBeLessThan(withCommentary.canvasHeight);
    expect(quoteOnly.footerY).toBeGreaterThan(quoteOnly.quoteBottomY);
  });

  it('handles clustered closing punctuation (——”！？】) and multi-paragraph newlines without dropping characters', () => {
    const tricky =
      '价值本身需要被重新评估——”！？》】这绝非轻率的破坏，而是诚实的开端。\n第二段从这里继续：“真正的谱系学始于追问。”';

    const layout = layoutQuoteCardLines({
      quote: tricky,
      bookTitle: '测试书名',
      chapterTitle: '第一章',
      maxCharsPerLine: 10,
    });

    const nonEmpty = layout.quoteLines.filter((l) => l.length > 0);
    for (const line of nonEmpty) {
      expect(line).not.toMatch(FORBIDDEN_LINE_START);
    }
    // Preserves every non-newline character in exact order
    expect(nonEmpty.join('')).toBe(tricky.replace(/\n/g, ''));
  });
});

describe('renderQuoteCardDataUrl', () => {
  it('renders a parchment quote card PNG data URL using dynamically sized canvas dimensions', async () => {
    const drawnTexts: string[] = [];
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      arcTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn((text: string) => {
        drawnTexts.push(text);
      }),
      createLinearGradient: vi.fn(() => ({
        addColorStop: vi.fn(),
      })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textBaseline: 'alphabetic',
      textAlign: 'left',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => fakeCtx),
      toDataURL: vi.fn(() => 'data:image/png;base64,ZmFrZS1wbmc='),
    } as unknown as HTMLCanvasElement;

    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
        if (tagName.toLowerCase() === 'canvas') {
          return fakeCanvas;
        }
        return origCreateElement(tagName, options);
      }) as typeof document.createElement);

    try {
      const dataUrl = await renderQuoteCardDataUrl({
        quote: LONG_NIETZSCHE_QUOTE,
        commentary: LAYER1_COMMENTARY,
        commentaryTitle: '✨ 三秒人话',
        bookTitle: '论道德的谱系：一篇论战檄文',
        author: 'Friedrich Nietzsche 尼采',
        chapterTitle: '前言',
        maxCharsPerLine: 20,
      });

      expect(dataUrl).toBe('data:image/png;base64,ZmFrZS1wbmc=');
      expect(fakeCanvas.width).toBe(960);
      expect(fakeCanvas.height).toBeGreaterThan(900);
      expect(drawnTexts.join('')).toContain('我们这些求知者');
      expect(drawnTexts.join('')).toContain('尼采一开篇');
      expect(drawnTexts.join('')).toContain('论道德的谱系');
    } finally {
      createSpy.mockRestore();
    }
  });
});
