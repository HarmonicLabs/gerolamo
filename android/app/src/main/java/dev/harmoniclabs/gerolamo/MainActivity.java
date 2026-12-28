package dev.harmoniclabs.gerolamo;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Full-screen WebView over the Electrobun UI served by the local shell (port 3080). */
public class MainActivity extends Activity {
    private static final int SHELL_PORT = 3080;
    private static final String SHELL_URL = "http://127.0.0.1:" + SHELL_PORT + "/";
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        web.setWebViewClient(new WebViewClient());
        setContentView(web);
        startForegroundService(new Intent(this, GerolamoService.class));
        waitForShell();
    }

    private void waitForShell() {
        Thread t = new Thread(() -> {
            boolean up = false;
            for (int i = 0; i < 240 && !up; i++) {
                try (java.net.Socket sock = new java.net.Socket()) {
                    sock.connect(new java.net.InetSocketAddress("127.0.0.1", SHELL_PORT), 300);
                    up = true;
                } catch (Exception e) {
                    try {
                        Thread.sleep(500);
                    } catch (InterruptedException ie) {
                        return;
                    }
                }
            }
            final boolean ok = up;
            main.post(() -> {
                if (ok) {
                    web.loadUrl(SHELL_URL);
                } else {
                    web.loadData("<h1>Gerolamo did not start</h1><p>Check the node log in app files.</p>",
                            "text/html", "utf-8");
                }
            });
        });
        t.start();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
