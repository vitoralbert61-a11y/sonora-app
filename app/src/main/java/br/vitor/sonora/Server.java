package br.vitor.sonora;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Endereços do servidor Sonora (casa e Tailscale), escolha automática do que responde,
 * cookie de login e as chamadas HTTP.
 */
public final class Server {
    /** Sem endereço padrão: na primeira vez o app pede o endereço do servidor. */
    public static final String DEFAULT_HOME = "";
    /** Endereço que vinha fixo nas versões até a 1.9 (só para quem já usava o app). */
    private static final String LEGACY_HOME = "http://192.168.0.249:4600";

    private static Server inst;

    public static synchronized Server get(Context c) {
        if (inst == null) inst = new Server(c.getApplicationContext());
        return inst;
    }

    private final SharedPreferences sp;
    private final Context app;
    private volatile String active;

    private Server(Context c) {
        app = c;
        sp = c.getSharedPreferences("sonora", Context.MODE_PRIVATE);
        // quem já usava o app (tem login salvo) e nunca mudou o endereço continua no de antes
        if (!sp.contains("home") && sp.contains("cookie")) sp.edit().putString("home", LEGACY_HOME).apply();
    }

    public String home() { return sp.getString("home", DEFAULT_HOME); }
    public String remote() { return sp.getString("remote", ""); }
    public String cookie() { return sp.getString("cookie", ""); }
    public void clearCookie() { sp.edit().remove("cookie").apply(); }
    public String activeOrEmpty() { String a = active; return a == null ? "" : a; }

    /** Modo demonstração: o app usa o servidor de exemplo que roda dentro dele (DemoServer). */
    public boolean demo() { return sp.getBoolean("demo", false); }

    public void setDemo(boolean on) {
        sp.edit().putBoolean("demo", on).apply();
        synchronized (this) { active = null; }
    }

    public void setConfig(String home, String remote) {
        sp.edit().putString("home", clean(home)).putString("remote", clean(remote)).putBoolean("demo", false).apply();
        synchronized (this) { active = null; }
    }

    /** Aceita "192.168.0.249", "192.168.0.249:4600" ou "http://..." */
    static String clean(String u) {
        u = u == null ? "" : u.trim();
        if (u.isEmpty()) return u;
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "http://" + u;
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        try {
            Uri p = Uri.parse(u);
            if (p.getPort() == -1 && "http".equals(p.getScheme()) && (p.getPath() == null || p.getPath().isEmpty())) u = u + ":4600";
        } catch (Exception ignored) { }
        return u;
    }

    private List<String> candidates() {
        List<String> l = new ArrayList<>();
        String h = home(), r = remote();
        if (!h.isEmpty()) l.add(h);
        if (!r.isEmpty() && !r.equals(h)) l.add(r);
        return l;
    }

    /** Endereço em uso; na primeira vez (ou depois de uma falha) testa casa → Tailscale. */
    public synchronized String base() {
        if (demo()) return DemoServer.get(app).url();
        if (active != null) return active;
        List<String> c = candidates();
        for (String b : c) {
            if (ping(b)) { active = b; return b; }
        }
        return c.isEmpty() ? "" : c.get(0); // nenhum respondeu: não fixa, tenta de novo depois
    }

    /** Esquece o endereço escolhido (a rede mudou): na próxima chamada testa casa → Tailscale de novo. */
    public synchronized void reset() { active = null; }

    private synchronized void forget(String b) {
        if (b != null && b.equals(active)) active = null;
    }

    private boolean ping(String b) {
        try {
            HttpURLConnection c = open(b + "/api/auth", "GET", 2500, 4000);
            int code = c.getResponseCode();
            c.disconnect();
            return code > 0;
        } catch (IOException e) {
            return false;
        }
    }

    private HttpURLConnection open(String url, String method, int connectMs, int readMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(connectMs);
        c.setReadTimeout(readMs);
        c.setInstanceFollowRedirects(true);
        String ck = cookie();
        if (!ck.isEmpty()) c.setRequestProperty("Cookie", ck);
        return c;
    }

    private void saveCookie(HttpURLConnection c) {
        Map<String, List<String>> h = c.getHeaderFields();
        if (h == null) return;
        for (Map.Entry<String, List<String>> e : h.entrySet()) {
            if (e.getKey() == null || !e.getKey().equalsIgnoreCase("Set-Cookie")) continue;
            for (String v : e.getValue()) {
                if (v != null && v.startsWith("sonora=")) {
                    int semi = v.indexOf(';');
                    sp.edit().putString("cookie", semi > 0 ? v.substring(0, semi) : v).apply();
                }
            }
        }
    }

    public static final class Resp {
        public int status;
        public byte[] body;
        public String etag;
        public String text() { return new String(body, StandardCharsets.UTF_8); }
    }

    /** Requisição com corpo pequeno (JSON). Se o endereço atual falhar, tenta o outro uma vez. */
    public Resp request(String method, String path, byte[] body) throws IOException {
        return request(method, path, body, null);
    }

    /**
     * Com ifNoneMatch (a "etiqueta" da última resposta), o servidor responde 304 quando nada mudou
     * e não manda a biblioteca inteira de novo.
     */
    public Resp request(String method, String path, byte[] body, String ifNoneMatch) throws IOException {
        IOException last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            if (attempt > 0) { try { Thread.sleep(800L * attempt); } catch (InterruptedException ignored) { } }
            String b = base();
            if (b.isEmpty()) throw new IOException("Servidor não configurado");
            try {
                HttpURLConnection c = open(b + path, method, 4000, 20000);
                if (ifNoneMatch != null && !ifNoneMatch.isEmpty()) c.setRequestProperty("If-None-Match", ifNoneMatch);
                if (body != null) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    c.setFixedLengthStreamingMode(body.length);
                    try (OutputStream o = c.getOutputStream()) { o.write(body); }
                }
                Resp r = new Resp();
                r.status = c.getResponseCode();
                saveCookie(c);
                r.etag = c.getHeaderField("ETag");
                if (r.status == 304) {
                    r.body = new byte[0];
                } else {
                    InputStream in = r.status >= 400 ? c.getErrorStream() : c.getInputStream();
                    r.body = in == null ? new byte[0] : readAll(in);
                }
                c.disconnect();
                synchronized (this) { active = b; }
                return r;
            } catch (IOException e) {
                last = e;
                forget(b);
            }
        }
        throw last;
    }

    /** Abre uma conexão GET para baixar algo grande (música, capa). */
    public HttpURLConnection openGet(String path, int readMs) throws IOException {
        IOException last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            String b = base();
            if (b.isEmpty()) throw new IOException("Servidor não configurado");
            try {
                HttpURLConnection c = open(b + path, "GET", 4000, readMs);
                c.connect();
                synchronized (this) { active = b; }
                return c;
            } catch (IOException e) {
                last = e;
                forget(b);
            }
        }
        throw last;
    }

    /** Abre uma conexão POST em modo streaming (upload). */
    public HttpURLConnection openPost(String path, String contentType) throws IOException {
        String b = base();
        if (b.isEmpty()) throw new IOException("Servidor não configurado");
        HttpURLConnection c = open(b + path, "POST", 4000, 120000);
        c.setDoOutput(true);
        c.setChunkedStreamingMode(64 * 1024);
        c.setRequestProperty("Content-Type", contentType);
        return c;
    }

    public JSONObject configJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("home", home());
            o.put("remote", remote());
            o.put("active", demo() ? "demonstração" : activeOrEmpty());
            o.put("demo", demo());
        } catch (Exception ignored) { }
        return o;
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        return bo.toByteArray();
    }
}
