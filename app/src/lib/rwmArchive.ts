import { unzipSync } from 'fflate';
import type {
  ParsedRwmPackage,
  RwmChapter,
  RwmGuidebook,
  RwmManifest,
} from '../types/rwm';

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 128 * 1024 * 1024;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const optionalText = (value: unknown) => value == null || typeof value === 'string';
const validId = (value: unknown) => nonEmpty(value) && !value.includes('::') && value !== '__proto__';

function validateChapter(chapter: RwmChapter, id: string) {
  if (!chapter || chapter.id !== id || !nonEmpty(chapter.title) ||
      !Array.isArray(chapter.blocks) || !chapter.blocks.length) {
    throw new Error(`导入失败：章节 ${id} 的标识或正文无效。`);
  }
  const blockIds = new Set<string>();
  const noteIds = new Set<string>();
  for (const block of chapter.blocks) {
    if (!block || !validId(block.id) || blockIds.has(block.id) || block.id === '__chapter_recap__' ||
        !['paragraph', 'epigraph', 'image', 'heading'].includes(block.type) ||
        (block.type === 'image' ? !nonEmpty(block.src) : typeof block.text !== 'string') ||
        ![block.caption, block.citation, block.roadsign, block.src].every(optionalText) ||
        !Array.isArray(block.styles ?? []) || !Array.isArray(block.annotations ?? [])) {
      throw new Error(`导入失败：章节 ${id} 的正文格式错误或段落编号重复。`);
    }
    blockIds.add(block.id);
    block.text ??= '';
    // The Python builder counts Unicode code points. DOM ranges and JS slice use UTF-16.
    const indices: number[] = [];
    if (/[\uD800-\uDBFF]/.test(block.text)) {
      let index = 0;
      for (const ch of block.text) {
        indices.push(index);
        index += ch.length;
      }
      indices.push(index);
    }
    const indexOf = (n: number) => indices.length ? indices[n] : n;
    const validRange = (start: number, end: number) =>
      Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start &&
      end <= (indices.length ? indices.length - 1 : block.text.length);
    for (const span of block.styles ?? []) {
      if (!span || !validRange(span.start, span.end)) {
        throw new Error(`导入失败：段落 ${block.id} 的样式位置无效。`);
      }
      span.start = indexOf(span.start);
      span.end = indexOf(span.end);
    }
    let lastEnd = 0;
    for (const note of block.annotations ?? []) {
      if (!note || !validId(note.id) || noteIds.has(note.id) || note.blockId !== block.id ||
          !nonEmpty(note.layer1) || ![note.layer1Title, note.layer2, note.layer2Label, note.sourceNote].every(optionalText) ||
          !validRange(note.startOffset, note.endOffset) || note.startOffset < lastEnd ||
          block.text.slice(indexOf(note.startOffset), indexOf(note.endOffset)) !== note.exactQuote) {
        throw new Error(`导入失败：段落 ${block.id} 的夹笺内容或位置有误。`);
      }
      noteIds.add(note.id);
      lastEnd = note.endOffset;
      note.layer1Title ||= '伴读夹笺';
      note.startOffset = indexOf(note.startOffset);
      note.endOffset = indexOf(note.endOffset);
    }
  }
  const recap = chapter.recap;
  if (recap != null && (!nonEmpty(recap.title) || ![recap.intro, recap.nextHook].every(optionalText) ||
      !Array.isArray(recap.steps) || !recap.steps.every(nonEmpty))) {
    throw new Error(`导入失败：章节 ${id} 的茶歇内容无效。`);
  }
}

function normalizeEntryPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

function decodeJson<T>(bytes: Uint8Array, errorMessage: string): T {
  try {
    const text = utf8Decoder.decode(bytes).replace(/^\uFEFF/, '');
    return JSON.parse(text) as T;
  } catch {
    throw new Error(errorMessage);
  }
}

function hasZipSignature(bytes: Uint8Array): boolean {
  // Standard local file header (PK\x03\x04) or empty archive (PK\x05\x06)
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

/**
 * Parse raw bytes of a `.rwm` (or `.rwm.zip`) archive without relying on filename or MIME type.
 */
export function parseRwmArchive(bytes: Uint8Array): ParsedRwmPackage {
  if (!(bytes instanceof Uint8Array) || !hasZipSignature(bytes)) {
    throw new Error('无法解析该文件：请确认导入的是有效的 .rwm（或 .rwm.zip）伴读包。');
  }

  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error('文件体积超过 50 MB，无法导入。');
  let unzipped: Record<string, Uint8Array>;
  let total = 0;
  try {
    unzipped = unzipSync(bytes, {
      filter: ({ originalSize }) => {
        total += originalSize;
        if (total > MAX_UNPACKED_BYTES) throw new Error();
        return true;
      },
    });
  } catch {
    if (total > MAX_UNPACKED_BYTES) throw new Error('伴读包解压后超过 128 MB，无法导入。');
    throw new Error('无法解压该伴读包：文件可能已损坏，或不是标准的 ZIP 归档。');
  }

  const entries = new Map<string, Uint8Array>();
  for (const [rawKey, value] of Object.entries(unzipped)) {
    if (rawKey.endsWith('/')) {
      continue;
    }
    const normalized = normalizeEntryPath(rawKey);
    if (normalized) {
      entries.set(normalized, value);
    }
  }

  return parseRwmEntries(entries);
}

/**
 * Validates and parses an already-unzipped `.rwm` entry map (reused by `parseBookArchive`
 * so `.rwm` files are never decompressed twice).
 */
export function parseRwmEntries(entries: Map<string, Uint8Array>): ParsedRwmPackage {
  const manifestBytes = entries.get('manifest.json');
  if (!manifestBytes) {
    throw new Error('导入失败：伴读包内缺少 manifest.json 目录清单。');
  }

  const manifest = decodeJson<RwmManifest>(
    manifestBytes,
    '导入失败：manifest.json 内容损坏，无法解析为有效的 JSON。',
  );

  if (
    !manifest ||
    !validId(manifest.bookId) || !nonEmpty(manifest.title) ||
    ![manifest.author, manifest.publisher, manifest.coverFile, manifest.guidebookTitle].every(optionalText) ||
    !Array.isArray(manifest.chapters) || !manifest.chapters.length
  ) {
    throw new Error('导入失败：manifest.json 缺少必要的书籍标识、书名或章节索引。');
  }
  if (manifest.schemaVersion !== '1.0') throw new Error('导入失败：仅支持 1.0 格式的伴读包。');

  const chapters: Record<string, RwmChapter> = {};
  const chapterPaths = new Set<string>();

  for (const summary of manifest.chapters) {
    if (!summary || !validId(summary.id) || !nonEmpty(summary.title) ||
        !Number.isFinite(summary.order) || !Number.isFinite(summary.wordCount) ||
        chapterPaths.has(`chapters/${summary.id}.json`)) {
      throw new Error('导入失败：manifest.json 中存在无效的章节索引项。');
    }
    const chapterPath = `chapters/${summary.id}.json`;
    chapterPaths.add(chapterPath);

    const chapterBytes = entries.get(chapterPath);
    if (!chapterBytes) {
      throw new Error(`导入失败：伴读包内缺少章节文件 ${chapterPath}。`);
    }

    const chapter = decodeJson<RwmChapter>(
      chapterBytes,
      `导入失败：章节文件 ${chapterPath} 解析失败，格式无效。`,
    );

    validateChapter(chapter, summary.id);

    chapters[summary.id] = chapter;
  }

  let guidebook: RwmGuidebook | undefined;
  const guidebookBytes = entries.get('guidebook.json');
  if (guidebookBytes) {
    const parsedGuidebook = decodeJson<RwmGuidebook>(
      guidebookBytes,
      '导入失败：随书小手账 guidebook.json 内容损坏，无法解析。',
    );
    if (!parsedGuidebook || !optionalText(parsedGuidebook.title) || !Array.isArray(parsedGuidebook.sections) ||
        parsedGuidebook.sections.some(section => !section || !nonEmpty(section.id) || !nonEmpty(section.title) ||
          !Array.isArray(section.items) || section.items.some(item => !item || !nonEmpty(item.term) ||
            !nonEmpty(item.summary) || ![item.tag, item.detail].every(optionalText)))) {
      throw new Error('导入失败：随书小手账 guidebook.json 缺少有效的栏目列表。');
    }
    guidebook = parsedGuidebook;
  }

  const assets: Record<string, Uint8Array> = {};
  for (const [entryPath, value] of entries.entries()) {
    if (
      entryPath === 'manifest.json' ||
      entryPath === 'guidebook.json' ||
      chapterPaths.has(entryPath) ||
      (entryPath.startsWith('chapters/') && entryPath.endsWith('.json'))
    ) {
      continue;
    }
    assets[entryPath] = value;
  }

  return {
    manifest,
    chapters,
    guidebook,
    assets,
  };
}
