export interface RwmChapterSummary {
  id: string;
  title: string;
  order: number;
  wordCount: number;
  hasRecap: boolean;
}

export interface RwmManifest {
  schemaVersion: string;
  bookId: string;
  title: string;
  subtitle?: string;
  author?: string;
  translator?: string;
  publisher?: string;
  language?: string;
  coverFile?: string;
  guidebookTitle?: string;
  chapters: RwmChapterSummary[];
}

export interface RwmGuidebookItem {
  term: string;
  tag?: string;
  summary: string;
  detail?: string;
}

export interface RwmGuidebookSection {
  id: string;
  title: string;
  items: RwmGuidebookItem[];
}

export interface RwmGuidebook {
  title?: string;
  sections: RwmGuidebookSection[];
}

export interface StyleSpan {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
}

export interface RwmAnnotation {
  id: string;
  blockId: string;
  startOffset: number;
  endOffset: number;
  exactQuote: string;
  layer1Title: string;
  layer1: string;
  layer2Label?: string;
  layer2?: string;
  sourceNote?: string;
}

export interface RwmBlock {
  type: 'heading' | 'paragraph' | 'epigraph' | 'image';
  id: string;
  text: string;
  level?: number;
  roadsign?: string;
  citation?: string;
  styles?: StyleSpan[];
  annotations?: RwmAnnotation[];
  src?: string;
  caption?: string;
}

export interface RwmRecap {
  title: string;
  intro: string;
  steps: string[];
  nextHook?: string;
}

export interface RwmChapter {
  id: string;
  title: string;
  blocks: RwmBlock[];
  recap?: RwmRecap;
}

export interface ParsedRwmPackage {
  manifest: RwmManifest;
  chapters: Record<string, RwmChapter>;
  guidebook?: RwmGuidebook;
  assets: Record<string, Uint8Array>;
}

export interface StoredBookSummary {
  bookId: string;
  manifest: RwmManifest;
  hasGuidebook: boolean;
  importedAt: number;
  coverDataUrl?: string;
}

/** Optional for positions saved by the original block-only reader. */
export interface AnchorDetail {
  anchorOffset?: number;
  anchorSubSpreadRatio?: number;
  scrollState?: {
    openNotes: string[];
    expandedNotes: string[];
    inset: number;
    noteId?: string;
    bulk: boolean;
  };
}

export interface ReadingProgress extends AnchorDetail {
  bookId: string;
  chapterId: string;
  anchorBlockId: string | null;
  pageRatio: number;
  updatedAt: number;
}

export interface DogEarBookmark extends AnchorDetail {
  id: string;
  bookId: string;
  chapterId: string;
  chapterTitle: string;
  anchorBlockId: string;
  previewText: string;
  createdAt: number;
}

export interface ReaderSettings {
  theme: 'parchment' | 'xuan' | 'night';
  fontSize: number;
  lineHeight: 'normal' | 'relaxed';
  spreadMode: 'auto' | 'dual' | 'single' | 'scroll';
  pageAnimation: 'curl' | 'slide' | 'none';
  bookOpenAnimation?: boolean;
}

export type HighlightColor = 'cinnabar' | 'amber' | 'jade' | 'ink';

export interface UserNote {
  id: string;
  bookId: string;
  chapterId: string;
  chapterTitle: string;
  blockId: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  color: HighlightColor;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookReadingStats {
  bookId: string;
  totalSeconds: number;
  lastSessionAt: number;
  activeDays: string[];
}

export interface ParagraphToken {
  text: string;
  start: number;
  end: number;
  bold: boolean;
  italic: boolean;
  annotationId?: string;
  userNoteId?: string;
  userNoteColor?: HighlightColor;
}

export interface QuoteCardRequest {
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  quote: string;
  commentary?: string;
  commentaryTitle?: string;
}
