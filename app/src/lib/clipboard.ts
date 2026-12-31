import type { RwmAnnotation } from '../types/rwm';

export function stripLeadingEmoji(text: string): string {
  return text.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
}

export async function copyPlainText(text: string): Promise<boolean> {
  const normalized = text.trim();
  if (!normalized) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(normalized);
      return true;
    } catch {
      // Fall through to execCommand fallback for restricted WebView contexts.
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = normalized;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('inputmode', 'none');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, normalized.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

export function formatQuoteAndAnnotation(
  quote: string,
  annotation: RwmAnnotation,
  includeLayer2 = false,
): string {
  const cleanQuote = quote.trim() || annotation.exactQuote.trim();
  const title = stripLeadingEmoji(annotation.layer1Title) || '伴读夹笺';
  const lines = [`「${cleanQuote}」`, '', `【${title}】`, annotation.layer1.trim()];
  if (includeLayer2 && annotation.layer2?.trim()) {
    lines.push('', annotation.layer2.trim());
  }
  return lines.join('\n');
}
