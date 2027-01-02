import { Capacitor } from '@capacitor/core';

/**
 * Registers the offline-first PWA service worker on Web browsers (including iOS Safari
 * "Add to Home Screen" standalone apps) while skipping registration inside native
 * Capacitor Android/iOS shells where assets are already bundled locally.
 */
export async function registerOfflineServiceWorker(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  if (Capacitor.isNativePlatform()) {
    return false;
  }
  if (!('serviceWorker' in navigator)) {
    return false;
  }
  try {
    await navigator.serviceWorker.register('./sw.js', { scope: './' });
    return true;
  } catch {
    return false;
  }
}
