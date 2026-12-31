import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { HighlightColor, StoredBookSummary, UserNote } from '../types/rwm';
import { copyPlainText } from './clipboard';

const COLOR_LABEL: Record<HighlightColor, string> = {
  cinnabar: '朱砂',
  amber: '琥珀',
  jade: '青玉',
  ink: '墨灰',
};

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatReadingDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 60) return '';
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes} 分钟`;
  if (minutes === 0) return `${hours} 小时`;
  return `${hours} 小时 ${minutes} 分`;
}

function formatDateLabel(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function exportNotesToMarkdown(
  book: StoredBookSummary,
  notes: UserNote[],
): string {
  const lines: string[] = [];
  const title = book.manifest.title;
  lines.push(`# 《${title}》读书笔记`);
  if (book.manifest.author) {
    lines.push('', `> 作者：${book.manifest.author}  ·  导出自「伴读」`);
  }
  lines.push('');

  if (notes.length === 0) {
    lines.push('暂无个人划线与笔记。');
    return lines.join('\n');
  }

  const chapterOrder = new Map<string, number>();
  (book.manifest.chapters ?? []).forEach((c, idx) => chapterOrder.set(c.id, c.order ?? idx));

  const sorted = [...notes].sort((a, b) => {
    const ca = chapterOrder.get(a.chapterId) ?? 9999;
    const cb = chapterOrder.get(b.chapterId) ?? 9999;
    if (ca !== cb) return ca - cb;
    return a.createdAt - b.createdAt;
  });

  let currentChapter = '';
  for (const item of sorted) {
    if (item.chapterTitle !== currentChapter) {
      currentChapter = item.chapterTitle;
      lines.push(`## ${currentChapter}`, '');
    }
    const cleanQuote = item.quote.replace(/\s+/g, ' ').trim();
    const dateStr = formatDateLabel(item.updatedAt || item.createdAt);
    const badge = COLOR_LABEL[item.color] ?? '划线';
    lines.push(`> ${cleanQuote}`);
    if (item.note?.trim()) {
      lines.push('', item.note.trim());
    }
    lines.push('', `*${badge}${dateStr ? ` · ${dateStr}` : ''}*`, '', '---', '');
  }

  return lines.join('\n').trim() + '\n';
}

export async function shareOrCopyNotesMarkdown(
  book: StoredBookSummary,
  notes: UserNote[],
): Promise<'copied' | 'shared' | 'downloaded' | 'failed'> {
  const md = exportNotesToMarkdown(book, notes);
  const copied = await copyPlainText(md);
  if (copied) return 'copied';

  const safeTitle = book.manifest.title.replace(/[\\/:*?"<>|\s]+/g, '_') || '伴读';
  const filename = `${safeTitle}-笔记.md`;

  if (Capacitor.isNativePlatform()) {
    try {
      const written = await Filesystem.writeFile({
        path: filename,
        data: md,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: `《${book.manifest.title}》读书笔记`,
        files: [written.uri],
        dialogTitle: '保存或分享 Markdown 读书笔记',
      });
      return 'shared';
    } catch {
      return 'failed';
    }
  }

  if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return 'downloaded';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}
