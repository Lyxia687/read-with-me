import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

const shareMocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  writeFile: vi.fn(async () => ({ uri: 'file:///cache/bandu-backup.json' })),
  share: vi.fn(async () => ({ activityType: undefined })),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: shareMocks.isNativePlatform,
    getPlatform: () => (shareMocks.isNativePlatform() ? 'ios' : 'web'),
  },
  registerPlugin: () => ({}),
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { writeFile: shareMocks.writeFile },
}));

vi.mock('@capacitor/share', () => ({
  Share: { share: shareMocks.share },
}));

import { parsePlainEpubArchive } from '../lib/epubImport';
import { parseRwmEntries } from '../lib/rwmArchive';
import {
  parseLibraryBackup,
  shareOrDownloadLibraryBackup,
} from '../lib/backupRestore';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SW_JS = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf-8');
const VITE_CFG = fs.readFileSync(path.resolve(__dirname, '../../vite.config.ts'), 'utf-8');
const IOS_SCHEME_PATH = path.join(
  REPO_ROOT,
  'app/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme',
);
const IOS_APP_DELEGATE = fs.readFileSync(
  path.join(REPO_ROOT, 'app/ios/App/App/AppDelegate.swift'),
  'utf-8',
);

function makeEpub(xhtmlBody: string, extraFiles?: Record<string, Uint8Array>): Uint8Array {
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package version="3.0" xmlns="http://www.idpf.org/2007/opf">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>混排测试书</dc:title>
    <dc:creator>测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`),
    'OEBPS/c1.xhtml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章</title><script/></head>
  <body>${xhtmlBody}</body>
</html>`),
    ...(extraFiles ?? {}),
  });
}

describe('v1.5 whole-branch review regression fixes', () => {
  it('C1 & I11: commits shared Xcode App.xcscheme and deduplicates cold-launch URL in AppDelegate.swift', () => {
    expect(fs.existsSync(IOS_SCHEME_PATH)).toBe(true);
    const schemeXml = fs.readFileSync(IOS_SCHEME_PATH, 'utf-8');
    expect(schemeXml).toContain('BuildableName = "App.app"');
    expect(IOS_APP_DELEGATE).toContain('handledLaunchURL');
  });

  it('C2 & I4: sw.js awaits cache fallback properly, guards redirected responses, and Vite injects hashed assets', () => {
    expect(SW_JS).not.toMatch(/caches\.match\([^)]+\)\s*\|\|\s*caches\.match/);
    expect(SW_JS).toMatch(/res\.redirected/);
    expect(SW_JS).toMatch(/event\.waitUntil/);
    expect(VITE_CFG).toMatch(/sw\.js|PRECACHE_ASSETS/);
  });

  it('C3 & I6: epubImport preserves mixed-content div/br/li/blockquote text, survives self-closing <script/>, and rejects DRM EPUBs', () => {
    const epub = makeEpub(`
      <div>前半句<em>重点词</em>后半句</div>
      <div>第一行<br/>第二行</div>
      <li>引言文字<p>嵌套段落</p></li>
      <blockquote><p>题词第一段</p><p>题词第二段</p></blockquote>
    `);
    const pkg = parsePlainEpubArchive(epub, 'mixed.epub');
    const blocks = pkg.chapters['ch001'].blocks;
    const allText = blocks.map((b) => b.text).join('\n');

    expect(allText).toContain('前半句重点词后半句');
    expect(allText).toContain('第一行');
    expect(allText).toContain('第二行');
    expect(allText).toContain('引言文字');
    expect(allText).toContain('嵌套段落');
    // Blockquote multi-paragraphs must NOT smash together without separator
    expect(allText).not.toContain('题词第一段题词第二段');
    expect(allText).toContain('题词第一段');
    expect(allText).toContain('题词第二段');

    // DRM-encrypted EPUB throws explicit DRM message
    const drmEpub = makeEpub('<p>encrypted</p>', {
      'META-INF/encryption.xml': strToU8(`<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/c1.xhtml"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`),
    });
    expect(() => parsePlainEpubArchive(drmEpub, 'drm.epub')).toThrow(/DRM|加密/);
  });

  it('I5: exposes parseRwmEntries so parseBookArchive parses .rwm without double-unzipping', () => {
    expect(typeof parseRwmEntries).toBe('function');
  });

  it('I7 & I8: parseLibraryBackup strictly whitelists/sanitizes untrusted JSON and share cancellation returns cancelled', async () => {
    const hostileJson = JSON.stringify({
      schemaVersion: '1.0',
      app: 'bandu',
      progress: [
        { bookId: 'b1', chapterId: 'c1', pageRatio: 99, updatedAt: Infinity, evil: 1 },
        { bookId: '', chapterId: 'c1', pageRatio: 0.5, updatedAt: 100 },
      ],
      bookmarks: [
        { id: 'bm1', bookId: 'b1', chapterId: 'c1', chapterTitle: 'ch', anchorBlockId: 'p1', previewText: 'hi', createdAt: 123 },
      ],
      userNotes: [
        {
          id: 'n1',
          bookId: 'b1',
          chapterId: 'c1',
          chapterTitle: 'ch',
          blockId: 'p1',
          startOffset: 0,
          endOffset: 5,
          quote: 'hello',
          color: 'cinnabar" onclick="alert(1)',
          createdAt: 100,
          updatedAt: 100,
        },
      ],
      readingStats: [
        { bookId: 'b1', totalSeconds: -50, lastSessionAt: 100, activeDays: '2027-01-01' },
      ],
      settings: {
        theme: 'hacked',
        fontSize: 999,
        lineHeight: 99,
        spreadMode: 'invalid',
        bookOpenAnimation: 'yes',
        extraJunk: true,
      },
    });

    const parsed = parseLibraryBackup(hostileJson);
    // Invalid empty bookId dropped; Infinity updatedAt sanitized/clamped; pageRatio clamped [0,1]
    expect(parsed.progress).toHaveLength(1);
    expect(parsed.progress[0].pageRatio).toBeLessThanOrEqual(1);
    expect(Number.isFinite(parsed.progress[0].updatedAt)).toBe(true);
    expect((parsed.progress[0] as unknown as Record<string, unknown>).evil).toBeUndefined();

    // Invalid color enum sanitized to safe default 'cinnabar'
    expect(parsed.userNotes).toHaveLength(1);
    expect(parsed.userNotes[0].color).toBe('cinnabar');

    // Non-array activeDays and negative totalSeconds sanitized cleanly
    expect(parsed.readingStats[0].totalSeconds).toBe(0);
    expect(Array.isArray(parsed.readingStats[0].activeDays)).toBe(true);
    expect(parsed.readingStats[0].activeDays).toEqual([]);

    // Settings strictly whitelisted and range-clamped
    expect(parsed.settings?.theme).toBe('parchment');
    expect(parsed.settings?.fontSize).toBe(28);
    expect((parsed.settings as unknown as Record<string, unknown>).extraJunk).toBeUndefined();

    // I8: Share sheet dismissal on iOS returns 'cancelled' instead of 'failed'
    shareMocks.isNativePlatform.mockReturnValue(true);
    shareMocks.share.mockRejectedValueOnce(new Error('Share canceled'));
    const outcome = await shareOrDownloadLibraryBackup();
    expect(outcome).toBe('cancelled');
  });
});
