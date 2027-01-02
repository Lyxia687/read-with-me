import type {
  AnchorDetail,
  BookReadingStats,
  DogEarBookmark,
  HighlightColor,
  ParsedRwmPackage,
  ReaderSettings,
  ReadingProgress,
  RwmChapter,
  RwmGuidebook,
  RwmManifest,
  StoredBookSummary,
  UserNote,
} from '../types/rwm';

const DB_NAME = 'read-with-me-db';
const DB_VERSION = 2;

const STORE_BOOKS = 'books';
const STORE_CHAPTERS = 'chapters';
const STORE_ASSETS = 'assets';
const STORE_PROGRESS = 'progress';
const STORE_BOOKMARKS = 'bookmarks';
const STORE_SETTINGS = 'settings';
const STORE_NOTES = 'user_notes';
const STORE_READING_STATS = 'reading_stats';

const SETTINGS_RECORD_ID = 'reader-settings';

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'parchment',
  fontSize: 17,
  lineHeight: 'relaxed',
  spreadMode: 'auto',
  pageAnimation: 'curl',
  bookOpenAnimation: true,
};

interface StoredBookRecord extends StoredBookSummary {
  guidebook?: RwmGuidebook;
}

interface StoredChapterRecord {
  key: string;
  bookId: string;
  chapterId: string;
  chapter: RwmChapter;
}

interface StoredAssetRecord {
  key: string;
  bookId: string;
  path: string;
  mimeType: string;
  data: Uint8Array;
}

interface StoredSettingsRecord {
  id: string;
  settings: ReaderSettings;
}

export interface ToggleDogEarInput extends AnchorDetail {
  bookId: string;
  chapterId: string;
  chapterTitle: string;
  anchorBlockId: string;
  previewText: string;
}

export interface ToggleDogEarResult {
  added: boolean;
  bookmark?: DogEarBookmark;
  bookmarks: DogEarBookmark[];
}

let dbPromise: Promise<IDBDatabase> | null = null;
const assetUrlCache = new Map<string, string>();

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'bookId' });
      }

      if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
        const chapterStore = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
        chapterStore.createIndex('by_bookId', 'bookId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        const assetStore = db.createObjectStore(STORE_ASSETS, { keyPath: 'key' });
        assetStore.createIndex('by_bookId', 'bookId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
        db.createObjectStore(STORE_PROGRESS, { keyPath: 'bookId' });
      }

      if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
        const bookmarkStore = db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'id' });
        bookmarkStore.createIndex('by_bookId', 'bookId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(STORE_NOTES)) {
        const noteStore = db.createObjectStore(STORE_NOTES, { keyPath: 'id' });
        noteStore.createIndex('by_bookId', 'bookId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_READING_STATS)) {
        db.createObjectStore(STORE_READING_STATS, { keyPath: 'bookId' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('无法打开本地 IndexedDB 数据库。'));
    };
  });

  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 请求失败。'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 事务提交失败。'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 事务已中止。'));
  });
}

function replaceBookRecordsInStore<T>(
  store: IDBObjectStore,
  bookId: string,
  newRecords: T[],
): void {
  const index = store.index('by_bookId');
  const keysReq = index.getAllKeys(IDBKeyRange.only(bookId));
  keysReq.onsuccess = () => {
    for (const key of keysReq.result) {
      store.delete(key);
    }
    for (const item of newRecords) {
      store.put(item);
    }
  };
}

function deleteByBookIdFromStore(store: IDBObjectStore, bookId: string): void {
  const index = store.index('by_bookId');
  const keysReq = index.getAllKeys(IDBKeyRange.only(bookId));
  keysReq.onsuccess = () => {
    for (const key of keysReq.result) {
      store.delete(key);
    }
  };
}

function normalizeAssetPath(assetPath: string): string {
  return assetPath.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

function inferMimeType(assetPath: string): string {
  const lower = assetPath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function uint8ToDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${uint8ToBase64(bytes)}`;
}

function revokeCachedUrlsForBook(bookId: string): void {
  const prefix = `${bookId}::`;
  for (const [key, url] of assetUrlCache.entries()) {
    if (key.startsWith(prefix)) {
      if (url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      assetUrlCache.delete(key);
    }
  }
}

function toSummary(record: StoredBookRecord): StoredBookSummary {
  return {
    bookId: record.bookId,
    manifest: record.manifest,
    hasGuidebook: record.hasGuidebook,
    importedAt: record.importedAt,
    coverDataUrl: record.coverDataUrl,
  };
}

/**
 * Import (or re-import) a parsed `.rwm` package into IndexedDB.
 * Re-importing the same `bookId` updates manifest, chapters, guidebook, and assets
 * while preserving existing `ReadingProgress` and `DogEarBookmark[]`.
 */
export async function importRwmIntoDb(
  pkg: ParsedRwmPackage,
  options?: { importedAt?: number },
): Promise<StoredBookSummary> {
  const db = await openDatabase();
  const { manifest, chapters, guidebook, assets } = pkg;
  const bookId = manifest.bookId;

  let coverDataUrl: string | undefined;
  if (manifest.coverFile) {
    const normalizedCover = normalizeAssetPath(manifest.coverFile);
    const coverBytes = assets[normalizedCover] ?? assets[manifest.coverFile];
    if (coverBytes) {
      coverDataUrl = uint8ToDataUrl(coverBytes, inferMimeType(normalizedCover));
    }
  }

  const record: StoredBookRecord = {
    bookId,
    manifest: manifest as RwmManifest,
    hasGuidebook: Boolean(guidebook && guidebook.sections.length > 0),
    importedAt: options?.importedAt ?? Date.now(),
    coverDataUrl,
    guidebook,
  };

  const chapterRecords: StoredChapterRecord[] = Object.entries(chapters).map(
    ([chapterId, chapter]) => ({
      key: `${bookId}::${chapterId}`,
      bookId,
      chapterId,
      chapter,
    }),
  );

  const assetRecords: StoredAssetRecord[] = Object.entries(assets).map(
    ([rawPath, data]) => {
      const normalizedPath = normalizeAssetPath(rawPath);
      return {
        key: `${bookId}::${normalizedPath}`,
        bookId,
        path: normalizedPath,
        mimeType: inferMimeType(normalizedPath),
        data,
      };
    },
  );

  const tx = db.transaction([STORE_BOOKS, STORE_CHAPTERS, STORE_ASSETS], 'readwrite');
  const bookStore = tx.objectStore(STORE_BOOKS);
  const chapterStore = tx.objectStore(STORE_CHAPTERS);
  const assetStore = tx.objectStore(STORE_ASSETS);

  bookStore.put(record);
  replaceBookRecordsInStore(chapterStore, bookId, chapterRecords);
  replaceBookRecordsInStore(assetStore, bookId, assetRecords);

  await transactionDone(tx);
  revokeCachedUrlsForBook(bookId);

  return toSummary(record);
}

export async function listBooks(): Promise<StoredBookSummary[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BOOKS, 'readonly');
  const records = await requestToPromise(
    tx.objectStore(STORE_BOOKS).getAll() as IDBRequest<StoredBookRecord[]>,
  );
  return records
    .map(toSummary)
    .sort((a, b) => b.importedAt - a.importedAt);
}

export async function getChapter(bookId: string, chapterId: string): Promise<RwmChapter | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_CHAPTERS, 'readonly');
  const record = await requestToPromise(
    tx
      .objectStore(STORE_CHAPTERS)
      .get(`${bookId}::${chapterId}`) as IDBRequest<StoredChapterRecord | undefined>,
  );
  return record?.chapter ?? null;
}

export async function listChaptersForBook(bookId: string): Promise<RwmChapter[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_CHAPTERS, 'readonly');
  const index = tx.objectStore(STORE_CHAPTERS).index('by_bookId');
  const records = await requestToPromise(
    index.getAll(IDBKeyRange.only(bookId)) as IDBRequest<StoredChapterRecord[]>,
  );
  return records.map((rec) => rec.chapter);
}

export async function getGuidebook(bookId: string): Promise<RwmGuidebook | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BOOKS, 'readonly');
  const record = await requestToPromise(
    tx.objectStore(STORE_BOOKS).get(bookId) as IDBRequest<StoredBookRecord | undefined>,
  );
  return record?.guidebook ?? null;
}

export async function getAssetUrl(bookId: string, assetPath: string): Promise<string | null> {
  const normalizedPath = normalizeAssetPath(assetPath);
  const cacheKey = `${bookId}::${normalizedPath}`;
  const cached = assetUrlCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const db = await openDatabase();
  const tx = db.transaction(STORE_ASSETS, 'readonly');
  const record = await requestToPromise(
    tx.objectStore(STORE_ASSETS).get(cacheKey) as IDBRequest<StoredAssetRecord | undefined>,
  );
  if (!record) {
    return null;
  }

  // A concurrent read can have populated the cache while IndexedDB was busy.
  const resolved = assetUrlCache.get(cacheKey);
  if (resolved) return resolved;

  let url: string;
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const copy = new Uint8Array(record.data.byteLength);
    copy.set(record.data);
    const blob = new Blob([copy.buffer], { type: record.mimeType });
    url = URL.createObjectURL(blob);
  } else {
    url = uint8ToDataUrl(record.data, record.mimeType);
  }

  assetUrlCache.set(cacheKey, url);
  return url;
}

export async function saveProgress(progress: ReadingProgress): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROGRESS, 'readwrite');
  tx.objectStore(STORE_PROGRESS).put(progress);
  await transactionDone(tx);
}

export async function getProgress(bookId: string): Promise<ReadingProgress | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROGRESS, 'readonly');
  const record = await requestToPromise(
    tx.objectStore(STORE_PROGRESS).get(bookId) as IDBRequest<ReadingProgress | undefined>,
  );
  return record ?? null;
}

export async function listDogEars(bookId: string): Promise<DogEarBookmark[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
  const index = tx.objectStore(STORE_BOOKMARKS).index('by_bookId');
  const records = await requestToPromise(
    index.getAll(IDBKeyRange.only(bookId)) as IDBRequest<DogEarBookmark[]>,
  );
  return records.sort((a, b) => b.createdAt - a.createdAt);
}

export async function toggleDogEar(input: ToggleDogEarInput): Promise<ToggleDogEarResult> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
  const store = tx.objectStore(STORE_BOOKMARKS);
  const index = store.index('by_bookId');

  let added = false;
  let bookmark: DogEarBookmark | undefined;
  let nextList: DogEarBookmark[] = [];

  const req = index.getAll(IDBKeyRange.only(input.bookId)) as IDBRequest<DogEarBookmark[]>;
  req.onsuccess = () => {
    const existingList = req.result ?? [];
    const match = existingList.find(
      (b) => b.chapterId === input.chapterId && b.anchorBlockId === input.anchorBlockId &&
        (b.anchorOffset ?? 0) === (input.anchorOffset ?? 0) &&
        (b.anchorSubSpreadRatio ?? 0) === (input.anchorSubSpreadRatio ?? 0),
    );

    if (match) {
      store.delete(match.id);
      added = false;
      nextList = existingList.filter((b) => b.id !== match.id);
    } else {
      const suffix = input.anchorOffset ? '#char-' + input.anchorOffset
        : input.anchorSubSpreadRatio ? '#page-' + input.anchorSubSpreadRatio : '';
      bookmark = {
        ...input,
        id: [input.bookId, input.chapterId, input.anchorBlockId].map(encodeURIComponent).join('::') + suffix,
        createdAt: Date.now(),
      };
      store.put(bookmark);
      added = true;
      nextList = [...existingList, bookmark];
    }
  };

  await transactionDone(tx);

  return {
    added,
    bookmark,
    bookmarks: nextList.sort((a, b) => b.createdAt - a.createdAt),
  };
}

export async function deleteBook(bookId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORE_BOOKS,
      STORE_CHAPTERS,
      STORE_ASSETS,
      STORE_PROGRESS,
      STORE_BOOKMARKS,
      STORE_NOTES,
      STORE_READING_STATS,
    ],
    'readwrite',
  );

  tx.objectStore(STORE_BOOKS).delete(bookId);
  tx.objectStore(STORE_PROGRESS).delete(bookId);
  tx.objectStore(STORE_READING_STATS).delete(bookId);

  deleteByBookIdFromStore(tx.objectStore(STORE_CHAPTERS), bookId);
  deleteByBookIdFromStore(tx.objectStore(STORE_ASSETS), bookId);
  deleteByBookIdFromStore(tx.objectStore(STORE_BOOKMARKS), bookId);
  deleteByBookIdFromStore(tx.objectStore(STORE_NOTES), bookId);

  await transactionDone(tx);
  revokeCachedUrlsForBook(bookId);
}

export interface SaveUserNoteInput {
  id?: string;
  bookId: string;
  chapterId: string;
  chapterTitle: string;
  blockId: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  color: HighlightColor;
  note?: string;
  createdAt?: number;
}

export async function listUserNotes(bookId: string): Promise<UserNote[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_NOTES, 'readonly');
  const index = tx.objectStore(STORE_NOTES).index('by_bookId');
  const list = await requestToPromise(
    index.getAll(IDBKeyRange.only(bookId)) as IDBRequest<UserNote[]>,
  );
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveUserNote(input: SaveUserNoteInput): Promise<UserNote> {
  const db = await openDatabase();
  const now = Date.now();
  const record: UserNote = {
    id: input.id || `note-${now}-${Math.random().toString(36).slice(2, 8)}`,
    bookId: input.bookId,
    chapterId: input.chapterId,
    chapterTitle: input.chapterTitle,
    blockId: input.blockId,
    startOffset: Math.max(0, Math.trunc(input.startOffset)),
    endOffset: Math.max(0, Math.trunc(input.endOffset)),
    quote: input.quote.trim(),
    color: input.color,
    note: input.note?.trim() || undefined,
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  };
  const tx = db.transaction(STORE_NOTES, 'readwrite');
  tx.objectStore(STORE_NOTES).put(record);
  await transactionDone(tx);
  return record;
}

export async function deleteUserNote(noteId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_NOTES, 'readwrite');
  tx.objectStore(STORE_NOTES).delete(noteId);
  await transactionDone(tx);
}

export async function getReadingStats(bookId: string): Promise<BookReadingStats | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_READING_STATS, 'readonly');
  const rec = await requestToPromise(
    tx.objectStore(STORE_READING_STATS).get(bookId) as IDBRequest<BookReadingStats | undefined>,
  );
  return rec ?? null;
}

export async function recordReadingSeconds(
  bookId: string,
  deltaSeconds: number,
  dateKey?: string,
): Promise<BookReadingStats> {
  const safeDelta = Math.max(0, Math.round(deltaSeconds));
  const today =
    dateKey ||
    (() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();

  const db = await openDatabase();
  const tx = db.transaction(STORE_READING_STATS, 'readwrite');
  const store = tx.objectStore(STORE_READING_STATS);
  let updated: BookReadingStats = {
    bookId,
    totalSeconds: safeDelta,
    lastSessionAt: Date.now(),
    activeDays: safeDelta > 0 ? [today] : [],
  };
  const getReq = store.get(bookId) as IDBRequest<BookReadingStats | undefined>;
  getReq.onsuccess = () => {
    const existing = getReq.result;
    const days = new Set(existing?.activeDays ?? []);
    if (safeDelta > 0) days.add(today);
    updated = {
      bookId,
      totalSeconds: (existing?.totalSeconds ?? 0) + safeDelta,
      lastSessionAt: Date.now(),
      activeDays: Array.from(days).sort(),
    };
    store.put(updated);
  };
  await transactionDone(tx);
  return updated;
}

export async function getSettings(): Promise<ReaderSettings> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_SETTINGS, 'readonly');
  const record = await requestToPromise(
    tx
      .objectStore(STORE_SETTINGS)
      .get(SETTINGS_RECORD_ID) as IDBRequest<StoredSettingsRecord | undefined>,
  );
  return {
    ...DEFAULT_READER_SETTINGS,
    ...(record?.settings ?? {}),
  };
}

export async function saveSettings(settings: ReaderSettings): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_SETTINGS, 'readwrite');
  const record: StoredSettingsRecord = {
    id: SETTINGS_RECORD_ID,
    settings: {
      ...DEFAULT_READER_SETTINGS,
      ...settings,
    },
  };
  tx.objectStore(STORE_SETTINGS).put(record);
  await transactionDone(tx);
}

export interface LibraryUserDataSnapshot {
  progress: ReadingProgress[];
  bookmarks: DogEarBookmark[];
  userNotes: UserNote[];
  readingStats: BookReadingStats[];
  settings: ReaderSettings;
  bookTitles: Record<string, string>;
}

export interface RestoreUserDataSummary {
  progressCount: number;
  bookmarkCount: number;
  noteCount: number;
  statsCount: number;
}

/**
 * Reads all user-authored local reading state (progress, bookmarks, personal highlights/notes,
 * quiet reading duration stats, and reader preferences) in a single readonly transaction.
 */
export async function exportAllUserData(): Promise<LibraryUserDataSnapshot> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORE_BOOKS,
      STORE_PROGRESS,
      STORE_BOOKMARKS,
      STORE_NOTES,
      STORE_READING_STATS,
      STORE_SETTINGS,
    ],
    'readonly',
  );
  const [books, progress, bookmarks, userNotes, readingStats, settingsRec] =
    await Promise.all([
      requestToPromise(
        tx.objectStore(STORE_BOOKS).getAll() as IDBRequest<StoredBookRecord[]>,
      ),
      requestToPromise(
        tx.objectStore(STORE_PROGRESS).getAll() as IDBRequest<ReadingProgress[]>,
      ),
      requestToPromise(
        tx.objectStore(STORE_BOOKMARKS).getAll() as IDBRequest<DogEarBookmark[]>,
      ),
      requestToPromise(
        tx.objectStore(STORE_NOTES).getAll() as IDBRequest<UserNote[]>,
      ),
      requestToPromise(
        tx.objectStore(STORE_READING_STATS).getAll() as IDBRequest<BookReadingStats[]>,
      ),
      requestToPromise(
        tx
          .objectStore(STORE_SETTINGS)
          .get(SETTINGS_RECORD_ID) as IDBRequest<StoredSettingsRecord | undefined>,
      ),
    ]);

  const bookTitles: Record<string, string> = {};
  for (const b of books) {
    bookTitles[b.bookId] = b.manifest.title;
  }

  return {
    progress,
    bookmarks,
    userNotes,
    readingStats,
    settings: {
      ...DEFAULT_READER_SETTINGS,
      ...(settingsRec?.settings ?? {}),
    },
    bookTitles,
  };
}

/**
 * Non-destructively merges a validated backup snapshot into local IndexedDB stores:
 * keeps newer progress timestamps, unions bookmarks & user notes, takes max reading seconds
 * with unioned activeDays, and applies saved preferences.
 */
export async function restoreAllUserData(
  snapshot: Partial<LibraryUserDataSnapshot>,
): Promise<RestoreUserDataSummary> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORE_PROGRESS,
      STORE_BOOKMARKS,
      STORE_NOTES,
      STORE_READING_STATS,
      STORE_SETTINGS,
    ],
    'readwrite',
  );

  const progressStore = tx.objectStore(STORE_PROGRESS);
  const bookmarkStore = tx.objectStore(STORE_BOOKMARKS);
  const noteStore = tx.objectStore(STORE_NOTES);
  const statsStore = tx.objectStore(STORE_READING_STATS);
  const settingsStore = tx.objectStore(STORE_SETTINGS);

  let progressCount = 0;
  let bookmarkCount = 0;
  let noteCount = 0;
  let statsCount = 0;

  for (const prog of snapshot.progress ?? []) {
    progressCount += 1;
    const req = progressStore.get(prog.bookId) as IDBRequest<ReadingProgress | undefined>;
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing || (prog.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
        progressStore.put(prog);
      }
    };
  }

  for (const bm of snapshot.bookmarks ?? []) {
    bookmarkCount += 1;
    bookmarkStore.put(bm);
  }

  for (const note of snapshot.userNotes ?? []) {
    noteCount += 1;
    const req = noteStore.get(note.id) as IDBRequest<UserNote | undefined>;
    req.onsuccess = () => {
      const existing = req.result;
      if (!existing || (note.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
        noteStore.put(note);
      }
    };
  }

  for (const st of snapshot.readingStats ?? []) {
    statsCount += 1;
    const incomingDays = Array.isArray(st.activeDays)
      ? st.activeDays.filter((d): d is string => typeof d === 'string')
      : [];
    const incomingSec =
      typeof st.totalSeconds === 'number' && Number.isFinite(st.totalSeconds)
        ? Math.max(0, Math.round(st.totalSeconds))
        : 0;
    const incomingLast =
      typeof st.lastSessionAt === 'number' && Number.isFinite(st.lastSessionAt)
        ? Math.max(0, st.lastSessionAt)
        : 0;
    const req = statsStore.get(st.bookId) as IDBRequest<BookReadingStats | undefined>;
    req.onsuccess = () => {
      const existing = req.result;
      const days = new Set<string>([
        ...(Array.isArray(existing?.activeDays) ? existing.activeDays : []),
        ...incomingDays,
      ]);
      const merged: BookReadingStats = {
        bookId: st.bookId,
        totalSeconds: Math.max(existing?.totalSeconds ?? 0, incomingSec),
        lastSessionAt: Math.max(existing?.lastSessionAt ?? 0, incomingLast),
        activeDays: Array.from(days).sort(),
      };
      statsStore.put(merged);
    };
  }

  if (snapshot.settings) {
    const s = snapshot.settings;
    settingsStore.put({
      id: SETTINGS_RECORD_ID,
      settings: {
        theme: s.theme ?? DEFAULT_READER_SETTINGS.theme,
        fontSize: s.fontSize ?? DEFAULT_READER_SETTINGS.fontSize,
        lineHeight: s.lineHeight ?? DEFAULT_READER_SETTINGS.lineHeight,
        spreadMode: s.spreadMode ?? DEFAULT_READER_SETTINGS.spreadMode,
        pageAnimation: s.pageAnimation ?? DEFAULT_READER_SETTINGS.pageAnimation,
        bookOpenAnimation:
          typeof s.bookOpenAnimation === 'boolean'
            ? s.bookOpenAnimation
            : DEFAULT_READER_SETTINGS.bookOpenAnimation,
      },
    } satisfies StoredSettingsRecord);
  }

  await transactionDone(tx);
  return { progressCount, bookmarkCount, noteCount, statsCount };
}
