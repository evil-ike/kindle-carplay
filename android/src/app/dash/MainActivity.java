package app.dash;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Full-screen dashboard. The screens are web pages served by DashService's local server. */
public class MainActivity extends Activity {
    private WebView web;
    private final Handler h = new Handler();

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        startService();
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(13, 17, 20));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100); // ignore the Fire's font-size setting so text fits its boxes
        s.setUserAgentString(s.getUserAgentString() + " DashCarApp/1.0");
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void openWifi() {
                try { startActivity(new Intent(android.provider.Settings.ACTION_WIFI_SETTINGS)); }
                catch (Exception e) { startActivity(new Intent(android.provider.Settings.ACTION_SETTINGS)); }
            }
            @JavascriptInterface public void openBluetooth() {
                try { startActivity(new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS)); }
                catch (Exception e) { startActivity(new Intent(android.provider.Settings.ACTION_SETTINGS)); }
            }
        }, "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedError(WebView v, int code, String desc, String url) {
                h.postDelayed(new Runnable() { public void run() { load(); } }, 800); // server still starting
            }
        });
        setContentView(web);
        h.postDelayed(new Runnable() { public void run() { load(); } }, 400);
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
    }

    private void load() { web.loadUrl("http://127.0.0.1:" + DashService.WEB_PORT + "/"); }

    private void startService() {
        Intent i = new Intent(this, DashService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) getClass().getMethod("startForegroundService", Intent.class).invoke(this, i);
            else startService(i);
        } catch (Exception e) { startService(i); }
    }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
        stopService(new Intent(this, DashService.class)); // restart so location starts with the new permission
        h.postDelayed(new Runnable() { public void run() { startService(); load(); } }, 500);
    }

    @Override protected void onResume() { super.onResume(); immersive(); }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @Override public void onBackPressed() { web.evaluateJavascript("window.goHome&&goHome()", null); }
}
