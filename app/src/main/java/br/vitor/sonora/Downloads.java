package br.vitor.sonora;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Músicas baixadas para ouvir offline + cache das capas. */
public final class Downloads {
    private static Downloads inst;

    public static synchronized Downloads get(Context c) {
        if (inst == null) inst = new Downloads(c.getApplicationContext());
        return inst;
    }

    private final Context ctx;
    private final File dir, coverDir, index;
    private JSONObject meta; // id -> dados da música
    private final Set<String> pending = new LinkedHashSet<>();
    private int failed = 0;
    private final ExecutorService ex = Executors.newSingleThreadExecutor();
    private volatile Runnable listener;
    private static final Set<String> coverMiss = ConcurrentHashMap.newKeySet();

    private Downloads(Context c) {
        ctx = c;
        dir = new File(c.getFilesDir(), "music");
        coverDir = new File(c.getFilesDir(), "covers");
        index = new File(c.getFilesDir(), "downloads.json");
        dir.mkdirs();
        coverDir.mkdirs();
        try {
            meta = new JSONObject(new String(Files.readAllBytes(index.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            meta = new JSONObject();
        }
    }

    public void setListener(Runnable r) { listener = r; }

    private void changed() {
        Runnable r = listener;
        if (r != null) r.run();
    }

    /** Arquivo local da música, ou null se não estiver baixada. */
    public synchronized File file(String id) {
        if (id == null || !meta.has(id)) return null;
        File f = new File(dir, id);
        return f.exists() ? f : null;
    }

    public void enqueue(JSONArray tracks) {
        synchronized (this) {
            if (pending.isEmpty()) failed = 0;
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject t = tracks.optJSONObject(i);
                if (t == null) continue;
                String id = t.optString("id");
                if (id.isEmpty() || pending.contains(id) || file(id) != null) continue;
                pending.add(id);
                ex.submit(() -> fetch(t));
            }
        }
        changed();
    }

    private void fetch(JSONObject t) {
        String id = t.optString("id");
        File part = new File(dir, id + ".part");
        boolean ok = false;
        try {
            HttpURLConnection c = Server.get(ctx).openGet("/api/stream/" + id, 60000);
            if (c.getResponseCode() == 200) {
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                ok = part.renameTo(new File(dir, id));
            }
            c.disconnect();
            cover(ctx, id); // guarda a capa junto
        } catch (Exception e) {
            ok = false;
        } finally {
            if (!ok) part.delete();
            synchronized (this) {
                pending.remove(id);
                if (ok) {
                    try { meta.put(id, t); } catch (Exception ignored) { }
                    save();
                } else failed++;
            }
            changed();
        }
    }

    public void remove(String id) {
        synchronized (this) {
            meta.remove(id);
            new File(dir, id).delete();
            save();
        }
        changed();
    }

    public void clear() {
        synchronized (this) {
            Iterator<String> it = meta.keys();
            while (it.hasNext()) new File(dir, it.next()).delete();
            meta = new JSONObject();
            save();
        }
        changed();
    }

    private void save() {
        try {
            File tmp = new File(index.getPath() + ".tmp");
            Files.write(tmp.toPath(), meta.toString().getBytes(StandardCharsets.UTF_8));
            tmp.renameTo(index);
        } catch (Exception ignored) { }
    }

    public synchronized String stateJson() {
        JSONObject o = new JSONObject();
        try {
            JSONArray done = new JSONArray();
            Iterator<String> it = meta.keys();
            while (it.hasNext()) {
                String id = it.next();
                if (new File(dir, id).exists()) done.put(id);
            }
            o.put("done", done);
            o.put("pending", new JSONArray(pending));
            o.put("failed", failed);
        } catch (Exception ignored) { }
        return o.toString();
    }

    /** Dados das músicas baixadas (usado quando não há biblioteca em cache e o servidor está fora). */
    public synchronized JSONArray tracks() {
        JSONArray a = new JSONArray();
        Iterator<String> it = meta.keys();
        while (it.hasNext()) {
            JSONObject t = meta.optJSONObject(it.next());
            if (t == null) continue;
            try {
                JSONObject c = new JSONObject(t.toString());
                if (!c.has("albumArtist")) c.put("albumArtist", "");
                if (!c.has("path")) c.put("path", c.optString("album") + "/" + c.optString("id"));
                for (String k : new String[]{"track", "disc", "year", "duration"}) if (!c.has(k)) c.put(k, 0);
                a.put(c);
            } catch (Exception ignored) { }
        }
        return a;
    }

    /** Capa em cache; se não tiver, busca no servidor e guarda. Retorna null se a música não tem capa. */
    public static File cover(Context ctx, String id) {
        if (id == null || id.isEmpty() || id.contains("/") || id.contains("..")) return null;
        File f = new File(new File(ctx.getFilesDir(), "covers"), id);
        if (f.exists()) return f;
        if (coverMiss.contains(id)) return null;
        try {
            HttpURLConnection c = Server.get(ctx).openGet("/api/cover/" + id, 15000);
            int code = c.getResponseCode();
            if (code == 200) {
                File part = new File(f.getPath() + ".part");
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[32 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                shrinkCover(part);
                part.renameTo(f);
            } else if (code == 404) {
                coverMiss.add(id);
            }
            c.disconnect();
        } catch (Exception ignored) { }
        return f.exists() ? f : null;
    }

    /** Maior lado guardado das capas: nítido na tela do player e leve para as listas e a notificação. */
    private static final int COVER_MAX = 800;

    /**
     * Capas embutidas nas músicas às vezes vêm enormes (3000 px, vários MB). Guarda uma versão de até
     * 800 px: a tela rola mais leve, gasta menos memória e o cache ocupa bem menos espaço.
     */
    private static void shrinkCover(File f) {
        try {
            android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeFile(f.getPath(), o);
            int w = o.outWidth, h = o.outHeight;
            if (w <= 0 || h <= 0) return;
            if (Math.max(w, h) <= COVER_MAX && f.length() <= 250 * 1024) return; // já é leve
            int sample = 1;
            while (Math.max(w, h) / (sample * 2) >= COVER_MAX) sample *= 2;
            o = new android.graphics.BitmapFactory.Options();
            o.inSampleSize = sample;
            android.graphics.Bitmap b = android.graphics.BitmapFactory.decodeFile(f.getPath(), o);
            if (b == null) return;
            float k = Math.min(1f, (float) COVER_MAX / Math.max(b.getWidth(), b.getHeight()));
            if (k < 1f) {
                android.graphics.Bitmap s = android.graphics.Bitmap.createScaledBitmap(b,
                        Math.max(1, Math.round(b.getWidth() * k)), Math.max(1, Math.round(b.getHeight() * k)), true);
                if (s != b) b.recycle();
                b = s;
            }
            File tmp = new File(f.getPath() + ".jpg");
            try (OutputStream out = new FileOutputStream(tmp)) {
                b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 86, out);
            }
            b.recycle();
            if (tmp.length() > 0 && tmp.length() < f.length()) {
                //noinspection ResultOfMethodCallIgnored
                tmp.renameTo(f);
            } else {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Throwable ignored) { } // capa estranha ou sem memória: fica a original
    }

    public static File cachedCover(Context ctx, String id) {
        File f = new File(new File(ctx.getFilesDir(), "covers"), id);
        return f.exists() ? f : null;
    }
}
