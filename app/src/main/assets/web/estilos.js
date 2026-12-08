// Estilos musicais do Sonora — usado pelo app (navegador/Android) e pelo servidor (envio separa por estilo).
// As tags de gênero vêm bagunçadas ("Funk Carioca", "Brazilian Funk", "Pop/Rock", vazio...); aqui cada
// música ganha um ESTILO limpo.
(function (root) {
  'use strict';
  const ESTILO_ARTISTAS = typeof module !== 'undefined' && module.exports ? require('./estilos-artistas.js') : root.ESTILO_ARTISTAS;
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const STYLES = [
    // [id, nome, frases que identificam]
    ['gospel', 'Gospel', ['gospel', 'louvor', 'worship', 'crista', 'christian', 'adoracao', 'evangelica', 'evangelico', 'hinos']],
    ['funk', 'Funk', ['funk carioca', 'funk brasileiro', 'funk br', 'brazilian funk', 'baile funk', 'brega funk', 'funk ostentacao', 'funk consciente', 'funk melody', 'proibidao', 'mandelao', 'funk 150', 'mtg', 'montagem', 'rave funk', 'funk paulista', 'funk rj', 'funk sp', 'bailao', 'putaria']],
    ['flashback', 'Flashback', ['flashback', 'flash back', 'anos 70', 'anos 80', 'anos 90', '70s', '80s', '90s', 'eurodance', 'euro dance', 'italo disco', 'italo', 'disco', 'new wave', 'synthpop', 'synth pop', 'freestyle', 'hi nrg', 'dance anos', 'classicos', 'romanticas internacionais']],
    ['phonk', 'Phonk e Montagem', ['phonk', 'jumpstyle', 'slowed', 'super slowed', 'ultra slowed']],
    ['rnb', 'R&B e Soul', ['r and b', 'rnb', 'soul', 'motown', 'funk soul', 'neo soul', 'black music', 'quiet storm']],
    ['funk_any', '', ['funk']], // "Funk" puro: decide pelo ano (abaixo)
    ['rock_classico', 'Rock Clássico', ['classic rock', 'hard rock', 'heavy metal', 'glam rock', 'glam metal', 'rock classico']],
    ['rock', 'Rock', ['rock', 'metal', 'punk', 'grunge', 'hardcore', 'emo', 'indie', 'alternativo', 'alternative', 'alt rock', 'post rock', 'shoegaze', 'heavy', 'brock']],
    ['sertanejo', 'Sertanejo', ['sertanejo', 'sertaneja', 'universitario', 'modao', 'moda de viola', 'caipira', 'arrocha', 'agronejo']],
    ['nordeste', 'Forró e Piseiro', ['forro', 'piseiro', 'pisadinha', 'xote', 'xaxado', 'baiao', 'brega', 'tecnobrega', 'vaquejada', 'swingueira', 'pagodao']],
    ['pagode', 'Pagode e Samba', ['pagode', 'samba', 'partido alto', 'samba enredo', 'sambao']],
    ['axe', 'Axé', ['axe', 'frevo', 'arrastao', 'carnaval']],
    ['mpb', 'MPB', ['mpb', 'bossa nova', 'bossa', 'musica popular brasileira', 'tropicalia', 'nova mpb']],
    ['rap_br', 'Trap e Rap Nacional', ['rap nacional', 'trap nacional', 'trap br', 'trap brasileiro', 'rap br']],
    ['rap', 'Rap e Hip-Hop', ['rap', 'hip hop', 'hiphop', 'trap', 'drill', 'grime', 'boom bap']],
    ['reggae', 'Reggae', ['reggae', 'dub', 'ska', 'dancehall']],
    ['latina', 'Latina', ['reggaeton', 'latin', 'latino', 'latina', 'bachata', 'salsa', 'cumbia', 'merengue', 'dembow']],
    ['eletronica', 'Eletrônica', ['electronic', 'electronica', 'eletronica', 'eletronico', 'electro', 'eletro', 'edm', 'house', 'techno', 'trance', 'dubstep', 'drum and bass', 'dnb', 'progressive', 'big room', 'lofi', 'lo fi', 'chillout', 'chill out', 'deep house', 'psytrance']],
    ['pop', 'Pop', ['pop', 'k pop', 'kpop', 'teen pop', 'dance', 'dance pop']],
    ['jazz', 'Jazz e Blues', ['jazz', 'blues', 'swing', 'big band']],
    ['classica', 'Clássica e Trilhas', ['classica', 'classical', 'orquestra', 'opera', 'instrumental', 'piano', 'trilha sonora', 'soundtrack', 'ost']],
    ['country', 'Country e Folk', ['country', 'folk', 'bluegrass']],
    ['infantil', 'Infantil', ['infantil', 'kids', 'children', 'criancas']],
  ];
  const STYLE_NAME = Object.fromEntries(STYLES.map(([id, name]) => [id, name]));
  STYLE_NAME.funk_any = 'Funk';
  // estilos vizinhos: só entram se o estilo principal tiver poucas músicas
  const STYLE_NEAR = {
    flashback: ['pop', 'rnb'], pop: ['eletronica', 'rnb'], eletronica: ['pop', 'phonk'],
    funk: ['phonk', 'rap_br'], phonk: ['funk', 'eletronica'], rap_br: ['rap', 'funk'], rap: ['rap_br', 'rnb'], rnb: ['rap', 'pop'],
    rock: ['rock_classico'], rock_classico: ['rock'], sertanejo: ['nordeste', 'country'], nordeste: ['sertanejo', 'axe'],
    pagode: ['axe', 'mpb'], axe: ['pagode', 'nordeste'], mpb: ['pagode'], latina: ['pop', 'reggae'], reggae: ['latina', 'pop'], gospel: [],
    jazz: ['rnb'], classica: [], country: ['rock', 'sertanejo'], infantil: [],
  };
  const styleText = (s) => ' ' + norm(s).replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
  const STYLE_TOKENS = new Map(STYLES.map(([id, , ph]) => [id, new Set(ph.join(' ').split(' '))]));
  const FILLER = new Set('musica musicas music som sons as os o a de do da dos das e the best of mix mixes top hits sucessos melhores playlist nacional nacionais internacional internacionais antigas antigos velhas classicos coletanea vol volume cd parte pt'.split(' '));

  // lista fixa de artistas → estilo (arquivo estilos-artistas.js)
  const artistKey = (s) => norm(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // mantém letras de qualquer alfabeto
  const ARTIST_STYLE = new Map();
  for (const [st, names] of Object.entries(ESTILO_ARTISTAS || {})) for (const n of names) if (artistKey(n)) ARTIST_STYLE.set(artistKey(n), st);
  /** Estilo pelo artista: nome completo, depois só o primeiro artista ("Mc Livinho, DJ LK" → "Mc Livinho"). */
  // separa parcerias: "Teto & Matuê", "Teto x Wiu", "Teto, Matuê", "Teto feat. Fulano", "Teto part. Fulano"
  const SPLIT = /\s*(?:[,，;/+&]|\s(?:x|X|vs\.?|feat\.?|ft\.?|part\.?|participacao|participação|com|with|e)\s)\s*/;
  function artistParts(artist) { return String(artist || '').split(SPLIT).map((p) => p.trim()).filter(Boolean); }
  function styleFromArtist(artist) {
    if (!artist) return null;
    const full = ARTIST_STYLE.get(artistKey(artist));
    if (full) return full;
    // procura cada artista da parceria, na ordem (o principal primeiro)
    const parts = artistParts(artist);
    for (const p of parts) { const st = ARTIST_STYLE.get(artistKey(p)); if (st) return st; }
    if (parts.length && /^m ?c /.test(artistKey(parts[0]))) return 'funk'; // MC Fulano
    return null;
  }
  /** Estilo por palavras do título (para músicas novas de artistas que não estão na lista). */
  function styleFromTitle(title) {
    const t = styleText(title);
    if (/ (slowed|super slowed|ultra slowed|phonk|jumpstyle) /.test(t)) return 'phonk';
    if (/ (mtg|montagem|funk remix|beat bh|rave funk|mega rave) /.test(t)) return 'funk';
    return null;
  }

  /** Estilo pela tag de gênero (busca frases dentro do texto). */
  function styleFromTag(tag, year) {
    if (!tag) return null;
    const txt = styleText(tag);
    for (const [id, , phrases] of STYLES) {
      if (phrases.some((p) => txt.includes(' ' + p + ' '))) {
        let s = id;
        if (s === 'funk_any') s = year && year < 1990 ? 'rnb' : 'funk';
        // pop/dance/eletrônica/soul antigos = flashback
        if (['pop', 'eletronica', 'rnb'].includes(s) && year >= 1970 && year <= 1999) s = 'flashback';
        return s;
      }
    }
    return null;
  }
  /** Estilo pelo nome de uma pasta/álbum, só se o nome for "de gênero" (ex.: "Flashback Anos 80", "Rock Nacional"). */
  function styleFromName(name) {
    const words = styleText(name).trim().split(' ').filter((w) => w && !FILLER.has(w) && !/^\d+$/.test(w) && !/^\d+s$/.test(w));
    if (!words.length) {
      const t = styleText(name);
      return /\b(70|80|90)s?\b/.test(t) && / anos | (70|80|90)s /.test(t) ? 'flashback' : null;
    }
    for (const [id, , phrases] of STYLES) {
      if (id === 'funk_any') continue;
      const tok = STYLE_TOKENS.get(id);
      if (words.every((w) => tok.has(w)) && phrases.some((p) => styleText(name).includes(' ' + p + ' '))) return id;
    }
    if (words.length === 1 && words[0] === 'funk') return 'funk';
    return null;
  }

  /** Estilo de uma música e de onde ele veio: artista e pasta são fontes fortes; álbum, tag e título são fracas. */
  function styleInfo(t) {
    let s = styleFromArtist(t.artist) || styleFromArtist(t.albumArtist);
    if (s) return { style: s, src: 'artist' };
    const dirs = t.path && t.path.includes('/') ? t.path.split('/').slice(0, -1) : [];
    for (const d of dirs) { s = styleFromName(d); if (s) return { style: s, src: 'folder' }; }
    if (t.album && (s = styleFromName(t.album))) return { style: s, src: 'album' };
    if ((s = styleFromTag(t.genre, t.year))) return { style: s, src: 'tag' };
    if ((s = styleFromTitle(t.title))) return { style: s, src: 'title' };
    return { style: null, src: null };
  }
  /** Estilo de uma música só pelos dados dela (artista → pastas → álbum → tag → título). */
  function styleOf(t) { return styleInfo(t).style; }

  const api = { STYLES, STYLE_NAME, STYLE_NEAR, styleText, artistKey, artistParts, styleFromArtist, styleFromTitle, styleFromTag, styleFromName, styleOf, styleInfo, norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Estilos = api;
})(typeof window !== 'undefined' ? window : globalThis);
