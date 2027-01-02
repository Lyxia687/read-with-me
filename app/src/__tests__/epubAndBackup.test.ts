import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseBookArchive, parsePlainEpubArchive } from '../lib/epubImport';
import {
  exportLibraryBackupJson,
  importLibraryBackupJson,
  parseLibraryBackup,
} from '../lib/backupRestore';
import {
  deleteBook,
  getProgress,
  getReadingStats,
  getSettings,
  importRwmIntoDb,
  listBooks,
  listDogEars,
  listUserNotes,
  recordReadingSeconds,
  saveProgress,
  saveSettings,
  saveUserNote,
  toggleDogEar,
} from '../lib/db';

const TAO_RWM = new Uint8Array(
  fs.readFileSync(path.resolve(__dirname, '../../public/preloaded/tao-te-ching.rwm')),
);

function buildSampleEpub(): Uint8Array {
  const png1x1 = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  ]);
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package version="3.0" xmlns="http://www.idpf.org/2007/opf">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>瓦尔登湖</dc:title>
    <dc:creator>梭罗</dc:creator>
    <dc:identifier>urn:test:walden</dc:identifier>
    <dc:language>zh</dc:language>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
  </spine>
</package>`),
    'OEBPS/toc.ncx': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>第一章 经济篇</text></navLabel>
      <content src="text/ch1.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`),
    'OEBPS/images/cover.png': png1x1,
    'OEBPS/text/ch1.xhtml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>经济篇</title></head>
  <body>
    <h1>第一章 经济篇</h1>
    <blockquote>我步入丛林，因为我希望生活得有意义。</blockquote>
    <p>我只愿面对<strong>生活</strong>的<em>本质</em>事实。</p>
  </body>
</html>`),
  });
}

describe('Direct plain .epub import & parseBookArchive', () => {
  it('parses a standard EPUB archive into a valid ParsedRwmPackage with cover, title, and inline styles', () => {
    const epubBytes = buildSampleEpub();
    const res = parseBookArchive(epubBytes, 'walden.epub');
    expect(res.format).toBe('epub');
    expect(res.pkg.manifest.title).toBe('瓦尔登湖');
    expect(res.pkg.manifest.author).toBe('梭罗');
    expect(res.pkg.manifest.coverFile).toBe('cover.png');
    expect(res.pkg.assets['cover.png']).toBeInstanceOf(Uint8Array);
    expect(res.pkg.manifest.chapters).toHaveLength(1);
    expect(res.pkg.manifest.chapters[0].title).toBe('第一章 经济篇');

    const ch = res.pkg.chapters[res.pkg.manifest.chapters[0].id];
    expect(ch.blocks.some((b) => b.type === 'epigraph' && b.text.includes('步入丛林'))).toBe(true);
    const para = ch.blocks.find((b) => b.type === 'paragraph');
    expect(para?.text).toBe('我只愿面对生活的本质事实。');
    expect(para?.styles?.some((s) => s.bold)).toBe(true);
    expect(para?.styles?.some((s) => s.italic)).toBe(true);

    // Deterministic bookId across re-imports
    const res2 = parsePlainEpubArchive(epubBytes, 'walden.epub');
    expect(res2.manifest.bookId).toBe(res.pkg.manifest.bookId);
  });

  it('auto-detects .rwm packages alongside .epub and rejects arbitrary non-book zips', () => {
    const rwmRes = parseBookArchive(TAO_RWM, 'tao-te-ching.rwm');
    expect(rwmRes.format).toBe('rwm');
    expect(rwmRes.pkg.manifest.title).toBe('道德经');

    const bogusZip = zipSync({ 'readme.txt': strToU8('hello') });
    expect(() => parseBookArchive(bogusZip, 'random.zip')).toThrow(/伴读包|epub/i);
  });
});

describe('100% offline library backup & lossless restore', () => {
  beforeEach(async () => {
    for (const b of await listBooks()) {
      await deleteBook(b.bookId);
    }
  });

  it('exports and restores reading progress, bookmarks, personal highlights, reading stats, and settings cleanly', async () => {
    const { pkg } = parseBookArchive(TAO_RWM, 'tao-te-ching.rwm');
    await importRwmIntoDb(pkg);
    const bookId = pkg.manifest.bookId;

    await saveProgress({
      bookId,
      chapterId: 'ch001',
      anchorBlockId: 'ch001-b0003',
      pageRatio: 0.35,
      updatedAt: 1700000500000,
    });
    await toggleDogEar({
      bookId,
      chapterId: 'ch001',
      chapterTitle: '上篇 · 道经',
      anchorBlockId: 'ch001-b0003',
      previewText: '道可道，非常道',
    });
    await saveUserNote({
      bookId,
      chapterId: 'ch001',
      chapterTitle: '上篇 · 道经',
      blockId: 'ch001-b0003',
      startOffset: 0,
      endOffset: 7,
      quote: '道可道，非常道',
      color: 'jade',
      note: '开篇总纲',
    });
    await recordReadingSeconds(bookId, 900, '2027-01-01');
    await saveSettings({ ...(await getSettings()), theme: 'night', fontSize: 20 });

    const backupJson = await exportLibraryBackupJson();
    const parsed = parseLibraryBackup(backupJson);
    expect(parsed.schemaVersion).toBe('1.0');
    expect(parsed.userNotes).toHaveLength(1);
    expect(parsed.bookmarks).toHaveLength(1);

    // Wipe the book (which cascades deletion of progress/bookmarks/notes/stats) and reset settings
    await deleteBook(bookId);
    await saveSettings({ ...(await getSettings()), theme: 'parchment', fontSize: 17 });
    expect(await listUserNotes(bookId)).toHaveLength(0);

    // Re-import book and restore backup
    await importRwmIntoDb(pkg);
    const summary = await importLibraryBackupJson(backupJson);
    expect(summary.progressCount).toBe(1);
    expect(summary.bookmarkCount).toBe(1);
    expect(summary.noteCount).toBe(1);
    expect(summary.statsCount).toBe(1);

    expect((await getProgress(bookId))?.pageRatio).toBeCloseTo(0.35);
    expect(await listDogEars(bookId)).toHaveLength(1);
    expect((await listUserNotes(bookId))[0].note).toBe('开篇总纲');
    expect((await getReadingStats(bookId))?.totalSeconds).toBe(900);
    expect((await getSettings()).theme).toBe('night');
    expect((await getSettings()).fontSize).toBe(20);

    // Rejects invalid backup payloads
    expect(() => parseLibraryBackup('{"not":"a backup"}')).toThrow(/备份/);
  });
});
