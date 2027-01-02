import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  BookReadingStats,
  DogEarBookmark,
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

  const progress = Array.isArray(parsed.progress)
    ? parsed.progress.filter(
        (p): p is ReadingProgress =>
          isObject(p) && typeof p.bookId === 'string' && typeof p.chapterId === 'string',
      )
    : [];

  const bookmarks = Array.isArray(parsed.bookmarks)
    ? parsed.bookmarks.filter(
        (b): b is DogEarBookmark =>
          isObject(b) &&
          typeof b.id === 'string' &&
          typeof b.bookId === 'string' &&
          typeof b.chapterId === 'string',
      )
    : [];

  const userNotes = Array.isArray(parsed.userNotes)
    ? parsed.userNotes.filter(
        (n): n is UserNote =>
          isObject(n) &&
          typeof n.id === 'string' &&
          typeof n.bookId === 'string' &&
          typeof n.blockId === 'string' &&
          typeof n.quote === 'string',
      )
    : [];

  const readingStats = Array.isArray(parsed.readingStats)
    ? parsed.readingStats.filter(
        (s): s is BookReadingStats =>
          isObject(s) &&
          typeof s.bookId === 'string' &&
          typeof s.totalSeconds === 'number',
      )
    : [];

  const settings = isObject(parsed.settings)
    ? ({ ...DEFAULT_READER_SETTINGS, ...parsed.settings } as ReaderSettings)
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
  'shared' | 'downloaded' | 'failed'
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
  } catch {
    return 'failed';
  }
}
