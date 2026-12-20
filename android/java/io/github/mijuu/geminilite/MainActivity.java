package io.github.mijuu.geminilite;

import android.app.Activity;
import android.content.Intent;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public class MainActivity extends Activity {
    private static final String TAG = "GeminiLite";
    private static final String HOME_URL = "https://gemini.google.com/";
    private static final String UA =
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    private static final long USAGE_REFRESH_MS = 5 * 60 * 1000;

    private WebView webView;
    private String injectJs = "";
    private SharedPreferences prefs;

    private int textZoom = 100;
    private ScaleGestureDetector scaleDetector;
    private float pinchPending = 1f;

    private FrameLayout root;
    private UsageOrbView orb;

    private AlertDialog usageDialog;
    private ScrollView usageDialogScroll;
    private String usageJson;
    private long usageTs;
    private boolean usageStale;
    private boolean fetchingUsage;
    private int bridgeMissingCount;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable usageTimeout = new Runnable() {
        @Override
        public void run() {
            if (fetchingUsage) {
                fetchTimedOut();
            }
        }
    };
    private final Runnable periodicRefresh = new Runnable() {
        @Override
        public void run() {
            fetchUsage(true);
            handler.postDelayed(this, USAGE_REFRESH_MS);
        }
    };

    private class Bridge {
        @JavascriptInterface
        public void log(String msg) {
            Log.i(TAG, msg);
        }

        @JavascriptInterface
        public void usage(String json) {
            handleUsageResult(json);
        }

        @JavascriptInterface
        public void usageError(String msg) {
            handleUsageError(msg);
        }

    }

    private static boolean isGeminiHost(String url) {
        if (url == null) return false;
        try {
            String h = new URI(url).getHost();
            return h != null && (h.equals("gemini.google.com") || h.endsWith(".gemini.google.com"));
        } catch (Exception e) {
            return false;
        }
    }

    private String loadAsset(String name) {
        try (InputStream is = getAssets().open(name)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), "UTF-8");
        } catch (IOException e) {
            Log.e(TAG, "[app] loadAsset failed: " + name, e);
            return "";
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView.setWebContentsDebuggingEnabled(true);
        prefs = getSharedPreferences("gl", MODE_PRIVATE);
        injectJs = loadAsset("inject.js");

        usageJson = prefs.getString("usage_json", null);
        usageTs = prefs.getLong("usage_ts", 0L);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUserAgentString(UA);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new Bridge(), "GL");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (isGeminiHost(url)) prefs.edit().putString("last_url", url).apply();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Log.i(TAG, "[nav] " + url);
                if (isGeminiHost(url)) prefs.edit().putString("last_url", url).apply();
                if (isGeminiHost(url) && !injectJs.isEmpty()) {
                    view.evaluateJavascript(injectJs, v -> {
                        bridgeMissingCount = 0;
                        fetchingUsage = false;
                        handler.removeCallbacks(usageTimeout);
                        fetchUsage(true);
                    });
                }
            }
        });
        webView.setWebChromeClient(new WebChromeClient());

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        orb = new UsageOrbView(this);
        int orbSize = dp(58);
        FrameLayout.LayoutParams olp = new FrameLayout.LayoutParams(orbSize, orbSize, Gravity.END | Gravity.TOP);
        olp.topMargin = Math.round(getResources().getDisplayMetrics().heightPixels * 0.40f);
        olp.rightMargin = dp(8);
        root.addView(orb, olp);
        setupOrbTouch();

        setContentView(root);

        initTextZoom();
        setupPinchToFont();

        updateOrb();
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            String start = HOME_URL;
            String last = prefs.getString("last_url", null);
            if (last != null && last.startsWith("https://gemini.google.com/")) {
                start = last;
            }
            webView.loadUrl(start);
        }

        startForegroundService(new Intent(this, KeepAliveService.class));
        if (android.os.Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
    }

    private void setupOrbTouch() {
        final int slop = ViewConfiguration.get(this).getScaledTouchSlop();
        orb.setOnTouchListener(new View.OnTouchListener() {
            float downRawY;
            int downTop;
            boolean dragging;
            long downTime;
            boolean longFired;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) v.getLayoutParams();
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawY = e.getRawY();
                        downTop = lp.topMargin;
                        dragging = false;
                        longFired = false;
                        downTime = System.currentTimeMillis();
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        float dy = e.getRawY() - downRawY;
                        if (!dragging && Math.abs(dy) > slop) dragging = true;
                        if (dragging) {
                            int maxTop = root.getHeight() - v.getHeight() - dp(8);
                            int newTop = Math.max(dp(8), Math.min(Math.max(maxTop, dp(8)), downTop + Math.round(dy)));
                            lp.topMargin = newTop;
                            v.setLayoutParams(lp);
                        } else if (!longFired && System.currentTimeMillis() - downTime > 450) {
                            longFired = true;
                            reloadPage();
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        if (!dragging && !longFired) showUsageDialog();
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        dragging = false;
                        return true;
                }
                return false;
            }
        });
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private static int clampZoom(int z) {
        return Math.max(50, Math.min(250, z));
    }

    private int systemZoom() {
        float scale = getResources().getConfiguration().fontScale;
        return clampZoom(Math.round(scale * 100f));
    }

    private void initTextZoom() {
        int saved = prefs.getInt("text_zoom", -1);
        textZoom = saved > 0 ? clampZoom(saved) : systemZoom();
        if (webView != null) webView.getSettings().setTextZoom(textZoom);
    }

    private void applyTextZoom(int zoom, boolean persist) {
        textZoom = clampZoom(zoom);
        if (webView != null) webView.getSettings().setTextZoom(textZoom);
        if (persist) prefs.edit().putInt("text_zoom", textZoom).apply();
    }

    private void setupPinchToFont() {
        scaleDetector = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScaleBegin(ScaleGestureDetector detector) {
                pinchPending = 1f;
                return true;
            }

            @Override
            public boolean onScale(ScaleGestureDetector detector) {
                pinchPending *= detector.getScaleFactor();
                return true;
            }

            @Override
            public void onScaleEnd(ScaleGestureDetector detector) {
                int nz = Math.round(textZoom * pinchPending);
                nz = (nz / 5) * 5;
                if (nz != textZoom) {
                    applyTextZoom(nz, true);
                }
            }
        });
        webView.setOnTouchListener((v, event) -> {
            scaleDetector.onTouchEvent(event);
            return false;
        });
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (!prefs.contains("text_zoom")) {
            applyTextZoom(systemZoom(), false);
        }
    }

    // ---------------- usage limits ----------------

    private static Date parseIso(String iso) {
        if (iso == null || iso.isEmpty()) return null;
        try {
            iso = iso.replaceAll("\\.\\d+Z$", "Z");
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
            in.setTimeZone(TimeZone.getTimeZone("UTC"));
            return in.parse(iso);
        } catch (Exception e) {
            return null;
        }
    }

    private static String fmtReset(String iso, String win) {
        Date d = parseIso(iso);
        if (d == null) return "";
        if ("weekly".equals(win)) {
            return new SimpleDateFormat("MM/dd HH:mm", Locale.getDefault()).format(d);
        }
        return new SimpleDateFormat("HH:mm", Locale.getDefault()).format(d);
    }

    private static String fmtResetFull(String iso) {
        Date d = parseIso(iso);
        if (d == null) return "";
        return new SimpleDateFormat("MM/dd HH:mm", Locale.getDefault()).format(d);
    }

    private static String humanRemain(String iso) {
        Date d = parseIso(iso);
        if (d == null) return "";
        long ms = d.getTime() - System.currentTimeMillis();
        if (ms <= 0) return "即将刷新";
        long mins = ms / 60000;
        long days = mins / 1440;
        mins %= 1440;
        long hours = mins / 60;
        long m = mins % 60;
        if (days > 0) return days + " 天 " + hours + " 小时";
        if (hours > 0) return hours + " 小时 " + m + " 分";
        return Math.max(1, m) + " 分钟";
    }

    private static String fmtClock(long ts) {
        if (ts <= 0) return "";
        return new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date(ts));
    }

    private JSONArray getPools() {
        if (usageJson == null) return null;
        try {
            return new JSONObject(usageJson).optJSONArray("pools");
        } catch (Exception e) {
            return null;
        }
    }

    private static String poolLabel(String type) {
        if ("GXU_FIVE_HOURLY".equals(type)) return "5 小时限额";
        if ("GXU_WEEKLY".equals(type)) return "周限额";
        if ("BOUNDED_CAP_DAILY".equals(type)) return "每日限额";
        return type;
    }

    private void updateOrb() {
        int pct = -1;
        String time = "--:--";
        JSONArray pools = getPools();
        if (pools != null) {
            try {
                for (int i = 0; i < pools.length(); i++) {
                    JSONObject p = pools.getJSONObject(i);
                    if ("GXU_FIVE_HOURLY".equals(p.optString("type", ""))) {
                        pct = (int) Math.round(p.optDouble("remaining", 0) * 100);
                        String r = fmtReset(p.optString("refresh", ""), "5h");
                        if (!r.isEmpty()) time = r;
                    }
                }
            } catch (Exception e) {
                pct = -1;
            }
        }
        String caption = usageStale ? "离线" : (pct >= 0 ? "刷新" : "");
        orb.setData(pct, time, caption);
    }

    private void updateUsageDialog() {
        if (usageDialog != null && usageDialog.isShowing() && usageDialogScroll != null) {
            usageDialogScroll.removeAllViews();
            usageDialogScroll.addView(buildUsageContent());
        }
    }

    private void showUsageDialog() {
        if (usageDialog != null && usageDialog.isShowing()) return;
        usageDialogScroll = new ScrollView(this);
        usageDialogScroll.addView(buildUsageContent());
        usageDialog = new AlertDialog.Builder(this)
                .setTitle("用量限额")
                .setView(usageDialogScroll)
                .setPositiveButton("刷新", null)
                .setNeutralButton("刷新页面", (d, w) -> reloadPage())
                .setNegativeButton("关闭", null)
                .create();
        usageDialog.show();
        Button refreshBtn = usageDialog.getButton(AlertDialog.BUTTON_POSITIVE);
        if (refreshBtn != null) {
            refreshBtn.setOnClickListener(v -> fetchUsage(true));
        }
        if (usageStale || usageTs == 0 || System.currentTimeMillis() - usageTs > 60_000L) {
            fetchUsage(true);
        }
    }

    private static class BarView extends View {
        private static final int[] GEMINI_COLORS = {0xFF4285F4, 0xFF9B72CB, 0xFFD96570, 0xFFF9AB00};
        private int pct;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        BarView(Context c) {
            super(c);
        }

        void set(int pct) {
            this.pct = Math.max(0, Math.min(100, pct));
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float h = getHeight();
            float r = h / 2f;
            paint.setShader(null);
            paint.setColor(0xFFE8EAED);
            canvas.drawRoundRect(0, 0, getWidth(), h, r, r, paint);
            float w = getWidth() * pct / 100f;
            if (pct > 0) {
                w = Math.min(getWidth(), Math.max(w, h));
                paint.setShader(new LinearGradient(0, 0, getWidth(), 0, GEMINI_COLORS, null, android.graphics.Shader.TileMode.CLAMP));
                canvas.drawRoundRect(0, 0, w, h, r, r, paint);
            }
        }
    }

    private void addPoolView(LinearLayout col, JSONObject p) {
        String type = p.optString("type", "");
        String label = poolLabel(type);
        int pct = (int) Math.round(p.optDouble("remaining", 0) * 100);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rlp.topMargin = dp(12);
        row.setLayoutParams(rlp);

        TextView lv = new TextView(this);
        lv.setText(label);
        lv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        lv.setTextColor(0xFF3C4043);
        row.addView(lv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView pv = new TextView(this);
        pv.setText("剩余 " + pct + "%");
        pv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        pv.setTextColor(0xFF1F1F1F);
        pv.setTypeface(Typeface.DEFAULT_BOLD);
        row.addView(pv, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        col.addView(row);

        BarView bar = new BarView(this);
        bar.set(pct);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(6));
        blp.topMargin = dp(5);
        col.addView(bar, blp);

        String refresh = p.isNull("refresh") ? "" : p.optString("refresh", "");
        String credits = p.isNull("credits") ? "" : p.optString("credits", "");
        StringBuilder sb = new StringBuilder();
        if (!refresh.isEmpty()) {
            String rTxt = fmtResetFull(refresh);
            String remain = humanRemain(refresh);
            if (!rTxt.isEmpty()) {
                sb.append("刷新时间 ").append(rTxt);
                if (!remain.isEmpty()) sb.append(" · 还有 ").append(remain);
            }
        }
        if (!credits.isEmpty()) {
            if (sb.length() > 0) sb.append(" · ");
            sb.append("剩余额度 ").append(credits);
        }
        if (sb.length() > 0) {
            TextView rv = new TextView(this);
            rv.setText(sb.toString());
            rv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            rv.setTextColor(0xFF80868B);
            LinearLayout.LayoutParams rvlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rvlp.topMargin = dp(4);
            col.addView(rv, rvlp);
        }
    }

    private LinearLayout buildUsageContent() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        col.setPadding(pad, dp(6), pad, dp(6));

        JSONArray pools = getPools();
        if (pools == null) {
            TextView tv = new TextView(this);
            tv.setText("暂无数据，点“刷新”重试");
            tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            tv.setTextColor(0xFF5F6368);
            col.addView(tv);
            return col;
        }
        try {
            for (int i = 0; i < pools.length(); i++) {
                addPoolView(col, pools.getJSONObject(i));
            }
        } catch (Exception e) {
            TextView tv = new TextView(this);
            tv.setText("解析失败");
            col.addView(tv);
        }
        TextView foot = new TextView(this);
        String suffix = fetchingUsage ? " · 刷新中…" : (usageStale ? " · 离线缓存" : "");
        foot.setText("更新于 " + fmtClock(usageTs) + suffix);
        foot.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        foot.setTextColor(0xFF80868B);
        LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        flp.topMargin = dp(16);
        foot.setLayoutParams(flp);
        col.addView(foot);
        return col;
    }

    private void handleUsageResult(final String json) {
        runOnUiThread(() -> {
            handler.removeCallbacks(usageTimeout);
            fetchingUsage = false;
            bridgeMissingCount = 0;
            try {
                new JSONObject(json);
                usageJson = json;
                usageTs = System.currentTimeMillis();
                usageStale = false;
                prefs.edit()
                        .putString("usage_json", usageJson)
                        .putLong("usage_ts", usageTs)
                        .apply();
            } catch (Exception e) {
                usageStale = true;
            }
            updateOrb();
            updateUsageDialog();
        });
    }

    private void handleUsageError(String msg) {
        Log.w(TAG, "[usage] error: " + msg);
        runOnUiThread(() -> {
            handler.removeCallbacks(usageTimeout);
            fetchingUsage = false;
            usageStale = true;
            updateOrb();
            updateUsageDialog();
        });
    }

    private void fetchTimedOut() {
        handler.removeCallbacks(usageTimeout);
        if (fetchingUsage) {
            fetchingUsage = false;
            usageStale = true;
            updateOrb();
            updateUsageDialog();
        }
    }

    private void fetchUsage(boolean force) {
        if (fetchingUsage) return;
        if (!force && usageTs > 0 && System.currentTimeMillis() - usageTs < 60_000L) return;
        fetchingUsage = true;
        updateUsageDialog();
        handler.removeCallbacks(usageTimeout);
        handler.postDelayed(usageTimeout, 15000);
        webView.evaluateJavascript(
                "(window.__glUsageFetch ? window.__glUsageFetch() : null)",
                value -> {
                    if (value == null || value.equals("null") || value.equals("undefined")) {
                        handler.post(() -> {
                            if (bridgeMissingCount < 10) {
                                bridgeMissingCount++;
                                fetchingUsage = false;
                                handler.removeCallbacks(usageTimeout);
                                handler.postDelayed(() -> fetchUsage(true), 1500);
                            } else {
                                handleUsageError("bridge unavailable");
                            }
                        });
                    }
                });
    }

    private void reloadPage() {
        if (webView != null) {
            webView.reload();
            Toast.makeText(this, "已刷新页面", Toast.LENGTH_SHORT).show();
            Log.i(TAG, "[nav] reload");
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    protected void onResume() {
        super.onResume();
        updateOrb();
        fetchUsage(true);
        handler.removeCallbacks(periodicRefresh);
        handler.postDelayed(periodicRefresh, USAGE_REFRESH_MS);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(periodicRefresh);
        if (webView != null) {
            String u = webView.getUrl();
            if (isGeminiHost(u)) prefs.edit().putString("last_url", u).apply();
            CookieManager.getInstance().flush();
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(periodicRefresh);
        if (isFinishing()) stopService(new Intent(this, KeepAliveService.class));
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
