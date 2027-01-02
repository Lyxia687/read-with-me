import { describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { registerOfflineServiceWorker } from '../lib/pwa';

describe('Offline PWA Service Worker registration', () => {
  it('registers ./sw.js on Web browsers and skips registration inside native Capacitor shells', async () => {
    const registerSpy = vi.fn().mockResolvedValue({ scope: '/' });
    const origSW = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { register: registerSpy },
      configurable: true,
    });

    const isNativeSpy = vi.spyOn(Capacitor, 'isNativePlatform');
    try {
      isNativeSpy.mockReturnValue(true);
      expect(await registerOfflineServiceWorker()).toBe(false);
      expect(registerSpy).not.toHaveBeenCalled();

      isNativeSpy.mockReturnValue(false);
      expect(await registerOfflineServiceWorker()).toBe(true);
      expect(registerSpy).toHaveBeenCalledWith('./sw.js', { scope: './' });
    } finally {
      isNativeSpy.mockRestore();
      if (origSW) Object.defineProperty(navigator, 'serviceWorker', origSW);
      else delete (navigator as unknown as Record<string, unknown>).serviceWorker;
    }
  });
});
