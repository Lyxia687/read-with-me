package com.readwithme.app;

import android.content.ClipData;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    private static final int PARCHMENT_BG_COLOR = Color.parseColor("#F7F7F2");
    private boolean isCreating = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RwmNativePlugin.class);
        isCreating = true;
        try {
            super.onCreate(savedInstanceState);
        } finally {
            isCreating = false;
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(PARCHMENT_BG_COLOR);
        }

        Window window = getWindow();
        if (window != null) {
            WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(
                window,
                window.getDecorView()
            );
            if (insetsController != null) {
                insetsController.setAppearanceLightStatusBars(true);
                insetsController.setAppearanceLightNavigationBars(true);
            }
        }

        getOnBackPressedDispatcher()
            .addCallback(
                this,
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        if (getBridge() != null) {
                            PluginHandle handle = getBridge().getPlugin("RwmNative");
                            if (handle != null && handle.getInstance() instanceof RwmNativePlugin) {
                                ((RwmNativePlugin) handle.getInstance()).dispatchBackPress();
                                return;
                            }
                        }
                        moveTaskToBack(true);
                    }
                }
            );

        captureIncomingFileIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) {
            return;
        }
        setIntent(intent);
        // BridgeActivity.load() invokes onNewIntent(getIntent()) during super.onCreate().
        // Cold-launch intents are captured once in onCreate() as a pending URI for consumeLaunchFile().
        if (!isCreating) {
            captureIncomingFileIntent(intent, true);
        }
    }

    private void captureIncomingFileIntent(Intent intent, boolean deliverLive) {
        final Uri incomingUri = extractIncomingFileUri(intent);
        if (incomingUri == null) {
            return;
        }

        if (deliverLive && getBridge() != null) {
            PluginHandle handle = getBridge().getPlugin("RwmNative");
            if (handle != null && handle.getInstance() instanceof RwmNativePlugin) {
                ((RwmNativePlugin) handle.getInstance()).handleLiveIncomingUri(incomingUri);
                return;
            }
        }

        RwmNativePlugin.stashPendingLaunchUri(incomingUri);
    }

    private static Uri extractIncomingFileUri(Intent intent) {
        if (intent == null) {
            return null;
        }
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            return null;
        }
        final String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri uri = intent.getData();
            if (uri == null) {
                uri = extractFirstClipUri(intent);
            }
            if (uri != null && isSupportedFileScheme(uri)) {
                return uri;
            }
            return null;
        }

        if (Intent.ACTION_SEND.equals(action)) {
            Uri streamUri = getStreamExtraUri(intent);
            if (streamUri == null) {
                streamUri = extractFirstClipUri(intent);
            }
            if (streamUri != null && isSupportedFileScheme(streamUri)) {
                return streamUri;
            }
            return null;
        }

        return null;
    }

    @SuppressWarnings("deprecation")
    private static Uri getStreamExtraUri(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    private static Uri extractFirstClipUri(Intent intent) {
        ClipData clipData = intent.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            ClipData.Item item = clipData.getItemAt(0);
            if (item != null) {
                return item.getUri();
            }
        }
        return null;
    }

    private static boolean isSupportedFileScheme(Uri uri) {
        String scheme = uri.getScheme();
        return "content".equalsIgnoreCase(scheme) || "file".equalsIgnoreCase(scheme);
    }
}
