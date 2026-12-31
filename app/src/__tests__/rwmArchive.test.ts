import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it, beforeEach } from 'vitest';
import { parseRwmArchive } from '../lib/rwmArchive';
import {
  deleteBook,
  getAssetUrl,
  getChapter,
  getGuidebook,
  getProgress,
  getSettings,
  importRwmIntoDb,
  listBooks,
  listDogEars,
  saveProgress,
  saveSettings,
  toggleDogEar,
} from '../lib/db';
import { segmentParagraph } from '../lib/segmentParagraph';

const RWM_FIXTURE_PATH = path.resolve(
  __dirname,
  '../../../books/tao-te-ching/tao-te-ching.rwm',
);

describe('rwmArchive & db', () => {
  beforeEach(async () => {
    const books = await listBooks();
    for (const book of books) {
      await deleteBook(book.manifest.bookId);
    }
  });

  it('supports different dog-ears within the same long paragraph across re-imports', async () => {
    const raw = new Uint8Array(fs.readFileSync(RWM_FIXTURE_PATH));
    const pkg = parseRwmArchive(raw);
    const book = await importRwmIntoDb(pkg);
    const input = { bookId: book.bookId, chapterId: 'ch001', chapterTitle: '上篇 · 道经', anchorBlockId: 'ch001-b0003', previewText: '道可道，非常道' };
    await toggleDogEar(input);
    const later = { ...input, anchorOffset: 20 };
    await toggleDogEar(later);
    await importRwmIntoDb(pkg);
    expect(await listDogEars(book.bookId)).toHaveLength(2);
    expect((await toggleDogEar(later)).bookmarks).toMatchObject([input]);
  });

  it('rejects malformed books before import and maps Python character offsets to JS indices', () => {
    const block = { type: 'paragraph', id: 'b', text: '𠮷野家', styles: [{ start: 1, end: 2, bold: true }],
      annotations: [{ id: 'a', blockId: 'b', startOffset: 1, endOffset: 2, exactQuote: '野', layer1Title: '注', layer1: '田野' }] };
    const archive = (blocks: unknown[], chapterId = 'ch') => zipSync({
      'manifest.json': strToU8(JSON.stringify({ schemaVersion: '1.0', bookId: 'id', title: '书',
        chapters: [{ id: 'ch', title: '章', order: 1, wordCount: 3, hasRecap: false }] })),
      'chapters/ch.json': strToU8(JSON.stringify({ id: chapterId, title: '章', blocks })),
    });
    expect(() => parseRwmArchive(archive([block], 'other'))).toThrow(/章节/);
    expect(() => parseRwmArchive(archive([null]))).toThrow(/正文/);
    expect(() => parseRwmArchive(archive([{ ...block, text: '𠮷他家' }]))).toThrow(/夹笺/);
    const parsed = parseRwmArchive(archive([block]));
    const b = parsed.chapters.ch.blocks[0];
    expect(parsed.guidebook).toBeUndefined();
    expect(segmentParagraph(b.text, b.styles, b.annotations)[1]).toMatchObject({ text: '野', annotationId: 'a', bold: true });
  });

  it('parses raw bytes of tao-te-ching.rwm without relying on filename or MIME type', () => {
    const rawBytes = new Uint8Array(fs.readFileSync(RWM_FIXTURE_PATH));
    const pkg = parseRwmArchive(rawBytes);

    expect(pkg.manifest.schemaVersion).toBe('1.0');
    expect(pkg.manifest.bookId).toBe('rwm-c200df1983e6');
    expect(pkg.manifest.title).toBe('道德经');
    expect(pkg.manifest.guidebookTitle).toBe('老子核心概念与常见误读手账');
    expect(pkg.manifest.chapters).toHaveLength(2);

    expect(pkg.guidebook).toBeDefined();
    expect(pkg.guidebook?.sections.length).toBeGreaterThan(0);

    expect(pkg.chapters['ch001']?.blocks.length).toBeGreaterThan(0);
    expect(pkg.chapters['ch002']?.recap).toBeDefined();

    const coverFile = pkg.manifest.coverFile;
    expect(coverFile).toBe('cover.png');
    expect(pkg.assets['cover.png']).toBeInstanceOf(Uint8Array);
    expect(pkg.assets['cover.png'].byteLength).toBeGreaterThan(1000);
  });

  it('rejects non-ZIP data or ZIP missing valid manifest.json with a user-friendly Chinese error', () => {
    const notAZip = strToU8('this is definitely not a zip archive');
    expect(() => parseRwmArchive(notAZip)).toThrow(/[\u4e00-\u9fff]/);

    const zipWithoutManifest = zipSync({
      'readme.txt': strToU8('hello'),
    });
    expect(() => parseRwmArchive(zipWithoutManifest)).toThrow(/manifest\.json/);
    expect(() => parseRwmArchive(zipWithoutManifest)).toThrow(/[\u4e00-\u9fff]/);

    const zipWithBrokenManifest = zipSync({
      'manifest.json': strToU8('{not valid json'),
    });
    expect(() => parseRwmArchive(zipWithBrokenManifest)).toThrow(/[\u4e00-\u9fff]/);
  });

  it('preserves ReadingProgress and DogEarBookmark[] when re-importing a book with the same bookId', async () => {
    const rawBytes = new Uint8Array(fs.readFileSync(RWM_FIXTURE_PATH));
    const pkg = parseRwmArchive(rawBytes);

    const imported = await importRwmIntoDb(pkg);
    expect(imported.manifest.bookId).toBe(pkg.manifest.bookId);
    expect(imported.hasGuidebook).toBe(true);
    expect(imported.coverDataUrl).toMatch(/^data:image\//);

    const books = await listBooks();
    expect(books).toHaveLength(1);

    const ch1 = await getChapter(pkg.manifest.bookId, 'ch001');
    expect(ch1?.id).toBe('ch001');

    const guidebook = await getGuidebook(pkg.manifest.bookId);
    expect(guidebook?.sections.length).toBeGreaterThan(0);

    const assetUrl = await getAssetUrl(pkg.manifest.bookId, 'cover.png');
    expect(assetUrl).toBeTruthy();

    await saveProgress({
      bookId: pkg.manifest.bookId,
      chapterId: 'ch002',
      anchorBlockId: 'ch002-b0003',
      pageRatio: 0.42,
      updatedAt: 1700000000000,
    });

    const toggleAdd = await toggleDogEar({
      bookId: pkg.manifest.bookId,
      chapterId: 'ch002',
      chapterTitle: '下篇 · 德经',
      anchorBlockId: 'ch002-b0003',
      previewText: '上德不德，是以有德。',
    });
    expect(toggleAdd.added).toBe(true);
    expect(toggleAdd.bookmarks).toHaveLength(1);

    // Re-import an updated package with the same bookId
    const updatedPkg = {
      ...pkg,
      manifest: {
        ...pkg.manifest,
        subtitle: '修订精校版',
      },
      chapters: {
        ...pkg.chapters,
        ch001: {
          ...pkg.chapters['ch001'],
          title: '上篇 · 道经（修订）',
        },
      },
    };

    await importRwmIntoDb(updatedPkg);

    const booksAfter = await listBooks();
    expect(booksAfter).toHaveLength(1);
    expect(booksAfter[0].manifest.subtitle).toBe('修订精校版');

    const updatedCh1 = await getChapter(pkg.manifest.bookId, 'ch001');
    expect(updatedCh1?.title).toBe('上篇 · 道经（修订）');

    const preservedProgress = await getProgress(pkg.manifest.bookId);
    expect(preservedProgress).toEqual({
      bookId: pkg.manifest.bookId,
      chapterId: 'ch002',
      anchorBlockId: 'ch002-b0003',
      pageRatio: 0.42,
      updatedAt: 1700000000000,
    });

    const preservedBookmarks = await listDogEars(pkg.manifest.bookId);
    expect(preservedBookmarks).toHaveLength(1);
    expect(preservedBookmarks[0].anchorBlockId).toBe('ch002-b0003');

    // Toggling same dog-ear again removes it
    const toggleRemove = await toggleDogEar({
      bookId: pkg.manifest.bookId,
      chapterId: 'ch002',
      chapterTitle: '下篇 · 德经',
      anchorBlockId: 'ch002-b0003',
      previewText: '上德不德，是以有德。',
    });
    expect(toggleRemove.added).toBe(false);
    expect(await listDogEars(pkg.manifest.bookId)).toHaveLength(0);

    // Deleting book removes book, chapters, progress, and guidebook
    await deleteBook(pkg.manifest.bookId);
    expect(await listBooks()).toHaveLength(0);
    expect(await getChapter(pkg.manifest.bookId, 'ch001')).toBeNull();
    expect(await getProgress(pkg.manifest.bookId)).toBeNull();
    expect(await getGuidebook(pkg.manifest.bookId)).toBeNull();
  });

  it('reconstructs every block text across the entire packaged book via segmentParagraph', () => {
    const rawBytes = new Uint8Array(fs.readFileSync(RWM_FIXTURE_PATH));
    const pkg = parseRwmArchive(rawBytes);

    let annotatedBlockCount = 0;
    for (const chapter of Object.values(pkg.chapters)) {
      for (const block of chapter.blocks) {
        if (!block.text) continue;
        const tokens = segmentParagraph(block.text, block.styles, block.annotations);
        expect(tokens.map((t) => t.text).join('')).toBe(block.text);
        if (block.annotations && block.annotations.length > 0) {
          annotatedBlockCount += 1;
        }
      }
    }
    expect(annotatedBlockCount).toBeGreaterThan(50);
  });

  it('provides default ReaderSettings and persists updates', async () => {
    const defaults = await getSettings();
    expect(defaults).toEqual({
      theme: 'parchment',
      fontSize: 17,
      lineHeight: 'relaxed',
      spreadMode: 'auto',
      pageAnimation: 'curl',
      bookOpenAnimation: true,
    });

    await saveSettings({
      ...defaults,
      theme: 'night',
      fontSize: 19,
    });

    const updated = await getSettings();
    expect(updated.theme).toBe('night');
    expect(updated.fontSize).toBe(19);
  });
});
