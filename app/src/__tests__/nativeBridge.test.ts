import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginListenerHandle } from '@capacitor/core';
import type { IncomingRwmFilePayload } from '../lib/nativeBridge';

const mocks = vi.hoisted(() => {
  const listeners = new Map<
    string,
    Set<(payload: IncomingRwmFilePayload) => void>
  >();

  const plugin = {
    minimizeApp: vi.fn(async () => {}),
    setSystemBarStyle: vi.fn(async () => {}),
    setReadingFullscreen: vi.fn(async () => {}),
    consumeLaunchFile: vi.fn<() => Promise<IncomingRwmFilePayload>>(),
    savePngToGallery: vi.fn<
      (opts: { base64Data: string; filename: string }) => Promise<{ uri: string }>
    >(),
    addListener: vi.fn<
      (
        eventName: string,
        cb: (payload: IncomingRwmFilePayload) => void,
      ) => Promise<PluginListenerHandle>
    >(),
  };

  const capacitor = {
    isNativePlatform: vi.fn<() => boolean>(),
    getPlatform: vi.fn<() => string>(),
  };

  const registerPlugin = vi.fn(() => plugin);

  return { listeners, plugin, capacitor, registerPlugin };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: mocks.capacitor,
  registerPlugin: mocks.registerPlugin,
}));

import {
  base64ToUint8Array,
  initNativeImportBridge,
  registerHardwareBackHandler,
  syncSystemBarStyle,
  setReadingFullscreen,
  saveQuoteCardNative,
  stripDataUrlPrefix,
} from '../lib/nativeBridge';

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('nativeBridge', () => {
  it('toggles immersive reading only in the native Android shell', () => {
    setReadingFullscreen(true);
    expect(mocks.plugin.setReadingFullscreen).not.toHaveBeenCalled();
    mocks.capacitor.isNativePlatform.mockReturnValue(true);
    mocks.capacitor.getPlatform.mockReturnValue('android');
    setReadingFullscreen(true);
    setReadingFullscreen(false);
    expect(mocks.plugin.setReadingFullscreen.mock.calls).toEqual([
      [{ enabled: true }], [{ enabled: false }],
    ]);
  });

  it('updates system bars and only minimizes on an unhandled Android back press', async () => {
    mocks.capacitor.isNativePlatform.mockReturnValue(true);
    mocks.capacitor.getPlatform.mockReturnValue('android');
    syncSystemBarStyle('night');
    expect(mocks.plugin.setSystemBarStyle).toHaveBeenCalledWith({ theme: 'night' });
    const handler = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    const dispose = registerHardwareBackHandler(handler);
    await flushMicrotasks();
    const back = () => mocks.listeners.get('hardwareBackPress')?.forEach(fn => fn({}));
    back();
    expect(mocks.plugin.minimizeApp).not.toHaveBeenCalled();
    back();
    expect(mocks.plugin.minimizeApp).toHaveBeenCalledTimes(1);
    dispose();
    back();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  beforeEach(() => {
    mocks.listeners.clear();
    vi.clearAllMocks();

    mocks.capacitor.isNativePlatform.mockReturnValue(false);
    mocks.capacitor.getPlatform.mockReturnValue('web');

    mocks.plugin.consumeLaunchFile.mockResolvedValue({});
    mocks.plugin.savePngToGallery.mockResolvedValue({
      uri: 'content://media/external/images/media/42',
    });
    mocks.plugin.addListener.mockImplementation(async (eventName, cb) => {
      let set = mocks.listeners.get(eventName);
      if (!set) {
        set = new Set();
        mocks.listeners.set(eventName, set);
      }
      set.add(cb);
      return {
        remove: vi.fn(async () => {
          set?.delete(cb);
        }),
      };
    });
  });

  describe('base64ToUint8Array & stripDataUrlPrefix', () => {
    it('decodes raw base64 bytes accurately including binary ZIP header bytes', () => {
      // Bytes: 0x50 0x4B 0x03 0x04 ("PK\x03\x04")
      const bytes = base64ToUint8Array('UEsDBA==');
      expect(Array.from(bytes)).toEqual([0x50, 0x4b, 0x03, 0x04]);
    });

    it('strips data URL prefixes and ignores embedded whitespace/newlines', () => {
      const dataUrl = 'data:application/octet-stream;base64, UEsD\nBA== ';
      expect(stripDataUrlPrefix(dataUrl)).toBe('UEsD\nBA==');
      expect(Array.from(base64ToUint8Array(dataUrl))).toEqual([
        0x50, 0x4b, 0x03, 0x04,
      ]);
    });

    it('returns empty Uint8Array for empty or whitespace-only input', () => {
      expect(base64ToUint8Array('').byteLength).toBe(0);
      expect(base64ToUint8Array('   \n\t ').byteLength).toBe(0);
      expect(base64ToUint8Array('data:image/png;base64,').byteLength).toBe(0);
    });

    it('throws on malformed or invalid base64 input', () => {
      expect(() => base64ToUint8Array('!!!not-valid-base64!!!')).toThrow(
        /Base64/,
      );
      expect(() => base64ToUint8Array('abcde')).toThrow(/Base64/);
    });
  });

  describe('initNativeImportBridge', () => {
    it('no-ops cleanly on web without touching native plugin methods', () => {
      const onImport = vi.fn();
      const cleanup = initNativeImportBridge(onImport);

      expect(mocks.plugin.consumeLaunchFile).not.toHaveBeenCalled();
      expect(mocks.plugin.addListener).not.toHaveBeenCalled();
      expect(onImport).not.toHaveBeenCalled();

      cleanup();
    });

    it('consumes cold-launch file on mount and handles live incomingRwmFile events on Android', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('android');
      mocks.plugin.consumeLaunchFile.mockResolvedValue({
        base64: 'UEsDBA==',
        name: 'genealogy-of-morals.rwm',
      });

      const onImport = vi.fn().mockResolvedValue(undefined);
      const onError = vi.fn();
      const cleanup = initNativeImportBridge(onImport, { onError });

      await flushMicrotasks();

      expect(mocks.plugin.consumeLaunchFile).toHaveBeenCalledTimes(1);
      expect(mocks.plugin.addListener).toHaveBeenCalledWith(
        'incomingRwmFile',
        expect.any(Function),
      );
      expect(onImport).toHaveBeenCalledTimes(1);
      expect(Array.from(onImport.mock.calls[0][0])).toEqual([
        0x50, 0x4b, 0x03, 0x04,
      ]);
      expect(onImport.mock.calls[0][1]).toBe('genealogy-of-morals.rwm');

      // Emit a live onNewIntent file while the app is running
      const liveListeners = mocks.listeners.get('incomingRwmFile');
      expect(liveListeners?.size).toBe(1);
      for (const listener of liveListeners ?? []) {
        listener({
          base64: 'data:application/zip;base64,SGVsbG8=',
          name: 'republic.rwm.zip',
        });
      }

      await flushMicrotasks();

      expect(onImport).toHaveBeenCalledTimes(2);
      expect(new TextDecoder().decode(onImport.mock.calls[1][0])).toBe('Hello');
      expect(onImport.mock.calls[1][1]).toBe('republic.rwm.zip');
      expect(onError).not.toHaveBeenCalled();

      // Cleanup detaches listener so further events are ignored
      cleanup();
      await flushMicrotasks();
      expect(mocks.listeners.get('incomingRwmFile')?.size).toBe(0);
    });

    it('ignores empty launch responses and forwards native or decode errors to onError', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('android');
      mocks.plugin.consumeLaunchFile.mockResolvedValue({});

      const onImport = vi.fn();
      const onError = vi.fn();
      const cleanup = initNativeImportBridge(onImport, { onError });

      await flushMicrotasks();
      expect(onImport).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();

      // Emit native error payload
      for (const listener of mocks.listeners.get('incomingRwmFile') ?? []) {
        listener({
          name: 'oversized.rwm',
          error: '文件体积超过 50MB 上限，无法导入。',
        });
        listener({
          name: 'corrupt.rwm',
          base64: '%%%bad-base64%%%',
        });
      }

      await flushMicrotasks();
      expect(onImport).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(2);
      expect(onError).toHaveBeenNthCalledWith(
        1,
        '文件体积超过 50MB 上限，无法导入。',
        'oversized.rwm',
      );
      expect(onError).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('Base64'),
        'corrupt.rwm',
      );

      cleanup();
    });

    it('removes listener even if cleanup runs before addListener resolves', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('android');

      const removeSpy = vi.fn().mockResolvedValue(undefined);
      let resolveListener!: (handle: PluginListenerHandle) => void;
      mocks.plugin.addListener.mockReturnValue(
        new Promise<PluginListenerHandle>((resolve) => {
          resolveListener = resolve;
        }),
      );

      const cleanup = initNativeImportBridge(vi.fn());
      cleanup();

      resolveListener({ remove: removeSpy });
      await flushMicrotasks();

      expect(removeSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('saveQuoteCardNative', () => {
    it('returns false on web so QuoteCardModal falls back to browser download', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(false);
      mocks.capacitor.getPlatform.mockReturnValue('web');

      const handled = await saveQuoteCardNative(
        'data:image/png;base64,iVBORw0KGgo=',
        'quote.png',
      );

      expect(handled).toBe(false);
      expect(mocks.plugin.savePngToGallery).not.toHaveBeenCalled();
    });

    it('returns false on non-Android native platforms', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('ios');

      const handled = await saveQuoteCardNative(
        'data:image/png;base64,iVBORw0KGgo=',
        'quote.png',
      );

      expect(handled).toBe(false);
      expect(mocks.plugin.savePngToGallery).not.toHaveBeenCalled();
    });

    it('calls RwmNative.savePngToGallery with stripped base64 on Capacitor Android and returns true', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('android');

      const handled = await saveQuoteCardNative(
        'data:image/png;base64,iVBORw0KGgo=',
        '伴读摘录-论道德的谱系-2026-12-21.png',
      );

      expect(handled).toBe(true);
      expect(mocks.plugin.savePngToGallery).toHaveBeenCalledTimes(1);
      expect(mocks.plugin.savePngToGallery).toHaveBeenCalledWith({
        base64Data: 'iVBORw0KGgo=',
        filename: '伴读摘录-论道德的谱系-2026-12-21.png',
      });
    });

    it('rejects empty PNG payload on Android', async () => {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('android');

      await expect(
        saveQuoteCardNative('data:image/png;base64,   ', 'empty.png'),
      ).rejects.toThrow(/图片数据为空/);
      expect(mocks.plugin.savePngToGallery).not.toHaveBeenCalled();
    });
  });
});
