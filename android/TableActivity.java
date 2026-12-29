package io.github.snorlax143.fishriichi;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;
import java.io.ByteArrayInputStream;

// No native JavaScript bridge or permissions beyond Internet access.
public final class TableActivity extends Activity {
    private static final String HOME = "https://" + Site.HOST + "/riichi/";
    private FrameLayout root;
    private ProgressBar progress;
    private Button retry;
    private WebView table;
    private String target;

    private static boolean allowed(Uri uri) {
        return uri != null && "https".equals(uri.getScheme())
            && Site.HOST.equals(uri.getEncodedAuthority())
            && uri.getEncodedPath() != null && uri.getEncodedPath().startsWith("/riichi/")
            && !uri.getEncodedPath().contains("..") && !uri.getEncodedPath().contains("%")
            && !uri.getEncodedPath().contains("\\");
    }

    private static String invitation(Intent intent) {
        Uri uri = intent.getData();
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || !allowed(uri)
                || !"/riichi/".equals(uri.getEncodedPath())) return HOME;
        String code = uri.getQueryParameter("room");
        return code != null && code.matches("[1-9][0-9]{5}") ? HOME + "?room=" + code : HOME;
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xff092b30);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 35) {
                android.graphics.Insets pad = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(pad.left, pad.top, pad.right, pad.bottom);
            }
            return insets;
        });
        setContentView(root);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        root.addView(progress, new FrameLayout.LayoutParams(-1, dp(4), Gravity.TOP));
        retry = new Button(this);
        retry.setText("暂时无法连接雀室，点击重试");
        retry.setVisibility(Button.GONE);
        retry.setOnClickListener(v -> open());
        root.addView(retry, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        target = invitation(getIntent());
        open();
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    private void open() {
        retry.setVisibility(Button.GONE);
        progress.setVisibility(ProgressBar.VISIBLE);
        if (table == null) {
            table = new WebView(this);
            root.addView(table, 0, new FrameLayout.LayoutParams(-1, -1));
            table.setBackgroundColor(0xff092b30);
            WebSettings settings = table.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowContentAccess(false);
            settings.setAllowFileAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            CookieManager.getInstance().setAcceptCookie(false);
            table.setWebChromeClient(new WebChromeClient() {
                @Override public void onProgressChanged(WebView v, int percent) {
                    progress.setProgress(percent);
                    if (percent == 100) progress.setVisibility(ProgressBar.GONE);
                }
            });
            table.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                    return !allowed(request.getUrl());
                }

                @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                    if (allowed(request.getUrl())) return null;
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }

                @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError error) {
                    if (r.isForMainFrame()) failed();
                }

                @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse response) {
                    if (r.isForMainFrame()) failed();
                }

                @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                    root.removeView(v);
                    v.destroy();
                    table = null;
                    failed();
                    return true;
                }
            });
        }
        table.setVisibility(WebView.VISIBLE);
        table.loadUrl(target);
    }

    private void failed() {
        if (table != null) table.setVisibility(WebView.INVISIBLE);
        progress.setVisibility(ProgressBar.GONE);
        retry.setVisibility(Button.VISIBLE);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String link = invitation(intent);
        if (HOME.equals(link) || table == null || link.equals(table.getUrl())) return;
        table.evaluateJavascript("document.body && document.body.dataset.phase", phase -> {
            if (!"\"home\"".equals(phase) && !"\"finished\"".equals(phase)) {
                Toast.makeText(this, "本桌席位已保留，请先结束当前牌桌", Toast.LENGTH_LONG).show();
                return;
            }
            target = link;
            open();
        });
    }

    @Override public void onBackPressed() {
        if (table == null || table.getVisibility()!=WebView.VISIBLE) {
            moveTaskToBack(true);
            return;
        }
        table.evaluateJavascript("(()=>{const d=document.querySelector('dialog[open]');"
            + "if(d){d.close();return true}const j=document.querySelector('#entry [name=room]');"
            + "if(j){document.querySelector('[data-op=createTab]').click();return true}return false})()",
            handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }

    @Override protected void onResume() {
        super.onResume();
        if (table != null) table.onResume();
    }

    @Override protected void onPause() {
        if (table != null) table.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (table != null) {
            root.removeView(table);
            table.destroy();
            table = null;
        }
        super.onDestroy();
    }
}
