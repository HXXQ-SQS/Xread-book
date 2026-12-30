package com.mojuan.reader;

import android.Manifest;
import android.app.Activity;
import android.widget.Toast;
import android.view.MenuItem;
import android.view.Menu;
import android.view.ActionMode;
import android.provider.MediaStore;
import android.graphics.Rect;
import android.content.ContentValues;
import android.content.ClipboardManager;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiManager;
import android.provider.OpenableColumns;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.HttpURLConnection;
import java.net.NetworkInterface;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * X阅读器 Android 壳。
 *
 * 网页资源全部打包在 APK 的 assets/www 中，由 shouldInterceptRequest 在本地
 * https://reader.local 源上提供。除了用户主动开启「传书」时监听的本地 HTTP 端口
 * 外，应用不访问互联网；无网直连仅在你点击时申请“附近设备”权限并开启不联网的
 * LocalOnlyHotspot，用于两台设备临时直连传书。
 *
 * 健康阅读与传书都只在前台工作：不使用 Service、AlarmManager、WakeLock 或后台线程；
 * 退到后台即停止计时、关闭传书服务并释放本机热点。
 */
public class MainActivity extends Activity {
    private static final String TAG = "MojuanReader";
    private static final String APP_HOST = "reader.local";
    private static final String START_URL = "https://reader.local/index.html?native=1";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int SEND_FILE_REQUEST = 1002;
    private static final int NEARBY_PERMISSION_REQUEST = 1003;

    private static final String BACK_SCRIPT =
            "(function(){"
                    + "var share=document.querySelector('#share-view [data-go=\\\"close\\\"]');"
                    + "if(share){share.click();return 'handled';}"
                    + "var reader=document.getElementById('reader-view');"
                    + "if(!reader||reader.hidden){"
                    + "var sub=document.querySelector('.settings-subpage.open [data-settings-back]');"
                    + "if(sub){sub.click();return 'handled';}"
                    + "var sv=document.getElementById('settings-view');"
                    + "if(sv&&!sv.hidden){var tab=document.querySelector('.tab-btn[data-tab=\"library\"]');if(tab){tab.click();return 'handled';}}"
                    + "return 'exit';}"
                    + "var panel=document.querySelector('.sheet.open');"
                    + "if(panel){var c=panel.querySelector('[data-close-panel]');if(c){c.click();return 'handled';}}"
                    + "var menu=document.querySelector('.book-card.menu-open .book-menu-btn');"
                    + "if(menu){menu.click();return 'handled';}"
                    + "var back=document.getElementById('back-btn');"
                    + "if(back){back.click();return 'handled';}"
                    + "return 'handled';"
                    + "})()";

    private static final String VOLUME_TURN_SCRIPT =
            "window.__mojuanTurn && window.__mojuanTurn(%d);";

    private WebView webView;
    private ValueCallback<Uri[]> pendingFileCallback;
    /** 仅阅读器打开时接管音量键；由本地页面通过 MojuanNative 同步。 */
    private volatile boolean readerActive = false;
    private volatile boolean volumePaging = false;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    /** 锁屏时间：到点撤掉 KEEP_SCREEN_ON，交回系统默认超时。 */
    private final Runnable releaseKeepScreenOn = () -> getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    private boolean immersiveActive = false;
    private volatile boolean selectionMenuActive = false;

    /** 软件划线菜单开启时：保留选区手柄，清空系统浮动菜单。 */
    private ActionMode.Callback emptyMenu(final ActionMode.Callback inner) {
        return new ActionMode.Callback2() {
            @Override public boolean onCreateActionMode(ActionMode mode, Menu menu) {
                boolean ok = inner.onCreateActionMode(mode, menu);
                menu.clear();
                return ok;
            }
            @Override public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
                inner.onPrepareActionMode(mode, menu);
                menu.clear();
                return true;
            }
            @Override public boolean onActionItemClicked(ActionMode mode, MenuItem item) {
                return inner.onActionItemClicked(mode, item);
            }
            @Override public void onDestroyActionMode(ActionMode mode) {
                inner.onDestroyActionMode(mode);
            }
            @Override public void onGetContentRect(ActionMode mode, View view, Rect outRect) {
                if (inner instanceof ActionMode.Callback2) {
                    ((ActionMode.Callback2) inner).onGetContentRect(mode, view, outRect);
                } else {
                    super.onGetContentRect(mode, view, outRect);
                }
            }
        };
    }

    private void shareImagesInternal(String json) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                Toast.makeText(this, "图片分享需要 Android 10 及以上", Toast.LENGTH_LONG).show();
                return;
            }
            JSONArray pages = new JSONArray(json);
            ArrayList<Uri> uris = new ArrayList<>();
            ClipData clip = null;
            long stamp = System.currentTimeMillis();
            for (int i = 0; i < pages.length(); i++) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, "excerpt-" + stamp + "-" + (i + 1) + ".png");
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Mojuan");
                Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(Base64.decode(pages.getString(i), Base64.DEFAULT));
                }
                uris.add(uri);
                if (clip == null) clip = ClipData.newUri(getContentResolver(), "excerpt", uri);
                else clip.addItem(new ClipData.Item(uri));
            }
            Intent send = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
            send.setType("image/png");
            if (uris.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            send.setClipData(clip);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(send, "分享书摘"));
        } catch (Exception error) {
            Log.w("Mojuan", "share failed", error);
            Toast.makeText(this, "分享失败", Toast.LENGTH_SHORT).show();
        }
    }
    private boolean lightSystemBars = true;
    private int lastInsetTop = 0;
    private int lastInsetBottom = 0;
    private int lastInsetLeft = 0;
    private int lastInsetRight = 0;
    private boolean landscapeLocked = false;
    private int orientationBeforeLandscape = Configuration.ORIENTATION_UNDEFINED;

    private final Object transferLock = new Object();
    private TransferServer transferServer;
    private int transferPort = 0;
    private Object hotspotReservation; // WifiManager.LocalOnlyHotspotReservation（API 26+）
    private String hotspotSsid = "";
    private String hotspotPassword = "";
    private boolean pendingOfflineStart = false;
    private Set<String> hotspotBeforeUrls = new HashSet<>();
    private int hotspotPollTries = 0;
    private int hotspotGeneration = 0;
    private File incomingDir;
    private String transferPageHtml = "";
    private volatile String pendingSendTarget = null;
    private volatile Object activeUploadToken = null;
    private volatile Thread uploadThread = null;
    private volatile HttpURLConnection activeSendConnection = null;
    private volatile InputStream activeSendStream = null;
    private File libraryUploadFile;
    private java.io.FileOutputStream libraryUploadStream;
    private String libraryUploadName = "";
    private String libraryUploadTarget = "";
    private long libraryUploadBytes = 0;

    private HealthGuard healthGuard;
    private View blockView;
    private TextView blockCountdown;
    private boolean blockTickerScheduled = false;
    private final Runnable blockTick = new Runnable() {
        @Override
        public void run() {
            updateBlockCountdown();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureEdgeToEdge();

        incomingDir = new File(getFilesDir(), "incoming");
        if (!incomingDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            incomingDir.mkdirs();
        }
        transferPageHtml = loadTransferPage();

        healthGuard = new HealthGuard(this, new HealthGuard.Host() {
            @Override
            public void onReadingLimitReached() {
                runOnUiThread(MainActivity.this::exitForHealthLimit);
            }
        });

        if (healthGuard.isBanned()) {
            showBlockScreen();
        } else {
            initWebApp();
        }
    }

    private void initWebApp() {
        boolean dark = isSystemDark();
        int bg = dark ? Color.BLACK : Color.rgb(242, 242, 247);
        lightSystemBars = !dark;
        getWindow().setBackgroundDrawable(new ColorDrawable(bg));
        applyBarsAppearance();

        webView = new WebView(this) {
            @Override
            public ActionMode startActionMode(ActionMode.Callback callback, int type) {
                return super.startActionMode(selectionMenuActive ? emptyMenu(callback) : callback, type);
            }
        };
        webView.setBackgroundColor(bg);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(false);
        }
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.setWebViewClient(new LocalWebViewClient());
        webView.setWebChromeClient(new LocalChromeClient());
        webView.setOnApplyWindowInsetsListener((view, insets) -> {
            if (!immersiveActive) {
                captureInsets(insets);
                sendInsetsToPage();
            }
            // 消费掉系统栏 insets：状态栏一起显示 / 隐藏时不改变 WebView 视口与正文位置。
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) return WindowInsets.CONSUMED;
            return insets.consumeSystemWindowInsets();
        });
        webView.addJavascriptInterface(new NativeBridge(), "MojuanNative");
        setContentView(webView);
        webView.loadUrl(START_URL);
    }

    private boolean isSystemDark() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
    }

    private int dp(float dp) {
        return Math.round(dp * getResources().getDisplayMetrics().density);
    }

    /* ---------------------------------------------------------------------- */
    /* 健康阅读：禁止期拦截界面与自动退出                                        */
    /* ---------------------------------------------------------------------- */

    private void exitForHealthLimit() {
        synchronized (transferLock) {
            stopTransferLocked();
        }
        if (webView != null) webView.onPause();
        finishAndRemoveTask();
    }

    private void showBlockScreen() {
        boolean dark = isSystemDark();
        int bg = dark ? 0xFF000000 : 0xFFF2F2F7;
        int fg = dark ? 0xFFFFFFFF : 0xFF000000;
        int soft = dark ? 0xB3EBEBF5 : 0x8C3C3C43;
        int accent = dark ? 0xFF0A84FF : 0xFF0071EC;
        lightSystemBars = !dark;
        getWindow().setBackgroundDrawable(new ColorDrawable(bg));
        applyBarsAppearance();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(bg);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(32), dp(24), dp(32), dp(24));

        TextView title = new TextView(this);
        title.setText("健康阅读时间已到");
        title.setTextColor(fg);
        title.setTextSize(26);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        box.addView(title);

        blockCountdown = new TextView(this);
        blockCountdown.setTextColor(accent);
        blockCountdown.setTextSize(17);
        blockCountdown.setGravity(Gravity.CENTER);
        blockCountdown.setFontFeatureSettings("tnum");
        LinearLayout.LayoutParams cdLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cdLp.topMargin = dp(18);
        box.addView(blockCountdown, cdLp);

        TextView desc = new TextView(this);
        desc.setText("本次阅读时长已用完，应用已自动退出。\n在暂停使用时间结束前无法打开，请休息一下。");
        desc.setTextColor(soft);
        desc.setTextSize(15);
        desc.setGravity(Gravity.CENTER);
        desc.setLineSpacing(dp(5), 1f);
        LinearLayout.LayoutParams descLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        descLp.topMargin = dp(14);
        box.addView(desc, descLp);

        TextView button = new TextView(this);
        button.setText("返回桌面");
        button.setTextColor(Color.WHITE);
        button.setTextSize(16);
        button.setGravity(Gravity.CENTER);
        button.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        button.setPadding(dp(28), dp(14), dp(28), dp(14));
        GradientDrawable buttonBg = new GradientDrawable();
        buttonBg.setCornerRadius(dp(12));
        buttonBg.setColor(accent);
        button.setBackground(buttonBg);
        button.setClickable(true);
        button.setFocusable(true);
        button.setOnClickListener(v -> finishAffinity());
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        btnLp.topMargin = dp(28);
        box.addView(button, btnLp);

        FrameLayout.LayoutParams boxLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        root.addView(box, boxLp);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int top;
            int bottom;
            int left;
            int right;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                top = bars.top;
                bottom = bars.bottom;
                left = bars.left;
                right = bars.right;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
                left = insets.getSystemWindowInsetLeft();
                right = insets.getSystemWindowInsetRight();
            }
            v.setPadding(left, top, right, bottom);
            return insets;
        });
        setContentView(root);
        blockView = root;
        root.requestApplyInsets();
        startBlockTicker();
    }

    private void startBlockTicker() {
        if (blockView == null) return;
        mainHandler.removeCallbacks(blockTick);
        blockTickerScheduled = true;
        updateBlockCountdown();
    }

    private void updateBlockCountdown() {
        blockTickerScheduled = false;
        if (blockView == null) return;
        healthGuard.expireBanIfDone();
        if (!healthGuard.isBanned()) {
            leaveBlockScreen();
            return;
        }
        long remaining = healthGuard.getBanRemainingMs();
        long seconds = (remaining + 999L) / 1000L;
        if (blockCountdown != null) {
            blockCountdown.setText(String.format(Locale.ROOT, "恢复倒计时 %02d:%02d", seconds / 60, seconds % 60));
        }
        blockTickerScheduled = true;
        mainHandler.postDelayed(blockTick, Math.min(1000L, Math.max(50L, remaining)));
    }

    private void leaveBlockScreen() {
        mainHandler.removeCallbacks(blockTick);
        blockTickerScheduled = false;
        blockView = null;
        blockCountdown = null;
        healthGuard.expireBanIfDone();
        healthGuard.setForeground(true);
        initWebApp();
    }

    private void configureEdgeToEdge() {
        Window window = getWindow();
        // 先拿到 DecorView，部分 ROM 在 DecorView 未创建时调用 getInsetsController() 会抛 NPE
        View decor = window.getDecorView();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        // 状态栏隐藏后窗口仍要铺进刘海 / 挖孔区域。否则系统会在顶部留黑条，
        // 整个 WebView 下移一个状态栏高度，正文就会跳一下。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attrs);
        }
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        window.setBackgroundDrawable(new ColorDrawable(Color.rgb(242, 242, 247)));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        applyBarsAppearance();
    }

    private void applyBarsAppearance() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = null;
            try { controller = getWindow().getInsetsController(); } catch (Exception ignored) { /* 兼容个别 ROM */ }
            if (controller == null) return;
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(lightSystemBars ? mask : 0, mask);
            return;
        }
        if (immersiveActive) return;
        View decor = getWindow().getDecorView();
        int flags = decor.getSystemUiVisibility();
        int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            lightFlags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        flags |= View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        flags &= ~(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0));
        if (lightSystemBars) flags |= lightFlags;
        decor.setSystemUiVisibility(flags);
    }

    private void captureInsets(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // 忽略系统栏当前是否可见，恢复显示的过程中数值也不会先变小再变大。
            android.graphics.Insets bars = insets.getInsetsIgnoringVisibility(
                    WindowInsets.Type.systemBars()
                            | WindowInsets.Type.displayCutout());
            // 键盘不支持 IgnoringVisibility，单独取。
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            lastInsetTop = bars.top;
            lastInsetBottom = Math.max(bars.bottom, ime.bottom);
            lastInsetLeft = bars.left;
            lastInsetRight = bars.right;
        } else {
            lastInsetTop = Math.max(insets.getStableInsetTop(), insets.getSystemWindowInsetTop());
            lastInsetBottom = Math.max(insets.getStableInsetBottom(), insets.getSystemWindowInsetBottom());
            lastInsetLeft = insets.getSystemWindowInsetLeft();
            lastInsetRight = insets.getSystemWindowInsetRight();
        }
    }

    /** 把安全区以 dp（即 CSS px）告诉页面。
     *  恒定使用真实系统栏高度：控栏可见时状态栏必然可见，控栏隐藏时页面用不到这些值，
     *  因此不在 0 与真实值之间来回跳，两个状态栏一起显隐时正文与控栏都不会抖。 */
    private void sendInsetsToPage() {
        if (webView == null) return;
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post(this::sendInsetsToPage);
            return;
        }
        float density = Math.max(1f, getResources().getDisplayMetrics().density);
        float top = lastInsetTop / density;
        float bottom = lastInsetBottom / density;
        float left = lastInsetLeft / density;
        float right = lastInsetRight / density;
        String js = String.format(Locale.ROOT,
                "window.__mojuanInsets && window.__mojuanInsets(%.1f,%.1f,%.1f,%.1f);",
                top, bottom, left, right);
        webView.evaluateJavascript(js, null);
    }

    private void setImmersiveInternal(boolean active) {
        if (immersiveActive == active) {
            sendInsetsToPage();
            return;
        }
        immersiveActive = active;
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = null;
            try { controller = window.getInsetsController(); } catch (Exception ignored) { /* 兼容个别 ROM */ }
            if (controller != null) {
                if (active) {
                    controller.setSystemBarsBehavior(
                            WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    controller.hide(WindowInsets.Type.systemBars());
                } else {
                    controller.show(WindowInsets.Type.systemBars());
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    controller.setSystemBarsAppearance(lightSystemBars ? mask : 0, mask);
                }
            }
        } else {
            applyBarsAppearance();
            if (active) {
                View decor = window.getDecorView();
                decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
        }
        sendInsetsToPage();
        if (!active && webView != null) webView.requestApplyInsets();
    }

    private void setThemeInternal(String bgHex, boolean darkBackground) {
        int color;
        try {
            color = Color.parseColor(bgHex);
        } catch (Exception error) {
            color = darkBackground ? Color.BLACK : Color.rgb(242, 242, 247);
        }
        lightSystemBars = !darkBackground;
        getWindow().setBackgroundDrawable(new ColorDrawable(color));
        if (webView != null) webView.setBackgroundColor(color);
        applyBarsAppearance();
    }

    private void setOrientationInternal(String mode) {
        if ("landscape".equals(mode)) {
            if (!landscapeLocked) {
                orientationBeforeLandscape = getResources().getConfiguration().orientation;
                landscapeLocked = true;
            }
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        } else if (landscapeLocked) {
            landscapeLocked = false;
            int previous = orientationBeforeLandscape;
            orientationBeforeLandscape = Configuration.ORIENTATION_UNDEFINED;
            setRequestedOrientation(previous == Configuration.ORIENTATION_LANDSCAPE
                    ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        }
    }

    /** 应用内锁屏时间：系统默认交回系统；常亮常驻；15/30/60 分钟内保持亮屏，到点恢复系统超时。 */
    private void setScreenTimeoutInternal(String mode) {
        if (mode == null) mode = "system";
        mainHandler.removeCallbacks(releaseKeepScreenOn);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if ("always".equals(mode)) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            return;
        }
        if ("15".equals(mode) || "30".equals(mode) || "60".equals(mode)) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            mainHandler.postDelayed(releaseKeepScreenOn, Long.parseLong(mode) * 60_000L);
        }
    }

    private String loadTransferPage() {
        try (InputStream in = getAssets().open("transfer.html");
             BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"))) {
            StringBuilder builder = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) builder.append(line).append('\n');
            return builder.toString();
        } catch (IOException error) {
            Log.w(TAG, "transfer.html missing", error);
            return "<!doctype html><meta charset=utf-8><title>X阅读器传书</title>"
                    + "<body style=\"font-family:sans-serif;padding:24px\"><h2>X阅读器 · 局域网传书</h2>"
                    + "<p>请升级应用后重试。</p></body>";
        }
    }

    /** 启动传书 HTTP 服务（同一 Wi-Fi 与无网热点共用）；返回端口，失败返回 -1。 */
    private int ensureTransferServerLocked() {
        if (transferServer != null) return transferPort;
        for (int port : TransferServer.PORTS) {
            TransferServer server = new TransferServer(port, incomingDir, transferPageHtml, (id, name) ->
                    mainHandler.post(() -> notifyPageIncoming(id, name)));
            try {
                server.start(15000, true);
                transferServer = server;
                transferPort = port;
                return port;
            } catch (IOException error) {
                Log.w(TAG, "transfer port busy: " + port);
            }
        }
        return -1;
    }

    private String startTransferLocked() {
        // 切换到同一 Wi-Fi 接收时，先关闭无网直连热点，避免两套入口同时存在。
        closeHotspotLocked();
        List<String> urls = localHttpUrls();
        if (urls.isEmpty()) {
            JSONObject error = new JSONObject();
            try {
                error.put("ok", false);
                error.put("error", "未检测到 Wi-Fi 局域网地址；没有网络时请用「无网直连」开启本机热点");
            } catch (Exception ignored) { /* JSONObject.put 不抛受检异常 */ }
            return error.toString();
        }
        int port = ensureTransferServerLocked();
        if (port < 0) {
            JSONObject error = new JSONObject();
            try {
                error.put("ok", false);
                error.put("error", "端口 8080–8088 都被占用，无法开启传书");
            } catch (Exception ignored) { /* 同上 */ }
            return error.toString();
        }
        return transferInfoJson(port).toString();
    }

    /* ---------------------------------------------------------------------- */
    /* 无网直连：LocalOnlyHotspot（不访问互联网，不需要路由器）                   */
    /* ---------------------------------------------------------------------- */

    private boolean hasNearbyWifiPermission() {
        String permission = Build.VERSION.SDK_INT >= 33
                ? Manifest.permission.NEARBY_WIFI_DEVICES
                : Manifest.permission.ACCESS_FINE_LOCATION;
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** 由 JS 桥调用；返回 pending 表示已发起权限请求或热点启动，结果通过 __mojuanOfflineResult 回调。 */
    private String startOfflineTransfer() {
        JSONObject out = new JSONObject();
        try {
            if (Build.VERSION.SDK_INT < 26) {
                out.put("ok", false);
                out.put("error", "当前系统版本不支持应用内开启热点，请用系统热点或同一 Wi-Fi 传书");
                return out.toString();
            }
            if (!hasNearbyWifiPermission()) {
                pendingOfflineStart = true;
                final String permission = Build.VERSION.SDK_INT >= 33
                        ? Manifest.permission.NEARBY_WIFI_DEVICES
                        : Manifest.permission.ACCESS_FINE_LOCATION;
                runOnUiThread(() -> requestPermissions(new String[]{permission}, NEARBY_PERMISSION_REQUEST));
                out.put("ok", false);
                out.put("pending", true);
                return out.toString();
            }
            pendingOfflineStart = false;
            runOnUiThread(this::startLocalHotspotInternal);
            out.put("ok", false);
            out.put("pending", true);
            return out.toString();
        } catch (Exception error) {
            try {
                out.put("ok", false);
                out.put("error", "开启无网直连失败：" + error.getMessage());
            } catch (Exception ignored) { /* 忽略 */ }
            return out.toString();
        }
    }

    private void startLocalHotspotInternal() {
        final int generation;
        try {
            synchronized (transferLock) {
                if (hotspotReservation != null) return;
                int port = ensureTransferServerLocked();
                if (port < 0) {
                    notifyOfflineResult(offlineErrorJson("端口 8080–8088 都被占用，无法开启传书"));
                    return;
                }
                generation = ++hotspotGeneration;
                hotspotBeforeUrls = new HashSet<>(localHttpUrls());
                Log.i(TAG, "offline start gen=" + generation + " port=" + port);
            }
            WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wifi == null || !wifi.isWifiEnabled()) {
                failOffline("请先打开系统 Wi-Fi 开关（无需连接任何网络）再使用无网直连");
                return;
            }
            wifi.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback() {
                @Override
                public void onStarted(WifiManager.LocalOnlyHotspotReservation reservation) {
                    synchronized (transferLock) {
                        if (generation != hotspotGeneration || transferPort <= 0) {
                            // 启动期间页面已离开 / 退到后台：立即释放刚拿到的热点，避免残留。
                            Log.i(TAG, "offline started stale gen=" + generation + " current=" + hotspotGeneration);
                            try { reservation.close(); } catch (Exception ignored) { /* 忽略 */ }
                            return;
                        }
                        hotspotReservation = reservation;
                        WifiConfiguration config = reservation.getWifiConfiguration();
                        hotspotSsid = stripQuotes(config != null ? config.SSID : "");
                        hotspotPassword = stripQuotes(config != null ? config.preSharedKey : "");
                        hotspotPollTries = 0;
                        Log.i(TAG, "offline started gen=" + generation + " ssid=" + hotspotSsid + " port=" + transferPort);
                    }
                    pollHotspotUrls();
                }

                @Override
                public void onStopped() {
                    // 系统回收热点（如用户关闭 Wi-Fi）时通知页面复位。
                    synchronized (transferLock) {
                        if (generation != hotspotGeneration || hotspotReservation == null) return;
                        hotspotReservation = null;
                        hotspotSsid = "";
                        hotspotPassword = "";
                    }
                    notifyOfflineResult(offlineErrorJson("本机热点已被系统关闭"));
                }

                @Override
                public void onFailed(int reason) {
                    if (generation != hotspotGeneration) return;
                    failOffline(hotspotFailureMessage(reason));
                }
            }, mainHandler);
        } catch (SecurityException error) {
            failOffline("缺少“附近设备”权限，无法开启无网直连");
        } catch (Exception error) {
            Log.w(TAG, "local hotspot failed", error);
            failOffline("开启本机热点失败：" + error.getMessage());
        }
    }

    private void failOffline(String message) {
        synchronized (transferLock) {
            stopTransferLocked();
        }
        notifyOfflineResult(offlineErrorJson(message));
    }

    private static String hotspotFailureMessage(int reason) {
        switch (reason) {
            case WifiManager.LocalOnlyHotspotCallback.ERROR_NO_CHANNEL:
                return "附近没有可用的 Wi-Fi 信道，请稍后重试";
            case WifiManager.LocalOnlyHotspotCallback.ERROR_INCOMPATIBLE_MODE:
                return "当前 Wi-Fi 模式不支持同时开启热点，请关闭系统热点后重试";
            case WifiManager.LocalOnlyHotspotCallback.ERROR_TETHERING_DISALLOWED:
                return "系统禁止应用开启热点，请先关闭系统热点或飞行模式";
            default:
                return "开启本机热点失败，请确认 Wi-Fi 已打开后重试";
        }
    }

    /** 热点启动后接口地址可能延迟 1–2 秒出现：轮询到新出现的局域网地址再返回。 */
    private void pollHotspotUrls() {
        mainHandler.postDelayed(() -> {
            synchronized (transferLock) {
                if (hotspotReservation == null) return;
                List<String> now = localHttpUrls();
                List<String> fresh = new ArrayList<>();
                for (String base : now) {
                    if (!hotspotBeforeUrls.contains(base)) fresh.add(base);
                }
                if (fresh.isEmpty()) {
                    // 没有新增地址时优先 192.168.*（热点常见网段），避免返回旧 Wi-Fi 地址
                    for (String base : now) {
                        if (base.startsWith("http://192.168.")) fresh.add(base);
                    }
                }
                if (!fresh.isEmpty() || hotspotPollTries >= 20) {
                    if (fresh.isEmpty() || transferPort <= 0) {
                        Log.w(TAG, "offline poll failed fresh=" + fresh.size() + " port=" + transferPort);
                        closeHotspotLocked();
                        stopTransferLocked();
                        notifyOfflineResult(offlineErrorJson("热点已开启但未获取到地址，请关闭系统 Wi-Fi 后重试"));
                        return;
                    }
                    JSONObject out = new JSONObject();
                    try {
                        out.put("ok", true);
                        out.put("offline", true);
                        out.put("ssid", hotspotSsid);
                        out.put("password", hotspotPassword);
                        out.put("port", transferPort);
                        JSONArray urls = new JSONArray();
                        for (String base : fresh) urls.put(base + ":" + transferPort);
                        out.put("urls", urls);
                    } catch (Exception ignored) { /* 忽略 */ }
                    Log.i(TAG, "offline ready port=" + transferPort + " urls=" + fresh.size());
                    notifyOfflineResult(out);
                    return;
                }
                hotspotPollTries += 1;
            }
            pollHotspotUrls();
        }, 200);
    }

    private static String stripQuotes(String value) {
        if (value == null) return "";
        String out = value.trim();
        if (out.length() >= 2 && out.startsWith("\"") && out.endsWith("\"")) {
            out = out.substring(1, out.length() - 1);
        }
        return out;
    }

    private static JSONObject offlineErrorJson(String message) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", false);
            out.put("error", message);
        } catch (Exception ignored) { /* 忽略 */ }
        return out;
    }

    private void notifyOfflineResult(JSONObject payload) {
        if (webView == null) return;
        String script = "window.__mojuanOfflineResult && window.__mojuanOfflineResult("
                + JSONObject.quote(payload.toString()) + ");";
        mainHandler.post(() -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private void closeHotspotLocked() {
        hotspotGeneration += 1;
        Object reservation = hotspotReservation;
        hotspotReservation = null;
        hotspotSsid = "";
        hotspotPassword = "";
        if (reservation != null) {
            try {
                ((WifiManager.LocalOnlyHotspotReservation) reservation).close();
            } catch (Exception ignored) { /* 忽略关闭异常 */ }
        }
    }

    private JSONObject transferInfoJson(int port) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("port", port);
            JSONArray urls = new JSONArray();
            for (String base : localHttpUrls()) urls.put(base + ":" + port);
            out.put("urls", urls);
        } catch (Exception ignored) { /* 同上 */ }
        return out;
    }

    private static List<String> localHttpUrls() {
        List<String> wifiIps = new ArrayList<>();
        List<String> privateIps = new ArrayList<>();
        List<String> otherIps = new ArrayList<>();
        try {
            for (NetworkInterface nic : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nic.isUp() || nic.isLoopback()) continue;
                String name = nic.getName() == null ? "" : nic.getName().toLowerCase(Locale.ROOT);
                // 移动数据 / 隧道 / 虚拟网卡不能被对方设备访问，也不应作为传书地址展示。
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("pdp")
                        || name.startsWith("ppp") || name.startsWith("tun") || name.startsWith("dummy")
                        || name.startsWith("sit") || name.startsWith("ip6tnl") || name.startsWith("v4-")) {
                    continue;
                }
                boolean wifiLike = name.startsWith("wlan") || name.startsWith("ap")
                        || name.startsWith("swlan") || name.startsWith("softap") || name.startsWith("p2p");
                for (InetAddress address : Collections.list(nic.getInetAddresses())) {
                    if (!(address instanceof Inet4Address) || address.isLoopbackAddress()) continue;
                    String host = address.getHostAddress();
                    if (host == null || host.isEmpty() || host.startsWith("169.254.")) continue;
                    if (wifiLike) wifiIps.add(host);
                    else if (address.isSiteLocalAddress()) privateIps.add(host);
                    else otherIps.add(host);
                }
            }
        } catch (Exception ignored) { /* 网络接口读取失败时返回空 */ }
        List<String> urls = new ArrayList<>();
        for (String ip : wifiIps) urls.add("http://" + ip);
        for (String ip : privateIps) urls.add("http://" + ip);
        for (String ip : otherIps) urls.add("http://" + ip);
        return urls;
    }

    private void notifyPageIncoming(String id, String name) {
        if (webView == null) return;
        String script = "window.__mojuanIncoming && window.__mojuanIncoming("
                + JSONObject.quote(id) + "," + JSONObject.quote(name) + ");";
        webView.evaluateJavascript(script, null);
    }

    private void stopTransferLocked() {
        closeHotspotLocked();
        if (transferServer != null) {
            try { transferServer.stop(); } catch (Exception ignored) { /* 忽略关闭异常 */ }
            transferServer = null;
            transferPort = 0;
        }
    }

    /** 退到后台不保留任何监听线程：停止传书并通知页面复位状态。 */
    private void stopTransferForBackground() {
        boolean wasRunning;
        synchronized (transferLock) {
            wasRunning = transferServer != null;
            stopTransferLocked();
        }
        if (wasRunning && webView != null) {
            webView.evaluateJavascript(
                    "window.__mojuanTransferStopped && window.__mojuanTransferStopped();", null);
        }
    }

    private boolean runOnUiForResult(final Callable<Boolean> task) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            try { return Boolean.TRUE.equals(task.call()); } catch (Exception error) { return false; }
        }
        FutureTask<Boolean> future = new FutureTask<>(task);
        runOnUiThread(future);
        try {
            return Boolean.TRUE.equals(future.get(2, TimeUnit.SECONDS));
        } catch (Exception error) {
            Log.w(TAG, "ui task timeout", error);
            return false;
        }
    }

    /* ---------------------------------------------------------------------- */
    /* 设备间传书：发送端（选择文件并上传到另一台设备）                          */
    /* ---------------------------------------------------------------------- */

    private void discardLibraryDraft() {
        if (libraryUploadStream != null) {
            try { libraryUploadStream.close(); } catch (Exception ignored) { /* 忽略 */ }
            libraryUploadStream = null;
        }
        if (libraryUploadFile != null) {
            //noinspection ResultOfMethodCallIgnored
            libraryUploadFile.delete();
            libraryUploadFile = null;
        }
        libraryUploadName = "";
        libraryUploadTarget = "";
        libraryUploadBytes = 0;
    }

    private void cancelUpload() {
        discardLibraryDraft();
        activeUploadToken = null;
        Thread thread = uploadThread;
        uploadThread = null;
        HttpURLConnection connection = activeSendConnection;
        InputStream stream = activeSendStream;
        activeSendConnection = null;
        activeSendStream = null;
        if (connection != null) {
            try { connection.disconnect(); } catch (Exception ignored) { /* 忽略 */ }
        }
        if (stream != null) {
            try { stream.close(); } catch (Exception ignored) { /* 忽略 */ }
        }
        if (thread != null) thread.interrupt();
    }

    private void handleSendResult(int resultCode, Intent data) {
        List<Uri> uris = new ArrayList<>();
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
        }
        String target = pendingSendTarget;
        pendingSendTarget = null;
        if (uris.isEmpty() || target == null) {
            sendDone(false, "未选择文件");
            return;
        }
        startUpload(uris, target);
    }

    private void startUpload(final List<Uri> uris, final String base) {
        cancelUpload();
        final Object token = new Object();
        activeUploadToken = token;
        final int total = uris.size();
        Thread thread = new Thread(() -> {
            ContentResolver resolver = getContentResolver();
            int okCount = 0;
            List<String> errors = new ArrayList<>();
            for (int i = 0; i < total; i++) {
                if (activeUploadToken != token) break;
                Uri uri = uris.get(i);
                String name = queryDisplayName(resolver, uri);
                sendStatus("正在发送 " + (i + 1) + "/" + total + "：" + name);
                String error = uploadFile(resolver, uri, name, base, token);
                if (error == null) okCount += 1;
                else errors.add(name + "：" + error);
            }
            if (activeUploadToken != token) {
                sendDone(false, "已在后台停止发送");
                return;
            }
            if (okCount == total) {
                sendDone(true, "已发送 " + okCount + " 本，对方正在导入");
            } else if (okCount > 0) {
                sendDone(false, "已发送 " + okCount + " 本；" + errors.get(0));
            } else {
                sendDone(false, "发送失败：" + (errors.isEmpty() ? "未知错误" : errors.get(0)));
            }
        }, "mojuan-lan-send");
        uploadThread = thread;
        thread.start();
    }

    private void evalJs(String script) {
        mainHandler.post(() -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private void sendStatus(String text) {
        evalJs("window.__mojuanSendStatus && window.__mojuanSendStatus("
                + JSONObject.quote(text) + ");");
    }

    private void sendDone(boolean ok, String text) {
        evalJs("window.__mojuanSendDone && window.__mojuanSendDone("
                + (ok ? "true" : "false") + "," + JSONObject.quote(text) + ");");
    }

    /** 中文输入法常把 : . / 和数字打成全角，这里统一转为 ASCII 后再解析地址。 */
    private static String normalizeAsciiAddress(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c >= '\uFF10' && c <= '\uFF19') c = (char) ('0' + (c - '\uFF10'));
            else if (c == '\uFF1A') c = ':';
            else if (c == '\u3002' || c == '\uFF0E') c = '.';
            else if (c == '\uFF0F') c = '/';
            else if (c == '\u3000') c = ' ';
            sb.append(c);
        }
        return sb.toString();
    }

    private static String normalizeLanBase(String raw) {
        if (raw == null) return null;
        String value = normalizeAsciiAddress(raw).trim();
        if (value.isEmpty()) return null;
        if (value.regionMatches(true, 0, "http://", 0, 7)) value = value.substring(7);
        else if (value.contains("://")) return null;
        int slash = value.indexOf('/');
        if (slash >= 0) value = value.substring(0, slash);
        int port = 8080;
        String host = value;
        int colon = value.lastIndexOf(':');
        if (colon > 0) {
            host = value.substring(0, colon);
            try {
                port = Integer.parseInt(value.substring(colon + 1));
            } catch (NumberFormatException error) {
                return null;
            }
        }
        if (port < 1 || port > 65535) return null;
        if (!isPrivateIpv4(host)) return null;
        return "http://" + host + ":" + port;
    }

    private static boolean isPrivateIpv4(String host) {
        String[] parts = host.split("\\.");
        if (parts.length != 4) return false;
        int[] octets = new int[4];
        for (int i = 0; i < 4; i++) {
            if (parts[i].isEmpty() || parts[i].length() > 3) return false;
            for (int j = 0; j < parts[i].length(); j++) {
                char ch = parts[i].charAt(j);
                if (ch < '0' || ch > '9') return false;
            }
            octets[i] = Integer.parseInt(parts[i]);
            if (octets[i] > 255) return false;
        }
        int a = octets[0];
        int b = octets[1];
        return a == 10 || a == 127
                || (a == 192 && b == 168)
                || (a == 172 && b >= 16 && b <= 31)
                || (a == 169 && b == 254);
    }

    private static String queryDisplayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.trim().isEmpty()) return name.trim();
            }
        } catch (Exception ignored) { /* 回退到路径名 */ }
        String last = uri.getLastPathSegment();
        if (last != null && !last.isEmpty()) return last.substring(last.lastIndexOf('/') + 1);
        return "未命名书籍.txt";
    }

    private static long querySize(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return cursor.getLong(0);
        } catch (Exception ignored) { /* 大小未知时走缓存文件 */ }
        return -1L;
    }

    private static String readSmallStream(InputStream stream) {
        if (stream == null) return "";
        try (InputStream in = stream;
             java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int read;
            int total = 0;
            while ((read = in.read(buffer)) != -1 && total < 65536) {
                out.write(buffer, 0, read);
                total += read;
            }
            return out.toString("UTF-8");
        } catch (Exception error) {
            return "";
        }
    }

    private static String jsonError(String body, int code) {
        try {
            JSONObject object = new JSONObject(body);
            String message = object.optString("error", "");
            if (!message.isEmpty()) return message;
        } catch (Exception ignored) { /* 非 JSON 响应 */ }
        return "对方返回 HTTP " + code;
    }

    private String uploadFile(ContentResolver resolver, Uri uri, String name, String base, Object token) {
        HttpURLConnection connection = null;
        InputStream source = null;
        File temp = null;
        try {
            long size = querySize(resolver, uri);
            if (size > 200L * 1024L * 1024L) return "文件超过 200MB";
            source = resolver.openInputStream(uri);
            if (source == null) return "无法读取文件";
            if (size < 0) {
                temp = File.createTempFile("mojuan-send-", ".tmp", getCacheDir());
                try (OutputStream bufferOut = new java.io.FileOutputStream(temp)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    long copied = 0;
                    while ((read = source.read(buffer)) != -1) {
                        if (activeUploadToken != token) return "已取消";
                        copied += read;
                        if (copied > 200L * 1024L * 1024L) return "文件超过 200MB";
                        bufferOut.write(buffer, 0, read);
                    }
                }
                try { source.close(); } catch (Exception ignored) { /* 忽略 */ }
                source = new FileInputStream(temp);
                size = temp.length();
            }
            String encodedName = URLEncoder.encode(name, "UTF-8").replace("+", "%20");
            URL url = new URL(base + "/upload?name=" + encodedName);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            activeSendConnection = connection;
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(15000);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/octet-stream");
            connection.setFixedLengthStreamingMode(size);
            activeSendStream = source;
            try (OutputStream out = connection.getOutputStream()) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                long sent = 0;
                while ((read = source.read(buffer)) != -1) {
                    if (activeUploadToken != token) return "已取消";
                    sent += read;
                    if (sent > 200L * 1024L * 1024L) return "文件超过 200MB";
                    out.write(buffer, 0, read);
                }
            }
            int code = connection.getResponseCode();
            String body = readSmallStream(code >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (code == 200) return null;
            return jsonError(body, code);
        } catch (Exception error) {
            if (activeUploadToken != token) return "已取消";
            Log.w(TAG, "lan send failed", error);
            return "网络失败，请确认两台设备在同一 Wi-Fi 且对方已开启接收";
        } finally {
            if (activeSendConnection == connection) activeSendConnection = null;
            if (activeSendStream == source) activeSendStream = null;
            if (source != null) {
                try { source.close(); } catch (Exception ignored) { /* 忽略 */ }
            }
            if (connection != null) connection.disconnect();
            if (temp != null) {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
            }
        }
    }

    /* ---------------------------------------------------------------------- */
    /* 从书架直传：JS 把书库里的书打包为 HTML，分块写入临时文件后上传到对方      */
    /* ---------------------------------------------------------------------- */

    private void beginLibraryUploadInternal(String rawTarget, String name, long size) {
        cancelUpload();
        String base = normalizeLanBase(rawTarget);
        if (base == null || size <= 0 || size > 200L * 1024L * 1024L) return;
        String safeName = name == null ? "book.html" : name.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        if (safeName.isEmpty()) safeName = "book.html";
        if (!safeName.toLowerCase(Locale.ROOT).endsWith(".html")) safeName += ".html";
        try {
            File file = File.createTempFile("mojuan-library-", ".html", getCacheDir());
            java.io.FileOutputStream out = new java.io.FileOutputStream(file);
            libraryUploadFile = file;
            libraryUploadStream = out;
            libraryUploadName = safeName;
            libraryUploadTarget = base;
            libraryUploadBytes = 0;
        } catch (Exception error) {
            Log.w(TAG, "library draft create failed", error);
            discardLibraryDraft();
        }
    }

    private boolean appendLibraryChunkInternal(String base64) {
        if (libraryUploadStream == null || base64 == null || base64.isEmpty()) return false;
        try {
            byte[] chunk = Base64.decode(base64, Base64.DEFAULT);
            if (libraryUploadBytes + chunk.length > 200L * 1024L * 1024L) return false;
            libraryUploadStream.write(chunk);
            libraryUploadBytes += chunk.length;
            return true;
        } catch (Exception error) {
            Log.w(TAG, "library chunk failed", error);
            return false;
        }
    }

    private void finishLibraryUploadInternal() {
        if (libraryUploadStream == null || libraryUploadFile == null) return;
        try { libraryUploadStream.close(); } catch (Exception ignored) { /* 忽略 */ }
        libraryUploadStream = null;
        final File file = libraryUploadFile;
        final String name = libraryUploadName;
        final String base = libraryUploadTarget;
        final long expected = libraryUploadBytes;
        libraryUploadFile = null;
        libraryUploadName = "";
        libraryUploadTarget = "";
        libraryUploadBytes = 0;
        if (file == null || expected <= 0 || file.length() != expected) {
            if (file != null) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
            sendDone(false, "发送失败：打包文件不完整");
            return;
        }
        final Object token = new Object();
        activeUploadToken = token;
        sendStatus("正在发送 " + name + "…");
        Thread thread = new Thread(() -> {
            String error = uploadLocalFile(file, name, base, token);
            if (activeUploadToken != token) {
                sendDone(false, "已在后台停止发送");
                return;
            }
            if (error == null) sendDone(true, "已发送 1 本，对方正在导入");
            else sendDone(false, "发送失败：" + error);
        }, "mojuan-library-send");
        uploadThread = thread;
        thread.start();
    }

    private String uploadLocalFile(File file, String name, String base, Object token) {
        HttpURLConnection connection = null;
        InputStream source = null;
        try {
            long size = file.length();
            if (size <= 0) return "文件为空";
            if (size > 200L * 1024L * 1024L) return "文件超过 200MB";
            source = new FileInputStream(file);
            String encodedName = URLEncoder.encode(name, "UTF-8").replace("+", "%20");
            URL url = new URL(base + "/upload?name=" + encodedName);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            activeSendConnection = connection;
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(20000);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/octet-stream");
            connection.setFixedLengthStreamingMode(size);
            activeSendStream = source;
            try (OutputStream out = connection.getOutputStream()) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                long sent = 0;
                while ((read = source.read(buffer)) != -1) {
                    if (activeUploadToken != token) return "已取消";
                    sent += read;
                    out.write(buffer, 0, read);
                }
            }
            int code = connection.getResponseCode();
            String body = readSmallStream(code >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (code == 200) return null;
            return jsonError(body, code);
        } catch (Exception error) {
            if (activeUploadToken != token) return "已取消";
            Log.w(TAG, "library send failed", error);
            return "网络失败，请确认两台设备在同一 Wi-Fi 或热点且对方已开启接收";
        } finally {
            if (activeSendConnection == connection) activeSendConnection = null;
            if (activeSendStream == source) activeSendStream = null;
            if (source != null) {
                try { source.close(); } catch (Exception ignored) { /* 忽略 */ }
            }
            if (connection != null) connection.disconnect();
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }

    @Override
    protected void onPause() {
        if (healthGuard != null) healthGuard.setForeground(false);
        cancelUpload();
        stopTransferForBackground();
        mainHandler.removeCallbacks(blockTick);
        blockTickerScheduled = false;
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (blockView != null) {
            healthGuard.expireBanIfDone();
            if (!healthGuard.isBanned()) {
                leaveBlockScreen();
            } else {
                startBlockTicker();
            }
            return;
        }
        if (healthGuard != null) healthGuard.setForeground(true);
        if (webView != null) webView.onResume();
        if (immersiveActive) setImmersiveInternal(true);
    }

    /** 音量键翻页：音量上 → 上一页，音量下 → 下一页；书库页保留系统音量调节。 */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (readerActive && volumePaging && webView != null
                && (event.getKeyCode() == KeyEvent.KEYCODE_VOLUME_UP
                    || event.getKeyCode() == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            // 按下、连按、松开都拦下，避免长按时系统音量跟着变；只在首次按下时翻页。
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                final int direction = event.getKeyCode() == KeyEvent.KEYCODE_VOLUME_UP ? -1 : 1;
                webView.evaluateJavascript(String.format(Locale.ROOT, VOLUME_TURN_SCRIPT, direction), null);
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (blockView != null) {
            finishAffinity();
            return;
        }
        if (webView == null) {
            finish();
            return;
        }
        webView.evaluateJavascript(BACK_SCRIPT, value -> {
            if ("\"handled\"".equals(value)) return;
            runOnUiThread(this::finish);
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != NEARBY_PERMISSION_REQUEST) return;
        boolean wanted = pendingOfflineStart;
        pendingOfflineStart = false;
        if (!wanted) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) startLocalHotspotInternal();
        else notifyOfflineResult(offlineErrorJson("未授予“附近设备”权限，无法开启无网直连"));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == SEND_FILE_REQUEST) {
            handleSendResult(resultCode, data);
            return;
        }
        if (requestCode != FILE_CHOOSER_REQUEST || pendingFileCallback == null) return;

        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                results = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    results[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
        }
        pendingFileCallback.onReceiveValue(results);
        pendingFileCallback = null;
    }

    @Override
    protected void onDestroy() {
        cancelUpload();
        mainHandler.removeCallbacks(blockTick);
        if (healthGuard != null) healthGuard.destroy();
        synchronized (transferLock) {
            stopTransferLocked();
        }
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = null;
        }
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) parent.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** 页面可调用的本地桥：只暴露阅读器与设置需要的功能。 */
    private final class NativeBridge {
        @JavascriptInterface
        public void setVolumePaging(boolean enabled) {
            volumePaging = enabled;
        }

        @JavascriptInterface
        public void setSelectionMenu(boolean active) {
            selectionMenuActive = active;
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE))
                    .setPrimaryClip(ClipData.newPlainText("excerpt", text)));
        }

        @JavascriptInterface
        public void shareImages(final String json) {
            runOnUiThread(() -> shareImagesInternal(json));
        }

        @JavascriptInterface
        public void setReaderActive(boolean active) {
            readerActive = active;
            if (healthGuard != null) healthGuard.setReaderOpen(active);
        }

        @JavascriptInterface
        public void setImmersive(final boolean active) {
            runOnUiThread(() -> setImmersiveInternal(active));
        }

        @JavascriptInterface
        public void setTheme(final String bgHex, final boolean darkBackground) {
            runOnUiThread(() -> setThemeInternal(bgHex, darkBackground));
        }

        @JavascriptInterface
        public void setOrientation(final String mode) {
            runOnUiThread(() -> setOrientationInternal(mode));
        }

        @JavascriptInterface
        public void setScreenTimeout(final String mode) {
            runOnUiThread(() -> setScreenTimeoutInternal(mode));
        }

        @JavascriptInterface
        public String startTransfer() {
            synchronized (transferLock) {
                return startTransferLocked();
            }
        }

        @JavascriptInterface
        public void stopTransfer() {
            synchronized (transferLock) {
                stopTransferLocked();
            }
        }

        @JavascriptInterface
        public String startOfflineTransfer() {
            return MainActivity.this.startOfflineTransfer();
        }

        @JavascriptInterface
        public String getPendingIncoming() {
            JSONArray array = new JSONArray();
            try {
                for (String[] row : TransferServer.listPending(incomingDir)) {
                    JSONObject item = new JSONObject();
                    item.put("id", row[0]);
                    item.put("name", row[1]);
                    item.put("size", Long.parseLong(row[2]));
                    array.put(item);
                }
            } catch (Exception ignored) { /* 列表为空时返回空数组 */ }
            return array.toString();
        }

        @JavascriptInterface
        public void deleteIncoming(String id) {
            TransferServer.deleteIncoming(incomingDir, id);
        }

        @JavascriptInterface
        public String getHealthState() {
            return healthGuard == null ? "{}" : healthGuard.stateJson();
        }

        @JavascriptInterface
        public boolean setHealthConfig(boolean enable, int readMinutes, int banMinutes) {
            return healthGuard != null && healthGuard.configure(enable, readMinutes, banMinutes);
        }

        @JavascriptInterface
        public void stopSendingFiles() {
            cancelUpload();
        }

        @JavascriptInterface
        public boolean beginLibraryUpload(final String rawTarget, final String fileName, final long size) {
            beginLibraryUploadInternal(rawTarget, fileName, size);
            return libraryUploadStream != null;
        }

        @JavascriptInterface
        public boolean appendLibraryUpload(final String base64) {
            return appendLibraryChunkInternal(base64);
        }

        @JavascriptInterface
        public void finishLibraryUpload() {
            finishLibraryUploadInternal();
        }

        @JavascriptInterface
        public boolean pickFilesToSend(final String rawTarget) {
            final String base = normalizeLanBase(rawTarget);
            if (base == null) return false;
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    pendingSendTarget = base;
                    startActivityForResult(intent, SEND_FILE_REQUEST);
                } catch (Exception error) {
                    pendingSendTarget = null;
                    sendDone(false, "无法打开文件选择器");
                }
            });
            return true;
        }

        /** 预设接口：只返回当前预置身份，应用内不再提供任何自定义切换。 */
        @JavascriptInterface
        public String getPresetIdentity() {
            JSONObject json = new JSONObject();
            try {
                json.put("name", "X");
                json.put("icon", "preset");
                json.put("preset", true);
            } catch (Exception ignored) { /* 同上 */ }
            return json.toString();
        }
    }

    private final class LocalWebViewClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request == null ? null : request.getUrl();
            if (uri == null || !APP_HOST.equals(uri.getHost())) return null;
            String path = uri.getPath();
            if (path != null && path.startsWith("/__incoming/")) {
                String id = path.substring("/__incoming/".length());
                if (!TransferServer.isValidId(id)) return notFound();
                File file = new File(incomingDir, id);
                if (!file.isFile()) return notFound();
                try {
                    InputStream stream = new FileInputStream(file);
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Cache-Control", "no-store");
                    headers.put("Access-Control-Allow-Origin", "*");
                    return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers, stream);
                } catch (IOException error) {
                    return notFound();
                }
            }
            return serveAsset(path);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (view != null) view.requestApplyInsets();
            sendInsetsToPage();
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request == null ? null : request.getUrl();
            return uri == null || !APP_HOST.equals(uri.getHost());
        }
    }

    private WebResourceResponse serveAsset(String rawPath) {
        String path = rawPath;
        if (path == null || path.isEmpty() || "/".equals(path)) path = "/index.html";
        String decoded;
        try {
            decoded = Uri.decode(path);
        } catch (Exception ignored) {
            decoded = path;
        }
        if (decoded.indexOf('\0') >= 0 || decoded.contains("..")) return notFound();
        while (decoded.startsWith("/")) decoded = decoded.substring(1);
        if (decoded.isEmpty()) decoded = "index.html";

        String assetPath = "www/" + decoded;
        try {
            InputStream stream = getAssets().open(assetPath);
            String mime = mimeTypeFor(decoded);
            String encoding = null;
            if (mime.startsWith("text/")
                    || "application/javascript".equals(mime)
                    || "application/json".equals(mime)
                    || "application/manifest+json".equals(mime)
                    || "image/svg+xml".equals(mime)) {
                encoding = "utf-8";
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (IOException error) {
            return notFound();
        }
    }

    private WebResourceResponse notFound() {
        return new WebResourceResponse(
                "text/plain",
                "utf-8",
                404,
                "Not Found",
                new HashMap<>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeTypeFor(String path) {
        String name = path.toLowerCase(Locale.ROOT);
        if (name.endsWith(".html") || name.endsWith(".htm")) return "text/html";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".js") || name.endsWith(".mjs")) return "application/javascript";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".webmanifest")) return "application/manifest+json";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
        if (name.endsWith(".gif")) return "image/gif";
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".ico")) return "image/x-icon";
        if (name.endsWith(".woff2")) return "font/woff2";
        if (name.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private final class LocalChromeClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback,
                                         FileChooserParams fileChooserParams) {
            if (pendingFileCallback != null) {
                pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = null;
            }
            pendingFileCallback = filePathCallback;

            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                return true;
            } catch (ActivityNotFoundException e) {
                pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = null;
                return false;
            }
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message == null ? "" : message)
                    .setPositiveButton(android.R.string.ok, (dialog, which) -> result.confirm())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message == null ? "" : message)
                    .setPositiveButton(android.R.string.ok, (dialog, which) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                  final JsPromptResult result) {
            final EditText input = new EditText(MainActivity.this);
            input.setSingleLine(true);
            input.setText(defaultValue == null ? "" : defaultValue);
            input.setSelection(input.getText().length());

            int padding = Math.round(20 * getResources().getDisplayMetrics().density);
            FrameLayout container = new FrameLayout(MainActivity.this);
            container.setPadding(padding, padding / 2, padding, 0);
            container.addView(input, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT));

            new AlertDialog.Builder(MainActivity.this)
                    .setTitle(message == null ? "" : message)
                    .setView(container)
                    .setPositiveButton(android.R.string.ok,
                            (dialog, which) -> result.confirm(input.getText().toString()))
                    .setNegativeButton(android.R.string.cancel, (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
            return true;
        }
    }
}
