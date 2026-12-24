package br.vitor.sonora;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.audiofx.Equalizer;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSourceBitmapLoader;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CacheBitmapLoader;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * Serviço que toca a música: continua com a tela desligada, notificação, tela de bloqueio e bluetooth.
 * Transição suave (crossfade): perto do fim, um segundo player começa a próxima música em volume zero,
 * os dois volumes se cruzam e o novo player passa a ser o da sessão.
 * Equalizador: um android.media.audiofx.Equalizer em cada player.
 */
@OptIn(markerClass = UnstableApi.class)
public class PlaybackService extends MediaSessionService {
    static PlaybackService instance;

    private MediaSession session;
    private ExoPlayer player;               // o player da sessão (o que o usuário controla)
    private final Handler main = new Handler(Looper.getMainLooper());
    private ConnectivityManager.NetworkCallback netCb;
    private int netRetries = 0;
    private boolean waitingNetwork = false;
    private final Runnable retry = this::retryNow;

    private Server srv;
    private DataSource.Factory mediaFactory;
    private AudioAttributes attrs;
    private SharedPreferences prefs;
    private final Map<ExoPlayer, Equalizer> eqs = new HashMap<>();

    // crossfade
    private int crossfadeMs = 0;
    private ExoPlayer fadeOut;               // player antigo sumindo
    private ExoPlayer preload;               // próximo player já preparado (ainda parado)
    private int preloadIndex = C.INDEX_UNSET;
    private String preloadId = null;
    private long fadeStart = 0;
    private final Runnable tick = this::tick;

    /** Erros de rede/servidor fora do ar: vale tentar de novo a mesma música em vez de pular. */
    static boolean isNetworkError(PlaybackException e) {
        int c = e.errorCode;
        return c == PlaybackException.ERROR_CODE_IO_UNSPECIFIED
                || c == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
                || c == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT
                || c == PlaybackException.ERROR_CODE_TIMEOUT;
    }

    private void retryNow() {
        main.removeCallbacks(retry);
        if (player == null) return;
        if (player.getPlayerError() == null && player.getPlaybackState() != Player.STATE_IDLE) { waitingNetwork = false; return; }
        srv.reset();          // testa casa → Tailscale de novo
        player.prepare();     // retoma a mesma música, do mesmo ponto
        player.play();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        srv = Server.get(this);
        final Downloads dl = Downloads.get(this);
        prefs = getSharedPreferences("sonora", MODE_PRIVATE);
        crossfadeMs = prefs.getInt("crossfade", 0) * 1000;

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setConnectTimeoutMs(5000)
                .setReadTimeoutMs(20000)
                .setAllowCrossProtocolRedirects(true)
                .setUserAgent("Sonora-Android");
        DataSource.Factory upstream = new DefaultDataSource.Factory(this, http);

        // sonora://stream/ID  -> arquivo baixado ou http://servidor/api/stream/ID
        // sonora://cover/ID   -> capa em cache ou http://servidor/api/cover/ID
        mediaFactory = new ResolvingDataSource.Factory(upstream, spec -> resolve(spec, srv, dl));
        attrs = new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build();

        player = buildPlayer(true);

        // quando a rede volta (ou muda de Wi-Fi para 4G/Tailscale), reescolhe o endereço e retoma
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            netCb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    srv.reset();
                    if (waitingNetwork) main.postDelayed(retry, 1500);
                }

                @Override
                public void onLost(@NonNull Network network) {
                    srv.reset();
                }
            };
            cm.registerDefaultNetworkCallback(netCb);
        } catch (Exception ignored) { }

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        session = new MediaSession.Builder(this, player)
                .setSessionActivity(pi)
                .setBitmapLoader(new CacheBitmapLoader(new DataSourceBitmapLoader(
                        MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor()), mediaFactory)))
                .setCallback(new MediaSession.Callback() {
                    @NonNull
                    @Override
                    public ListenableFuture<List<MediaItem>> onAddMediaItems(@NonNull MediaSession s,
                            @NonNull MediaSession.ControllerInfo c, @NonNull List<MediaItem> items) {
                        // o endereço pode se perder ao passar pelo controlador: refaz a partir do ID
                        List<MediaItem> out = new ArrayList<>();
                        for (MediaItem m : items) out.add(Tracks.rebuild(m));
                        return Futures.immediateFuture(out);
                    }
                })
                .build();

        main.post(tick);
    }

    // ---------------- players ----------------

    private ExoPlayer buildPlayer(boolean focus) {
        // guarda bastante música à frente: aguenta quedas rápidas de Wi-Fi/4G sem parar
        DefaultLoadControl load = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(120_000, 300_000, 2_500, 5_000)
                .setTargetBufferBytes(48 * 1024 * 1024)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        ExoPlayer p = new ExoPlayer.Builder(this)
                .setLoadControl(load)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(mediaFactory))
                .setAudioAttributes(attrs, focus)
                .setHandleAudioBecomingNoisy(true) // pausa ao tirar o fone
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();
        p.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (p != player) { dropPreload(p); return; } // erro no player da transição: segue sem crossfade
                srv.reset();
                if (isNetworkError(error)) {
                    // sem conexão com o servidor: espera e tenta de novo a mesma música
                    // (também tenta na hora em que a rede voltar)
                    waitingNetwork = true;
                    netRetries++;
                    long wait = Math.min(2_000L * netRetries, 20_000L);
                    main.removeCallbacks(retry);
                    main.postDelayed(retry, wait);
                    return;
                }
                // arquivo com problema: pula para a próxima
                netRetries = 0;
                if (p.hasNextMediaItem()) {
                    p.seekToNextMediaItem();
                    p.prepare();
                    p.play();
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (p != player) return;
                if (isPlaying) { netRetries = 0; waitingNetwork = false; wakeTick(); }
                else if (fadeOut != null) endFade(); // pausou no meio da transição: corta a música antiga
            }

            @Override
            public void onPositionDiscontinuity(@NonNull Player.PositionInfo o, @NonNull Player.PositionInfo n, int reason) {
                // pulou/voltou/avançou: a música preparada para a transição não serve mais
                if (p == player && reason != Player.DISCONTINUITY_REASON_AUTO_TRANSITION) { dropPreload(preload); if (fadeOut != null) endFade(); }
                if (p == player) wakeTick();
            }

            @Override
            public void onTimelineChanged(@NonNull androidx.media3.common.Timeline timeline, int reason) {
                if (p == player && reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) dropPreload(preload); // fila mudou
            }
        });
        attachEq(p);
        return p;
    }

    /**
     * Relógio da transição suave. Só fica ligado quando precisa: com o crossfade desligado ou a música
     * parada ele dorme (economiza bateria), e longe do fim da música acorda poucas vezes.
     */
    private void tick() {
        main.removeCallbacks(tick);
        long next;
        try {
            if (fadeOut != null) { stepFade(); next = fadeOut != null ? 50 : 250; }
            else next = checkCrossfade();
        } catch (Exception e) { next = 1000; }
        if (next > 0) main.postDelayed(tick, next);
    }

    /** Religa o relógio (ao tocar, ao mudar de música ou ao mexer no crossfade). */
    private void wakeTick() {
        main.removeCallbacks(tick);
        main.post(tick);
    }

    /** Retorna em quantos ms olhar de novo (0 = dormir até alguém religar). */
    private long checkCrossfade() {
        if (crossfadeMs <= 0 || player == null || !player.isPlaying()) return 0;
        if (player.getRepeatMode() == Player.REPEAT_MODE_ONE || player.getShuffleModeEnabled()) return 2000;
        long dur = player.getDuration(), pos = player.getCurrentPosition();
        if (dur == C.TIME_UNSET) return 1000;
        if (dur < crossfadeMs * 2L + 4000) return 2000;
        int next = player.getNextMediaItemIndex();
        if (next == C.INDEX_UNSET) return 2000;
        long left = dur - pos;
        long far = left - (crossfadeMs + 6000L);
        if (far > 1000) return Math.min(5000, Math.max(250, far / 2)); // ainda longe do fim
        String nextId = player.getMediaItemAt(next).mediaId;
        // uns segundos antes, prepara a próxima música em outro player (ainda parado)
        if (left <= crossfadeMs + 6000 && (preload == null || !nextId.equals(preloadId))) {
            dropPreload(preload);
            List<MediaItem> items = new ArrayList<>();
            for (int i = 0; i < player.getMediaItemCount(); i++) items.add(player.getMediaItemAt(i));
            preload = buildPlayer(false);
            preload.setRepeatMode(player.getRepeatMode());
            preload.setMediaItems(items, next, 0);
            preload.setVolume(0f);
            preload.prepare();
            preloadIndex = next;
            preloadId = nextId;
        }
        if (left <= crossfadeMs && preload != null && nextId.equals(preloadId)
                && preload.getPlaybackState() == Player.STATE_READY) startFade();
        return fadeOut != null ? 50 : 250;
    }

    /** Começa a transição: o player novo vira o da sessão (notificação já mostra a próxima música). */
    private void startFade() {
        ExoPlayer old = player, nw = preload;
        preload = null; preloadId = null; preloadIndex = C.INDEX_UNSET;
        old.setAudioAttributes(attrs, false); // o antigo solta o foco de áudio sem parar de tocar
        nw.setAudioAttributes(attrs, true);   // o novo pega o foco
        nw.setVolume(0f);
        nw.play();
        player = nw;
        session.setPlayer(nw);
        fadeOut = old;
        fadeStart = SystemClock.elapsedRealtime();
    }

    private void stepFade() {
        float p = Math.min(1f, (SystemClock.elapsedRealtime() - fadeStart) / (float) Math.max(1, crossfadeMs));
        // curva de mesma potência: o volume total não "afunda" no meio
        fadeOut.setVolume((float) Math.cos(p * Math.PI / 2));
        player.setVolume((float) Math.sin(p * Math.PI / 2));
        if (p >= 1f || fadeOut.getPlaybackState() == Player.STATE_ENDED) endFade();
    }

    private void endFade() {
        if (fadeOut == null) return;
        ExoPlayer old = fadeOut;
        fadeOut = null;
        player.setVolume(1f);
        releasePlayer(old);
    }

    private void dropPreload(ExoPlayer p) {
        if (p == null || p == player) return;
        if (p == preload) { preload = null; preloadId = null; preloadIndex = C.INDEX_UNSET; }
        releasePlayer(p);
    }

    private void releasePlayer(ExoPlayer p) {
        Equalizer e = eqs.remove(p);
        if (e != null) try { e.release(); } catch (Exception ignored) { }
        try { p.stop(); p.release(); } catch (Exception ignored) { }
    }

    // ---------------- equalizador ----------------

    private void attachEq(ExoPlayer p) {
        try {
            Equalizer e = new Equalizer(0, p.getAudioSessionId());
            eqs.put(p, e);
            applyEq(e);
        } catch (Exception ignored) { } // alguns aparelhos não têm equalizador
    }

    private void applyEq(Equalizer e) {
        try {
            JSONObject o = new JSONObject(prefs.getString("eq", "{}"));
            JSONArray lv = o.optJSONArray("levels");
            short n = e.getNumberOfBands();
            short[] range = e.getBandLevelRange();
            if (lv != null) {
                for (short i = 0; i < n && i < lv.length(); i++) {
                    int v = Math.max(range[0], Math.min(range[1], lv.optInt(i, 0)));
                    e.setBandLevel(i, (short) v);
                }
            }
            e.setEnabled(o.optBoolean("enabled", false));
        } catch (Exception ignored) { }
    }

    /** Chamado pela tela quando o usuário mexe no equalizador ou no crossfade. */
    void reloadSettings() {
        main.post(() -> {
            crossfadeMs = prefs.getInt("crossfade", 0) * 1000;
            if (crossfadeMs <= 0) dropPreload(preload);
            for (Equalizer e : eqs.values()) applyEq(e);
            wakeTick();
        });
    }

    /** Faixas do equalizador deste aparelho: {"bands":[Hz...],"min":mB,"max":mB}. */
    static String eqInfo(android.content.Context ctx) {
        Equalizer e = null;
        try {
            PlaybackService s = instance;
            if (s != null && s.player != null && s.eqs.containsKey(s.player)) e = s.eqs.get(s.player);
            boolean temp = e == null;
            if (temp) {
                android.media.AudioManager am = ctx.getSystemService(android.media.AudioManager.class);
                e = new Equalizer(0, am.generateAudioSessionId());
            }
            JSONObject o = new JSONObject();
            JSONArray b = new JSONArray();
            for (short i = 0; i < e.getNumberOfBands(); i++) b.put(e.getCenterFreq(i) / 1000);
            short[] r = e.getBandLevelRange();
            o.put("bands", b);
            o.put("min", r[0]);
            o.put("max", r[1]);
            if (temp) e.release();
            return o.toString();
        } catch (Exception ex) {
            return "{}";
        }
    }

    // ---------------- dados ----------------

    private DataSpec resolve(DataSpec spec, Server srv, Downloads dl) {
        Uri u = spec.uri;
        if (!"sonora".equals(u.getScheme())) return spec;
        String kind = u.getHost();
        String id = u.getLastPathSegment();
        if ("stream".equals(kind)) {
            File f = dl.file(id);
            if (f != null) return spec.withUri(Uri.fromFile(f));
        } else if ("cover".equals(kind)) {
            File f = Downloads.cover(this, id);
            if (f != null) return spec.withUri(Uri.fromFile(f));
        }
        DataSpec s = spec.withUri(Uri.parse(srv.base() + "/api/" + kind + "/" + id));
        String ck = srv.cookie();
        if (!ck.isEmpty()) s = s.withAdditionalHeaders(Collections.singletonMap("Cookie", ck));
        return s;
    }

    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) stopSelf();
    }

    @Override
    public void onDestroy() {
        instance = null;
        main.removeCallbacks(retry);
        main.removeCallbacks(tick);
        if (netCb != null) {
            try { getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        }
        if (fadeOut != null) { releasePlayer(fadeOut); fadeOut = null; }
        dropPreload(preload);
        if (session != null) {
            ExoPlayer p = player;
            session.release();
            session = null;
            if (p != null) releasePlayer(p);
        }
        super.onDestroy();
    }
}
