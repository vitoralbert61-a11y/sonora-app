package br.vitor.sonora;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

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

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;

/** Serviço que toca a música: continua com a tela desligada, notificação, tela de bloqueio e bluetooth. */
@OptIn(markerClass = UnstableApi.class)
public class PlaybackService extends MediaSessionService {
    private MediaSession session;
    private final Handler main = new Handler(Looper.getMainLooper());
    private ConnectivityManager.NetworkCallback netCb;
    private int netRetries = 0;
    private boolean waitingNetwork = false;
    private final Runnable retry = this::retryNow;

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
        if (session == null) return;
        Player p = session.getPlayer();
        if (p.getPlayerError() == null && p.getPlaybackState() != Player.STATE_IDLE) { waitingNetwork = false; return; }
        Server.get(this).reset(); // testa casa → Tailscale de novo
        p.prepare();              // retoma a mesma música, do mesmo ponto
        p.play();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        final Server srv = Server.get(this);
        final Downloads dl = Downloads.get(this);

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setConnectTimeoutMs(5000)
                .setReadTimeoutMs(20000)
                .setAllowCrossProtocolRedirects(true)
                .setUserAgent("Sonora-Android");
        DataSource.Factory upstream = new DefaultDataSource.Factory(this, http);

        // sonora://stream/ID  -> arquivo baixado ou http://servidor/api/stream/ID
        // sonora://cover/ID   -> capa em cache ou http://servidor/api/cover/ID
        ResolvingDataSource.Factory resolving = new ResolvingDataSource.Factory(upstream, spec -> resolve(spec, srv, dl));

        // guarda bastante música à frente: aguenta quedas rápidas de Wi-Fi/4G sem parar
        DefaultLoadControl load = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(120_000, 300_000, 2_500, 5_000)
                .setTargetBufferBytes(48 * 1024 * 1024)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();

        ExoPlayer player = new ExoPlayer.Builder(this)
                .setLoadControl(load)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(resolving))
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                        .build(), true)
                .setHandleAudioBecomingNoisy(true) // pausa ao tirar o fone
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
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
                if (player.hasNextMediaItem()) {
                    player.seekToNextMediaItem();
                    player.prepare();
                    player.play();
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) { netRetries = 0; waitingNetwork = false; }
            }
        });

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
                        MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor()), resolving)))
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
    }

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
        Player p = session == null ? null : session.getPlayer();
        if (p == null || !p.getPlayWhenReady() || p.getMediaItemCount() == 0) stopSelf();
    }

    @Override
    public void onDestroy() {
        main.removeCallbacks(retry);
        if (netCb != null) {
            try { getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        }
        if (session != null) {
            session.getPlayer().release();
            session.release();
            session = null;
        }
        super.onDestroy();
    }
}
