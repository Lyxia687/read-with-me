import { unzipSync } from 'fflate';
import type {
  ParsedRwmPackage,
  RwmBlock,
  RwmChapter,
  RwmChapterSummary,
  RwmManifest,
  StyleSpan,
} from '../types/rwm';
import { MAX_IMPORT_BYTES, parseRwmEntries } from './rwmArchive';

const MAX_UNPACKED_BYTES = 128 * 1024 * 1024;
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

const FONT_OBFUSCATION_ALGS = new Set([
  'http://www.idpf.org/2008/embedding',
  'http://ns.adobe.com/pdf/enc#rc',
]);

function normalizePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

function resolveRelativePath(baseDir: string, relHref: string): string {
  const cleanHref = relHref.split('#')[0].split('?')[0];
  let decoded = cleanHref;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    // Keep original if percent-encoding is malformed
  }
  const combined = baseDir ? `${baseDir}/${decoded}` : decoded;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function dirnamePosix(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function extnameLower(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot >= 0 ? path.slice(dot).toLowerCase() : '';
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  ).slice(0, 12);
}

function parseXmlDocument(xmlText: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length === 0) {
    return doc;
  }
  return parser.parseFromString(xmlText, 'text/html');
}

function parseXhtmlBody(htmlText: string): Element | null {
  const parser = new DOMParser();
  // Try strict XHTML first so self-closing non-void tags like <script/> or <div/> don't swallow the body
  const xdoc = parser.parseFromString(htmlText, 'application/xhtml+xml');
  if (xdoc.getElementsByTagName('parsererror').length === 0) {
    const xbody =
      xdoc.getElementsByTagName('body')[0] ||
      xdoc.getElementsByTagNameNS('*', 'body')[0];
    if (xbody) return xbody;
  }
  const hdoc = parser.parseFromString(htmlText, 'text/html');
  return hdoc.body;
}

function findFirstTextByLocalName(root: Document | Element, localName: string): string {
  const target = localName.toLowerCase();
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    const name = (el.localName || el.tagName).toLowerCase();
    const stripped = name.includes(':') ? name.split(':').pop()! : name;
    if (stripped === target) {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
  }
  return '';
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const result: Element[] = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    const name = (el.localName || el.tagName).toLowerCase();
    const stripped = name.includes(':') ? name.split(':').pop()! : name;
    if (stripped === target) {
      result.push(el);
    }
  }
  return result;
}

function extractInlineNodesTextAndStyles(
  nodes: Node[],
  preserveLineBreaks = false,
): { text: string; styles: StyleSpan[] } {
  const chunks: string[] = [];
  const styles: StyleSpan[] = [];
  let cursor = 0;

  const walk = (curr: Node) => {
    if (curr.nodeType === Node.TEXT_NODE) {
      const rawVal = curr.nodeValue || '';
      const normalized = preserveLineBreaks
        ? rawVal.replace(/\r\n?/g, '\n')
        : rawVal.replace(/[\r\n\t]+/g, ' ');
      if (normalized) {
        chunks.push(normalized);
        cursor += normalized.length;
      }
      return;
    }
    if (curr.nodeType !== Node.ELEMENT_NODE) return;
    const el = curr as Element;
    const tag = (el.localName || el.tagName).toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'img') return;
    if (tag === 'br') {
      chunks.push('\n');
      cursor += 1;
      return;
    }
    if (tag === 'sup' && /^[\[\(]?\d+[\]\)]?$/.test((el.textContent || '').trim())) {
      return;
    }

    const start = cursor;
    for (let i = 0; i < el.childNodes.length; i += 1) {
      walk(el.childNodes[i]);
    }
    const end = cursor;
    if (end > start) {
      if (tag === 'strong' || tag === 'b') {
        styles.push({ start, end, bold: true });
      } else if (tag === 'em' || tag === 'i') {
        styles.push({ start, end, italic: true });
      }
    }
  };

  for (const n of nodes) walk(n);

  const rawFull = chunks.join('');
  const leadMatch = rawFull.match(/^\s+/);
  const leadLen = leadMatch ? leadMatch[0].length : 0;
  const trimmed = rawFull.trim();
  if (!trimmed) return { text: '', styles: [] };

  const adjustedStyles: StyleSpan[] = [];
  for (const sp of styles) {
    const s = Math.max(0, sp.start - leadLen);
    const e = Math.min(trimmed.length, sp.end - leadLen);
    if (e > s) {
      adjustedStyles.push({
        start: s,
        end: e,
        ...(sp.bold ? { bold: true } : {}),
        ...(sp.italic ? { italic: true } : {}),
      });
    }
  }
  return { text: trimmed, styles: adjustedStyles };
}

function unzipBookSafely(bytes: Uint8Array): Map<string, Uint8Array> {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    !((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  ) {
    throw new Error('无法解析该文件：请确认导入的是有效的 .rwm 伴读包或标准 .epub 电子书。');
  }
  if (bytes.byteLength > MAX_IMPORT_BYTES) {
    throw new Error('文件体积超过 50 MB，无法导入。');
  }
  let unzipped: Record<string, Uint8Array>;
  let headerTotal = 0;
  try {
    unzipped = unzipSync(bytes, {
      filter: ({ originalSize }) => {
        headerTotal += originalSize;
        if (headerTotal > MAX_UNPACKED_BYTES) throw new Error();
        return true;
      },
    });
  } catch {
    if (headerTotal > MAX_UNPACKED_BYTES) {
      throw new Error('电子书解压后超过 128 MB，无法导入。');
    }
    throw new Error('无法解压该文件：归档可能已损坏或受 DRM 加密。');
  }

  let actualInflatedBytes = 0;
  const entries = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(unzipped)) {
    if (k.endsWith('/')) continue;
    actualInflatedBytes += v.byteLength;
    if (actualInflatedBytes > MAX_UNPACKED_BYTES) {
      throw new Error('电子书解压后超过 128 MB，无法导入。');
    }
    const norm = normalizePath(k);
    if (norm) entries.set(norm, v);
  }
  return entries;
}

function lookupEntry(
  entries: Map<string, Uint8Array>,
  lowerIndex: Map<string, string>,
  targetPath: string,
): { key: string; bytes: Uint8Array } | null {
  const norm = normalizePath(targetPath);
  const direct = entries.get(norm);
  if (direct) return { key: norm, bytes: direct };
  const ciKey = lowerIndex.get(norm.toLowerCase());
  if (ciKey) {
    const val = entries.get(ciKey);
    if (val) return { key: ciKey, bytes: val };
  }
  return null;
}

function assertNoContentDrm(
  entries: Map<string, Uint8Array>,
  lowerIndex: Map<string, string>,
): void {
  const encHit = lookupEntry(entries, lowerIndex, 'META-INF/encryption.xml');
  if (!encHit) return;
  const doc = parseXmlDocument(utf8Decoder.decode(encHit.bytes));
  const encryptedNodes = getElementsByLocalName(doc, 'EncryptedData');
  for (const node of encryptedNodes) {
    const methodEl = getElementsByLocalName(node, 'EncryptionMethod')[0];
    const alg = (methodEl?.getAttribute('Algorithm') || '').trim().toLowerCase();
    if (alg && FONT_OBFUSCATION_ALGS.has(alg)) {
      continue;
    }
    throw new Error('该 EPUB 含有 DRM 加密保护，无法直接解析；请导入未加密的标准 EPUB 文件。');
  }
}

/**
 * Parses a standard unencrypted EPUB 2/3 archive directly into a `ParsedRwmPackage`
 * so readers can import and read any `.epub` offline immediately.
 */
export function parsePlainEpubArchive(
  bytes: Uint8Array,
  sourceName?: string,
  preUnzipped?: Map<string, Uint8Array>,
): ParsedRwmPackage {
  const entries = preUnzipped ?? unzipBookSafely(bytes);
  const lowerIndex = new Map<string, string>();
  for (const key of entries.keys()) {
    lowerIndex.set(key.toLowerCase(), key);
  }

  assertNoContentDrm(entries, lowerIndex);

  const containerHit = lookupEntry(entries, lowerIndex, 'META-INF/container.xml');
  if (!containerHit) {
    throw new Error('导入失败：EPUB 缺少 META-INF/container.xml 入口文件。');
  }

  const containerDoc = parseXmlDocument(utf8Decoder.decode(containerHit.bytes));
  const rootfiles = getElementsByLocalName(containerDoc, 'rootfile');
  const opfPath = rootfiles
    .map((el) => el.getAttribute('full-path') || '')
    .find((p) => p.trim().length > 0);
  if (!opfPath) {
    throw new Error('导入失败：无法从 container.xml 定位 OPF 目录文件。');
  }

  const opfHit = lookupEntry(entries, lowerIndex, opfPath);
  if (!opfHit) {
    throw new Error(`导入失败：EPUB 缺少目录清单 ${opfPath}。`);
  }
  const opfDir = dirnamePosix(opfHit.key);
  const opfDoc = parseXmlDocument(utf8Decoder.decode(opfHit.bytes));

  const fallbackTitle = (sourceName || '')
    .replace(/\.(epub|zip)$/i, '')
    .trim() || '未命名图书';
  const title = findFirstTextByLocalName(opfDoc, 'title') || fallbackTitle;
  const author = findFirstTextByLocalName(opfDoc, 'creator') || '';
  const publisher = findFirstTextByLocalName(opfDoc, 'publisher') || '';
  const identifier = findFirstTextByLocalName(opfDoc, 'identifier') || '';
  const language = findFirstTextByLocalName(opfDoc, 'language') || 'zh';

  interface ManifestItem {
    id: string;
    href: string;
    mediaType: string;
    properties: string;
  }
  const manifestById = new Map<string, ManifestItem>();
  let coverHref: string | null = null;
  let coverMetaId: string | null = null;
  let ncxHref: string | null = null;
  let navHref: string | null = null;

  for (const meta of getElementsByLocalName(opfDoc, 'meta')) {
    if ((meta.getAttribute('name') || '').toLowerCase() === 'cover') {
      coverMetaId = meta.getAttribute('content');
    }
  }

  for (const item of getElementsByLocalName(opfDoc, 'item')) {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = (item.getAttribute('media-type') || '').toLowerCase();
    const properties = (item.getAttribute('properties') || '').toLowerCase();
    if (!id || !href) continue;
    const resolved = resolveRelativePath(opfDir, href);
    manifestById.set(id, { id, href: resolved, mediaType, properties });

    if (properties.split(/\s+/).includes('cover-image') && !coverHref) {
      coverHref = resolved;
    }
    if (properties.split(/\s+/).includes('nav') && !navHref) {
      navHref = resolved;
    }
    if (mediaType === 'application/x-dtbncx+xml' && !ncxHref) {
      ncxHref = resolved;
    }
  }

  if (!coverHref && coverMetaId && manifestById.has(coverMetaId)) {
    coverHref = manifestById.get(coverMetaId)!.href;
  }

  const tocTitles = new Map<string, string>();
  if (ncxHref) {
    const ncxHit = lookupEntry(entries, lowerIndex, ncxHref);
    if (ncxHit) {
      const ncxDir = dirnamePosix(ncxHit.key);
      const ncxDoc = parseXmlDocument(utf8Decoder.decode(ncxHit.bytes));
      for (const np of getElementsByLocalName(ncxDoc, 'navPoint')) {
        const label = findFirstTextByLocalName(np, 'text');
        const contentEl = getElementsByLocalName(np, 'content')[0];
        const src = contentEl?.getAttribute('src');
        if (label && src) {
          const resolved = resolveRelativePath(ncxDir, src).toLowerCase();
          if (!tocTitles.has(resolved)) tocTitles.set(resolved, label);
        }
      }
    }
  }
  if (tocTitles.size === 0 && navHref) {
    const navHit = lookupEntry(entries, lowerIndex, navHref);
    if (navHit) {
      const navDir = dirnamePosix(navHit.key);
      const navBody = parseXhtmlBody(utf8Decoder.decode(navHit.bytes));
      if (navBody) {
        navBody.querySelectorAll('a[href]').forEach((a) => {
          const href = a.getAttribute('href');
          const label = (a.textContent || '').replace(/\s+/g, ' ').trim();
          if (href && label) {
            const resolved = resolveRelativePath(navDir, href).toLowerCase();
            if (!tocTitles.has(resolved)) tocTitles.set(resolved, label);
          }
        });
      }
    }
  }

  const assets: Record<string, Uint8Array> = {};
  let coverFile: string | undefined;
  if (coverHref) {
    const coverHit = lookupEntry(entries, lowerIndex, coverHref);
    if (coverHit) {
      const ext = extnameLower(coverHit.key) || '.jpg';
      coverFile = `cover${ext}`;
      assets[coverFile] = coverHit.bytes;
    }
  }

  const spineRefs = getElementsByLocalName(opfDoc, 'itemref')
    .map((el) => el.getAttribute('idref') || '')
    .filter(Boolean);

  const chapters: Record<string, RwmChapter> = {};
  const manifestChapters: RwmChapterSummary[] = [];
  let assetCounter = 0;
  const copiedAssets = new Map<string, string>();

  const registerImageAsset = (resolvedPath: string): string | null => {
    const keyLower = resolvedPath.toLowerCase();
    if (copiedAssets.has(keyLower)) return copiedAssets.get(keyLower)!;
    const hit = lookupEntry(entries, lowerIndex, resolvedPath);
    if (!hit) return null;
    assetCounter += 1;
    const ext = extnameLower(hit.key) || '.png';
    const assetName = `assets/img_${String(assetCounter).padStart(3, '0')}${ext}`;
    assets[assetName] = hit.bytes;
    copiedAssets.set(keyLower, assetName);
    return assetName;
  };

  const STRUCTURAL_BLOCKS = new Set([
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'blockquote', 'li', 'pre',
    'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'figure', 'figcaption',
    'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'tr', 'body', 'hr',
  ]);
  const SKIP_TAGS = new Set(['script', 'style', 'nav', 'head', 'title']);
  let firstTextSample = '';

  for (const idref of spineRefs) {
    const item = manifestById.get(idref);
    if (!item) continue;
    if (item.properties.split(/\s+/).includes('nav')) continue;
    if (
      item.mediaType &&
      !item.mediaType.includes('html') &&
      item.mediaType !== 'text/xml' &&
      item.mediaType !== 'application/xml'
    ) {
      continue;
    }

    const hit = lookupEntry(entries, lowerIndex, item.href);
    if (!hit) continue;
    const docDir = dirnamePosix(hit.key);
    const body = parseXhtmlBody(utf8Decoder.decode(hit.bytes));
    if (!body) continue;

    const chOrder = manifestChapters.length + 1;
    const chId = `ch${String(chOrder).padStart(3, '0')}`;
    const blocks: RwmBlock[] = [];
    let firstHeading = '';

    const pushBlock = (block: Omit<RwmBlock, 'id'>) => {
      const id = `${chId}-b${String(blocks.length + 1).padStart(4, '0')}`;
      blocks.push({ ...block, id });
    };

    const emitImage = (imgEl: Element) => {
      const src = imgEl.getAttribute('src');
      if (!src || src.startsWith('data:')) return;
      const resolved = resolveRelativePath(docDir, src);
      const assetSrc = registerImageAsset(resolved);
      if (assetSrc) {
        pushBlock({
          type: 'image',
          text: '',
          src: assetSrc,
          caption: (imgEl.getAttribute('alt') || '').trim() || undefined,
        });
      }
    };

    const containsBlockOrImg = (el: Element): boolean => {
      for (let i = 0; i < el.children.length; i += 1) {
        const ctag = (el.children[i].localName || el.children[i].tagName).toLowerCase();
        if (STRUCTURAL_BLOCKS.has(ctag) || ctag === 'img') return true;
        if (containsBlockOrImg(el.children[i])) return true;
      }
      return false;
    };

    const visitContainerChildren = (container: Element, inBlockquote: boolean) => {
      let inlineBuf: Node[] = [];
      const flushInline = () => {
        if (inlineBuf.length === 0) return;
        const { text, styles } = extractInlineNodesTextAndStyles(inlineBuf);
        inlineBuf = [];
        if (!text) return;
        if (!firstTextSample) firstTextSample = text.slice(0, 80);
        pushBlock({
          type: inBlockquote ? 'epigraph' : 'paragraph',
          text,
          ...(styles.length > 0 ? { styles } : {}),
        });
      };

      for (let i = 0; i < container.childNodes.length; i += 1) {
        const child = container.childNodes[i];
        if (child.nodeType === Node.TEXT_NODE) {
          inlineBuf.push(child);
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const el = child as Element;
        const tag = (el.localName || el.tagName).toLowerCase();
        if (SKIP_TAGS.has(tag)) continue;

        if (tag === 'img') {
          flushInline();
          emitImage(el);
          continue;
        }

        if (STRUCTURAL_BLOCKS.has(tag) || containsBlockOrImg(el)) {
          flushInline();
          visitBlock(el, inBlockquote);
        } else {
          inlineBuf.push(el);
        }
      }
      flushInline();
    };

    const visitBlock = (el: Element, inBlockquote: boolean) => {
      const tag = (el.localName || el.tagName).toLowerCase();
      if (SKIP_TAGS.has(tag) || tag === 'hr') return;
      if (tag === 'img') {
        emitImage(el);
        return;
      }

      if (/^h[1-6]$/.test(tag)) {
        const { text } = extractInlineNodesTextAndStyles([el]);
        if (text) {
          if (!firstTextSample) firstTextSample = text.slice(0, 80);
          const level = Math.min(3, Number(tag[1]));
          if (!firstHeading && level === 1) firstHeading = text;
          pushBlock({ type: 'heading', level, text });
        }
        return;
      }

      if (tag === 'blockquote') {
        visitContainerChildren(el, true);
        return;
      }

      if (tag === 'pre') {
        const { text, styles } = extractInlineNodesTextAndStyles([el], true);
        if (text) {
          if (!firstTextSample) firstTextSample = text.slice(0, 80);
          pushBlock({
            type: inBlockquote ? 'epigraph' : 'paragraph',
            text,
            ...(styles.length > 0 ? { styles } : {}),
          });
        }
        return;
      }

      if (containsBlockOrImg(el)) {
        visitContainerChildren(el, inBlockquote);
        return;
      }

      const { text, styles } = extractInlineNodesTextAndStyles([el]);
      if (text) {
        if (!firstTextSample) firstTextSample = text.slice(0, 80);
        pushBlock({
          type: inBlockquote ? 'epigraph' : 'paragraph',
          text,
          ...(styles.length > 0 ? { styles } : {}),
        });
      }
    };

    visitContainerChildren(body, false);

    const textChars = blocks.reduce((acc, b) => acc + b.text.length, 0);
    if (blocks.length === 0) continue;
    if (textChars === 0 && blocks.length === 1 && blocks[0].type === 'image') {
      if (!coverFile && blocks[0].src && assets[blocks[0].src]) {
        const ext = extnameLower(blocks[0].src) || '.jpg';
        coverFile = `cover${ext}`;
        assets[coverFile] = assets[blocks[0].src];
        delete assets[blocks[0].src];
      }
      continue;
    }

    const chTitle =
      tocTitles.get(hit.key.toLowerCase()) ||
      firstHeading ||
      `第 ${chOrder} 章`;

    chapters[chId] = {
      id: chId,
      title: chTitle,
      blocks,
    };
    manifestChapters.push({
      id: chId,
      title: chTitle,
      order: chOrder,
      wordCount: textChars,
      hasRecap: false,
    });
  }

  if (manifestChapters.length === 0) {
    throw new Error('导入失败：未能从该 EPUB 提取到可读正文（可能为纯图片扫描版）。');
  }

  const bookId = `epub-${fnv1aHex(`${title}|${author}|${identifier}|${firstTextSample}`)}`;
  const manifest: RwmManifest = {
    schemaVersion: '1.0',
    bookId,
    title,
    author,
    publisher,
    language,
    coverFile,
    chapters: manifestChapters,
  };

  return {
    manifest,
    chapters,
    assets,
  };
}

/**
 * Unified offline book archive importer: automatically recognizes `.rwm` companion books
 * AND standard plain `.epub` e-books in a single unzip pass.
 */
export function parseBookArchive(
  bytes: Uint8Array,
  sourceName?: string,
): { pkg: ParsedRwmPackage; format: 'rwm' | 'epub' } {
  const entries = unzipBookSafely(bytes);
  const hasContainer = Array.from(entries.keys()).some(
    (k) => k.toLowerCase() === 'meta-inf/container.xml',
  );
  if (entries.has('manifest.json') && !hasContainer) {
    return { pkg: parseRwmEntries(entries), format: 'rwm' };
  }
  if (hasContainer) {
    return {
      pkg: parsePlainEpubArchive(bytes, sourceName, entries),
      format: 'epub',
    };
  }
  if (entries.has('manifest.json')) {
    return { pkg: parseRwmEntries(entries), format: 'rwm' };
  }
  throw new Error('无法解析该文件：请确认导入的是有效的 .rwm 伴读包或标准 .epub 电子书。');
}
