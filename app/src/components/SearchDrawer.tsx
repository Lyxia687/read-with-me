import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { RwmChapter, UserNote } from '../types/rwm';
import { searchBook, type BookSearchHit, type BookSearchHitKind } from '../lib/bookSearch';

export interface SearchDrawerProps {
  isOpen: boolean;
  bookTitle: string;
  loadChapters: () => Promise<RwmChapter[]>;
  userNotes: UserNote[];
  onSelectHit: (hit: BookSearchHit) => void;
  onClose: () => void;
}

type SearchFilter = 'all' | BookSearchHitKind;

const FILTER_TABS: readonly { key: SearchFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'text', label: '原文' },
  { key: 'annotation', label: '夹笺' },
  { key: 'note', label: '笔记' },
];

export const SearchDrawer: React.FC<SearchDrawerProps> = ({
  isOpen,
  bookTitle,
  loadChapters,
  userNotes,
  onSelectHit,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [chapters, setChapters] = useState<RwmChapter[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    void loadChapters()
      .then((list) => {
        if (!cancelled) setChapters(list);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      cancelled = true;
    };
  }, [isOpen, loadChapters]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(query), 150);
    return () => window.clearTimeout(id);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const hits = useMemo(
    () => searchBook(chapters, userNotes, debouncedQuery, { kind: filter }),
    [chapters, userNotes, debouncedQuery, filter],
  );

  if (!isOpen) return null;

  return (
    <div
      className="rwm-overlay-backdrop align-right"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="全书搜索"
    >
      <aside
        className="rwm-drawer-panel from-right"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rwm-drawer-header">
          <div>
            <div className="rwm-drawer-kicker">全书离线检索</div>
            <h2 className="rwm-drawer-title">{bookTitle}</h2>
          </div>
          <button
            type="button"
            className="rwm-icon-close-btn"
            onClick={onClose}
            aria-label="关闭搜索"
          >
            <X size={17} />
          </button>
        </div>

        <div className="rwm-drawer-controls">
          <div className="rwm-search-input-wrap">
            <Search size={15} className="rwm-search-icon" aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              className="rwm-search-input"
              data-testid="book-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜原文、伴读夹笺或个人笔记…"
              aria-label="输入搜索关键词"
            />
            {query && (
              <button
                type="button"
                className="rwm-search-clear-btn"
                aria-label="清空搜索词"
                onClick={() => {
                  setQuery('');
                  setDebouncedQuery('');
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="rwm-search-filters" role="group" aria-label="检索范围">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                data-search-filter={tab.key}
                className={`rwm-search-filter-pill ${filter === tab.key ? 'is-active' : ''}`}
                onClick={() => setFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rwm-drawer-body">
          {loading ? (
            <div className="rwm-drawer-empty">正在载入全书索引…</div>
          ) : !debouncedQuery.trim() ? (
            <div className="rwm-drawer-empty">
              输入关键词即可纯离线检索本书全部正文、双层夹笺与你的个人笔记。
            </div>
          ) : hits.length === 0 ? (
            <div className="rwm-drawer-empty">
              没有找到包含「{debouncedQuery.trim()}」的内容。
            </div>
          ) : (
            <>
              <div className="rwm-search-count">找到 {hits.length} 处匹配</div>
              {hits.map((hit) => {
                const before = hit.snippet.slice(0, hit.matchStart);
                const match = hit.snippet.slice(
                  hit.matchStart,
                  hit.matchStart + hit.matchLength,
                );
                const after = hit.snippet.slice(hit.matchStart + hit.matchLength);
                return (
                  <button
                    key={hit.id}
                    type="button"
                    className="rwm-search-hit"
                    onClick={() => {
                      onSelectHit(hit);
                      onClose();
                    }}
                  >
                    <div className="rwm-search-hit-head">
                      <span className={`rwm-search-kind-badge is-${hit.kind}`}>
                        {hit.badgeLabel}
                      </span>
                      <span className="rwm-search-hit-chapter">{hit.chapterTitle}</span>
                    </div>
                    <p className="rwm-search-hit-snippet">
                      {before}
                      <mark className="rwm-search-mark">{match}</mark>
                      {after}
                    </p>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};

export default SearchDrawer;
