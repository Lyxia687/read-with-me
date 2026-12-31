import { ThemePicker } from './ThemePicker';
import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Check, Download, X } from 'lucide-react';
import type { QuoteCardRequest, ReaderSettings } from '../types/rwm';
import { renderQuoteCardDataUrl } from '../lib/quoteCardCanvas';
import { saveQuoteCardNative } from '../lib/nativeBridge';

export interface QuoteCardModalProps {
  request: QuoteCardRequest | null;
  theme: ReaderSettings['theme'];
  onClose: () => void;
  /**
   * Optional custom PNG saver (e.g. Task 9 Capacitor Android MediaStore saver).
   * When omitted, falls back to Capacitor Filesystem + Share on native platforms
   * and standard `<a download>` on Web.
   */
  onSavePng?: (dataUrl: string, filename: string) => Promise<void>;
}

function buildSafeFilename(bookTitle: string): string {
  const cleaned = bookTitle
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28);
  const stamp = new Date().toISOString().slice(0, 10);
  return `伴读摘录-${cleaned || '书摘'}-${stamp}.png`;
}

async function defaultSavePng(
  dataUrl: string,
  filename: string,
): Promise<'gallery' | 'share' | 'download'> {
  if (await saveQuoteCardNative(dataUrl, filename)) {
    return 'gallery';
  }

  if (Capacitor.isNativePlatform()) {
    const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '');
    const written = await Filesystem.writeFile({
      path: filename,
      data: base64Data,
      directory: Directory.Cache,
    });
    await Share.share({
      title: '伴读 · 摘录卡片',
      files: [written.uri],
      dialogTitle: '保存或分享摘录卡片',
    });
    return 'share';
  }

  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return 'download';
}

export const QuoteCardModal: React.FC<QuoteCardModalProps> = ({
  request,
  theme,
  onClose,
  onSavePng,
}) => {
  const hasCommentary = Boolean(request?.commentary && request.commentary.trim().length > 0);
  const [includeCommentary, setIncludeCommentary] = useState<boolean>(true);
  const [cardTheme, setCardTheme] = useState<ReaderSettings['theme']>(theme);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Sync defaults whenever a new quote request opens
  useEffect(() => {
    if (!request) return;
    setIncludeCommentary(Boolean(request.commentary && request.commentary.trim().length > 0));
    setCardTheme(theme);
    setSaveMessage(null);
    setRenderError(null);
  }, [request, theme]);

  // Close on Escape
  useEffect(() => {
    if (!request) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [request, onClose]);

  // Live render parchment PNG preview
  useEffect(() => {
    if (!request) {
      setPreviewUrl('');
      return;
    }

    let cancelled = false;
    setRenderError(null);
    setSaveMessage(null);
    setPreviewUrl('');

    const renderCard = async () => {
      try {
        const dataUrl = await renderQuoteCardDataUrl({
          quote: request.quote,
          commentary:
            hasCommentary && includeCommentary ? request.commentary : undefined,
          commentaryTitle: request.commentaryTitle,
          bookTitle: request.bookTitle,
          author: request.author,
          chapterTitle: request.chapterTitle,
          theme: cardTheme,
        });
        if (!cancelled) {
          setPreviewUrl(dataUrl);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : '生成摘录卡片失败，请重试。',
          );
        }
      }
    };

    void renderCard();
    return () => {
      cancelled = true;
    };
  }, [request, hasCommentary, includeCommentary, cardTheme]);

  if (!request) {
    return null;
  }

  const handleSave = async () => {
    if (!previewUrl || isSaving) return;
    setIsSaving(true);
    setSaveMessage(null);
    setRenderError(null);

    const filename = buildSafeFilename(request.bookTitle);
    try {
      if (onSavePng) {
        await onSavePng(previewUrl, filename);
        setSaveMessage('摘录卡片已导出');
      } else {
        const mode = await defaultSavePng(previewUrl, filename);
        setSaveMessage(
          mode === 'gallery'
            ? '已保存至相册 Pictures/ReadWithMe'
            : '摘录卡片已导出',
        );
      }
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : '保存摘录卡片失败，请重试。',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="rwm-overlay-backdrop align-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="摘录卡片"
    >
      <div className="rwm-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="rwm-modal-header">
          <h2 className="rwm-modal-title">摘录卡片</h2>
          <button
            type="button"
            className="rwm-icon-close-btn"
            onClick={onClose}
            aria-label="关闭摘录卡片"
          >
            <X size={17} />
          </button>
        </div>

        <div className="rwm-quote-toolbar">
          {hasCommentary ? (
            <div
              className="rwm-tab-strip"
              role="group"
              aria-label="卡片内容模式"
            >
              <button
                type="button"
                className={`rwm-tab-pill ${!includeCommentary ? 'is-active' : ''}`}
                onClick={() => setIncludeCommentary(false)}
              >
                仅摘录原文
              </button>
              <button
                type="button"
                className={`rwm-tab-pill ${includeCommentary ? 'is-active' : ''}`}
                onClick={() => setIncludeCommentary(true)}
              >
                原文 + 伴读夹笺
              </button>
            </div>
          ) : (
            <span className="rwm-modal-status">仅摘录原文</span>
          )}

          <ThemePicker theme={cardTheme} onChange={setCardTheme} label="卡片主题" />
        </div>

        <div className="rwm-quote-preview-stage">
          {renderError ? (
            <div className="rwm-drawer-empty">{renderError}</div>
          ) : previewUrl ? (
            <img
              src={previewUrl}
              alt="摘录卡片预览"
              className="rwm-quote-preview-img"
            />
          ) : (
            <div className="rwm-drawer-empty">正在排版…</div>
          )}
        </div>

        <div className="rwm-modal-footer">
          <span
            className={`rwm-modal-status ${renderError ? 'is-error' : ''}`}
            aria-live="polite"
          >
            {renderError ? (
              renderError
            ) : saveMessage ? (
              <>
                <Check
                  size={13}
                  style={{ verticalAlign: '-2px', marginRight: 4 }}
                />
                {saveMessage}
              </>
            ) : (
              'PNG · 本地生成'
            )}
          </span>

          <div className="rwm-status-banner-actions">
            <button
              type="button"
              className="rwm-btn-secondary"
              onClick={onClose}
            >
              关闭
            </button>
            <button
              type="button"
              className="rwm-btn-primary"
              onClick={() => void handleSave()}
              disabled={!previewUrl || isSaving}
            >
              <Download size={15} />
              <span>{isSaving ? '正在导出…' : '保存 PNG 卡片'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default QuoteCardModal;
