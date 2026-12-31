import React, { useEffect, useMemo, useState } from 'react';
import { BookMarked, Download, Highlighter, List, Trash2, X } from 'lucide-react';
import type { DogEarBookmark, RwmChapterSummary, UserNote } from '../types/rwm';

export type TocDrawerTab = 'toc' | 'bookmarks' | 'notes';

export interface TocBookmarkDrawerProps {
  isOpen: boolean;
  bookTitle: string;
  chapters: RwmChapterSummary[];
  currentChapterId: string;
  bookmarks: DogEarBookmark[];
  userNotes?: UserNote[];
  initialTab?: TocDrawerTab;
  onClose: () => void;
  onSelectChapter: (chapterId: string) => void;
  onSelectBookmark: (bookmark: DogEarBookmark) => void;
  onDeleteBookmark: (bookmark: DogEarBookmark) => void;
  onSelectUserNote?: (note: UserNote) => void;
  onDeleteUserNote?: (note: UserNote) => void;
  onExportNotes?: () => void;
}

function formatWordCount(count: number): string {
  if (count <= 0) return '';
  if (count >= 10000) {
    return `${(count / 10000).toFixed(1)} 万字`;
  }
  return `${count.toLocaleString('zh-CN')} 字`;
}

function formatBookmarkTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${d} ${hh}:${mm}`;
}

export const TocBookmarkDrawer: React.FC<TocBookmarkDrawerProps> = ({
  isOpen,
  bookTitle,
  chapters,
  currentChapterId,
  bookmarks,
  userNotes = [],
  initialTab = 'toc',
  onClose,
  onSelectChapter,
  onSelectBookmark,
  onDeleteBookmark,
  onSelectUserNote,
  onDeleteUserNote,
  onExportNotes,
}) => {
  const [activeTab, setActiveTab] = useState<TocDrawerTab>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  const orderedChapters = useMemo(
    () => [...chapters].sort((a, b) => a.order - b.order),
    [chapters],
  );

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="rwm-overlay-backdrop align-left"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="目录、书签与笔记"
    >
      <aside
        className="rwm-drawer-panel from-left"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rwm-drawer-header">
          <div>
            <div className="rwm-drawer-kicker">全书索引</div>
            <h2 className="rwm-drawer-title">{bookTitle}</h2>
          </div>
          <button
            type="button"
            className="rwm-icon-close-btn"
            onClick={onClose}
            aria-label="关闭目录与书签"
          >
            <X size={17} />
          </button>
        </div>

        <div className="rwm-drawer-controls">
          <div className="rwm-segmented-tabs" role="tablist" aria-label="导航标签">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'toc'}
              className={`rwm-segmented-tab ${activeTab === 'toc' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('toc')}
            >
              <List size={14} />
              <span>目录 ({orderedChapters.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'bookmarks'}
              className={`rwm-segmented-tab ${
                activeTab === 'bookmarks' ? 'is-active' : ''
              }`}
              onClick={() => setActiveTab('bookmarks')}
            >
              <BookMarked size={14} />
              <span>书签 ({bookmarks.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'notes'}
              className={`rwm-segmented-tab ${activeTab === 'notes' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('notes')}
            >
              <Highlighter size={14} />
              <span>笔记 ({userNotes.length})</span>
            </button>
          </div>
        </div>

        <div className="rwm-drawer-body">
          {activeTab === 'toc' ? (
            orderedChapters.length === 0 ? (
              <div className="rwm-drawer-empty">暂无章节目录。</div>
            ) : (
              orderedChapters.map((chapter, idx) => {
                const isCurrent = chapter.id === currentChapterId;
                const words = formatWordCount(chapter.wordCount);
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    className={`rwm-toc-item ${isCurrent ? 'is-current' : ''}`}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => {
                      onSelectChapter(chapter.id);
                      onClose();
                    }}
                  >
                    <span className="rwm-toc-index">{String(idx + 1).padStart(2, '0')}</span>
                    <div className="rwm-toc-row-top">
                      <span className="rwm-toc-chapter-title">{chapter.title}</span>
                      {isCurrent && <span className="rwm-badge-chip">正在读</span>}
                    </div>
                    <div className="rwm-toc-row-meta">
                      {words && <span>{words}</span>}
                      {chapter.hasRecap && (
                        <span className="rwm-badge-chip">茶歇小结</span>
                      )}
                    </div>
                  </button>
                );
              })
            )
          ) : activeTab === 'bookmarks' ? (
            bookmarks.length === 0 ? (
              <div className="rwm-drawer-empty">
                还没有书签。点阅读页右上角的书签图标，记下读到的位置。
              </div>
            ) : (
              bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  role="button"
                  tabIndex={0}
                  className="rwm-bookmark-item"
                  onClick={() => {
                    onSelectBookmark(bm);
                    onClose();
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectBookmark(bm);
                      onClose();
                    }
                  }}
                >
                  <div className="rwm-bookmark-top">
                    <span className="rwm-bookmark-chapter">
                      <BookMarked size={13} />
                      <span>{bm.chapterTitle}</span>
                    </span>
                    <button
                      type="button"
                      className="rwm-book-remove-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteBookmark(bm);
                      }}
                      aria-label="删除书签"
                      title="删除书签"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <p className="rwm-bookmark-quote">「{bm.previewText}」</p>
                  <div className="rwm-bookmark-time">
                    {formatBookmarkTime(bm.createdAt)}
                  </div>
                </div>
              ))
            )
          ) : (
            <>
              {userNotes.length > 0 && onExportNotes && (
                <div className="rwm-notes-export-row">
                  <button
                    type="button"
                    className="rwm-btn-secondary rwm-notes-export-btn"
                    data-testid="export-notes-md"
                    onClick={onExportNotes}
                  >
                    <Download size={14} />
                    <span>导出 Markdown 笔记</span>
                  </button>
                </div>
              )}
              {userNotes.length === 0 ? (
                <div className="rwm-drawer-empty">
                  还没有个人划线与想法。在阅读页拖选任意句子，点击「划线」或「记一笔」即可留存你的共读批注。
                </div>
              ) : (
                userNotes.map((item) => (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    className={`rwm-bookmark-item rwm-note-item is-color-${item.color}`}
                    onClick={() => {
                      onSelectUserNote?.(item);
                      onClose();
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectUserNote?.(item);
                        onClose();
                      }
                    }}
                  >
                    <div className="rwm-bookmark-top">
                      <span className="rwm-bookmark-chapter">
                        <span className={`rwm-note-swatch is-${item.color}`} aria-hidden="true" />
                        <span>{item.chapterTitle}</span>
                      </span>
                      {onDeleteUserNote && (
                        <button
                          type="button"
                          className="rwm-book-remove-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteUserNote(item);
                          }}
                          aria-label="删除笔记"
                          title="删除笔记"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                    <p className="rwm-bookmark-quote">「{item.quote}」</p>
                    {item.note && <p className="rwm-note-thought">{item.note}</p>}
                    <div className="rwm-bookmark-time">
                      {formatBookmarkTime(item.updatedAt || item.createdAt)}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};

export default TocBookmarkDrawer;
