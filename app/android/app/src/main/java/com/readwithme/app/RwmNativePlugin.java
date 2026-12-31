package com.readwithme.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.Window;
import android.view.WindowManager;
import androidx.annotation.RequiresApi;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

@CapacitorPlugin(name = "RwmNative")
public class RwmNativePlugin extends Plugin {

    private static final String EVENT_INCOMING_RWM_FILE = "incomingRwmFile";
    private static final String EVENT_HARDWARE_BACK_PRESS = "hardwareBackPress";
    private static final long MAX_IMPORT_BYTES = 50L * 1024L * 1024L;
    private static final int READ_BUFFER_SIZE = 16 * 1024;
    private static final String GALLERY_SUBDIR = "ReadWithMe";

    private static final AtomicReference<Uri> PENDING_LAUNCH_URI = new AtomicReference<>(null);
    private volatile ExecutorService ioExecutor;

    @Override
    public void load() {
        super.load();
        ensureExecutor();
    }

    @Override
    protected void handleOnDestroy() {
        ExecutorService executor = ioExecutor;
        ioExecutor = null;
        if (executor != null) {
            executor.shutdownNow();
        }
        super.handleOnDestroy();
    }

    /**
     * Stashes an incoming launch URI captured during cold startup so the web app can consume it once on mount.
     */
    public static void stashPendingLaunchUri(Uri uri) {
        if (uri != null) {
            PENDING_LAUNCH_URI.set(uri);
        }
    }

    /**
     * Delivers an incoming file URI received via MainActivity.onNewIntent().
     * If JS has already attached a listener to "incomingRwmFile", reads the file on a background
     * thread and emits the event; otherwise falls back to stashing it for consumeLaunchFile().
     */
    public void handleLiveIncomingUri(final Uri uri) {
        if (uri == null) {
            return;
        }
        final Context context = getContext();
        if (context == null || getBridge() == null) {
            PENDING_LAUNCH_URI.set(uri);
            return;
        }
        final ContentResolver resolver = context.getContentResolver();
        // Check listener registration on Bridge's taskHandler thread for thread-safety with addListener()
        execute(() -> {
            if (!hasListeners(EVENT_INCOMING_RWM_FILE)) {
                PENDING_LAUNCH_URI.set(uri);
                return;
            }
            ensureExecutor().execute(() -> {
                try {
                    final JSObject payload = readUriToPayload(resolver, uri);
                    emitIncomingEvent(payload);
                } catch (Exception ex) {
                    Logger.error(getLogTag(), "Failed to read incoming .rwm URI: " + uri, ex);
                    final JSObject errorPayload = new JSObject();
                    errorPayload.put("name", queryDisplayName(resolver, uri));
                    errorPayload.put(
                        "error",
                        ex.getMessage() != null ? ex.getMessage() : "读取外部伴读包失败，请重试。"
                    );
                    emitIncomingEvent(errorPayload);
                }
            });
        });
    }

    @PluginMethod
    public void consumeLaunchFile(final PluginCall call) {
        final Uri uri = PENDING_LAUNCH_URI.getAndSet(null);
        if (uri == null) {
            call.resolve(new JSObject());
            return;
        }
        final Context context = getContext();
        if (context == null) {
            call.reject("应用上下文尚未就绪，无法读取外部伴读包。");
            return;
        }
        final ContentResolver resolver = context.getContentResolver();
        ensureExecutor().execute(() -> {
            try {
                final JSObject payload = readUriToPayload(resolver, uri);
                call.resolve(payload);
            } catch (Exception ex) {
                Logger.error(getLogTag(), "Failed to consume launch .rwm URI: " + uri, ex);
                call.reject(
                    ex.getMessage() != null ? ex.getMessage() : "读取外部伴读包失败，请重试。",
                    ex
                );
            }
        });
    }

    /**
     * Dispatches Android/HarmonyOS system back press to JS if a listener is attached;
     * otherwise moves the task to the background.
     */
    public void dispatchBackPress() {
        if (getBridge() == null) {
            moveTaskToBackOnUiThread();
            return;
        }
        execute(() -> {
            if (hasListeners(EVENT_HARDWARE_BACK_PRESS)) {
                notifyListeners(EVENT_HARDWARE_BACK_PRESS, new JSObject(), false);
            } else {
                moveTaskToBackOnUiThread();
            }
        });
    }

    @PluginMethod
    public void minimizeApp(final PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            activity.moveTaskToBack(true);
            call.resolve();
        });
    }

    @PluginMethod
    public void setReadingFullscreen(final PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(window, window.getDecorView());
                if (enabled) {
                    controller.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                    controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
                }
                call.resolve();
            } catch (Exception ex) {
                call.reject("无法切换全屏阅读。", ex);
            }
        });
    }

    @PluginMethod
    public void setSystemBarStyle(final PluginCall call) {
        final String theme = call.getString("theme", "parchment");
        final int barColor;
        final boolean lightIcons;
        if ("night".equals(theme)) {
            barColor = Color.parseColor("#111D22");
            lightIcons = false;
        } else if ("xuan".equals(theme)) {
            barColor = Color.parseColor("#F6F8FC");
            lightIcons = true;
        } else {
            barColor = Color.parseColor("#F7F7F2");
            lightIcons = true;
        }

        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Window window = activity.getWindow();
                if (window != null) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    window.setStatusBarColor(barColor);
                    window.setNavigationBarColor(barColor);
                    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
                        window,
                        window.getDecorView()
                    );
                    if (controller != null) {
                        controller.setAppearanceLightStatusBars(lightIcons);
                        controller.setAppearanceLightNavigationBars(lightIcons);
                    }
                }
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().setBackgroundColor(barColor);
                }
            } catch (Exception ex) {
                Logger.warn(getLogTag(), "Failed to update system bar style: " + ex.getMessage());
            }
            call.resolve();
        });
    }

    private void moveTaskToBackOnUiThread() {
        final Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> activity.moveTaskToBack(true));
        }
    }

    @PluginMethod
    public void savePngToGallery(final PluginCall call) {
        final String rawBase64 = call.getString("base64Data");
        final String rawFilename = call.getString("filename");

        if (rawBase64 == null || rawBase64.trim().isEmpty()) {
            call.reject("缺少图片数据，无法保存到相册。");
            return;
        }

        final Context context = getContext();
        if (context == null) {
            call.reject("应用上下文尚未就绪，无法保存图片。");
            return;
        }

        final String cleanBase64 = stripDataUrlPrefix(rawBase64);
        final String safeFilename = sanitizePngFilename(rawFilename);
        final Context appContext = context.getApplicationContext();

        ensureExecutor().execute(() -> {
            final byte[] pngBytes;
            try {
                pngBytes = Base64.decode(cleanBase64, Base64.DEFAULT);
            } catch (IllegalArgumentException ex) {
                call.reject("图片 Base64 数据无效，无法保存。", ex);
                return;
            }

            if (pngBytes == null || pngBytes.length == 0) {
                call.reject("解码后的图片数据为空，无法保存。");
                return;
            }

            try {
                final Uri savedUri =
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? savePngViaMediaStore(appContext.getContentResolver(), pngBytes, safeFilename)
                        : savePngLegacyFallback(appContext, pngBytes, safeFilename);

                final JSObject result = new JSObject();
                result.put("uri", savedUri.toString());
                call.resolve(result);
            } catch (Exception ex) {
                Logger.error(getLogTag(), "Failed to save PNG to gallery", ex);
                call.reject(
                    ex.getMessage() != null ? ex.getMessage() : "保存摘录卡片到相册失败，请重试。",
                    ex
                );
            }
        });
    }

    private ExecutorService ensureExecutor() {
        ExecutorService current = ioExecutor;
        if (current == null || current.isShutdown()) {
            synchronized (this) {
                if (ioExecutor == null || ioExecutor.isShutdown()) {
                    ioExecutor = Executors.newSingleThreadExecutor();
                }
                current = ioExecutor;
            }
        }
        return current;
    }

    private void emitIncomingEvent(final JSObject payload) {
        if (getBridge() != null) {
            execute(() -> notifyListeners(EVENT_INCOMING_RWM_FILE, payload, true));
        } else {
            notifyListeners(EVENT_INCOMING_RWM_FILE, payload, true);
        }
    }

    private static JSObject readUriToPayload(ContentResolver resolver, Uri uri) throws IOException {
        final String displayName = queryDisplayName(resolver, uri);
        final long declaredSize = queryDeclaredSize(resolver, uri);
        if (declaredSize > MAX_IMPORT_BYTES) {
            throw new IOException("文件体积超过 50MB 上限，无法导入。");
        }

        final ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) {
                throw new IOException("无法打开外部文件流，请确认文件存在并重试。");
            }
            final byte[] buffer = new byte[READ_BUFFER_SIZE];
            long totalRead = 0L;
            int bytesRead;
            while ((bytesRead = input.read(buffer)) != -1) {
                totalRead += bytesRead;
                if (totalRead > MAX_IMPORT_BYTES) {
                    throw new IOException("文件体积超过 50MB 上限，无法导入。");
                }
                output.write(buffer, 0, bytesRead);
            }
            if (totalRead == 0L) {
                throw new IOException("外部文件内容为空，无法导入。");
            }
        }

        final String encoded = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        final JSObject payload = new JSObject();
        payload.put("base64", encoded);
        payload.put("name", displayName);
        return payload;
    }

    private static String queryDisplayName(ContentResolver resolver, Uri uri) {
        if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            try (
                Cursor cursor = resolver.query(
                    uri,
                    new String[] { OpenableColumns.DISPLAY_NAME },
                    null,
                    null,
                    null
                )
            ) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIndex >= 0) {
                        String name = cursor.getString(nameIndex);
                        if (name != null && !name.trim().isEmpty()) {
                            return name.trim();
                        }
                    }
                }
            } catch (Exception ignored) {
                // Fall back to URI last path segment below
            }
        }

        String segment = uri.getLastPathSegment();
        if (segment != null && !segment.trim().isEmpty()) {
            int slash = segment.lastIndexOf('/');
            if (slash >= 0 && slash + 1 < segment.length()) {
                segment = segment.substring(slash + 1);
            }
            int colon = segment.lastIndexOf(':');
            if (colon >= 0 && colon + 1 < segment.length()) {
                segment = segment.substring(colon + 1);
            }
            if (!segment.trim().isEmpty()) {
                return segment.trim();
            }
        }
        return "imported.rwm";
    }

    private static long queryDeclaredSize(ContentResolver resolver, Uri uri) {
        if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            return -1L;
        }
        try (
            Cursor cursor = resolver.query(
                uri,
                new String[] { OpenableColumns.SIZE },
                null,
                null,
                null
            )
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    return cursor.getLong(sizeIndex);
                }
            }
        } catch (Exception ignored) {
            // Some content providers do not expose SIZE; stream loop enforces the cap
        }
        return -1L;
    }

    @RequiresApi(api = Build.VERSION_CODES.Q)
    private static Uri savePngViaMediaStore(
        ContentResolver resolver,
        byte[] pngBytes,
        String filename
    ) throws IOException {
        final ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, filename);
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
        values.put(
            MediaStore.Images.Media.RELATIVE_PATH,
            Environment.DIRECTORY_PICTURES + "/" + GALLERY_SUBDIR
        );
        values.put(MediaStore.Images.Media.IS_PENDING, 1);

        final Uri itemUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (itemUri == null) {
            throw new IOException("无法在系统相册中创建图片记录。");
        }

        try {
            try (OutputStream out = resolver.openOutputStream(itemUri)) {
                if (out == null) {
                    throw new IOException("无法打开系统相册图片写入流。");
                }
                out.write(pngBytes);
                out.flush();
            }
            final ContentValues publishValues = new ContentValues();
            publishValues.put(MediaStore.Images.Media.IS_PENDING, 0);
            if (resolver.update(itemUri, publishValues, null, null) < 1) {
                throw new IOException("未能将图片发布到系统相册。");
            }
        } catch (Exception ex) {
            try {
                resolver.delete(itemUri, null, null);
            } catch (Exception ignored) {
                // Best-effort cleanup of incomplete MediaStore entry
            }
            if (ex instanceof IOException) {
                throw (IOException) ex;
            }
            throw new IOException("写入系统相册图片失败。", ex);
        }

        return itemUri;
    }

    @SuppressWarnings("deprecation")
    private static Uri savePngLegacyFallback(
        Context appContext,
        byte[] pngBytes,
        String filename
    ) throws IOException {
        File picturesRoot = Environment.getExternalStoragePublicDirectory(
            Environment.DIRECTORY_PICTURES
        );
        File targetDir = new File(picturesRoot, GALLERY_SUBDIR);

        if (!ensureWritableDirectory(targetDir)) {
            File appPictures = appContext.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
            if (appPictures == null) {
                throw new IOException("无法访问设备图片存储目录。");
            }
            targetDir = new File(appPictures, GALLERY_SUBDIR);
            if (!ensureWritableDirectory(targetDir)) {
                throw new IOException("无法创建图片保存目录。");
            }
        }

        File outFile = new File(targetDir, filename);
        if (outFile.exists()) {
            String base = filename.substring(0, filename.length() - 4);
            outFile = new File(targetDir, base + "-" + System.currentTimeMillis() + ".png");
        }

        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(pngBytes);
            fos.flush();
        }

        MediaScannerConnection.scanFile(
            appContext,
            new String[] { outFile.getAbsolutePath() },
            new String[] { "image/png" },
            null
        );
        return Uri.fromFile(outFile);
    }

    private static boolean ensureWritableDirectory(File dir) {
        if (dir == null) {
            return false;
        }
        if (dir.exists()) {
            return dir.isDirectory() && dir.canWrite();
        }
        return dir.mkdirs() && dir.canWrite();
    }

    private static String stripDataUrlPrefix(String input) {
        String trimmed = input.trim();
        if (trimmed.startsWith("data:")) {
            int commaIdx = trimmed.indexOf(',');
            if (commaIdx >= 0) {
                return trimmed.substring(commaIdx + 1).trim();
            }
        }
        return trimmed;
    }

    private static String sanitizePngFilename(String rawFilename) {
        String candidate = rawFilename == null ? "" : rawFilename.trim();
        candidate = candidate
            .replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]+", "-")
            .replaceAll("-+", "-")
            .replaceAll("^[.\\-\\s]+|[.\\-\\s]+$", "");
        if (candidate.isEmpty()) {
            candidate = "readwithme-quote-" + System.currentTimeMillis();
        }
        if (!candidate.toLowerCase(Locale.ROOT).endsWith(".png")) {
            candidate = candidate + ".png";
        }
        return candidate;
    }
}
