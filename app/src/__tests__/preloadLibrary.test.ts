import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { deleteBook, listBooks } from '../lib/db';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const PRELOADED_DIR = path.resolve(__dirname, '../../public/preloaded');

function readPreloaded(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(PRELOADED_DIR, name)));
}

function toResponse(bytes: Uint8Array): Response {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as Response;
}

function mountApp() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(React.createElement(App));
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('Multi-book public-domain preloaded library', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    const existing = await listBooks();
    for (const b of existing) {
      await deleteBook(b.bookId);
    }
  });

  it('auto-imports all 3 public-domain classics on first launch and restores them from empty shelf', async () => {
    const fileMap: Record<string, Uint8Array> = {
      './preloaded/tao-te-ching.rwm': readPreloaded('tao-te-ching.rwm'),
      './preloaded/xiaoyaoyou.rwm': readPreloaded('xiaoyaoyou.rwm'),
      './preloaded/renjian-cihua.rwm': readPreloaded('renjian-cihua.rwm'),
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      const bytes = fileMap[url];
      if (!bytes) {
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as Response;
      }
      return toResponse(bytes);
    });

    const mounted = mountApp();
    try {
      for (let i = 0; i < 20; i += 1) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        const books = await listBooks();
        if (books.length >= 3) break;
      }

      const stored = await listBooks();
      const titles = stored.map((b) => b.manifest.title);
      expect(titles).toContain('道德经');
      expect(titles).toContain('逍遥游');
      expect(titles).toContain('人间词话精选');
      expect(stored.length).toBe(3);
      // Primary book should sit at the top (most recently imported) so custom -PreloadRwm stays hero
      expect(stored[0].manifest.title).toBe('道德经');
      expect(window.localStorage.getItem('rwm_preload_initialized')).toBe('1');
    } finally {
      mounted.unmount();
      fetchSpy.mockRestore();
    }
  });

  it('gracefully tolerates missing secondary preloaded files when primary succeeds', async () => {
    const primaryBytes = readPreloaded('tao-te-ching.rwm');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === './preloaded/tao-te-ching.rwm') {
        return toResponse(primaryBytes);
      }
      return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as Response;
    });

    const mounted = mountApp();
    try {
      for (let i = 0; i < 15; i += 1) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        const books = await listBooks();
        if (books.length >= 1) break;
      }

      const stored = await listBooks();
      expect(stored.map((b) => b.manifest.title)).toEqual(['道德经']);
      expect(mounted.container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      mounted.unmount();
      fetchSpy.mockRestore();
    }
  });

  it('restores all available preloaded classics when clicking 恢复预置藏书 on an empty shelf', async () => {
    window.localStorage.setItem('rwm_preload_initialized', '1');
    const fileMap: Record<string, Uint8Array> = {
      './preloaded/tao-te-ching.rwm': readPreloaded('tao-te-ching.rwm'),
      './preloaded/xiaoyaoyou.rwm': readPreloaded('xiaoyaoyou.rwm'),
      './preloaded/renjian-cihua.rwm': readPreloaded('renjian-cihua.rwm'),
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const bytes = fileMap[String(input)];
      if (!bytes) {
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as Response;
      }
      return toResponse(bytes);
    });

    const mounted = mountApp();
    try {
      for (let i = 0; i < 10; i += 1) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        if (mounted.container.textContent?.includes('恢复预置藏书')) break;
      }

      const restoreBtn = Array.from(mounted.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('恢复预置藏书'),
      );
      expect(restoreBtn).toBeDefined();

      await act(async () => {
        restoreBtn!.click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const stored = await listBooks();
      expect(stored.length).toBe(3);
      expect(stored[0].manifest.title).toBe('道德经');
    } finally {
      mounted.unmount();
      fetchSpy.mockRestore();
    }
  });
});
