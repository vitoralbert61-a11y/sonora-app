package br.vitor.sonora;

import android.annotation.SuppressLint;
import android.content.ComponentName;
import android.content.Intent;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import androidx.webkit.WebViewAssetLoader;

import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

public class MainActivity extends ComponentActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/assets/web/index.html";

    private WebView web;
    private FrameLayout root;
    private MediaController ctl;
    private ListenableFuture<MediaController> ctlFuture;
    private final List<Consumer<MediaController>> waiting = new ArrayList<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private ActivityResultLauncher<String[]> picker;
    private boolean pageLoaded = false, readySent = false;
    private Server srv;
    private Downloads dl;
    private ConnectivityManager.NetworkCallback netCb;

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        srv = Server.get(this);
        dl = Downloads.get(this);

        picker = registerForActivityResult(new ActivityResultContracts.OpenMultipleDocuments(), this::upload);

        web = new WebView(this);
        web.setBackgroundColor(0xFF0F1115);
        // Android 15+ desenha o app atrás das barras do sistema: a tela fica dentro de um
        // fundo com margem do tamanho das barras (e do teclado, quando aberto).
        root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0F1115);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p != null && p.startsWith("/assets/web/api/cover/")) return cover(u.getLastPathSegment());
                return loader.shouldInterceptRequest(u);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (HOST.equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) { }
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap f) {
                pageLoaded = false;
                readySent = false;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageLoaded = true;
                sendReady();
            }
        });

        web.addJavascriptInterface(new Bridge(), "SonoraNative");

        dl.setListener(() -> js("window.__nativeDownloads&&window.__nativeDownloads(" + JSONObject.quote(dl.stateJson()) + ")"));

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web != null && web.canGoBack()) web.goBack();
                else moveTaskToBack(true); // a música continua tocando
            }
        });

        web.loadUrl(START);
        askPermissionsOnce();

        // quando a rede volta (Wi-Fi, 4G, Tailscale), testa os endereços de novo e avisa a tela
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            netCb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    srv.reset();
                    main.postDelayed(() -> js("window.__nativeOnline&&window.__nativeOnline()"), 1200);
                }
            };
            cm.registerDefaultNetworkCallback(netCb);
        } catch (Exception ignored) { }
    }

    @Override
    protected void onStart() {
        super.onStart();
        SessionToken token = new SessionToken(this, new ComponentName(this, PlaybackService.class));
        ctlFuture = new MediaController.Builder(this, token).buildAsync();
        ctlFuture.addListener(() -> {
            try {
                ctl = ctlFuture.get();
                ctl.addListener(listener);
                List<Consumer<MediaController>> todo = new ArrayList<>(waiting);
                waiting.clear();
                for (Consumer<MediaController> c : todo) c.accept(ctl);
                sendReady();
                pushState();
            } catch (Exception ignored) { }
        }, ContextCompat.getMainExecutor(this));
        main.post(ticker);
    }

    @Override
    protected void onStop() {
        main.removeCallbacks(ticker);
        if (ctl != null) ctl.removeListener(listener);
        MediaController.releaseFuture(ctlFuture);
        ctl = null;
        readySent = false;
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        dl.setListener(null);
        if (netCb != null) {
            try { getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        }
        WebView w = web;
        web = null;
        if (w != null) w.destroy();
        super.onDestroy();
    }

    // ---------------- segundo plano ----------------

    /** O player roda como serviço de mídia em primeiro plano, então toca com a tela desligada
     *  sem pedir para o app sair da economia de bateria (a Play Store não aceita esse pedido aqui). */
    private boolean batteryOk() { return true; }

    /** Abre a tela geral de bateria do Android, sem pedir a permissão especial. */
    private void askBattery() {
        try { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignored) { }
    }

    private void askPermissionsOnce() {
        android.content.SharedPreferences sp = getSharedPreferences("sonora", MODE_PRIVATE);
        if (Build.VERSION.SDK_INT >= 33 && !sp.getBoolean("askedNotif", false)
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            sp.edit().putBoolean("askedNotif", true).apply();
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7);
        }
    }

    // ---------------- ponte JS ----------------

    private void js(String code) {
        main.post(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    /** Executa no player assim que a conexão com o serviço estiver pronta. */
    private void withCtl(Consumer<MediaController> c) {
        main.post(() -> {
            if (ctl != null) c.accept(ctl);
            else waiting.add(c);
        });
    }

    private void sendReady() {
        if (!pageLoaded || ctl == null || readySent) return;
        readySent = true;
        js("window.__nativeReady&&window.__nativeReady(" + JSONObject.quote(queueJson()) + ")");
    }

    private String repeatName(int m) {
        return m == Player.REPEAT_MODE_ONE ? "one" : m == Player.REPEAT_MODE_ALL ? "all" : "off";
    }

    private String queueJson() {
        JSONObject o = new JSONObject();
        try {
            JSONArray ids = new JSONArray();
            if (ctl != null) {
                for (int i = 0; i < ctl.getMediaItemCount(); i++) ids.put(ctl.getMediaItemAt(i).mediaId);
                o.put("index", ctl.getCurrentMediaItemIndex());
                o.put("repeat", repeatName(ctl.getRepeatMode()));
                o.put("playing", ctl.isPlaying());
            }
            o.put("ids", ids);
        } catch (Exception ignored) { }
        return o.toString();
    }

    private void pushState() {
        if (ctl == null || !pageLoaded || web == null) return;
        MediaItem cur = ctl.getCurrentMediaItem();
        long dur = ctl.getDuration();
        String code = "window.__nativeState&&window.__nativeState({i:" + ctl.getCurrentMediaItemIndex()
                + ",id:" + JSONObject.quote(cur == null ? "" : cur.mediaId)
                + ",playing:" + ctl.isPlaying()
                + ",pos:" + Math.max(0, ctl.getCurrentPosition())
                + ",dur:" + (dur > 0 ? dur : 0)
                + ",count:" + ctl.getMediaItemCount() + "})";
        web.evaluateJavascript(code, null);
    }

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onEvents(@NonNull Player player, @NonNull Player.Events events) {
            pushState();
        }

        @Override
        public void onPlayerError(@NonNull androidx.media3.common.PlaybackException error) {
            js("window.__nativeError&&window.__nativeError(" + JSONObject.quote(PlaybackService.isNetworkError(error)
                    ? "Sem conexão com o servidor — tentando de novo…"
                    : "Não foi possível tocar esta música — pulando") + ")");
        }
    };

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (ctl != null && ctl.isPlaying()) pushState();
            main.postDelayed(this, 1000);
        }
    };

    private WebResourceResponse cover(String id) {
        File f = Downloads.cover(this, id);
        if (f == null) {
            return new WebResourceResponse("image/jpeg", null, 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
        try {
            return new WebResourceResponse("image/jpeg", null, new FileInputStream(f));
        } catch (Exception e) {
            return null;
        }
    }

    private File cacheFile(String name) { return new File(getFilesDir(), name); }

    private String readCache(String name) {
        try {
            return new String(Files.readAllBytes(cacheFile(name).toPath()), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private void writeCache(String name, String text) {
        try {
            File tmp = cacheFile(name + ".tmp");
            Files.write(tmp.toPath(), text.getBytes(StandardCharsets.UTF_8));
            tmp.renameTo(cacheFile(name));
        } catch (Exception ignored) { }
    }

    // ---------------- envio de músicas do celular ----------------

    private void upload(List<Uri> uris) {
        if (uris == null || uris.isEmpty()) return;
        io.execute(() -> {
            String boundary = "----sonora" + System.currentTimeMillis();
            int sent = 0;
            String err = "";
            String resp = "";
            try {
                HttpURLConnection c = srv.openPost("/api/upload", "multipart/form-data; boundary=" + boundary);
                try (OutputStream out = c.getOutputStream()) {
                    int k = 0;
                    for (Uri u : uris) {
                        k++;
                        String name = displayName(u);
                        final String msg = "Enviando " + k + " de " + uris.size() + "…";
                        js("window.__nativeUploadProgress&&window.__nativeUploadProgress(" + JSONObject.quote(msg) + ")");
                        String head = "--" + boundary + "\r\n"
                                + "Content-Disposition: form-data; name=\"files\"; filename=\"" + name.replace("\"", "'") + "\"\r\n"
                                + "Content-Type: application/octet-stream\r\n\r\n";
                        out.write(head.getBytes(StandardCharsets.UTF_8));
                        try (InputStream in = getContentResolver().openInputStream(u)) {
                            byte[] buf = new byte[64 * 1024];
                            int n;
                            while (in != null && (n = in.read(buf)) > 0) out.write(buf, 0, n);
                        }
                        out.write("\r\n".getBytes(StandardCharsets.UTF_8));
                    }
                    out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
                }
                int code = c.getResponseCode();
                if (code == 200) {
                    resp = new String(Server.readAll(c.getInputStream()), StandardCharsets.UTF_8);
                    sent = new JSONObject(resp).optInt("received", 0);
                } else if (code == 403) err = "só o administrador pode enviar músicas";
                else if (code == 401) err = "faça login de novo";
                else err = "erro " + code;
                c.disconnect();
            } catch (Exception e) {
                err = e.getMessage() == null ? "sem conexão" : e.getMessage();
            }
            js("window.__nativeUpload&&window.__nativeUpload(" + sent + "," + JSONObject.quote(err) + "," + JSONObject.quote(resp) + ")");
        });
    }

    private String displayName(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.isEmpty()) return n;
            }
        } catch (Exception ignored) { }
        String last = u.getLastPathSegment();
        return last == null ? "musica.mp3" : last;
    }

    /** Métodos chamados pela tela (window.SonoraNative). Rodam numa thread do WebView. */
    private final class Bridge {
        @JavascriptInterface
        public void request(String id, String method, String path, String body) {
            io.execute(() -> {
                int status = 0;
                String text;
                boolean offline = false;
                boolean cacheable = "GET".equals(method) && ("library".equals(path) || "playlists".equals(path));
                try {
                    // biblioteca e playlists: manda a etiqueta da cópia guardada; se nada mudou o
                    // servidor responde 304 (poucos bytes) e o app usa o que já tem
                    String kept = cacheable ? readCache(path + ".json") : null;
                    String tag = kept != null ? readCache(path + ".etag") : null;
                    Server.Resp r = srv.request(method, "/api/" + path,
                            body == null || body.isEmpty() ? null : body.getBytes(StandardCharsets.UTF_8), tag);
                    status = r.status;
                    if (status == 304 && kept != null) {
                        status = 200;
                        text = kept;
                    } else {
                        text = r.text();
                        if (cacheable && status == 200) {
                            writeCache(path + ".json", text);
                            if (r.etag != null) writeCache(path + ".etag", r.etag);
                            else cacheFile(path + ".etag").delete();
                        }
                    }
                } catch (Exception e) {
                    String cached = cacheable ? readCache(path + ".json") : null;
                    if (cacheable) {
                        if (cached == null) {
                            cached = "library".equals(path) ? "{\"tracks\":" + dl.tracks() + "}" : "[]";
                        }
                        status = 200;
                        text = cached;
                        offline = true;
                    } else {
                        text = "{\"error\":" + JSONObject.quote("Sem conexão com o servidor") + "}";
                    }
                }
                js("window.__nativeResp(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + "," + offline + ")");
            });
        }

        /** Biblioteca guardada da última vez que conectou (para abrir na hora). */
        @JavascriptInterface
        public String cachedLibrary() {
            String c = readCache("library.json");
            return c == null ? "" : c;
        }

        @JavascriptInterface
        public String cachedPlaylists() {
            String c = readCache("playlists.json");
            return c == null ? "" : c;
        }

        @JavascriptInterface
        public String getConfig() { return srv.configJson().toString(); }

        // ---- som: transição suave e equalizador (guardados no aparelho, aplicados no player) ----
        /** Cor das barras do Android (topo e navegação) conforme o tema claro/escuro da tela. */
        @JavascriptInterface
        public void setBars(String color, boolean light) {
            main.post(() -> {
                try {
                    int c = android.graphics.Color.parseColor(color);
                    getWindow().setStatusBarColor(c);
                    getWindow().setNavigationBarColor(c);
                    if (web != null) web.setBackgroundColor(c);
                    if (root != null) root.setBackgroundColor(c);
                    androidx.core.view.WindowInsetsControllerCompat ic =
                            androidx.core.view.WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                    ic.setAppearanceLightStatusBars(light);
                    ic.setAppearanceLightNavigationBars(light);
                } catch (Exception ignored) { }
            });
        }

        @JavascriptInterface
        public String eqInfo() { return PlaybackService.eqInfo(MainActivity.this); }

        @JavascriptInterface
        public void setEq(String json) {
            getSharedPreferences("sonora", MODE_PRIVATE).edit().putString("eq", json == null ? "{}" : json).apply();
            PlaybackService s = PlaybackService.instance;
            if (s != null) s.reloadSettings();
        }

        @JavascriptInterface
        public void setCrossfade(int seconds) {
            getSharedPreferences("sonora", MODE_PRIVATE).edit().putInt("crossfade", Math.max(0, Math.min(12, seconds))).apply();
            PlaybackService s = PlaybackService.instance;
            if (s != null) s.reloadSettings();
        }

        /** Sair: esquece a sessão, as playlists guardadas e para a música (o próximo usuário começa limpo). */
        @JavascriptInterface
        public void logout() {
            srv.clearCookie();
            cacheFile("playlists.json").delete();
            if (srv.demo()) {
                // saindo da demonstração: some com tudo que era das músicas de exemplo
                srv.setDemo(false);
                cacheFile("library.json").delete();
                DemoServer d = DemoServer.get(MainActivity.this);
                for (String id : d.trackIds()) if (dl.file(id) != null) dl.remove(id);
                d.reset();
            }
            withCtl(c -> { c.stop(); c.clearMediaItems(); });
        }

        /** Entra no modo demonstração (músicas de exemplo, sem servidor). */
        @JavascriptInterface
        public void startDemo() {
            srv.clearCookie();
            cacheFile("library.json").delete();
            cacheFile("playlists.json").delete();
            DemoServer.get(MainActivity.this).reset();
            srv.setDemo(true);
        }

        @JavascriptInterface
        public boolean batteryOk() { return MainActivity.this.batteryOk(); }

        @JavascriptInterface
        public void askBattery() { main.post(MainActivity.this::askBattery); }

        @JavascriptInterface
        public void setConfig(String json) {
            try {
                JSONObject o = new JSONObject(json);
                srv.setConfig(o.optString("home"), o.optString("remote"));
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void setQueue(String json, int index, double posMs, boolean play) {
            List<MediaItem> items = Tracks.fromJson(json);
            if (items.isEmpty()) return;
            withCtl(c -> {
                c.setMediaItems(items, Math.max(0, Math.min(index, items.size() - 1)), (long) posMs);
                c.prepare();
                if (play) c.play();
            });
        }

        @JavascriptInterface
        public void addItems(String json, int at) {
            List<MediaItem> items = Tracks.fromJson(json);
            withCtl(c -> c.addMediaItems(Math.max(0, Math.min(at, c.getMediaItemCount())), items));
        }

        @JavascriptInterface
        public void removeItem(int i) {
            withCtl(c -> { if (i >= 0 && i < c.getMediaItemCount()) c.removeMediaItem(i); });
        }

        @JavascriptInterface
        public void keepOnlyCurrent() {
            withCtl(c -> {
                int cur = c.getCurrentMediaItemIndex(), n = c.getMediaItemCount();
                if (cur + 1 < n) c.removeMediaItems(cur + 1, n);
                if (cur > 0) c.removeMediaItems(0, cur);
            });
        }

        /** Nova ordem (aleatório liga/desliga) sem interromper a música que está tocando. */
        @JavascriptInterface
        public void reorder(String json, int newIndex) {
            List<MediaItem> items = Tracks.fromJson(json);
            withCtl(c -> {
                int n = c.getMediaItemCount();
                if (n == 0 || newIndex < 0 || newIndex >= items.size()) {
                    c.setMediaItems(items, Math.max(0, newIndex), 0);
                    c.prepare();
                    return;
                }
                int cur = c.getCurrentMediaItemIndex();
                if (cur + 1 < n) c.removeMediaItems(cur + 1, n);
                if (cur > 0) c.removeMediaItems(0, cur);
                c.addMediaItems(1, new ArrayList<>(items.subList(newIndex + 1, items.size())));
                c.addMediaItems(0, new ArrayList<>(items.subList(0, newIndex)));
            });
        }

        @JavascriptInterface
        public void toggle() {
            withCtl(c -> {
                if (c.isPlaying()) { c.pause(); return; }
                if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare();
                if (c.getPlaybackState() == Player.STATE_ENDED) c.seekToDefaultPosition(0);
                c.play();
            });
        }

        @JavascriptInterface
        public void next() { withCtl(c -> { c.seekToNext(); c.play(); }); }

        @JavascriptInterface
        public void prev() { withCtl(Player::seekToPrevious); }

        @JavascriptInterface
        public void seek(double ms) { withCtl(c -> c.seekTo((long) ms)); }

        @JavascriptInterface
        public void skipTo(int i) {
            withCtl(c -> {
                if (i < 0 || i >= c.getMediaItemCount()) return;
                c.seekTo(i, 0);
                if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare();
                c.play();
            });
        }

        @JavascriptInterface
        public void setRepeat(String m) {
            int mode = "one".equals(m) ? Player.REPEAT_MODE_ONE : "all".equals(m) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF;
            withCtl(c -> c.setRepeatMode(mode));
        }

        @JavascriptInterface
        public void download(String json) {
            try { dl.enqueue(new JSONArray(json)); } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void removeDownload(String id) { dl.remove(id); }

        @JavascriptInterface
        public void clearDownloads() { dl.clear(); }

        @JavascriptInterface
        public String downloads() { return dl.stateJson(); }

        @JavascriptInterface
        public void pickUpload() {
            main.post(() -> picker.launch(new String[]{"audio/*"}));
        }
    }
}
