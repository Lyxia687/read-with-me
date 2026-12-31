import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { RwmGuidebook, RwmGuidebookItem, RwmGuidebookSection } from '../types/rwm';

export interface GuidebookDrawerProps {
  isOpen: boolean;
  bookTitle: string;
  manifestGuidebookTitle?: string;
  guidebook: RwmGuidebook | null;
  onClose: () => void;
}

const ALL_SECTIONS_TAB = '__all__';

function matchesQuery(item: RwmGuidebookItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const haystacks = [item.term, item.tag ?? '', item.summary, item.detail ?? ''];
  return haystacks.some((field) => field.toLowerCase().includes(normalizedQuery));
}

export const GuidebookDrawer: React.FC<GuidebookDrawerProps> = ({
  isOpen,
  bookTitle,
  manifestGuidebookTitle,
  guidebook,
  onClose,
}) => {
  const [selectedSectionId, setSelectedSectionId] = useState<string>(ALL_SECTIONS_TAB);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());

  // Reset filters whenever the book's guidebook changes
  useEffect(() => {
    setSelectedSectionId(ALL_SECTIONS_TAB);
    setSearchQuery('');
    setExpandedKeys(new Set());
  }, [guidebook]);

  // Close drawer on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const drawerTitle =
    manifestGuidebookTitle?.trim() || guidebook?.title?.trim() || '随书小手账';

  const sections: RwmGuidebookSection[] = guidebook?.sections ?? [];
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredSections = useMemo(() => {
    const scope =
      selectedSectionId === ALL_SECTIONS_TAB
        ? sections
        : sections.filter((sec) => sec.id === selectedSectionId);

    return scope
      .map((sec) => ({
        ...sec,
        items: sec.items.filter((item) => matchesQuery(item, normalizedQuery)),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [sections, selectedSectionId, normalizedQuery]);

  const totalMatchCount = useMemo(
    () => filteredSections.reduce((sum, sec) => sum + sec.items.length, 0),
    [filteredSections],
  );

  if (!isOpen || !guidebook) {
    return null;
  }

  const toggleItemDetail = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <div
      className="rwm-overlay-backdrop align-right"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={drawerTitle}
    >
      <aside
        className="rwm-drawer-panel from-right"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rwm-drawer-header">
          <div>
            <div className="rwm-drawer-kicker">{bookTitle}</div>
            <h2 className="rwm-drawer-title">{drawerTitle}</h2>
          </div>
          <button
            type="button"
            className="rwm-icon-close-btn"
            onClick={onClose}
            aria-label="关闭随书手账"
          >
            <X size={17} />
          </button>
        </div>

        <div className="rwm-drawer-controls">
          {/* Instant Search Input */}
          <div className="rwm-search-box">
            <Search size={15} className="rwm-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="rwm-search-input"
              placeholder="搜索词条、标签或释义"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="搜索手账词条"
            />
            {searchQuery && (
              <button
                type="button"
                className="rwm-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="清空检索词"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Section Category Filter Tabs */}
          {sections.length > 1 && (
            <div className="rwm-tab-strip" role="tablist" aria-label="手账分类">
              <button
                type="button"
                role="tab"
                aria-selected={selectedSectionId === ALL_SECTIONS_TAB}
                className={`rwm-tab-pill ${
                  selectedSectionId === ALL_SECTIONS_TAB ? 'is-active' : ''
                }`}
                onClick={() => setSelectedSectionId(ALL_SECTIONS_TAB)}
              >
                <span>全部</span>
              </button>
              {sections.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedSectionId === sec.id}
                  className={`rwm-tab-pill ${
                    selectedSectionId === sec.id ? 'is-active' : ''
                  }`}
                  onClick={() => setSelectedSectionId(sec.id)}
                >
                  <span>{sec.title}</span>
                  <span>({sec.items.length})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rwm-drawer-body">
          {totalMatchCount === 0 ? (
            <div className="rwm-drawer-empty">
              {normalizedQuery
                ? `未找到与“${searchQuery.trim()}”相关的词条。`
                : '本手账暂无条目。'}
            </div>
          ) : (
            filteredSections.map((section) => (
              <section key={section.id} aria-label={section.title}>
                <h3 className="rwm-guide-section-heading">{section.title}</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {section.items.map((item, idx) => {
                    const itemKey = `${section.id}::${item.term}::${idx}`;
                    const detailMatchesSearch =
                      Boolean(normalizedQuery) &&
                      Boolean(item.detail?.toLowerCase().includes(normalizedQuery));
                    const isExpanded =
                      expandedKeys.has(itemKey) || detailMatchesSearch;

                    return (
                      <article key={itemKey} className="rwm-guide-card">
                        <div className="rwm-guide-card-head">
                          <span className="rwm-guide-term">{item.term}</span>
                          {item.tag && (
                            <span className="rwm-guide-tag">{item.tag}</span>
                          )}
                        </div>

                        <p className="rwm-guide-summary">{item.summary}</p>

                        {item.detail && (
                          <>
                            <button
                              type="button"
                              className="rwm-guide-detail-toggle"
                              onClick={() => toggleItemDetail(itemKey)}
                              aria-expanded={isExpanded}
                            >
                              <span>{isExpanded ? '收起详注' : '展开详注'}</span>
                              {isExpanded ? (
                                <ChevronUp size={13} />
                              ) : (
                                <ChevronDown size={13} />
                              )}
                            </button>
                            {isExpanded && (
                              <div className="rwm-guide-detail">{item.detail}</div>
                            )}
                          </>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};

export default GuidebookDrawer;
