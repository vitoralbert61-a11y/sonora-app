package br.vitor.sonora;

import android.net.Uri;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Converte as músicas vindas da tela (JSON) em MediaItems.
 * Endereços "sonora://stream/ID" e "sonora://cover/ID" são resolvidos na hora de tocar:
 * arquivo baixado no celular, ou o servidor que estiver respondendo.
 */
final class Tracks {
    private Tracks() { }

    static MediaItem build(String id, CharSequence title, CharSequence artist, CharSequence album) {
        MediaMetadata md = new MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(artist)
                .setAlbumTitle(album)
                .setArtworkUri(Uri.parse("sonora://cover/" + id))
                .setIsPlayable(true)
                .setIsBrowsable(false)
                .build();
        return new MediaItem.Builder()
                .setMediaId(id)
                .setUri(Uri.parse("sonora://stream/" + id))
                .setMediaMetadata(md)
                .build();
    }

    static MediaItem rebuild(MediaItem m) {
        MediaMetadata md = m.mediaMetadata;
        return build(m.mediaId, md.title, md.artist, md.albumTitle);
    }

    static List<MediaItem> fromJson(String json) {
        List<MediaItem> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) {
                JSONObject t = a.getJSONObject(i);
                out.add(build(t.optString("id"), t.optString("title", "Sem título"),
                        t.optString("artist", ""), t.optString("album", "")));
            }
        } catch (Exception ignored) { }
        return out;
    }
}
