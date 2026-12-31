import type { ReaderSettings } from '../types/rwm';

export const READER_THEMES = [
  { key: 'parchment', label: '松青' },
  { key: 'xuan', label: '云白' },
  { key: 'night', label: '夜航' },
] as const;

type Theme = ReaderSettings['theme'];

export function ThemePicker({ theme, onChange, label, showNames = false }: {
  theme: Theme;
  onChange: (theme: Theme) => void;
  label: string;
  showNames?: boolean;
}) {
  return (
    <div className={showNames ? 'rwm-chrome-actions' : 'rwm-theme-dots'} role="group" aria-label={label}>
      {READER_THEMES.map(item => (
        <button
          key={item.key}
          type="button"
          className={`${showNames ? 'rwm-theme-swatch swatch-' : 'rwm-theme-dot dot-'}${item.key}${theme === item.key ? ' is-active' : ''}`}
          onClick={() => onChange(item.key)}
          aria-label={item.label}
          aria-pressed={theme === item.key}
          title={item.label}
        >
          {showNames && item.label}
        </button>
      ))}
    </div>
  );
}
