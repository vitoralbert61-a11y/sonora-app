package br.vitor.sonora;

import android.content.Context;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Modo demonstração: um "servidor Sonora" de mentira dentro do próprio app, só no 127.0.0.1.
 * Serve as 9 músicas de exemplo da pasta assets/demo (feitas para o Sonora, sem direitos de terceiros)
 * e guarda playlists e gostos no celular. Assim dá para experimentar o app sem ter um Umbrel
 * (e o revisor da Play Store consegue testar).
 */
public final class DemoServer {
    private static DemoServer inst;

    public static synchronized DemoServer get(Context c) {
        if (inst == null) inst = new DemoServer(c.getApplicationContext());
        return inst;
    }

    private final Context ctx;
    private final AssetManager assets;
    private final File dir;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket socket;
    private String libraryText;
    private final Map<String, String> coverOf = new HashMap<>();

    private DemoServer(Context c) {
        ctx = c;
        assets = c.getAssets();
        dir = new File(c.getFilesDir(), "demo");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
    }

    /** Endereço do servidor de demonstração (liga na primeira vez). */
    public synchronized String url() {
        if (socket == null || socket.isClosed()) {
            try {
                socket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
                final ServerSocket s = socket;
                Thread t = new Thread(() -> {
                    while (!s.isClosed()) {
                        try {
                            Socket c = s.accept();
                            pool.execute(() -> handle(c));
                        } catch (IOException e) {
                            if (s.isClosed()) return;
                        }
                    }
                }, "sonora-demo");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                return "";
            }
        }
        return "http://127.0.0.1:" + socket.getLocalPort();
    }

    /** Ids das músicas de exemplo (para apagar os downloads delas ao sair da demonstração). */
    public Set<String> trackIds() {
        Set<String> ids = new HashSet<>();
        try {
            JSONArray a = new JSONObject(library()).getJSONArray("tracks");
            for (int i = 0; i < a.length(); i++) ids.add(a.getJSONObject(i).getString("id"));
        } catch (Exception ignored) { }
        return ids;
    }

    /** Apaga as playlists e os gostos da demonstração. */
    public void reset() {
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) //noinspection ResultOfMethodCallIgnored
            f.delete();
    }

    // ---------------- dados ----------------

    private synchronized String library() {
        if (libraryText == null) {
            try (InputStream in = assets.open("demo/library.json")) {
                libraryText = new String(Server.readAll(in), StandardCharsets.UTF_8);
                JSONArray a = new JSONObject(libraryText).getJSONArray("tracks");
                for (int i = 0; i < a.length(); i++) {
                    JSONObject t = a.getJSONObject(i);
                    coverOf.put(t.getString("id"), t.optString("cover"));
                }
            } catch (Exception e) {
                libraryText = "{\"tracks\":[]}";
            }
        }
        return libraryText;
    }

    private String read(String name, String def) {
        try {
            return new String(Files.readAllBytes(new File(dir, name).toPath()), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return def;
        }
    }

    private void write(String name, String text) {
        try {
            File tmp = new File(dir, name + ".tmp");
            Files.write(tmp.toPath(), text.getBytes(StandardCharsets.UTF_8));
            //noinspection ResultOfMethodCallIgnored
            tmp.renameTo(new File(dir, name));
        } catch (Exception ignored) { }
    }

    private JSONObject user() throws Exception {
        JSONObject u = new JSONObject();
        u.put("id", "demo");
        u.put("username", "visitante");
        u.put("name", read("name.txt", "Visitante"));
        u.put("admin", false);
        u.put("demo", true);
        return u;
    }

    private static String newId() {
        return Long.toHexString(System.currentTimeMillis()) + Integer.toHexString((int) (Math.random() * 0xFFFF));
    }

    // ---------------- HTTP ----------------

    private static final class Req {
        String method, path;
        Map<String, String> headers = new HashMap<>();
        byte[] body = new byte[0];
    }

    private void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(30000);
            InputStream in = sock.getInputStream();
            OutputStream out = sock.getOutputStream();
            Req r = parse(in);
            if (r == null) return;
            route(r, out);
            out.flush();
        } catch (Exception ignored) { }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) throw new IOException("linha grande demais");
        }
        if (c == -1 && b.size() == 0) return null;
        return b.toString("UTF-8");
    }

    private static Req parse(InputStream in) throws IOException {
        String first = readLine(in);
        if (first == null || first.isEmpty()) return null;
        String[] p = first.split(" ");
        if (p.length < 2) return null;
        Req r = new Req();
        r.method = p[0].toUpperCase(Locale.ROOT);
        String path = p[1];
        int q = path.indexOf('?');
        r.path = q >= 0 ? path.substring(0, q) : path;
        String line;
        while ((line = readLine(in)) != null && !line.isEmpty()) {
            int i = line.indexOf(':');
            if (i > 0) r.headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
        }
        int len = 0;
        try { len = Integer.parseInt(r.headers.getOrDefault("content-length", "0")); } catch (NumberFormatException ignored) { }
        if (len > 0 && len < 4 * 1024 * 1024) {
            byte[] b = new byte[len];
            int off = 0, n;
            while (off < len && (n = in.read(b, off, len - off)) > 0) off += n;
            r.body = b;
        }
        return r;
    }

    private static void send(OutputStream out, int status, String type, byte[] body) throws IOException {
        String head = "HTTP/1.1 " + status + " " + (status == 200 ? "OK" : status == 206 ? "Partial Content" : "Error") + "\r\n"
                + "Content-Type: " + type + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(body);
    }

    private static void json(OutputStream out, int status, String text) throws IOException {
        send(out, status, "application/json; charset=utf-8", text.getBytes(StandardCharsets.UTF_8));
    }

    private static void error(OutputStream out, int status, String msg) throws IOException {
        json(out, status, "{\"error\":" + JSONObject.quote(msg) + "}");
    }

    private void route(Req r, OutputStream out) throws Exception {
        String p = r.path;
        if (!p.startsWith("/api/")) { error(out, 404, "Não encontrado"); return; }
        String rest = p.substring(5);
        String m = r.method;
        String bodyText = new String(r.body, StandardCharsets.UTF_8);

        switch (rest) {
            case "auth":
                json(out, 200, new JSONObject().put("setup", false).put("user", user()).toString()); return;
            case "login":
                json(out, 200, new JSONObject().put("user", user()).toString()); return;
            case "logout":
                json(out, 200, "{\"ok\":true}"); return;
            case "me":
                if ("PUT".equals(m)) {
                    String name = new JSONObject(bodyText.isEmpty() ? "{}" : bodyText).optString("name", "").trim();
                    if (!name.isEmpty()) write("name.txt", name.length() > 60 ? name.substring(0, 60) : name);
                }
                json(out, 200, user().toString()); return;
            case "me/data":
                if ("PUT".equals(m)) { write("data.json", bodyText.isEmpty() ? "{}" : bodyText); json(out, 200, "{\"ok\":true}"); }
                else json(out, 200, read("data.json", "{}"));
                return;
            case "library":
                json(out, 200, library()); return;
            case "scan":
                if ("GET".equals(m)) { json(out, 200, "{\"running\":false,\"done\":9,\"total\":9,\"startedAt\":null,\"lastError\":null}"); return; }
                break;
            case "playlists":
                if ("GET".equals(m)) { json(out, 200, read("playlists.json", "[]")); return; }
                if ("POST".equals(m)) {
                    String name = new JSONObject(bodyText.isEmpty() ? "{}" : bodyText).optString("name", "").trim();
                    if (name.isEmpty()) { error(out, 400, "Dê um nome à playlist"); return; }
                    JSONArray list = new JSONArray(read("playlists.json", "[]"));
                    JSONObject pl = new JSONObject().put("id", newId()).put("name", name.length() > 100 ? name.substring(0, 100) : name)
                            .put("trackIds", new JSONArray()).put("createdAt", new java.util.Date().toString());
                    list.put(pl);
                    write("playlists.json", list.toString());
                    json(out, 200, pl.toString());
                    return;
                }
                break;
            default:
                break;
        }

        if (rest.startsWith("playlists/")) { playlist(rest.substring(10), m, bodyText, out); return; }
        if (rest.startsWith("stream/") && "GET".equals(m)) { stream(rest.substring(7), r, out); return; }
        if (rest.startsWith("cover/") && "GET".equals(m)) { cover(rest.substring(6), out); return; }
        error(out, 403, "Isso não está disponível na demonstração. Conecte o seu servidor Sonora para usar.");
    }

    private void playlist(String id, String m, String bodyText, OutputStream out) throws Exception {
        JSONArray list = new JSONArray(read("playlists.json", "[]"));
        int idx = -1;
        for (int i = 0; i < list.length(); i++) if (id.equals(list.getJSONObject(i).optString("id"))) idx = i;
        if ("DELETE".equals(m)) {
            if (idx >= 0) list.remove(idx);
            write("playlists.json", list.toString());
            json(out, 200, "{\"ok\":true}");
            return;
        }
        if (idx < 0) { error(out, 404, "Playlist não encontrada"); return; }
        JSONObject pl = list.getJSONObject(idx);
        if ("PUT".equals(m)) {
            JSONObject b = new JSONObject(bodyText.isEmpty() ? "{}" : bodyText);
            String name = b.optString("name", "").trim();
            if (!name.isEmpty()) pl.put("name", name.length() > 100 ? name.substring(0, 100) : name);
            JSONArray ids = b.optJSONArray("trackIds");
            if (ids != null) pl.put("trackIds", ids);
            JSONArray add = b.optJSONArray("add");
            if (add != null) {
                JSONArray cur = pl.optJSONArray("trackIds");
                if (cur == null) { cur = new JSONArray(); pl.put("trackIds", cur); }
                for (int i = 0; i < add.length(); i++) cur.put(add.optString(i));
            }
            write("playlists.json", list.toString());
        }
        json(out, 200, pl.toString());
    }

    private void cover(String id, OutputStream out) throws IOException {
        library();
        String c = coverOf.get(id);
        if (c == null || c.isEmpty()) { send(out, 404, "text/plain", new byte[0]); return; }
        try (InputStream in = assets.open("demo/" + c + ".jpg")) {
            send(out, 200, "image/jpeg", Server.readAll(in));
        } catch (IOException e) {
            send(out, 404, "text/plain", new byte[0]);
        }
    }

    /** Música com suporte a "Range" (o player usa para avançar/voltar). */
    private void stream(String id, Req r, OutputStream out) throws IOException {
        library();
        if (!coverOf.containsKey(id)) { send(out, 404, "text/plain", new byte[0]); return; }
        String name = "demo/" + id + ".mp3";
        long size;
        try (android.content.res.AssetFileDescriptor fd = assets.openFd(name)) {
            size = fd.getLength();
        } catch (IOException e) {
            // arquivo comprimido no APK: mede lendo
            try (InputStream in = assets.open(name)) { size = Server.readAll(in).length; }
        }
        long start = 0, end = size - 1;
        String range = r.headers.get("range");
        boolean partial = false;
        if (range != null && range.startsWith("bytes=")) {
            String[] se = range.substring(6).split(",")[0].split("-", 2);
            try {
                if (!se[0].isEmpty()) start = Long.parseLong(se[0].trim());
                if (se.length > 1 && !se[1].trim().isEmpty()) end = Math.min(size - 1, Long.parseLong(se[1].trim()));
                else if (se[0].isEmpty() && se.length > 1) { start = Math.max(0, size - Long.parseLong(se[1].trim())); end = size - 1; }
                partial = true;
            } catch (NumberFormatException ignored) { }
        }
        if (start >= size || start > end) {
            out.write(("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + size + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            return;
        }
        long len = end - start + 1;
        StringBuilder h = new StringBuilder();
        h.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
        h.append("Content-Type: audio/mpeg\r\nAccept-Ranges: bytes\r\nContent-Length: ").append(len).append("\r\n");
        if (partial) h.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(size).append("\r\n");
        h.append("Connection: close\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.UTF_8));
        if ("HEAD".equals(r.method)) return;
        try (InputStream in = assets.open(name, AssetManager.ACCESS_STREAMING)) {
            long skipped = 0;
            while (skipped < start) {
                long k = in.skip(start - skipped);
                if (k <= 0) { if (in.read() < 0) return; k = 1; }
                skipped += k;
            }
            byte[] buf = new byte[32 * 1024];
            long left = len;
            int n;
            while (left > 0 && (n = in.read(buf, 0, (int) Math.min(buf.length, left))) > 0) {
                out.write(buf, 0, n);
                left -= n;
            }
        }
    }
}
