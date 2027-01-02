import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  BookReadingStats,
  DogEarBookmark,
  HighlightColor,
  ReaderSettings,
  ReadingProgress,
  UserNote,
} from '../types/rwm';
import {
  DEFAULT_READER_SETTINGS,
  exportAllUserData,
  restoreAllUserData,
  type RestoreUserDataSummary,
} from './db';

export const BACKUP_SCHEMA_VERSION = '1.0';

const VALID_THEMES = new Set<ReaderSettings['theme']>(['parchment', 'xuan', 'night']);
const VALID_LINE_HEIGHTS = new Set<ReaderSettings['lineHeight']>(['normal', 'relaxed']);
const VALID_SPREAD_MODES = new Set<ReaderSettings['spreadMode']>(['auto', 'single', 'dual', 'scroll']);
const VALID_PAGE_ANIMS = new Set<ReaderSettings['pageAnimation']>(['curl', 'slide', 'none']);
const VALID_COLORS = new Set<HighlightColor>(['cinnabar', 'amber', 'jade', 'ink']);

export interface BanduBackupPayload {
  schemaVersion: '1.0';
  app: 'bandu';
  exportedAt: string;
  bookTitles?: Record<string, string>;
  progress: ReadingProgress[];
  bookmarks: DogEarBookmark[];
  userNotes: UserNote[];
  readingStats: BookReadingStats[];
  settings?: ReaderSettings;
}

export async function exportLibraryBackupJson(): Promise<string> {
  const snapshot = await exportAllUserData();
  const payload: BanduBackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: 'bandu',
    exportedAt: new Date().toISOString(),
    bookTitles: snapshot.bookTitles,
    progress: snapshot.progress,
    bookmarks: snapshot.bookmarks,
    userNotes: snapshot.userNotes,
    readingStats: snapshot.readingStats,
    settings: snapshot.settings,
  };
  return JSON.stringify(payload, null, 2) + '\n';
}

function isObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function safeTimestamp(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback;
}

export function sanitizeReaderSettings(raw: unknown): ReaderSettings {
  if (!isObject(raw)) return { ...DEFAULT_READER_SETTINGS };
  const theme = VALID_THEMES.has(raw.theme as ReaderSettings['theme'])
    ? (raw.theme as ReaderSettings['theme'])
    : DEFAULT_READER_SETTINGS.theme;
  const fontSize =
    typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
      ? Math.min(28, Math.max(14, Math.round(raw.fontSize)))
      : DEFAULT_READER_SETTINGS.fontSize;
  const lineHeight = VALID_LINE_HEIGHTS.has(raw.lineHeight as ReaderSettings['lineHeight'])
    ? (raw.lineHeight as ReaderSettings['lineHeight'])
    : DEFAULT_READER_SETTINGS.lineHeight;
  const spreadMode = VALID_SPREAD_MODES.has(raw.spreadMode as ReaderSettings['spreadMode'])
    ? (raw.spreadMode as ReaderSettings['spreadMode'])
    : DEFAULT_READER_SETTINGS.spreadMode;
  const pageAnimation = VALID_PAGE_ANIMS.has(raw.pageAnimation as ReaderSettings['pageAnimation'])
    ? (raw.pageAnimation as ReaderSettings['pageAnimation'])
    : DEFAULT_READER_SETTINGS.pageAnimation;
  const bookOpenAnimation =
    typeof raw.bookOpenAnimation === 'boolean'
      ? raw.bookOpenAnimation
      : DEFAULT_READER_SETTINGS.bookOpenAnimation;

  return {
    theme,
    fontSize,
    lineHeight,
    spreadMode,
    pageAnimation,
    bookOpenAnimation,
  };
}

export function parseLibraryBackup(rawJson: string): BanduBackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式，无法恢复。');
  }

  if (
    !isObject(parsed) ||
    parsed.app !== 'bandu' ||
    parsed.schemaVersion !== BACKUP_SCHEMA_VERSION
  ) {
    throw new Error('无法识别该备份文件：请确认选择的是「伴读」导出的 1.0 备份 JSON。');
  }

  const now = Date.now();
  const progress: ReadingProgress[] = [];
  if (Array.isArray(parsed.progress)) {
    for (const p of parsed.progress) {
      if (!isObject(p)) continue;
      const bookId = nonEmptyString(p.bookId);
      const chapterId = nonEmptyString(p.chapterId);
      if (!bookId || !chapterId) continue;
      const rawRatio = typeof p.pageRatio === 'number' && Number.isFinite(p.pageRatio) ? p.pageRatio : 0;
      const rec: ReadingProgress = {
        bookId,
        chapterId,
        anchorBlockId: typeof p.anchorBlockId === 'string' && p.anchorBlockId ? p.anchorBlockId : null,
        pageRatio: Math.min(1, Math.max(0, rawRatio)),
        updatedAt: safeTimestamp(p.updatedAt, now),
      };
      if (typeof p.anchorOffset === 'number' && Number.isInteger(p.anchorOffset) && p.anchorOffset >= 0) {
        rec.anchorOffset = p.anchorOffset;
      }
      if (
        typeof p.anchorSubSpreadRatio === 'number' &&
        Number.isFinite(p.anchorSubSpreadRatio)
      ) {
        rec.anchorSubSpreadRatio = Math.min(1, Math.max(0, p.anchorSubSpreadRatio));
      }
      progress.push(rec);
    }
  }

  const bookmarks: DogEarBookmark[] = [];
  if (Array.isArray(parsed.bookmarks)) {
    for (const b of parsed.bookmarks) {
      if (!isObject(b)) continue;
      const id = nonEmptyString(b.id);
      const bookId = nonEmptyString(b.bookId);
      const chapterId = nonEmptyString(b.chapterId);
      const anchorBlockId = nonEmptyString(b.anchorBlockId);
      if (!id || !bookId || !chapterId || !anchorBlockId) continue;
      bookmarks.push({
        id,
        bookId,
        chapterId,
        chapterTitle: typeof b.chapterTitle === 'string' ? b.chapterTitle : '',
        anchorBlockId,
        previewText: typeof b.previewText === 'string' ? b.previewText : '',
        createdAt: safeTimestamp(b.createdAt, now),
        ...(typeof b.anchorOffset === 'number' && Number.isInteger(b.anchorOffset) && b.anchorOffset >= 0
          ? { anchorOffset: b.anchorOffset }
          : {}),
      });
    }
  }

  const userNotes: UserNote[] = [];
  if (Array.isArray(parsed.userNotes)) {
    for (const n of parsed.userNotes) {
      if (!isObject(n)) continue;
      const id = nonEmptyString(n.id);
      const bookId = nonEmptyString(n.bookId);
      const chapterId = nonEmptyString(n.chapterId);
      const blockId = nonEmptyString(n.blockId);
      const quote = nonEmptyString(n.quote);
      const startOffset =
        typeof n.startOffset === 'number' && Number.isInteger(n.startOffset) && n.startOffset >= 0
          ? n.startOffset
          : null;
      const endOffset =
        typeof n.endOffset === 'number' && Number.isInteger(n.endOffset)
          ? n.endOffset
          : null;
      if (!id || !bookId || !chapterId || !blockId || !quote || startOffset === null || endOffset === null || endOffset <= startOffset) {
        continue;
      }
      const color: HighlightColor = VALID_COLORS.has(n.color as HighlightColor)
        ? (n.color as HighlightColor)
        : 'cinnabar';
      const noteText = typeof n.note === 'string' && n.note.trim() ? n.note.trim() : undefined;
      userNotes.push({
        id,
        bookId,
        chapterId,
        chapterTitle: typeof n.chapterTitle === 'string' ? n.chapterTitle : '',
        blockId,
        startOffset,
        endOffset,
        quote,
        color,
        ...(noteText ? { note: noteText } : {}),
        createdAt: safeTimestamp(n.createdAt, now),
        updatedAt: safeTimestamp(n.updatedAt, now),
      });
    }
  }

  const readingStats: BookReadingStats[] = [];
  if (Array.isArray(parsed.readingStats)) {
    for (const s of parsed.readingStats) {
      if (!isObject(s)) continue;
      const bookId = nonEmptyString(s.bookId);
      if (!bookId) continue;
      const totalSeconds =
        typeof s.totalSeconds === 'number' && Number.isFinite(s.totalSeconds)
          ? Math.max(0, Math.round(s.totalSeconds))
          : 0;
      const activeDays = Array.isArray(s.activeDays)
        ? Array.from(
            new Set(
              s.activeDays.filter(
                (d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d),
              ),
            ),
          ).sort()
        : [];
      readingStats.push({
        bookId,
        totalSeconds,
        lastSessionAt: safeTimestamp(s.lastSessionAt, 0),
        activeDays,
      });
    }
  }

  const settings = isObject(parsed.settings)
    ? sanitizeReaderSettings(parsed.settings)
    : undefined;

  return {
    schemaVersion: '1.0',
    app: 'bandu',
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    progress,
    bookmarks,
    userNotes,
    readingStats,
    settings,
  };
}

export async function importLibraryBackupJson(
  rawJson: string,
): Promise<RestoreUserDataSummary> {
  const payload = parseLibraryBackup(rawJson);
  return restoreAllUserData({
    progress: payload.progress,
    bookmarks: payload.bookmarks,
    userNotes: payload.userNotes,
    readingStats: payload.readingStats,
    settings: payload.settings,
  });
}

export async function shareOrDownloadLibraryBackup(): Promise<
  'shared' | 'downloaded' | 'cancelled' | 'failed'
> {
  try {
    const jsonText = await exportLibraryBackupJson();
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `bandu-backup-${stamp}.json`;

    if (Capacitor.isNativePlatform()) {
      const written = await Filesystem.writeFile({
        path: filename,
        data: jsonText,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: '伴读 · 本地进度与笔记备份',
        files: [written.uri],
        dialogTitle: '保存或发送伴读备份文件',
      });
      return 'shared';
    }

    if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return 'downloaded';
    }
    return 'failed';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (/cancel/i.test(msg)) {
      return 'cancelled';
    }
    return 'failed';
  }
}
