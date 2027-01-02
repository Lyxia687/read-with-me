import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const plugin = {
    minimizeApp: vi.fn(async () => {}),
    setSystemBarStyle: vi.fn(async () => {}),
    setReadingFullscreen: vi.fn(async () => {}),
    consumeLaunchFile: vi.fn(async () => ({})),
    savePngToGallery: vi.fn(async () => ({ uri: '' })),
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  };
  const capacitor = {
    isNativePlatform: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web'),
  };
  return { plugin, capacitor };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: mocks.capacitor,
  registerPlugin: () => mocks.plugin,
}));

import { registerOfflineServiceWorker } from '../lib/pwa';
import {
  initNativeImportBridge,
  isIosNativePlatform,
  registerHardwareBackHandler,
  saveQuoteCardNative,
  syncSystemBarStyle,
} from '../lib/nativeBridge';

describe('Offline PWA & Capacitor iOS native bridge', () => {
  it('registers ./sw.js on Web browsers and skips registration inside native Capacitor shells', async () => {
    const registerSpy = vi.fn().mockResolvedValue({ scope: '/' });
    const origSW = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { register: registerSpy },
      configurable: true,
    });

    try {
      mocks.capacitor.isNativePlatform.mockReturnValue(true);
      mocks.capacitor.getPlatform.mockReturnValue('ios');
      expect(await registerOfflineServiceWorker()).toBe(false);
      expect(registerSpy).not.toHaveBeenCalled();

      mocks.capacitor.isNativePlatform.mockReturnValue(false);
      mocks.capacitor.getPlatform.mockReturnValue('web');
      expect(await registerOfflineServiceWorker()).toBe(true);
      expect(registerSpy).toHaveBeenCalledWith('./sw.js', { scope: './' });
    } finally {
      if (origSW) Object.defineProperty(navigator, 'serviceWorker', origSW);
      else delete (navigator as unknown as Record<string, unknown>).serviceWorker;
    }
  });

  it('enables file import and status bar sync on Capacitor iOS while keeping hardwareBackPress and MediaStore Android-only', async () => {
    mocks.plugin.addListener.mockClear();
    mocks.plugin.consumeLaunchFile.mockClear();
    mocks.plugin.setSystemBarStyle.mockClear();
    mocks.plugin.savePngToGallery.mockClear();

    mocks.capacitor.isNativePlatform.mockReturnValue(true);
    mocks.capacitor.getPlatform.mockReturnValue('ios');

    expect(isIosNativePlatform()).toBe(true);

    const stopImport = initNativeImportBridge(vi.fn());
    await new Promise((r) => setTimeout(r, 0));
    expect(mocks.plugin.addListener).toHaveBeenCalledWith(
      'incomingRwmFile',
      expect.any(Function),
    );
    expect(mocks.plugin.consumeLaunchFile).toHaveBeenCalledTimes(1);
    stopImport();

    syncSystemBarStyle('night');
    expect(mocks.plugin.setSystemBarStyle).toHaveBeenCalledWith({ theme: 'night' });

    // Hardware back button and Android MediaStore remain Android-only
    mocks.plugin.addListener.mockClear();
    const stopBack = registerHardwareBackHandler(() => true);
    expect(mocks.plugin.addListener).not.toHaveBeenCalled();
    stopBack();

    const saved = await saveQuoteCardNative('data:image/png;base64,AA==', 'card.png');
    expect(saved).toBe(false);
    expect(mocks.plugin.savePngToGallery).not.toHaveBeenCalled();
  });
});
