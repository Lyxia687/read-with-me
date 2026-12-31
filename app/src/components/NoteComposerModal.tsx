import React, { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { HighlightColor } from '../types/rwm';

export interface NoteComposerModalProps {
  isOpen: boolean;
  quote: string;
  initialColor: HighlightColor;
  initialNote: string;
  isEditing?: boolean;
  onSave: (payload: { color: HighlightColor; note: string }) => void;
  onDelete?: () => void;
  onClose: () => void;
}

const INK_SWATCHES: readonly { color: HighlightColor; label: string }[] = [
  { color: 'cinnabar', label: '朱砂' },
  { color: 'amber', label: '琥珀' },
  { color: 'jade', label: '青玉' },
  { color: 'ink', label: '墨灰' },
];

export const NoteComposerModal: React.FC<NoteComposerModalProps> = ({
  isOpen,
  quote,
  initialColor,
  initialNote,
  isEditing = false,
  onSave,
  onDelete,
  onClose,
}) => {
  const [color, setColor] = useState<HighlightColor>(initialColor);
  const [note, setNote] = useState(initialNote);

  useEffect(() => {
    if (isOpen) {
      setColor(initialColor);
      setNote(initialNote);
    }
  }, [isOpen, initialColor, initialNote]);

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

  if (!isOpen) return null;

  return (
    <div
      className="rwm-overlay-backdrop align-center"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? '编辑个人批注' : '记一笔想法'}
      onClick={onClose}
    >
      <div
        className="rwm-modal-card is-compact rwm-note-composer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rwm-modal-header">
          <h3 className="rwm-modal-title">{isEditing ? '编辑批注' : '记一笔'}</h3>
          <button
            type="button"
            className="rwm-icon-close-btn"
            onClick={onClose}
            aria-label="关闭批注窗口"
          >
            <X size={16} />
          </button>
        </div>

        <div className="rwm-note-composer-body">
          <blockquote className={`rwm-note-composer-quote is-${color}`}>
            “{quote}”
          </blockquote>

          <div className="rwm-ink-picker" role="radiogroup" aria-label="划线墨色">
            {INK_SWATCHES.map((swatch) => (
              <button
                key={swatch.color}
                type="button"
                role="radio"
                aria-checked={color === swatch.color}
                data-color={swatch.color}
                className={`rwm-ink-chip is-${swatch.color} ${
                  color === swatch.color ? 'is-selected' : ''
                }`}
                onClick={() => setColor(swatch.color)}
              >
                <span className={`rwm-note-swatch is-${swatch.color}`} aria-hidden="true" />
                <span>{swatch.label}</span>
              </button>
            ))}
          </div>

          <textarea
            className="rwm-note-textarea"
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="写下这一刻的想法、联想或疑问（留空则仅保存划线）…"
            aria-label="个人批注内容"
          />
        </div>

        <div className="rwm-modal-footer">
          {isEditing && onDelete ? (
            <button
              type="button"
              className="rwm-btn-danger rwm-note-del-btn"
              onClick={onDelete}
            >
              <Trash2 size={14} />
              <span>删除划线</span>
            </button>
          ) : (
            <button type="button" className="rwm-btn-secondary" onClick={onClose}>
              取消
            </button>
          )}
          <button
            type="button"
            className="rwm-btn-primary"
            data-testid="save-user-note"
            onClick={() => onSave({ color, note: note.trim() })}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
};

export default NoteComposerModal;
