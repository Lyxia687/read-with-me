import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core';

export interface IncomingRwmFilePayload {
  base64?: string;
  name?: string;
  error?: string;
}

export interface SavePngToGalleryOptions {
  base64Data: string;
  filename: string;
}

export interface SavePngToGalleryResult {
  uri: string;
}

export type SystemBarTheme = 'parchment' | 'xuan' | 'night';

export interface RwmNativePlugin {
  consumeLaunchFile(): Promise<IncomingRwmFilePayload>;
  savePngToGallery(
    options: SavePngToGalleryOptions,
  ): Promise<SavePngToGalleryResult>;
  minimizeApp(): Promise<void>;
  setSystemBarStyle(options: { theme: SystemBarTheme }): Promise<void>;
  setReadingFullscreen(options: { enabled: boolean }): Promise<void>;
  addListener(
    eventName: 'incomingRwmFile',
    listenerFunc: (payload: IncomingRwmFilePayload) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hardwareBackPress',
    listenerFunc: () => void,
  ): Promise<PluginListenerHandle>;
}

export type NativeImportBytesHandler = (
  bytes: Uint8Array,
  sourceName?: string,
) => void | Promise<unknown>;

export interface NativeImportBridgeOptions {
  onError?: (message: string, sourceName?: string) => void;
}

export const RwmNative = registerPlugin<RwmNativePlugin>('RwmNative');

const DATA_URL_BASE64_PREFIX = /^data:[^;,]+(?:;[^;,=]+=[^;,]+)*;base64,/i;
const VALID_BASE64_BODY = /^[A-Za-z0-9+/]+={0,2}$/;

export function isAndroidNativePlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function isIosNativePlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

export function isNativeMobilePlatform(): boolean {
  return isAndroidNativePlatform() || isIosNativePlatform();
}

export function stripDataUrlPrefix(input: string): string {
  return input.trim().replace(DATA_URL_BASE64_PREFIX, '').trim();
}

/**
 * Decodes a base64 string (with optional data URL prefix and line breaks) into raw bytes.
 * Returns an empty Uint8Array for empty/whitespace-only strings and throws on malformed base64.
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof base64 !== 'string') {
    throw new Error('Base64 数据类型无效，无法解码。');
  }

  const normalized = stripDataUrlPrefix(base64).replace(/\s+/g, '');
  if (normalized.length === 0) {
    return new Uint8Array(0);
  }

  if (normalized.length % 4 === 1 || !VALID_BASE64_BODY.test(normalized)) {
    throw new Error('Base64 数据格式无效，无法解码。');
  }

  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = padLen > 0 ? normalized + '='.repeat(padLen) : normalized;

  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('Base64 数据解码失败，请确认文件完整无损。');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Initializes Capacitor Android & iOS `.rwm` / `.epub` file ingestion:
 * 1. Subscribes to live `"incomingRwmFile"` events from `MainActivity.onNewIntent` / `AppDelegate.open`.
 * 2. Consumes any pending cold-launch file via `consumeLaunchFile()`.
 *
 * No-ops cleanly on Web environments.
 */
export function initNativeImportBridge(
  onImportBytes: NativeImportBytesHandler,
  options?: NativeImportBridgeOptions,
): () => void {
  if (!isNativeMobilePlatform()) {
    return () => {};
  }

  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;

  const handlePayload = (payload: IncomingRwmFilePayload | null | undefined) => {
    if (disposed || !payload) {
      return;
    }

    if (payload.error) {
      options?.onError?.(payload.error, payload.name);
      return;
    }

    if (!payload.base64 || payload.base64.trim().length === 0) {
      return;
    }

    try {
      const bytes = base64ToUint8Array(payload.base64);
      if (bytes.byteLength === 0) {
        return;
      }
      void Promise.resolve(onImportBytes(bytes, payload.name)).catch((err) => {
        const message =
          err instanceof Error ? err.message : '导入外部伴读包失败，请重试。';
        options?.onError?.(message, payload.name);
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : '解码外部伴读包失败，请确认文件完整无损。';
      options?.onError?.(message, payload.name);
    }
  };

  void RwmNative.addListener('incomingRwmFile', (payload) => {
    handlePayload(payload);
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      listenerHandle = handle;
    })
    .catch((err) => {
      if (!disposed) {
        const message =
          err instanceof Error ? err.message : '注册外部文件监听失败。';
        options?.onError?.(message);
      }
    })
    .finally(() => {
      if (disposed) {
        return;
      }
      void RwmNative.consumeLaunchFile()
        .then((payload) => {
          handlePayload(payload);
        })
        .catch((err) => {
          if (!disposed) {
            const message =
              err instanceof Error ? err.message : '读取外部伴读包失败，请重试。';
            options?.onError?.(message);
          }
        });
    });

  return () => {
    disposed = true;
    if (listenerHandle) {
      const activeHandle = listenerHandle;
      listenerHandle = null;
      void activeHandle.remove();
    }
  };
}

/**
 * Registers an Android/HarmonyOS hardware/gesture back handler.
 * When `handler()` returns `false`, minimizes the app via `RwmNative.minimizeApp()`.
 * No-ops cleanly on non-Android / Web environments.
 */
export function registerHardwareBackHandler(
  handler: () => boolean,
): () => void {
  if (!isAndroidNativePlatform()) {
    return () => {};
  }

  let disposed = false;
  let listenerHandle: PluginListenerHandle | null = null;

  void RwmNative.addListener('hardwareBackPress', () => {
    if (disposed) {
      return;
    }
    const handled = handler();
    if (!handled) {
      void RwmNative.minimizeApp().catch(() => {
        // Best-effort minimize
      });
    }
  })
    .then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      listenerHandle = handle;
    })
    .catch(() => {
      // Ignore listener registration errors
    });

  return () => {
    disposed = true;
    if (listenerHandle) {
      const activeHandle = listenerHandle;
      listenerHandle = null;
      void activeHandle.remove();
    }
  };
}

/**
 * Syncs Android/HarmonyOS & iOS status bar style and background contrast
 * with the active paper theme (`parchment`, `xuan`, or `night`).
 */
export function syncSystemBarStyle(theme: SystemBarTheme): void {
  if (!isNativeMobilePlatform()) {
    return;
  }
  void RwmNative.setSystemBarStyle({ theme }).catch(() => {
    // Best-effort system bar tinting
  });
}

export function setReadingFullscreen(enabled: boolean): void {
  if (!isNativeMobilePlatform()) return;
  void RwmNative.setReadingFullscreen({ enabled }).catch(() => {
    // Reading still works in a normal window if the device disallows immersive mode.
  });
}

/**
 * Saves a PNG quote card directly to Android MediaStore (`Pictures/ReadWithMe`).
 * Returns `true` when saved natively on Capacitor Android, or `false` on Web / non-Android
 * so `QuoteCardModal` seamlessly falls back to browser download or platform share.
 */
export async function saveQuoteCardNative(
  dataUrl: string,
  filename: string,
): Promise<boolean> {
  if (!isAndroidNativePlatform()) {
    return false;
  }

  const base64Data = stripDataUrlPrefix(dataUrl);
  if (base64Data.length === 0) {
    throw new Error('摘录卡片图片数据为空，无法保存到相册。');
  }

  await RwmNative.savePngToGallery({
    base64Data,
    filename,
  });
  return true;
}
