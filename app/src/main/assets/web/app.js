/* Sonora — interface do player (visual inspirado em apps de streaming) */
'use strict';

const $ = (s) => document.querySelector(s);
const audio = $('#audio');
// Dentro do app Android existe window.SonoraNative (ponte para o player nativo, downloads e servidor)
const N = window.SonoraNative || null;
if (N) document.documentElement.classList.add('native');

// ---------------- estado ----------------
const S = {
  tracks: [], byId: new Map(), albums: [], albumByKey: new Map(), artists: [], artistByName: new Map(),
  genres: [], decades: [], playlists: [],
  tab: 'home', libTab: 'playlists', homeChip: '', sort: 'recent', stack: [], query: '', searchChip: 'all',
  downloads: new Set(), dlPending: new Set(), offline: false, allTracks: [],
  queue: [], original: [], index: -1, shuffle: false, repeat: 'off', // off | all | one
  ctxLabel: '', panel: 'queue', qp: [],
};
const LIKED = 'Músicas curtidas';

// ---------------- utilidades ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtLong = (sec) => {
  const m = Math.round((sec || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const coverUrl = (id) => `api/cover/${id}`;
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const shuffleArr = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
// gstore: do aparelho (usuário logado, volume). store: de cada usuário (fila, gostos, histórico…)
const gstore = {
  get(k, d) { try { const v = localStorage.getItem('sonora.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sonora.' + k, JSON.stringify(v)); } catch {} },
};
const ukey = (k) => (S.uid ? `u.${S.uid}.${k}` : k);
// gostos e histórico seguem a pessoa em qualquer aparelho (ficam guardados no servidor)
const SYNC_KEYS = ['plays', 'recent', 'searches'];
const store = {
  get(k, d) { return gstore.get(ukey(k), d); },
  set(k, v) { gstore.set(ukey(k), v); if (SYNC_KEYS.includes(k)) markSync(); },
};
let syncT = null, syncDirty = false;
function markSync() { syncDirty = true; clearTimeout(syncT); syncT = setTimeout(pushData, 8000); }
async function pushData() {
  if (!syncDirty || !S.uid || S.offline) return;
  syncDirty = false;
  const body = {};
  for (const k of SYNC_KEYS) body[k] = store.get(k, k === 'plays' ? {} : []);
  try { await api('me/data', { method: 'PUT', body, raw: true }); } catch { syncDirty = true; }
}
async function pullData() {
  let d;
  try { d = await api('me/data', { raw: true }); } catch { return; }
  if (!d || typeof d !== 'object') return;
  const plays = store.get('plays', {});
  let changed = false;
  for (const [id, n] of Object.entries(d.plays || {})) if ((plays[id] || 0) < n) { plays[id] = n; changed = true; }
  const key = (r) => JSON.stringify([r.type, r.key || r.name || r.id]);
  const recLocal = store.get('recent', []);
  const rec = [...recLocal];
  for (const r of d.recent || []) if (!rec.some((x) => key(x) === key(r))) { rec.push(r); changed = true; }
  const srch = [...new Set([...store.get('searches', []), ...(d.searches || [])])].slice(0, 10);
  gstore.set(ukey('plays'), plays); gstore.set(ukey('recent'), rec.slice(0, 24)); gstore.set(ukey('searches'), srch);
  // o que só este aparelho tinha sobe para o servidor
  const local = JSON.stringify([Object.keys(plays).length, rec.length]), remote = JSON.stringify([Object.keys(d.plays || {}).length, (d.recent || []).length]);
  if (local !== remote) markSync();
  if (changed && S.tab === 'home' && !S.stack.length && libLoaded) { buildQuickPicks(); render(); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pushData(); });

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path class="fill" d="M8 5l12 7-12 7z"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24"><path d="M4 7h3c4 0 6 10 10 10h3M4 17h3c1.5 0 2.7-1.4 3.8-3.2M13.2 10.2C14.3 8.4 15.5 7 17 7h3M18 4l3 3-3 3M18 14l3 3-3 3"/></svg>',
  radio: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="12" cy="19" r="1.6" class="fill"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  dlDone: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" class="fill"/><path d="M8 12.5l2.5 2.5L16 9.5" stroke="#000" stroke-width="2.2"/></svg>',
  addPl: '<svg viewBox="0 0 24 24"><path d="M4 6h12M4 12h12M4 18h7M18 15v6M15 18h6"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M4 6h10M4 12h10M4 18h6M16 14l5 3.5-5 3.5z"/></svg>',
  queue: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10M18 15v6M15 18h6"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  heartFull: '<svg viewBox="0 0 24 24"><path class="fill" d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  album: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>',
  artist: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/></svg>',
  remove: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 16V4M6 10l6-6 6 6M4 20h16"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  server: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  sort: '<svg viewBox="0 0 24 24"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.6-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.8"/><path d="M16.5 14.6c2.6.2 4.4 2 5 5.4"/></svg>',
  logout: '<svg viewBox="0 0 24 24"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>',
};

// ---------------- ponte com o app Android ----------------
let nativeSeq = 0;
const nativeCbs = new Map();
window.__nativeResp = (id, status, text, offline) => {
  const cb = nativeCbs.get(id);
  if (cb) { nativeCbs.delete(id); cb({ status, text, offline }); }
};
function nativeCall(method, path, body) {
  return new Promise((resolve) => {
    const id = 'r' + (++nativeSeq);
    nativeCbs.set(id, resolve);
    N.request(id, method, path, body == null ? '' : JSON.stringify(body));
  });
}
async function api(path, opts = {}) {
  if (N) {
    const r = await nativeCall(opts.method || 'GET', path, opts.body);
    let data = {};
    try { data = JSON.parse(r.text); } catch {}
    if (r.status === 0) throw new Error(data.error || 'Sem conexão com o servidor');
    if (r.status === 401 && !opts.raw) { showLogin(); throw new Error('login'); }
    if (path === 'library') S.offline = !!r.offline;
    if (r.status >= 400) throw new Error(data.error || 'Erro ' + r.status);
    return data;
  }
  const res = await fetch('api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  if (res.status === 401 && !opts.raw) { showLogin(); throw new Error('login'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro ' + res.status);
  return data;
}
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2400);
}
function img(id, cls = '', extra = '') {
  if (!id) return `<div class="cover ${cls}" ${extra}></div>`;
  return `<img class="cover ${cls}" ${extra} loading="lazy" src="${coverUrl(id)}" alt="" onerror="this.onerror=null;this.src=BLANK">`;
}

// ---------------- estilos musicais ----------------
// As tags de gênero vêm bagunçadas ("Funk Carioca", "Brazilian Funk", "Pop/Rock", vazio...).
// Aqui cada música ganha um ESTILO limpo, usado na reprodução automática, nos mixes e nos chips de gênero.
// Ordem de prioridade: lista de artistas (estilos-artistas.js) → "MC ..." = funk → nome da pasta → nome do álbum
// → tag de gênero (+ ano) → palavras do título ("montagem", "slowed"...) → estilo mais comum do artista.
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
for (const [st, names] of Object.entries(window.ESTILO_ARTISTAS || {})) for (const n of names) if (artistKey(n)) ARTIST_STYLE.set(artistKey(n), st);
/** Estilo pelo artista: nome completo, depois só o primeiro artista ("Mc Livinho, DJ LK" → "Mc Livinho"). */
function styleFromArtist(artist) {
  if (!artist) return null;
  const full = ARTIST_STYLE.get(artistKey(artist));
  if (full) return full;
  const first = artistKey(String(artist).split(/[,，]| feat\.? | ft\.? /i)[0]);
  if (ARTIST_STYLE.has(first)) return ARTIST_STYLE.get(first);
  if (/^m ?c /.test(first)) return 'funk'; // MC Fulano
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
function computeStyles(tracks) {
  const byArtist = new Map();
  for (const t of tracks) {
    let s = styleFromArtist(t.artist) || styleFromArtist(t.albumArtist);
    const dirs = t.path && t.path.includes('/') ? t.path.split('/').slice(0, -1) : [];
    if (!s) for (const d of dirs) { s = styleFromName(d); if (s) break; }
    if (!s && t.album) s = styleFromName(t.album);
    if (!s) s = styleFromTag(t.genre, t.year);
    if (!s) s = styleFromTitle(t.title);
    t._style = s;
    if (s) {
      const key = t.albumArtist || t.artist;
      for (const a of new Set([t.artist, key])) {
        if (!byArtist.has(a)) byArtist.set(a, new Map());
        const m = byArtist.get(a); m.set(s, (m.get(s) || 0) + 1);
      }
    }
  }
  // músicas sem nada: herdam o estilo mais comum do artista
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  for (const t of tracks) {
    if (t._style) continue;
    const m = byArtist.get(t.artist) || byArtist.get(t.albumArtist);
    if (m) t._style = top(m);
  }
  S.byStyle = new Map();
  for (const t of tracks) if (t._style) { if (!S.byStyle.has(t._style)) S.byStyle.set(t._style, []); S.byStyle.get(t._style).push(t.id); }
}
const styleLabel = (t) => (t && t._style ? STYLE_NAME[t._style] : (t && t.genre) || '');

// ---------------- biblioteca ----------------
function indexLibrary(tracks) {
  S.tracks = tracks;
  S.byId = new Map(tracks.map((t) => [t.id, t]));
  computeStyles(tracks);
  const albums = new Map(), artists = new Map(), genres = new Map(), decades = new Map();
  for (const t of tracks) {
    const dir = t.path && t.path.includes('/') ? t.path.slice(0, t.path.lastIndexOf('/')) : '';
    const key = t.albumArtist ? `${t.albumArtist}||${t.album}` : `${t.album}||${dir}`;
    t._album = key;
    let a = albums.get(key);
    if (!a) albums.set(key, a = { key, name: t.album, artist: t.albumArtist || t.artist, year: t.year, ids: [], artistsSet: new Set(), mtime: 0 });
    a.ids.push(t.id); a.artistsSet.add(t.artist);
    if (!a.year && t.year) a.year = t.year;
    a.mtime = Math.max(a.mtime, t.mtime || 0);
    for (const name of new Set([t.artist, t.albumArtist].filter(Boolean))) {
      let ar = artists.get(name);
      if (!ar) artists.set(name, ar = { name, ids: [], albums: new Set(), mtime: 0 });
      ar.ids.push(t.id); ar.albums.add(key); ar.mtime = Math.max(ar.mtime, t.mtime || 0);
    }
    const g = styleLabel(t);
    if (g) { if (!genres.has(g)) genres.set(g, []); genres.get(g).push(t.id); }
    if (t.year > 1900) { const d = Math.floor(t.year / 10) * 10; if (!decades.has(d)) decades.set(d, []); decades.get(d).push(t.id); }
  }
  for (const a of albums.values()) {
    if (a.artistsSet.size > 2 && !S.byId.get(a.ids[0]).albumArtist) a.artist = 'Vários artistas';
    a.ids.sort((x, y) => { const A = S.byId.get(x), B = S.byId.get(y); return A.disc - B.disc || A.track - B.track || A.title.localeCompare(B.title, 'pt'); });
  }
  S.albums = [...albums.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  S.albumByKey = albums;
  S.artists = [...artists.values()].filter((a) => a.name !== 'Artista desconhecido' || artists.size === 1).sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  S.artistByName = artists;
  S.genres = [...genres.entries()].map(([name, ids]) => ({ name, ids })).sort((a, b) => b.ids.length - a.ids.length);
  S.decades = [...decades.entries()].map(([d, ids]) => ({ name: `Anos ${String(d).slice(-2) === '00' ? d : String(d).slice(-2)}`, d, ids })).sort((a, b) => b.d - a.d);
  S.songsSorted = [...tracks].sort((a, b) => a.title.localeCompare(b.title, 'pt')).map((t) => t.id);
  S.songsRecent = [...tracks].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).map((t) => t.id);
  buildQuickPicks();
}

// escolhas rápidas: metade dos artistas que você mais ouve, metade surpresa
function buildQuickPicks() {
  const plays = store.get('plays', {});
  const pool = S.homeChip ? (S.genres.find((g) => g.name === S.homeChip)?.ids || []) : S.tracks.map((t) => t.id);
  const artistScore = new Map();
  for (const [id, n] of Object.entries(plays)) { const t = S.byId.get(id); if (t) artistScore.set(t.artist, (artistScore.get(t.artist) || 0) + n); }
  const fav = shuffleArr(pool.filter((id) => artistScore.has(S.byId.get(id).artist))).slice(0, 10);
  const rest = shuffleArr(pool.filter((id) => !fav.includes(id))).slice(0, 20 - fav.length);
  S.qp = shuffleArr([...fav, ...rest]);
}

function topArtists(n) {
  const plays = store.get('plays', {});
  const score = new Map();
  for (const [id, c] of Object.entries(plays)) { const t = S.byId.get(id); if (t) score.set(t.artist, (score.get(t.artist) || 0) + c); }
  return [...S.artists].sort((a, b) => (score.get(b.name) || 0) - (score.get(a.name) || 0) || b.ids.length - a.ids.length).slice(0, n);
}

// mix de um artista: músicas dele + de artistas do mesmo gênero
function mixFor(name) {
  const ar = S.artistByName.get(name);
  if (!ar) return [];
  const own = shuffleArr(ar.ids.slice()).slice(0, 18);
  const gs = new Set(ar.ids.map((id) => S.byId.get(id)._style).filter(Boolean));
  let others = S.tracks.filter((t) => t.artist !== name && (gs.size ? gs.has(t._style) : true)).map((t) => t.id);
  if (others.length < 10 && gs.size) {
    const near = new Set([...gs].flatMap((g) => STYLE_NEAR[g] || []));
    others = others.concat(S.tracks.filter((t) => t.artist !== name && near.has(t._style)).map((t) => t.id));
  }
  if (others.length < 10 && !gs.size) others = S.tracks.filter((t) => t.artist !== name).map((t) => t.id);
  others = shuffleArr(others).slice(0, 32);
  const out = [];
  while (own.length || others.length) {
    if (own.length) out.push(own.shift());
    if (others.length) out.push(others.shift());
    if (others.length) out.push(others.shift());
  }
  return out;
}

// assinatura da biblioteca: só redesenha a tela se algo mudou de verdade
const libSig = (tracks, pls) => `${tracks.length}|${tracks.reduce((m, t) => Math.max(m, t.mtime || 0), 0)}|${JSON.stringify(pls.map((p) => [p.id, p.name, p.trackIds.length]))}`;
let shownSig = '';

function applyLibrary(tracks, pls, { quiet = false } = {}) {
  S.allTracks = tracks;
  S.playlists = pls;
  const sig = libSig(tracks, pls);
  if (quiet && sig === shownSig) return false;
  shownSig = sig;
  indexLibrary(tracks); // a biblioteca inteira continua visível mesmo sem conexão
  render();
  return true;
}

async function loadLibrary(opts = {}) {
  const [lib, pls] = await Promise.all([api('library'), api('playlists')]);
  const wasOffline = S.offline;
  if (S.offline && S.tracks.length) {
    // servidor fora, mas a tela já tem a biblioteca: mantém e tenta de novo depois
    showOffline();
    scheduleReconnect();
    return;
  }
  applyLibrary(lib.tracks, pls, opts);
  showOffline();
  if (S.offline) scheduleReconnect();
  else if (wasOffline && opts.quiet) toast('Conectado ao servidor');
  if (lib.scanning && !S.offline) pollScan();
}

function showOffline() {
  const st = $('#status');
  document.documentElement.classList.toggle('offline', S.offline);
  if (S.offline) { st.classList.remove('hidden'); st.textContent = 'Sem conexão com o servidor — tocando só as músicas baixadas. Tentando reconectar…'; }
  else if (st.textContent.startsWith('Sem conexão')) st.classList.add('hidden');
}

// reconexão automática: tenta de novo sozinho (e na hora em que a rede volta)
let reconnectT, reconnectDelay = 3000;
function scheduleReconnect() {
  clearTimeout(reconnectT);
  reconnectT = setTimeout(() => refreshLibrary(), reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 30000);
}
let refreshing = false;
async function refreshLibrary() {
  if (refreshing) return;
  refreshing = true;
  try {
    await loadLibrary({ quiet: true });
    if (!S.offline) reconnectDelay = 3000;
  } catch { scheduleReconnect(); }
  finally { refreshing = false; }
}
window.__nativeOnline = () => { reconnectDelay = 3000; refreshLibrary(); };
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && libLoaded) refreshLibrary();
});

let scanPoll;
function pollScan() {
  clearTimeout(scanPoll);
  const st = $('#status');
  const tick = async () => {
    try {
      const s = await api('scan');
      if (s.running) {
        st.classList.remove('hidden');
        st.textContent = s.total ? `Lendo músicas… ${s.done} de ${s.total}` : 'Procurando músicas…';
        scanPoll = setTimeout(tick, 1000);
      } else {
        st.classList.add('hidden');
        const before = S.tracks.length;
        await loadLibrary();
        if (s.lastError) toast('Erro ao ler a pasta: ' + s.lastError);
        else if (S.tracks.length !== before) toast(`Biblioteca atualizada: ${plural(S.tracks.length, 'música', 'músicas')}`);
      }
    } catch { scanPoll = setTimeout(tick, 3000); }
  };
  tick();
}

// ---------------- curtidas (uma playlist especial no servidor) ----------------
const likedPl = () => S.playlists.find((p) => p.name === LIKED);
const isLiked = (id) => !!likedPl()?.trackIds.includes(id);
async function toggleLike(id) {
  let p = likedPl();
  if (!p) { p = await api('playlists', { method: 'POST', body: { name: LIKED } }); S.playlists.unshift(p); }
  const on = p.trackIds.includes(id);
  const ids = on ? p.trackIds.filter((x) => x !== id) : [id, ...p.trackIds];
  const np = await api('playlists/' + p.id, { method: 'PUT', body: { trackIds: ids } });
  Object.assign(p, np);
  toast(on ? 'Removida das curtidas' : 'Adicionada às curtidas');
  updateLike();
}
function updateLike() {
  const id = S.queue[S.index];
  const on = id && isLiked(id);
  const b = $('#likeBtn');
  if (!!on !== b.classList.contains('on') && b._ready && !reduceMotion) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  b._ready = true;
  b.classList.toggle('on', !!on);
}

// ---------------- navegação ----------------
const TAB_TITLES = { home: '', explore: 'Explorar', library: 'Biblioteca' };

const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let navDir = 'tab';
function go(v) { S.stack.push(v); history.pushState({ v: S.stack.length }, ''); navDir = 'push'; render(); window.scrollTo(0, 0); }
function setTab(tab) {
  if (S.tab === tab && !S.stack.length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  S.tab = tab; S.stack = [];
  navDir = 'tab'; render(); window.scrollTo(0, 0);
}

// camadas (tela cheia / painel / menu) entram no histórico para o "voltar" do celular funcionar
const layers = [];
function openLayer(name, el) {
  clearTimeout(el._closeT);
  el.classList.remove('hidden', 'closing');
  el.style.transform = ''; el.style.transition = '';
  layers.push({ name, el }); history.pushState({ layer: name }, '');
}
function goFromLayer(v) {
  while (layers.length) closeTopLayer();
  S.stack.push(v); history.replaceState({ v: S.stack.length }, ''); navDir = 'push'; render(); window.scrollTo(0, 0);
}
function closeTopLayer() {
  const l = layers.pop();
  if (!l) return;
  const el = l.el;
  // fechado arrastando (já saiu da tela) ou sem animação: some na hora
  if (reduceMotion || el.dataset.swiped) {
    delete el.dataset.swiped;
    el.classList.add('hidden'); el.style.transform = ''; el.style.transition = '';
    return;
  }
  el.classList.add('closing');
  el._closeT = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('closing'); }, 210);
}
window.addEventListener('popstate', () => {
  if (layers.length) return closeTopLayer();
  if (S.stack.length) { S.stack.pop(); navDir = 'back'; render(); }
});

// ---------------- renderização ----------------
const view = $('#view');
let observer;
let ctxReg = [];
// cada lista na tela fica registrada: assim o toque numa música sabe qual fila montar
const reg = (ids, opts = {}) => { ctxReg.push({ ids, opts }); return ctxReg.length - 1; };

function setHeader(mode, title = '') {
  $('#brand').classList.toggle('hidden', mode !== 'brand');
  $('#title').classList.toggle('hidden', mode !== 'title');
  $('#searchBox').classList.toggle('hidden', mode !== 'search');
  $('#searchBtn').classList.toggle('hidden', mode === 'search');
  $('#title').textContent = title;
}

function render() {
  if (observer) observer.disconnect();
  ctxReg = [];
  // animação de entrada da tela: vem da direita ao abrir, da esquerda ao voltar, sobe ao trocar de aba
  if (!reduceMotion) {
    view.classList.remove('anim-push', 'anim-back', 'anim-tab');
    void view.offsetWidth;
    view.classList.add('anim-' + navDir);
  }
  navDir = 'tab';
  const top = S.stack[S.stack.length - 1];
  $('#backBtn').classList.toggle('hidden', !top);
  $('#top').classList.toggle('clear', !!top && ['artist', 'album', 'playlist'].includes(top.type));
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
  if (!top) {
    setHeader(S.tab === 'home' ? 'brand' : 'title', TAB_TITLES[S.tab]);
    if (!S.tracks.length && S.tab !== 'library') return renderEmpty();
    return ({ home: renderHome, explore: renderExplore, library: renderLibrary })[S.tab]();
  }
  if (top.type === 'search') { setHeader('search'); return renderSearch(); }
  setHeader('title', '');
  if (top.type === 'album') return renderAlbum(top.key);
  if (top.type === 'artist') return renderArtist(top.name);
  if (top.type === 'playlist') return renderPlaylist(top.id);
  if (top.type === 'list') return renderList(top);
}
window.addEventListener('scroll', () => { $('#top').classList.toggle('scrolled', window.scrollY > 140); }, { passive: true });

function renderEmpty() {
  if (!isAdmin()) {
    view.innerHTML = `<div class="empty"><strong>Nenhuma música ainda</strong>Peça para o administrador colocar músicas no Sonora.</div>`;
    return;
  }
  view.innerHTML = `<div class="empty"><strong>Nenhuma música ainda</strong>
    Coloque arquivos na pasta de músicas do servidor ou envie pelo botão abaixo.<br>
    <button class="pill white" id="emptyUp">${ICON.upload} Enviar músicas</button></div>`;
  $('#emptyUp').onclick = uploadPick;
}

// ----- peças -----
function trackRow(t, i, ctx, opts = {}) {
  const cls = (S.queue[S.index] === t.id ? ' current' : '') + (S.downloads.has(t.id) ? ' dl' : '');
  const eq = '<span class="eq"><i></i><i></i><i></i></span>';
  const left = opts.numbered ? `<span class="num"><b>${t.track || i + 1}</b>${eq}</span>` : `<span class="pic">${img(t.id)}${eq}</span>`;
  const sub = opts.numbered ? esc(t.artist) : `${esc(t.artist)} • ${esc(t.album)}`;
  return `<div class="row${cls}" data-ctx="${ctx}" data-i="${i}" data-id="${t.id}">${left}
    <div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${sub}</div></div>
    <button class="icon-btn more" data-more="1" aria-label="Mais opções">${ICON.more}</button></div>`;
}
function rowsHtml(ids, ctxOpts = {}, opts = {}) {
  const ctx = reg(ids, ctxOpts);
  return ids.map((id, i) => trackRow(S.byId.get(id), i, ctx, opts)).join('');
}
// lista longa em blocos (bibliotecas grandes não travam o celular)
function mountTrackList(container, ids, ctxOpts = {}, opts = {}) {
  const ctx = reg(ids, ctxOpts);
  const CHUNK = 120;
  let shown = 0;
  const list = document.createElement('div');
  container.appendChild(list);
  const sentinel = document.createElement('div');
  sentinel.className = 'sentinel';
  container.appendChild(sentinel);
  const more = () => {
    const slice = ids.slice(shown, shown + CHUNK);
    list.insertAdjacentHTML('beforeend', slice.map((id, k) => trackRow(S.byId.get(id), shown + k, ctx, opts)).join(''));
    shown += slice.length;
    if (shown >= ids.length && observer) observer.unobserve(sentinel);
  };
  more();
  if (shown < ids.length) {
    observer = observer || new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target._more && e.target._more()), { rootMargin: '800px' });
    sentinel._more = more;
    observer.observe(sentinel);
  }
}
function shelf(title, inner, o = {}) {
  return `<section class="shelf">
    <div class="shelf-head"><div>${o.kicker ? `<div class="kicker">${esc(o.kicker)}</div>` : ''}<h3>${esc(title)}</h3></div>
    ${o.more ? `<button class="more-btn" ${o.more}>${o.moreLabel || 'Mais'}</button>` : ''}</div>
    <div class="hscroll ${o.cls || ''}">${inner}</div></section>`;
}
function tileAlbum(a) {
  return `<div class="tile" data-album="${esc(a.key)}">${img(a.ids[0])}
    <div class="t1">${esc(a.name)}</div><div class="t2">Álbum • ${esc(a.artist)}</div></div>`;
}
function tileArtist(ar) {
  const a = S.albumByKey.get([...ar.albums][0]);
  return `<div class="tile round" data-artist="${esc(ar.name)}">${img(a && a.ids[0])}
    <div class="t1">${esc(ar.name)}</div><div class="t2">${plural(ar.ids.length, 'música', 'músicas')}</div></div>`;
}
function plCover(p, cls = '') {
  if (p.name === LIKED) return `<div class="liked-pic ${cls}">${ICON.heartFull}</div>`;
  const ids = p.trackIds.filter((id) => S.byId.has(id));
  const albums = [...new Set(ids.map((id) => S.byId.get(id)._album))].slice(0, 4);
  if (albums.length >= 4) {
    return `<div class="cover collage ${cls}">${albums.map((k) => `<img src="${coverUrl(S.albumByKey.get(k).ids[0])}" onerror="this.onerror=null;this.src=BLANK" alt="">`).join('')}</div>`;
  }
  return img(ids[0], cls);
}
function tilePlaylist(p) {
  return `<div class="tile" data-pl="${p.id}">${plCover(p)}
    <div class="t1">${esc(p.name)}</div><div class="t2">Playlist • ${plural(p.trackIds.length, 'música', 'músicas')}</div></div>`;
}
function tileMix(ar) {
  const a = S.albumByKey.get([...ar.albums][0]);
  return `<div class="tile" data-mix="${esc(ar.name)}"><div class="mix">${img(a && a.ids[0])}
    <div class="lab"><small>Mix</small>${esc(ar.name)}</div><div class="bar" style="background:hsl(${hue(ar.name)},70%,55%)"></div></div>
    <div class="t2" style="margin-top:8px">${esc(ar.name)} e mais</div></div>`;
}

// ----- início -----
function renderHome() {
  const chips = S.genres.slice(0, 8);
  const recents = store.get('recent', []).map(recentTile).filter(Boolean).slice(0, 16);
  const pool = S.homeChip ? new Set(S.genres.find((g) => g.name === S.homeChip)?.ids || []) : null;
  const albums = [...S.albums].filter((a) => !pool || a.ids.some((id) => pool.has(id))).sort((a, b) => b.mtime - a.mtime).slice(0, 16);
  const artists = topArtists(12).filter((ar) => !pool || ar.ids.some((id) => pool.has(id)));
  const mixes = topArtists(8).filter((ar) => !pool || ar.ids.some((id) => pool.has(id))).slice(0, 6);
  const cols = [];
  const qpCtx = reg(S.qp, { type: 'qp', label: 'Escolhas rápidas' });
  for (let i = 0; i < S.qp.length; i += 4) {
    cols.push(`<div class="qp-col">${S.qp.slice(i, i + 4).map((id, k) => trackRow(S.byId.get(id), i + k, qpCtx)).join('')}</div>`);
  }
  const pls = S.playlists.filter((p) => p.trackIds.length);
  view.innerHTML =
    (chips.length ? `<div class="chips" id="homeChips"><button class="chip${!S.homeChip ? ' on' : ''}" data-chip="">Tudo</button>${chips.map((g) => `<button class="chip${S.homeChip === g.name ? ' on' : ''}" data-chip="${esc(g.name)}">${esc(g.name)}</button>`).join('')}</div>` : '') +
    (cols.length ? shelf('Escolhas rápidas', cols.join(''), { kicker: 'Comece a ouvir com uma música', more: 'id="qpPlay"', moreLabel: 'Tocar tudo' }) : '') +
    (recents.length && !S.homeChip ? shelf('Ouvir de novo', `<div class="again">${recents.join('')}</div>`) : '') +
    (mixes.length ? shelf('Mixes para você', mixes.map(tileMix).join('')) : '') +
    (albums.length ? shelf('Adicionados recentemente', albums.map(tileAlbum).join(''), { more: 'data-goto="albums"' }) : '') +
    (artists.length ? shelf('Seus artistas', artists.map(tileArtist).join(''), { more: 'data-goto="artists"' }) : '') +
    (pls.length && !S.homeChip ? shelf('Suas playlists', pls.map(tilePlaylist).join(''), { more: 'data-goto="playlists"' }) : '');
  const qpBtn = $('#qpPlay');
  if (qpBtn) qpBtn.onclick = () => playList(S.qp, 0, false, { type: 'qp', label: 'Escolhas rápidas' });
  const hc = $('#homeChips');
  if (hc) hc.onclick = (e) => {
    const c = e.target.closest('[data-chip]'); if (!c) return;
    S.homeChip = c.dataset.chip; buildQuickPicks(); render();
  };
}

function recentTile(r) {
  if (r.type === 'album') { const a = S.albumByKey.get(r.key); return a && tileAlbum(a); }
  if (r.type === 'artist') { const ar = S.artistByName.get(r.name); return ar && tileArtist(ar); }
  if (r.type === 'playlist') { const p = S.playlists.find((x) => x.id === r.id); return p && tilePlaylist(p); }
  if (r.type === 'mix') { const ar = S.artistByName.get(r.name); return ar && tileMix(ar); }
  return null;
}
function addRecent(ctx) {
  if (!ctx || !['album', 'artist', 'playlist', 'mix'].includes(ctx.type)) return;
  const k = JSON.stringify([ctx.type, ctx.key || ctx.name || ctx.id]);
  const list = store.get('recent', []).filter((r) => JSON.stringify([r.type, r.key || r.name || r.id]) !== k);
  list.unshift({ type: ctx.type, key: ctx.key, name: ctx.name, id: ctx.id });
  store.set('recent', list.slice(0, 24));
}

// ----- explorar -----
function renderExplore() {
  const albums = [...S.albums].sort((a, b) => b.mtime - a.mtime).slice(0, 16);
  const plays = store.get('plays', {});
  const top = Object.entries(plays).filter(([id]) => S.byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id]) => id);
  const moods = (list, kind) => `<div class="mood-grid">${list.map((g) =>
    `<button class="mood" style="--c:hsl(${hue(g.name)},65%,55%)" data-filter="${kind}" data-value="${esc(kind === 'genre' ? g.name : g.d)}">${esc(g.name)}</button>`).join('')}</div>`;
  view.innerHTML = `<div class="explore-btns">
      <button id="exNew">${ICON.spark}Novidades</button>
      <button id="exTop">${ICON.clock}Mais tocadas</button>
      <button id="exAll">${ICON.shuffle}Tudo aleatório</button>
    </div>` +
    (albums.length ? shelf('Novos na biblioteca', albums.map(tileAlbum).join('')) : '') +
    (S.genres.length ? shelf('Gêneros', moods(S.genres, 'genre')) : '') +
    (S.decades.length ? shelf('Décadas', moods(S.decades, 'decade')) : '') +
    (top.length ? `<div class="section-title">Suas mais tocadas</div>${rowsHtml(top, { label: 'Mais tocadas' })}` : '');
  $('#exNew').onclick = () => go({ type: 'list', title: 'Novidades', kind: 'new' });
  $('#exTop').onclick = () => top.length ? go({ type: 'list', title: 'Mais tocadas', kind: 'top' }) : toast('Ouça algumas músicas primeiro');
  $('#exAll').onclick = () => playList(S.songsSorted, 0, true, { type: 'all', label: 'Toda a biblioteca' });
}

function listIds(v) {
  if (v.kind === 'new') return S.songsRecent.slice(0, 100);
  if (v.kind === 'top') {
    const plays = store.get('plays', {});
    return Object.entries(plays).filter(([id]) => S.byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 100).map(([id]) => id);
  }
  if (v.kind === 'genre') return S.genres.find((g) => g.name === v.value)?.ids || [];
  if (v.kind === 'decade') return S.decades.find((d) => String(d.d) === String(v.value))?.ids || [];
  if (v.kind === 'artist') { const ar = S.artistByName.get(v.value); return ar ? artistSongs(ar) : []; }
  return v.ids || [];
}
function renderList(v) {
  const ids = listIds(v);
  $('#title').textContent = v.title;
  const albums = v.kind === 'genre' || v.kind === 'decade'
    ? [...new Set(ids.map((id) => S.byId.get(id)._album))].map((k) => S.albumByKey.get(k)).filter(Boolean).slice(0, 20) : [];
  view.innerHTML = `<div class="artist-actions">
      <button class="pill white" id="lShuf">${ICON.shuffle} Aleatório</button>
      <button class="pill outline" id="lPlay">${ICON.play} Tocar</button>
      <span class="t2" style="align-self:center;margin-left:auto">${plural(ids.length, 'música', 'músicas')}</span></div>` +
    (albums.length ? shelf('Álbuns', albums.map(tileAlbum).join('')) + '<div class="section-title">Músicas</div>' : '');
  const ctx = { type: 'list', label: v.title };
  $('#lShuf').onclick = () => playList(ids, 0, true, ctx);
  $('#lPlay').onclick = () => playList(ids, 0, false, ctx);
  mountTrackList(view, ids, { label: v.title });
}

// ----- biblioteca -----
function renderLibrary() {
  const tabs = [['playlists', 'Playlists'], ['songs', 'Músicas'], ['albums', 'Álbuns'], ['artists', 'Artistas']];
  if (N) tabs.push(['downloads', 'Baixadas']);
  const t = S.libTab;
  view.innerHTML = `<div class="chips" id="libChips">${tabs.map(([k, l]) => `<button class="chip${t === k ? ' on' : ''}" data-lib="${k}">${l}</button>`).join('')}</div><div id="libBody"></div>`;
  $('#libChips').onclick = (e) => { const c = e.target.closest('[data-lib]'); if (c) { S.libTab = c.dataset.lib; render(); } };
  const body = $('#libBody');
  const tools = (count) => `<div class="lib-tools"><span>${count}</span>
    <button id="sortBtn">${ICON.sort}${S.sort === 'recent' ? 'Adicionados recentemente' : 'A–Z'}</button></div>`;
  const bindSort = () => { $('#sortBtn').onclick = () => { S.sort = S.sort === 'recent' ? 'az' : 'recent'; store.set('sort', S.sort); render(); }; };

  if (t === 'playlists') {
    const liked = likedPl();
    const others = S.playlists.filter((p) => p.name !== LIKED);
    body.innerHTML = `<button class="new-pl" id="newPl"><span class="box">${ICON.plus}</span>Nova playlist</button>
      <div class="row" data-pl="${liked ? liked.id : 'liked'}">${liked ? plCover(liked) : `<div class="liked-pic">${ICON.heartFull}</div>`}
        <div class="meta"><div class="t1">${LIKED}</div><div class="t2">Playlist automática • ${plural(liked ? liked.trackIds.length : 0, 'música', 'músicas')}</div></div></div>
      ${others.map((p) => `<div class="row" data-pl="${p.id}">${plCover(p)}<div class="meta"><div class="t1">${esc(p.name)}</div>
        <div class="t2">Playlist • ${plural(p.trackIds.length, 'música', 'músicas')}</div></div></div>`).join('')}`;
    $('#newPl').onclick = () => newPlaylistSheet();
    return;
  }
  if (t === 'songs') {
    const ids = S.sort === 'recent' ? S.songsRecent : S.songsSorted;
    body.innerHTML = tools(plural(ids.length, 'música', 'músicas')) +
      `<div class="artist-actions"><button class="pill white" id="sShuf">${ICON.shuffle} Aleatório</button></div>`;
    bindSort();
    $('#sShuf').onclick = () => playList(ids, 0, true, { type: 'all', label: 'Suas músicas' });
    mountTrackList(body, ids, { label: 'Suas músicas' });
    return;
  }
  if (t === 'albums') {
    const list = S.sort === 'recent' ? [...S.albums].sort((a, b) => b.mtime - a.mtime) : S.albums;
    body.innerHTML = tools(plural(list.length, 'álbum', 'álbuns')) + `<div class="grid">${list.map(tileAlbum).join('')}</div>`;
    bindSort();
    return;
  }
  if (t === 'artists') {
    const list = S.sort === 'recent' ? [...S.artists].sort((a, b) => b.mtime - a.mtime) : S.artists;
    body.innerHTML = tools(plural(list.length, 'artista', 'artistas')) + list.map((ar) => {
      const a = S.albumByKey.get([...ar.albums][0]);
      return `<div class="row round-pic" data-artist="${esc(ar.name)}">${img(a && a.ids[0])}<div class="meta"><div class="t1">${esc(ar.name)}</div>
        <div class="t2">${plural(ar.ids.length, 'música', 'músicas')}</div></div></div>`;
    }).join('');
    bindSort();
    return;
  }
  if (t === 'downloads') {
    const ids = S.songsRecent.filter((id) => S.downloads.has(id));
    const pend = S.dlPending.size ? ` • baixando ${S.dlPending.size}…` : '';
    if (!ids.length) {
      body.innerHTML = `<div class="empty"><strong>Nenhuma música baixada${pend}</strong>Abra um álbum, artista ou playlist e toque em ${ICON.dl.replace('<svg', '<svg style="width:18px;height:18px;vertical-align:-4px"')}, ou use o menu ⋮ de uma música.</div>`;
      return;
    }
    body.innerHTML = `<div class="lib-tools"><span>${plural(ids.length, 'música', 'músicas')}${pend}</span></div>
      <div class="artist-actions"><button class="pill white" id="dShuf">${ICON.shuffle} Aleatório</button></div>`;
    $('#dShuf').onclick = () => playList(ids, 0, true, { type: 'downloads', label: 'Baixadas' });
    mountTrackList(body, ids, { label: 'Baixadas' });
  }
}

// ----- páginas -----
function pageActions(ids, ctx, menuFn) {
  const allDl = ids.length && ids.every((id) => S.downloads.has(id));
  return `<div class="page-actions">
    ${N ? `<button class="round-btn" data-dlbtn="1" id="pDl" aria-label="Baixar">${allDl ? ICON.dlDone : ICON.dl}</button>` : `<button class="round-btn" id="pAdd" aria-label="Adicionar à playlist">${ICON.addPl}</button>`}
    <button class="round-btn" id="pShuf" aria-label="Aleatório">${ICON.shuffle}</button>
    <button class="play-big" id="pPlay" aria-label="Tocar">${ICON.play}</button>
    ${N ? `<button class="round-btn" id="pAdd" aria-label="Adicionar à playlist">${ICON.addPl}</button>` : `<button class="round-btn" id="pNext" aria-label="Tocar em seguida">${ICON.next}</button>`}
    <button class="round-btn" id="pMore" aria-label="Mais">${ICON.more}</button></div>`;
}
function bindPageActions(ids, ctx, menuFn) {
  $('#pPlay').onclick = () => playList(ids, 0, false, ctx);
  $('#pShuf').onclick = () => playList(ids, 0, true, ctx);
  $('#pAdd').onclick = () => ids.length && addToPlaylistSheet(ids);
  const nx = $('#pNext'); if (nx) nx.onclick = () => { playNext(ids); toast('Toca em seguida'); };
  const d = $('#pDl'); if (d) { d._ids = ids; d.onclick = () => download(ids); }
  $('#pMore').onclick = menuFn;
}
function tintEl(el, id) {
  const im = new Image();
  im.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 8, 8);
      const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4; el.style.setProperty('--tint', `rgb(${r / n | 0},${g / n | 0},${b / n | 0})`);
    } catch {}
  };
  im.src = coverUrl(id);
}
function listMenu(title, ids, extra = []) {
  sheet(title, '', [
    ['next', 'Tocar em seguida', ICON.next, () => { playNext(ids); toast('Toca em seguida'); }],
    ['queue', 'Adicionar à fila', ICON.queue, () => { enqueue(ids); toast('Adicionadas à fila'); }],
    ['pl', 'Adicionar à playlist', ICON.addPl, () => addToPlaylistSheet(ids), true],
    ...(N ? [['dl', 'Baixar tudo', ICON.dl, () => download(ids)]] : []),
    ...extra,
  ]);
}

function renderAlbum(key) {
  const a = S.albumByKey.get(key);
  if (!a) { S.stack.pop(); return render(); }
  const total = a.ids.reduce((s, id) => s + (S.byId.get(id).duration || 0), 0);
  const ctx = { type: 'album', key, label: a.name };
  view.innerHTML = `<div class="page-hero"><div class="bgfx"></div>${img(a.ids[0], 'art')}
      <h2>${esc(a.name)}</h2><div class="by link" id="hArtist">${esc(a.artist)}</div>
      <div class="sub">Álbum${a.year ? ' • ' + a.year : ''}</div>
      <div class="sub">${plural(a.ids.length, 'música', 'músicas')}${total ? ' • ' + fmtLong(total) : ''}</div></div>` +
    pageActions(a.ids, ctx) + rowsHtml(a.ids, ctx, { numbered: true });
  tintEl($('.page-hero'), a.ids[0]);
  bindPageActions(a.ids, ctx, () => listMenu(a.name, a.ids, [['artist', 'Ir para o artista', ICON.artist, () => goFromLayer({ type: 'artist', name: a.artist })]]));
  $('#hArtist').onclick = () => S.artistByName.has(a.artist) && go({ type: 'artist', name: a.artist });
}

function artistSongs(ar) {
  const plays = store.get('plays', {});
  return [...ar.ids].sort((x, y) => (plays[y] || 0) - (plays[x] || 0));
}
function renderArtist(name) {
  const ar = S.artistByName.get(name);
  if (!ar) { S.stack.pop(); return render(); }
  const albums = [...ar.albums].map((k) => S.albumByKey.get(k)).filter(Boolean).sort((x, y) => (y.year || 0) - (x.year || 0));
  const songs = artistSongs(ar);
  const ctx = { type: 'artist', name, label: name };
  view.innerHTML = `<div class="artist-hero">${img(albums[0] && albums[0].ids[0])}<h2>${esc(name)}</h2></div>
    <div class="artist-sub">${plural(songs.length, 'música', 'músicas')} • ${plural(albums.length, 'álbum', 'álbuns')}</div>
    <div class="artist-actions">
      <button class="pill white" id="aShuf">${ICON.shuffle} Aleatório</button>
      <button class="pill outline" id="aMix">${ICON.radio} Mix</button>
      ${N ? `<button class="round-btn" data-dlbtn="1" id="pDl" style="margin-left:auto">${songs.every((id) => S.downloads.has(id)) ? ICON.dlDone : ICON.dl}</button>` : ''}
    </div>
    <div class="section-title">Músicas</div>${rowsHtml(songs.slice(0, 5), ctx)}
    ${songs.length > 5 ? `<div style="padding:4px 16px 0"><button class="more-btn" id="aAll">Mostrar tudo</button></div>` : ''}
    ${shelf('Álbuns', albums.map(tileAlbum).join(''))}`;
  // a fila de "Músicas" toca todas as do artista, não só as 5 visíveis
  ctxReg[ctxReg.length - 1].ids = songs;
  $('#aShuf').onclick = () => playList(songs, 0, true, ctx);
  $('#aMix').onclick = () => playMix(name);
  const all = $('#aAll'); if (all) all.onclick = () => go({ type: 'list', title: name, kind: 'artist', value: name });
  const d = $('#pDl'); if (d) { d._ids = songs; d.onclick = () => download(songs); }
}
function playMix(name) {
  const ids = mixFor(name);
  if (ids.length) playList(ids, 0, false, { type: 'mix', name, label: `Mix de ${name}` });
}

function renderPlaylist(id) {
  let p = S.playlists.find((x) => x.id === id);
  if (!p && id === 'liked') p = { id: 'liked', name: LIKED, trackIds: [] };
  if (!p) { S.stack.pop(); return render(); }
  const liked = p.name === LIKED;
  const ids = p.trackIds.filter((x) => S.byId.has(x));
  const total = ids.reduce((s, x) => s + (S.byId.get(x).duration || 0), 0);
  const ctx = { type: 'playlist', id: p.id, label: p.name };
  view.innerHTML = `<div class="page-hero"><div class="bgfx"></div>${plCover(p, 'art')}
      <h2>${esc(p.name)}</h2>
      <div class="sub">${liked ? 'Playlist automática' : 'Playlist'} • ${plural(ids.length, 'música', 'músicas')}${total ? ' • ' + fmtLong(total) : ''}</div></div>` +
    pageActions(ids, ctx);
  if (ids[0]) tintEl($('.page-hero'), ids[0]);
  const extra = liked ? [] : [
    ['ren', 'Renomear', ICON.edit, () => renamePlaylistSheet(p), true],
    ['del', 'Excluir playlist', ICON.trash, async () => {
      if (!window.confirm(`Excluir a playlist "${p.name}"?`)) return;
      await api('playlists/' + p.id, { method: 'DELETE' });
      S.playlists = S.playlists.filter((x) => x.id !== p.id);
      history.back();
    }, false, 'danger'],
  ];
  bindPageActions(ids, ctx, () => listMenu(p.name, ids, extra));
  if (!ids.length) {
    view.insertAdjacentHTML('beforeend', `<div class="empty">${liked ? 'Toque no ♡ do player para curtir músicas.' : 'Playlist vazia. Use o menu ⋮ de uma música para adicionar.'}</div>`);
  } else mountTrackList(view, ids, { ...ctx, playlist: p.id === 'liked' ? null : p });
}

// ----- busca -----
function openSearch() {
  if (S.stack[S.stack.length - 1]?.type !== 'search') go({ type: 'search' });
  const inp = $('#search');
  inp.value = S.query;
  setTimeout(() => inp.focus(), 30);
}
function saveSearch(q) {
  if (!q) return;
  const l = store.get('searches', []).filter((x) => x !== q);
  l.unshift(q); store.set('searches', l.slice(0, 10));
}
function renderSearch() {
  const raw = S.query;
  if (!raw) {
    const rec = store.get('searches', []);
    view.innerHTML = rec.length
      ? `<div class="section-title" style="font-size:16px">Buscas recentes</div>${rec.map((q) => `<button class="recent-q" data-q="${esc(q)}">${ICON.clock}<span>${esc(q)}</span></button>`).join('')}`
      : `<div class="empty">Busque por música, álbum ou artista.</div>`;
    view.onclick = null;
    view.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => { S.query = b.dataset.q; $('#search').value = S.query; render(); }));
    return;
  }
  const q = norm(raw).split(/\s+/).filter(Boolean);
  const hit = (s) => q.every((w) => s.includes(w));
  const songs = S.tracks.filter((t) => hit(norm(`${t.title} ${t.artist} ${t.album}`))).slice(0, 200).map((t) => t.id);
  const albums = S.albums.filter((a) => hit(norm(`${a.name} ${a.artist}`))).slice(0, 30);
  const artists = S.artists.filter((a) => hit(norm(a.name))).slice(0, 30);
  const c = S.searchChip;
  const chips = [['all', 'Tudo'], ['songs', 'Músicas'], ['albums', 'Álbuns'], ['artists', 'Artistas']];
  let html = `<div class="chips" id="sChips">${chips.map(([k, l]) => `<button class="chip${c === k ? ' on' : ''}" data-sc="${k}">${l}</button>`).join('')}</div>`;
  if (!songs.length && !albums.length && !artists.length) {
    html += `<div class="empty">Nada encontrado para “${esc(raw)}”.</div>`;
  } else if (c === 'all') {
    const best = artists[0] && norm(artists[0].name).startsWith(q[0]) ? { t: 'artist', v: artists[0] } : albums[0] ? { t: 'album', v: albums[0] } : null;
    if (best) {
      if (best.t === 'artist') {
        const a = S.albumByKey.get([...best.v.albums][0]);
        html += `<div class="section-title" style="font-size:16px">Melhor resultado</div><div class="best round-pic" data-artist="${esc(best.v.name)}">${img(a && a.ids[0])}<div class="meta"><div class="t1">${esc(best.v.name)}</div><div class="t2">Artista • ${plural(best.v.ids.length, 'música', 'músicas')}</div></div></div>`;
      } else {
        html += `<div class="section-title" style="font-size:16px">Melhor resultado</div><div class="best" data-album="${esc(best.v.key)}">${img(best.v.ids[0])}<div class="meta"><div class="t1">${esc(best.v.name)}</div><div class="t2">Álbum • ${esc(best.v.artist)}</div></div></div>`;
      }
    }
    if (songs.length) html += `<div class="section-title">Músicas</div>${rowsHtml(songs.slice(0, 4), { label: 'Busca' })}`;
    if (albums.length) html += shelf('Álbuns', albums.map(tileAlbum).join(''));
    if (artists.length) html += shelf('Artistas', artists.map(tileArtist).join(''));
  }
  view.innerHTML = html;
  if (c === 'all' && songs.length && ctxReg.length) ctxReg[ctxReg.length - 1].ids = songs;
  if (songs.length || albums.length || artists.length) {
    if (c === 'songs') mountTrackList(view, songs, { label: 'Busca' });
    if (c === 'albums') view.insertAdjacentHTML('beforeend', `<div class="grid">${albums.map(tileAlbum).join('')}</div>`);
    if (c === 'artists') view.insertAdjacentHTML('beforeend', `<div class="grid">${artists.map(tileArtist).join('')}</div>`);
  }
  $('#sChips').onclick = (e) => { const b = e.target.closest('[data-sc]'); if (b) { S.searchChip = b.dataset.sc; render(); } };
}

// ----- cliques na tela (delegação) -----
view.addEventListener('click', (e) => {
  const more = e.target.closest('[data-more]');
  const row = e.target.closest('.row[data-ctx]');
  if (row) {
    const c = ctxReg[+row.dataset.ctx];
    if (!c) return;
    if (more) return trackMenu(row.dataset.id, c.opts);
    if (S.stack[S.stack.length - 1]?.type === 'search') saveSearch(S.query);
    return playList(c.ids, +row.dataset.i, false, c.opts);
  }
  const a = e.target.closest('[data-album]');
  if (a) { if (S.stack[S.stack.length - 1]?.type === 'search') saveSearch(S.query); return go({ type: 'album', key: a.dataset.album }); }
  const ar = e.target.closest('[data-artist]');
  if (ar) { if (S.stack[S.stack.length - 1]?.type === 'search') saveSearch(S.query); return go({ type: 'artist', name: ar.dataset.artist }); }
  const pl = e.target.closest('[data-pl]');
  if (pl) return go({ type: 'playlist', id: pl.dataset.pl });
  const mx = e.target.closest('[data-mix]');
  if (mx) return playMix(mx.dataset.mix);
  const f = e.target.closest('[data-filter]');
  if (f) return go({ type: 'list', kind: f.dataset.filter, value: f.dataset.value, title: f.textContent.trim() });
  const g = e.target.closest('[data-goto]');
  if (g) { S.libTab = g.dataset.goto; S.sort = g.dataset.goto === 'playlists' ? S.sort : 'recent'; setTab('library'); }
});

// ---------------- menus (bottom sheet) ----------------
let sheetActions = [];
function sheet(title, headHtml, items, bodyHtml = '', bind) {
  $('#sheetHead').innerHTML = headHtml || `<div class="meta"><h4>${esc(title)}</h4></div>`;
  sheetActions = items || [];
  $('#sheetBody').innerHTML = sheetActions.map(([k, l, icon, , , cls], i) =>
    `<button class="sheet-item ${cls || ''}" data-si="${i}">${icon || ''}<span>${esc(l)}</span></button>`).join('') + (bodyHtml || '');
  const top = layers[layers.length - 1];
  if (!top || top.name !== 'sheet') openLayer('sheet', $('#sheet'));
  bind && bind($('#sheetBody'));
}
$('#sheetBody').addEventListener('click', (e) => {
  const b = e.target.closest('[data-si]');
  if (!b) return;
  const [, , , fn, keepOpen] = sheetActions[+b.dataset.si];
  if (!keepOpen) closeSheet();
  fn();
});
const closeSheet = () => { if (layers.length && layers[layers.length - 1].name === 'sheet') history.back(); };
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

function trackMenu(id, opts = {}) {
  const t = S.byId.get(id);
  if (!t) return;
  const head = `${img(id)}<div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${esc(t.artist)} • ${esc(t.album)}</div></div>`;
  const liked = isLiked(id);
  const items = [
    ['next', 'Tocar em seguida', ICON.next, () => { playNext([id]); toast('Toca em seguida'); }],
    ['queue', 'Adicionar à fila', ICON.queue, () => { enqueue([id]); toast('Adicionada à fila'); }],
    ['like', liked ? 'Remover das curtidas' : 'Curtir', liked ? ICON.heartFull : ICON.heart, () => toggleLike(id)],
    ['mix', 'Iniciar mix', ICON.radio, () => playMix(t.artist)],
    ['pl', 'Adicionar à playlist', ICON.addPl, () => addToPlaylistSheet([id]), true],
  ];
  if (N) items.push(S.downloads.has(id)
    ? ['undl', 'Remover download', ICON.dlDone, () => { N.removeDownload(id); toast('Download removido'); }]
    : ['dl', 'Baixar', ICON.dl, () => download([id])]);
  items.push(['album', 'Ir para o álbum', ICON.album, () => goFromLayer({ type: 'album', key: t._album })]);
  items.push(['artist', 'Ir para o artista', ICON.artist, () => goFromLayer({ type: 'artist', name: t.artist })]);
  if (opts.playlist) {
    items.push(['rm', 'Remover desta playlist', ICON.remove, async () => {
      const p = opts.playlist;
      const idx = p.trackIds.indexOf(id);
      if (idx >= 0) p.trackIds.splice(idx, 1);
      await api('playlists/' + p.id, { method: 'PUT', body: { trackIds: p.trackIds } });
      render();
    }]);
  }
  sheet(t.title, head, items);
}

function addToPlaylistSheet(ids) {
  const list = S.playlists.filter((p) => p.name !== LIKED);
  sheet('Salvar em playlist', '', [
    ['new', 'Nova playlist', ICON.plus, () => newPlaylistSheet(ids), true],
    ...list.map((p) => [p.id, p.name, ICON.addPl, async () => {
      const np = await api('playlists/' + p.id, { method: 'PUT', body: { add: ids } });
      Object.assign(p, np);
      toast(`Salva em “${p.name}”`);
    }]),
  ]);
}

function nameSheet(title, value, onSave) {
  sheet(title, '', [], `<form id="nameForm"><input type="text" id="nameIn" maxlength="100" placeholder="Nome da playlist" value="${esc(value)}" required>
    <button class="pill white" type="submit">Salvar</button></form>`, (b) => {
    const inp = b.querySelector('#nameIn'); setTimeout(() => inp.focus(), 50);
    b.querySelector('#nameForm').onsubmit = async (e) => { e.preventDefault(); if (inp.value.trim()) await onSave(inp.value.trim()); };
  });
}
function newPlaylistSheet(ids = []) {
  nameSheet('Nova playlist', '', async (name) => {
    let p = await api('playlists', { method: 'POST', body: { name } });
    if (ids.length) p = await api('playlists/' + p.id, { method: 'PUT', body: { add: ids } });
    S.playlists.push(p);
    closeSheet(); toast(ids.length ? `Salva em “${p.name}”` : 'Playlist criada');
    render();
  });
}
function renamePlaylistSheet(p) {
  nameSheet('Renomear playlist', p.name, async (name) => {
    const np = await api('playlists/' + p.id, { method: 'PUT', body: { name } });
    Object.assign(p, np); closeSheet(); render();
  });
}

function mainMenu() {
  let c = {};
  if (N) { try { c = JSON.parse(N.getConfig()); } catch {} }
  const u = S.user || { name: 'Sonora', username: '' };
  const head = `${avatarHtml(u, 40)}<div class="meta"><h4>${esc(u.name)}</h4>
    <div class="t2">${u.username ? '@' + esc(u.username) + (u.admin ? ' • Administrador' : '') + ' • ' : ''}${plural(S.tracks.length, 'música', 'músicas')}${N ? ' • ' + esc(S.offline ? 'sem conexão' : (c.active || '').replace(/^https?:\/\//, '')) : ''}</div></div>`;
  sheet('Sonora', head, [
    ...(isAdmin() ? [
      ['up', 'Enviar músicas', ICON.upload, uploadPick],
      ['scan', 'Atualizar biblioteca', ICON.refresh, async () => { try { await api('scan', { method: 'POST' }); toast('Atualizando biblioteca…'); pollScan(); } catch (e) { toast(e.message); } }],
      ['users', 'Usuários', ICON.users, () => usersSheet(), true],
    ] : []),
    ['me', 'Minha conta', ICON.artist, () => accountSheet(), true],
    ...(N ? [['srv', 'Servidor', ICON.server, () => settingsSheet(false), true]] : []),
    ...(N && N.batteryOk && !N.batteryOk() ? [['bat', 'Permitir tocar com a tela desligada', ICON.clock, () => N.askBattery()]] : []),
    ['out', 'Sair', ICON.logout, logout, false, 'danger'],
  ]);
}

// ---------------- usuários ----------------
const isAdmin = () => !!(S.user && S.user.admin);
function avatarHtml(u, size = 30) {
  const letter = esc((u.name || u.username || 'S').trim().charAt(0).toUpperCase() || 'S');
  return `<div class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px;display:grid;place-items:center;margin:0;background:hsl(${hue(u.username || u.name || 'S')},65%,62%)">${letter}</div>`;
}
function setUser(u) {
  const first = !S.uid;
  S.user = u; S.uid = u.id;
  gstore.set('user', u);
  // o primeiro administrador herda o histórico deste aparelho (de antes dos usuários)
  if (first && u.admin && !gstore.get('migrated', false)) {
    gstore.set('migrated', true);
    for (const k of ['plays', 'recent', 'searches', 'state', 'ctxLabel', 'sort', 'autoplay', 'radioAvoid']) {
      const v = gstore.get(k, undefined);
      if (v !== undefined && gstore.get(ukey(k), undefined) === undefined) gstore.set(ukey(k), v);
    }
  }
  const b = $('#menuBtn');
  b.textContent = (u.name || u.username || 'S').trim().charAt(0).toUpperCase();
  b.style.background = `hsl(${hue(u.username || u.name)},65%,62%)`;
}
async function logout() {
  await pushData();
  try { await api('logout', { method: 'POST', raw: true }); } catch {}
  try { if (N && N.logout) N.logout(); } catch {}
  gstore.set('user', null);
  location.reload();
}

function formMsg(b, msg) { const e = b.querySelector('.err'); if (e) e.textContent = msg || ''; }

function accountSheet() {
  const u = S.user;
  sheet('Minha conta', `${avatarHtml(u, 40)}<div class="meta"><h4>${esc(u.name)}</h4><div class="t2">@${esc(u.username)}${u.admin ? ' • Administrador' : ''}</div></div>`, [],
    `<form id="accForm">
      <label class="lbl">Seu nome</label><input type="text" id="accName" maxlength="60" value="${esc(u.name)}">
      <label class="lbl">Trocar a senha (opcional)</label>
      <input type="password" id="accOld" placeholder="Senha atual" autocomplete="current-password">
      <input type="password" id="accNew" placeholder="Nova senha" autocomplete="new-password">
      <p class="err"></p>
      <button class="pill white" type="submit">Salvar</button>
    </form>`, (b) => {
      b.querySelector('#accForm').onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: b.querySelector('#accName').value };
        const np = b.querySelector('#accNew').value;
        if (np) { body.password = b.querySelector('#accOld').value; body.newPassword = np; }
        try {
          const nu = await api('me', { method: 'PUT', body, raw: true });
          setUser(nu); closeSheet(); toast(np ? 'Senha trocada' : 'Conta atualizada');
        } catch (err) { formMsg(b, err.message); }
      };
    });
}

async function usersSheet() {
  let list;
  try { list = await api('users', { raw: true }); } catch (e) { return toast(e.message); }
  sheet('Usuários', `<div class="meta"><h4>Usuários</h4><div class="t2">Todos ouvem as mesmas músicas; cada um tem as próprias playlists e curtidas.</div></div>`, [
    ['new', 'Novo usuário', ICON.plus, () => userFormSheet(null), true],
    ...list.map((u) => [u.id, `${u.name}  ·  @${u.username}${u.admin ? '  ·  admin' : ''}${u.id === S.uid ? '  (você)' : ''}`, ICON.artist, () => userFormSheet(u), true]),
  ]);
}
function userFormSheet(u) {
  const isNew = !u, self = u && u.id === S.uid;
  sheet(isNew ? 'Novo usuário' : 'Editar usuário', '', [], `<form id="uForm">
      <label class="lbl">Nome</label><input type="text" id="uName" maxlength="60" value="${esc(u ? u.name : '')}" placeholder="Ex.: Maria">
      <label class="lbl">Usuário (para entrar)</label>
      <input type="text" id="uUser" maxlength="32" value="${esc(u ? u.username : '')}" placeholder="Ex.: maria" autocapitalize="off" autocorrect="off" ${isNew ? '' : 'disabled'}>
      <label class="lbl">${isNew ? 'Senha' : 'Nova senha (deixe vazio para manter)'}</label>
      <input type="password" id="uPass" autocomplete="new-password" ${isNew ? 'required' : ''}>
      <label class="chk"><input type="checkbox" id="uAdmin" ${u && u.admin ? 'checked' : ''} ${self ? 'disabled' : ''}> Administrador (envia músicas e cuida dos usuários)</label>
      <p class="err"></p>
      <button class="pill white" type="submit">${isNew ? 'Criar usuário' : 'Salvar'}</button>
      ${!isNew && !self ? '<button class="pill" type="button" id="uDel" style="color:var(--accent)">Apagar usuário</button>' : ''}
    </form>`, (b) => {
      b.querySelector('#uForm').onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: b.querySelector('#uName').value, admin: b.querySelector('#uAdmin').checked };
        const pass = b.querySelector('#uPass').value;
        if (pass) body.password = pass;
        try {
          if (isNew) { body.username = b.querySelector('#uUser').value; await api('users', { method: 'POST', body, raw: true }); toast('Usuário criado'); }
          else {
            if (self) delete body.admin;
            const nu = await api('users/' + u.id, { method: 'PUT', body, raw: true });
            if (self) setUser(nu);
            toast('Usuário atualizado');
          }
          usersSheet();
        } catch (err) { formMsg(b, err.message); }
      };
      const del = b.querySelector('#uDel');
      if (del) del.onclick = async () => {
        if (!window.confirm(`Apagar ${u.name}? As playlists e curtidas dessa pessoa somem (as músicas continuam).`)) return;
        try { await api('users/' + u.id, { method: 'DELETE', raw: true }); toast('Usuário apagado'); usersSheet(); } catch (err) { formMsg(b, err.message); }
      };
    });
}

// ---------------- downloads (só no app) ----------------
const meta = (id) => { const t = S.byId.get(id) || S.allTracks.find((x) => x.id === id); return t ? { id: t.id, title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, track: t.track, disc: t.disc, year: t.year, genre: t.genre, duration: t.duration, mtime: t.mtime, path: t.path } : { id }; };
const metaList = (ids) => JSON.stringify(ids.map(meta));
function download(ids) {
  if (!N) return;
  const todo = ids.filter((id) => !S.downloads.has(id));
  if (!todo.length) return toast('Já está tudo baixado');
  N.download(metaList(todo));
  toast(`Baixando ${plural(todo.length, 'música', 'músicas')}…`);
}
function applyDownloads(json) {
  try {
    const d = JSON.parse(json);
    const before = S.dlPending.size;
    S.downloads = new Set(d.done || []);
    S.dlPending = new Set(d.pending || []);
    document.querySelectorAll('.row[data-id]').forEach((r) => r.classList.toggle('dl', S.downloads.has(r.dataset.id)));
    document.querySelectorAll('[data-dlbtn]').forEach((b) => {
      if (b._ids) b.innerHTML = b._ids.every((id) => S.downloads.has(id)) ? ICON.dlDone : ICON.dl;
    });
    if (before && !S.dlPending.size) toast(d.failed ? `Downloads concluídos (${d.failed} com erro)` : 'Downloads concluídos');
    if (S.tab === 'library' && S.libTab === 'downloads' && !S.stack.length) render();
  } catch {}
}
window.__nativeDownloads = applyDownloads;

// ---------------- reprodução automática ----------------
// Quando a fila está acabando, completa com músicas do MESMO ESTILO do que você escolheu.
// O "perfil" vem só das músicas que você pôs para tocar (não das automáticas), então o estilo não vai
// mudando aos poucos. Pular uma música automática logo no começo ensina o rádio a evitar aquele artista.
const AUTO_AHEAD = 30;
S.autoplay = store.get('autoplay', true);
S.autoFrom = -1; // posição na fila onde começam as músicas adicionadas automaticamente

/** Perfil das músicas que você escolheu: estilos (com peso), artistas e décadas. */
function radioProfile() {
  const end = S.autoFrom >= 0 ? Math.min(S.autoFrom, S.queue.length) : S.queue.length;
  const start = Math.max(0, end - 25);
  const mine = S.queue.slice(start, end).filter((id) => S.byId.has(id));
  const ids = mine.length ? mine : [S.queue[S.index]].filter((id) => S.byId.has(id));
  const styles = new Map(), artists = new Set(), decades = new Map();
  ids.forEach((id, k) => {
    const t = S.byId.get(id);
    const w = 1 + k / ids.length; // as mais recentes pesam mais
    if (t._style) styles.set(t._style, (styles.get(t._style) || 0) + w);
    artists.add(t.artist);
    if (t.year > 1900) { const d = Math.floor(t.year / 10); decades.set(d, (decades.get(d) || 0) + w); }
  });
  const tot = [...styles.values()].reduce((a, b) => a + b, 0);
  // estilos com pelo menos 20% do peso (uma playlist de rock com uma de funk perdida continua rock)
  let main = [...styles.entries()].filter(([, w]) => w / tot >= 0.2).sort((a, b) => b[1] - a[1]);
  if (!main.length && styles.size) main = [[...styles.entries()].sort((a, b) => b[1] - a[1])[0]];
  const share = new Map(main.map(([s, w]) => [s, w / main.reduce((a, [, x]) => a + x, 0)]));
  return { ids, share, artists, decades };
}

const radioAvoid = () => {
  const a = store.get('radioAvoid', {}), now = Date.now(), out = new Set();
  for (const [k, until] of Object.entries(a)) if (until > now) out.add(k);
  return out;
};
function avoidArtist(name) {
  const a = store.get('radioAvoid', {}), now = Date.now();
  for (const k of Object.keys(a)) if (a[k] < now) delete a[k];
  a[name] = now + 3 * 3600e3; // evita por 3 horas
  store.set('radioAvoid', a);
}

function radioFor(exclude, n) {
  const P = radioProfile();
  const avoid = radioAvoid();
  const offlineOk = (id) => !N || !S.offline || S.downloads.has(id);
  const ok = (id, ex) => !ex.has(id) && offlineOk(id) && !avoid.has(S.byId.get(id)?.artist);
  // dentro do estilo, prefere a mesma época (pesos, não regra fixa)
  const decTot = [...P.decades.values()].reduce((a, b) => a + b, 0);
  const eraW = (t) => {
    if (!decTot || !(t.year > 1900)) return 1;
    const d = Math.floor(t.year / 10);
    let best = 0;
    for (const [pd, w] of P.decades) best = Math.max(best, (w / decTot) * (d === pd ? 1 : Math.abs(d - pd) === 1 ? 0.55 : 0.2));
    return 0.35 + best;
  };
  const weighted = (ids, k) => ids.map((id) => [id, Math.random() ** (1 / eraW(S.byId.get(id)))]).sort((a, b) => b[1] - a[1]).slice(0, k).map((x) => x[0]);

  const out = [];
  const push = (arr) => { for (const id of arr) if (out.length < n && !out.includes(id)) out.push(id); };
  const fill = (ex) => {
    if (P.share.size) {
      // 25% dos mesmos artistas (que sejam do estilo), o resto do estilo, na proporção do perfil
      const same = [...P.artists].flatMap((a) => S.artistByName.get(a)?.ids || []).filter((id) => P.share.has(S.byId.get(id)._style) && ok(id, ex));
      push(shuffleArr(same).slice(0, Math.ceil(n * 0.25)));
      for (const [s, sh] of P.share) {
        const pool = (S.byStyle.get(s) || []).filter((id) => ok(id, ex) && !out.includes(id));
        push(weighted(pool, Math.ceil((n - out.length) * sh) + 2));
      }
      for (const s of P.share.keys()) push(weighted((S.byStyle.get(s) || []).filter((id) => ok(id, ex)), n));
    } else {
      // nenhuma música com estilo conhecido: mesmos artistas, mesma pasta/álbum e mesma época
      const dirs = new Set(P.ids.map((id) => { const p = S.byId.get(id).path || ''; return p.slice(0, p.lastIndexOf('/')); }));
      push(shuffleArr([...P.artists].flatMap((a) => S.artistByName.get(a)?.ids || []).filter((id) => ok(id, ex))).slice(0, Math.ceil(n * 0.4)));
      push(shuffleArr(S.tracks.filter((t) => !t._style && dirs.has((t.path || '').slice(0, (t.path || '').lastIndexOf('/'))) && ok(t.id, ex)).map((t) => t.id)));
      push(weighted(S.tracks.filter((t) => !t._style && ok(t.id, ex)).map((t) => t.id), n));
    }
  };
  fill(exclude);
  // estilo pequeno: repete músicas mais antigas da fila antes de trocar de estilo
  if (out.length < n) fill(new Set(S.queue.slice(-12)));
  // ainda falta? estilos vizinhos (ex.: flashback → pop antigo)
  if (out.length < n && P.share.size) {
    const near = [...new Set([...P.share.keys()].flatMap((s) => STYLE_NEAR[s] || []))].filter((s) => !P.share.has(s));
    for (const s of near) push(weighted((S.byStyle.get(s) || []).filter((id) => ok(id, exclude)), n));
  }
  // mistura sem deixar duas do mesmo artista seguidas quando possível
  let res = shuffleArr(out);
  for (let i = 1; i < res.length; i++) {
    if (S.byId.get(res[i])?.artist === S.byId.get(res[i - 1])?.artist) {
      const j = res.findIndex((id, k) => k > i && S.byId.get(id)?.artist !== S.byId.get(res[i - 1])?.artist);
      if (j > 0) [res[i], res[j]] = [res[j], res[i]];
    }
  }
  return res.slice(0, n);
}
function radioStyleText() {
  const P = radioProfile();
  return [...P.share.keys()].map((s) => STYLE_NAME[s]).filter(Boolean).join(' + ');
}
function extendQueue() {
  if (!S.autoplay || S.index < 0 || !S.tracks.length || S.repeat !== 'off') return;
  const ahead = S.queue.length - 1 - S.index;
  if (ahead >= AUTO_AHEAD) return;
  // evita repetir o que acabou de tocar ou já está na fila
  const win = Math.max(1, Math.min(150, Math.floor(S.tracks.length * 0.6)));
  const exclude = new Set(S.queue.slice(-win));
  const add = radioFor(exclude, AUTO_AHEAD + 10 - ahead);
  if (!add.length) return;
  if (S.autoFrom < 0 || S.autoFrom > S.queue.length) S.autoFrom = S.queue.length;
  if (N) N.addItems(metaList(add), S.queue.length);
  S.queue.push(...add); S.original.push(...add);
  saveState(); renderPanel();
}

// pular uma música automática nos primeiros 30 s = "não quero isso agora"
let playing = { id: null, pos: 0, dur: 0, auto: false };
function trackChanged(newId) {
  const p = playing;
  if (p.id && p.id !== newId && p.auto && S.autoFrom >= 0 && S.queue[p.idx + 1] === newId && !document.hidden && p.dur > 45 && p.pos < 30) {
    const t = S.byId.get(p.id);
    if (t) {
      avoidArtist(t.artist);
      // tira da fila as próximas automáticas desse artista
      const from = Math.max(S.autoFrom, S.index + 1);
      let removed = 0;
      for (let i = S.queue.length - 1; i >= from; i--) {
        if (S.byId.get(S.queue[i])?.artist === t.artist) {
          if (N) N.removeItem(i);
          S.queue.splice(i, 1); removed++;
        }
      }
      if (removed) { extendQueue(); renderPanel(); }
      toast(`Ok, menos ${t.artist} por enquanto`);
    }
  }
  const idx = S.queue.indexOf(newId, Math.max(0, S.index - 1));
  playing = { id: newId, idx, pos: 0, dur: S.byId.get(newId)?.duration || 0, auto: S.autoFrom >= 0 && idx >= S.autoFrom };
}
function setAutoplay(on) {
  S.autoplay = on; store.set('autoplay', on);
  if (!on && S.autoFrom >= 0 && S.autoFrom > S.index) {
    // tira da fila o que foi adicionado automaticamente e ainda não tocou
    const from = S.autoFrom, n = S.queue.length - from;
    if (N) for (let k = n - 1; k >= 0; k--) N.removeItem(from + k);
    const removed = new Set(S.queue.splice(from));
    S.original = S.original.filter((id) => !removed.has(id) || S.queue.includes(id));
    S.autoFrom = -1;
  }
  if (on) extendQueue();
  saveState(); renderPanel();
  toast(on ? 'Reprodução automática ativada' : 'Reprodução automática desativada');
}

// ---------------- player ----------------
function playList(ids, start = 0, shuffled = false, ctx = null) {
  if (!ids.length) return;
  if (N && S.offline) {
    const want = ids[start];
    ids = ids.filter((id) => S.downloads.has(id));
    if (!ids.length || (!shuffled && !S.downloads.has(want))) {
      toast('Sem conexão: só dá para tocar as músicas baixadas');
      refreshLibrary();
      return;
    }
    start = Math.max(0, ids.indexOf(want));
  }
  S.original = ids.slice();
  S.shuffle = shuffled;
  if (shuffled) { S.queue = shuffleArr(ids.slice()); S.index = 0; }
  else { S.queue = ids.slice(); S.index = start; }
  S.ctxLabel = (ctx && ctx.label) || '';
  store.set('ctxLabel', S.ctxLabel);
  S.autoFrom = -1;
  addRecent(ctx);
  updateToggles();
  loadCurrent(true);
  extendQueue();
}
function enqueue(ids) {
  if (S.index < 0) return playList(ids, 0);
  // "adicionar à fila" entra antes das músicas automáticas
  const at = S.autoFrom > S.index ? S.autoFrom : S.queue.length;
  if (N) N.addItems(metaList(ids), at);
  S.queue.splice(at, 0, ...ids); S.original.push(...ids);
  if (S.autoFrom > S.index) S.autoFrom += ids.length;
  saveState(); renderPanel();
}
function playNext(ids) {
  if (S.index < 0) return playList(ids, 0);
  if (N) N.addItems(metaList(ids), S.index + 1);
  S.queue.splice(S.index + 1, 0, ...ids);
  if (S.autoFrom > S.index) S.autoFrom += ids.length;
  const oi = S.original.indexOf(S.queue[S.index]);
  S.original.splice(oi + 1, 0, ...ids);
  saveState(); renderPanel();
}

function loadCurrent(autoplay, startAt = 0) {
  const id = S.queue[S.index];
  const t = S.byId.get(id);
  if (!t) return;
  if (N) {
    N.setQueue(metaList(S.queue), S.index, Math.round(startAt * 1000), !!autoplay);
    updateNowPlaying(t); saveState();
    return;
  }
  audio.src = `api/stream/${id}`;
  if (startAt) audio.addEventListener('loadedmetadata', () => { audio.currentTime = startAt; }, { once: true });
  if (autoplay) audio.play().catch(() => {});
  updateNowPlaying(t);
  saveState();
}

function next(auto = false) {
  if (!S.queue.length) return;
  if (N) return N.next();
  if (auto && S.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
  if (S.index < S.queue.length - 1) S.index++;
  else if (S.repeat === 'all' || !auto) S.index = 0;
  else { audio.pause(); audio.currentTime = 0; return; }
  loadCurrent(true);
}
function prev() {
  if (!S.queue.length) return;
  if (N) return N.prev();
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  S.index = S.index > 0 ? S.index - 1 : (S.repeat === 'all' ? S.queue.length - 1 : 0);
  loadCurrent(true);
}
function togglePlay() {
  if (S.index < 0) { if (S.songsSorted && S.songsSorted.length) playList(S.songsSorted, 0, true, { label: 'Toda a biblioteca' }); return; }
  if (N) return N.toggle();
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
function toggleShuffle() {
  if (S.index < 0) return;
  const cur = S.queue[S.index];
  S.shuffle = !S.shuffle;
  if (S.shuffle) {
    const rest = S.queue.filter((_, i) => i !== S.index);
    S.queue = [cur, ...shuffleArr(rest)]; S.index = 0;
    S.autoFrom = -1;
  } else {
    S.queue = S.original.slice(); S.index = Math.max(0, S.queue.indexOf(cur));
  }
  if (N) N.reorder(metaList(S.queue), S.index);
  updateToggles(); renderPanel(); saveState();
}
function cycleRepeat() {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat];
  if (N) N.setRepeat(S.repeat);
  updateToggles(); saveState();
  extendQueue();
  toast({ off: 'Repetir desativado', all: 'Repetir tudo', one: 'Repetir uma' }[S.repeat]);
}
function updateToggles() {
  $('#shuffleBtn').classList.toggle('on', S.shuffle);
  $('#repeatBtn').classList.toggle('on', S.repeat !== 'off');
  $('#repeatOne').classList.toggle('hidden', S.repeat !== 'one');
}

let countedId = null, lastAnimId = null;
function updateNowPlaying(t) {
  if (!t) return;
  if (t.id !== playing.id) trackChanged(t.id);
  $('#mini').classList.remove('hidden');
  document.body.classList.add('has-mini');
  for (const el of ['#miniCover', '#fullCover']) {
    const im = $(el); im.src = coverUrl(t.id); im.onerror = () => { im.onerror = null; im.src = BLANK; };
  }
  $('#miniTitle').textContent = $('#fullTitle').textContent = t.title;
  $('#miniArtist').textContent = t.artist;
  $('#fullArtist').textContent = `${t.artist} • ${t.album}`;
  $('#fullSrc').textContent = S.ctxLabel ? `Tocando de ${S.ctxLabel}` : 'Tocando agora';
  document.title = `${t.title} · ${t.artist}`;
  document.querySelectorAll('.row.current').forEach((r) => r.classList.remove('current'));
  document.querySelectorAll(`.row[data-id="${t.id}"]`).forEach((r) => r.classList.add('current'));
  tintFrom($('#fullCover'));
  updateLike();
  renderPanel();
  setTimeout(extendQueue, 300);
  // troca de música: capa e título entram com animação
  if (!reduceMotion && lastAnimId !== t.id) {
    lastAnimId = t.id;
    for (const el of [$('#fullCover'), $('.full-meta'), $('.mini-row .cover'), $('.mini-meta')]) {
      if (!el) continue;
      el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
    }
  }
  if (countedId !== t.id) {
    countedId = t.id;
    const plays = store.get('plays', {});
    plays[t.id] = (plays[t.id] || 0) + 1;
    store.set('plays', plays);
  }
  if (!N && 'mediaSession' in navigator) {
    const art = new URL(coverUrl(t.id), location.href).href;
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: [{ src: art, sizes: '512x512' }] });
  }
}

// cor de fundo do player a partir da capa
function tintFrom(im) {
  const set = (c) => $('#full').style.setProperty('--full-tint', c);
  const run = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 8, 8);
      const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4; set(`rgb(${(r / n) * 0.6 | 0},${(g / n) * 0.6 | 0},${(b / n) * 0.6 | 0})`);
    } catch { set('#2a2a2a'); }
  };
  if (im.complete && im.naturalWidth) run(); else { im.onload = run; set('#2a2a2a'); }
}

// ---- painel "A seguir" / "Relacionado" ----
function openPanel(which) {
  S.panel = which;
  if ($('#fullPanel').classList.contains('hidden')) openLayer('panel', $('#fullPanel'));
  renderPanel();
}
function renderPanel() {
  if ($('#fullPanel').classList.contains('hidden')) return;
  document.querySelectorAll('#panelTabs button').forEach((b) => b.classList.toggle('on', b.dataset.ft === S.panel));
  const body = $('#panelBody');
  const cur = S.byId.get(S.queue[S.index]);
  if (S.panel === 'queue') {
    const from = Math.max(0, S.index), ids = S.queue.slice(from, from + 200);
    const autoAt = S.autoFrom > from ? S.autoFrom : -1;
    body.innerHTML = `<div class="auto-row"><div><div class="t1">Reprodução automática</div><div class="t2">${(() => { const st = radioStyleText(); return st ? `Continua no estilo <b>${esc(st)}</b> quando a fila acaba` : 'Continua com músicas parecidas quando a fila acaba'; })()}</div></div>
        <button class="switch${S.autoplay ? ' on' : ''}" id="autoSw" role="switch" aria-checked="${S.autoplay}"><i></i></button></div>
      <div class="panel-note">Tocando de <b>${esc(S.ctxLabel || 'sua biblioteca')}</b> • ${plural(S.queue.length - from, 'música', 'músicas')}</div>` + ids.map((id, k) => {
      const t = S.byId.get(id); if (!t) return '';
      const div = from + k === autoAt ? `<div class="panel-note auto-div">Reprodução automática</div>` : '';
      return `${div}<div class="row${k === 0 ? ' current' : ''}" data-q="${from + k}"><span class="pic">${img(id)}<span class="eq"><i></i><i></i><i></i></span></span>
        <div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${esc(t.artist)}</div></div>
        ${k ? `<button class="icon-btn more" data-rm="${from + k}" aria-label="Tirar da fila">${ICON.remove}</button>` : ''}</div>`;
    }).join('') + (S.queue.length - from > 200 ? `<div class="panel-note">+ ${S.queue.length - from - 200} músicas</div>` : '') +
      (S.queue.length - from > 1 ? `<div style="padding:12px 16px"><button class="more-btn" id="qClear">Limpar fila</button></div>` : '');
    const qc = $('#qClear'); if (qc) qc.onclick = clearQueue;
    $('#autoSw').onclick = () => setAutoplay(!S.autoplay);
  } else {
    if (!cur) { body.innerHTML = ''; return; }
    const ar = S.artistByName.get(cur.artist);
    const same = ar ? ar.ids.filter((id) => id !== cur.id).slice(0, 20) : [];
    const genre = cur._style ? (S.byStyle.get(cur._style) || []).filter((id) => S.byId.get(id).artist !== cur.artist) : [];
    const rel = [...same, ...shuffleArr(genre.slice()).slice(0, 20)];
    body.innerHTML = rel.length ? `<div class="panel-note">Mais de <b>${esc(cur.artist)}</b>${genre.length ? ` e do estilo <b>${esc(styleLabel(cur))}</b>` : ''}</div>` +
      rel.map((id, i) => { const t = S.byId.get(id); return `<div class="row" data-rel="${i}">${img(id)}<div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${esc(t.artist)} • ${esc(t.album)}</div></div></div>`; }).join('')
      : '<div class="empty">Nada relacionado ainda.</div>';
    body._rel = rel;
  }
}
$('#panelBody').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-rm]');
  if (rm) {
    const i = +rm.dataset.rm, id = S.queue[i];
    S.queue.splice(i, 1);
    if (S.autoFrom > i) S.autoFrom--;
    if (N) N.removeItem(i);
    const oi = S.original.indexOf(id); if (oi >= 0) S.original.splice(oi, 1);
    renderPanel(); saveState(); return;
  }
  const row = e.target.closest('[data-q]');
  if (row) {
    S.index = +row.dataset.q;
    if (N) { N.skipTo(S.index); updateNowPlaying(S.byId.get(S.queue[S.index])); return; }
    return loadCurrent(true);
  }
  const rel = e.target.closest('[data-rel]');
  if (rel) {
    const cur = S.byId.get(S.queue[S.index]);
    playList($('#panelBody')._rel, +rel.dataset.rel, false, { label: cur ? `Relacionadas a ${cur.title}` : 'Relacionadas' });
  }
});
function clearQueue() {
  const cur = S.queue[S.index];
  S.autoFrom = -1;
  S.queue = cur ? [cur] : []; S.original = S.queue.slice(); S.index = cur ? 0 : -1;
  if (N) N.keepOnlyCurrent();
  renderPanel(); saveState();
}
document.querySelectorAll('[data-ft]').forEach((b) => (b.onclick = () => openPanel(b.dataset.ft)));
$('#panelClose').onclick = () => history.back();

// eventos do áudio
const seek = $('#seek');
let seeking = false, lastSave = 0;
function paintRange(r) { r.style.setProperty('--p', (r.value / r.max) * 100 + '%'); }
audio.addEventListener('play', () => { document.body.classList.add('playing'); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; });
audio.addEventListener('pause', () => { document.body.classList.remove('playing'); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; saveState(); });
audio.addEventListener('ended', () => next(true));
audio.addEventListener('error', () => {
  if (!audio.src || S.index < 0) return;
  toast('Não foi possível tocar este arquivo — pulando');
  setTimeout(() => next(true), 800);
});
function paintTime(c, d) {
  playing.pos = c || 0; if (d) playing.dur = d;
  $('#miniBar').style.width = d ? (c / d) * 100 + '%' : '0';
  $('#tCur').textContent = fmt(c); $('#tDur').textContent = fmt(d);
  if (!seeking && d) { seek.value = (c / d) * 1000; paintRange(seek); }
  if (!N && 'mediaSession' in navigator && d && isFinite(d) && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: audio.playbackRate }); } catch {}
  }
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); saveState(); }
}
audio.addEventListener('timeupdate', () => {
  if (N) return;
  paintTime(audio.currentTime, audio.duration || S.byId.get(S.queue[S.index])?.duration || 0);
});

// estado vindo do player nativo (Android)
let nativeDur = 0, nativePos = 0, lastNativeId = null;
window.__nativeState = (st) => {
  if (st.id && S.queue[st.i] !== st.id) { const k = S.queue.indexOf(st.id); if (k >= 0) st.i = k; }
  document.body.classList.toggle('playing', !!st.playing);
  if (st.id && st.id !== lastNativeId) {
    lastNativeId = st.id;
    S.index = st.i;
    updateNowPlaying(S.byId.get(st.id));
    saveState();
  } else S.index = st.i;
  nativeDur = (st.dur || 0) / 1000; nativePos = (st.pos || 0) / 1000;
  paintTime(nativePos, nativeDur || S.byId.get(st.id)?.duration || 0);
};
window.__nativeError = (msg) => toast(msg);
const curDur = () => (N ? nativeDur || S.byId.get(S.queue[S.index])?.duration || 0 : audio.duration || 0);
seek.addEventListener('input', () => { seeking = true; paintRange(seek); const d = curDur(); $('#tCur').textContent = fmt((seek.value / 1000) * d); });
seek.addEventListener('change', () => {
  const d = curDur();
  if (d) { if (N) N.seek(Math.round((seek.value / 1000) * d * 1000)); else audio.currentTime = (seek.value / 1000) * d; }
  seeking = false;
});
const vol = $('#volume');
vol.addEventListener('input', () => { audio.volume = vol.value / 100; paintRange(vol); store.set('volume', audio.volume); });

// controles na tela de bloqueio / fone bluetooth (navegador)
if (!N && 'mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch {} };
  h('play', () => audio.play()); h('pause', () => audio.pause());
  h('previoustrack', prev); h('nexttrack', () => next());
  h('seekto', (d) => { audio.currentTime = d.seekTime; });
  h('seekbackward', (d) => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); });
  h('seekforward', (d) => { audio.currentTime = audio.currentTime + (d.seekOffset || 10); });
}

// atalhos de teclado (no PC)
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.code === 'ArrowRight' && e.shiftKey) next();
  if (e.code === 'ArrowLeft' && e.shiftKey) prev();
});

function saveState() {
  store.set('state', { queue: S.queue, original: S.original, index: S.index, shuffle: S.shuffle, repeat: S.repeat, autoFrom: S.autoFrom, time: (N ? nativePos : audio.currentTime) || 0 });
}
function restoreState() {
  const st = store.get('state', null);
  const v = store.get('volume', 1);
  audio.volume = v; vol.value = Math.round(v * 100); paintRange(vol);
  S.ctxLabel = store.get('ctxLabel', '');
  if (N) return maybeRestore();
  if (!st || !st.queue) return;
  S.queue = st.queue.filter((id) => S.byId.has(id));
  S.original = (st.original || st.queue).filter((id) => S.byId.has(id));
  S.shuffle = !!st.shuffle; S.repeat = st.repeat || 'off';
  S.index = Math.min(st.index, S.queue.length - 1);
  S.autoFrom = st.autoFrom ?? -1;
  updateToggles();
  if (S.index >= 0) loadCurrent(false, st.time || 0);
}

// No app: se o player nativo já está tocando, adota a fila dele; senão retoma a última fila salva
let nativeQ = null, libLoaded = false, restored = false;
window.__nativeReady = (json) => { try { nativeQ = JSON.parse(json); } catch { nativeQ = { ids: [] }; } maybeRestore(); };
function maybeRestore() { if (N && libLoaded && nativeQ && !restored) { restored = true; doRestoreNative(); } }
function doRestoreNative() {
  const st = store.get('state', null);
  if (nativeQ.ids && nativeQ.ids.length) {
    S.queue = nativeQ.ids.slice();
    const orig = st && st.original && st.original.length >= S.queue.length ? st.original : S.queue;
    S.original = orig.slice();
    S.index = Math.max(0, nativeQ.index);
    S.repeat = nativeQ.repeat || 'off';
    S.shuffle = !!(st && st.shuffle);
    S.autoFrom = st && st.queue && st.queue.length === S.queue.length ? (st.autoFrom ?? -1) : -1;
    updateToggles();
    lastNativeId = S.queue[S.index];
    countedId = lastNativeId;
    updateNowPlaying(S.byId.get(lastNativeId) || meta(lastNativeId));
    return;
  }
  if (!st || !st.queue) return;
  S.queue = st.queue.filter((id) => S.byId.has(id));
  S.original = (st.original || st.queue).filter((id) => S.byId.has(id));
  S.shuffle = !!st.shuffle; S.repeat = st.repeat || 'off';
  S.index = Math.min(st.index, S.queue.length - 1);
  S.autoFrom = st.autoFrom ?? -1;
  updateToggles();
  N.setRepeat(S.repeat);
  if (S.index >= 0) { countedId = S.queue[S.index]; loadCurrent(false, st.time || 0); }
}

// ---------------- configurações do app ----------------
function settingsSheet(first) {
  let c = {};
  try { c = JSON.parse(N.getConfig()); } catch {}
  sheet('Servidor', '', [], `<form id="cfgForm">
      <label class="lbl">Endereço em casa</label>
      <input type="text" id="cfgHome" placeholder="192.168.0.249:4600" value="${esc(c.home || '')}" autocapitalize="off" autocorrect="off">
      <label class="lbl">Endereço fora de casa (Tailscale)</label>
      <input type="text" id="cfgRemote" placeholder="100.x.x.x:4600" value="${esc(c.remote || '')}" autocapitalize="off" autocorrect="off">
      <p class="t2">${first ? 'Confira o endereço do seu Sonora.' : `Conectado agora em: <b>${esc(c.active || 'nenhum')}</b>`}<br>O app tenta o de casa primeiro e, se não achar, usa o do Tailscale.</p>
      <button class="pill white" type="submit">Salvar</button>
      ${S.downloads.size ? `<button class="pill" type="button" id="cfgClear" style="color:var(--accent)">Apagar todos os downloads (${S.downloads.size})</button>` : ''}
    </form>`, (b) => {
    b.querySelector('#cfgForm').onsubmit = async (e) => {
      e.preventDefault();
      N.setConfig(JSON.stringify({ home: b.querySelector('#cfgHome').value, remote: b.querySelector('#cfgRemote').value }));
      closeSheet();
      toast('Conectando…');
      try { await loadLibrary(); toast(S.offline ? 'Servidor não encontrado' : 'Conectado'); } catch (err) { if (err.message !== 'login') toast(err.message); }
    };
    const clr = b.querySelector('#cfgClear');
    if (clr) clr.onclick = () => { if (window.confirm('Apagar todas as músicas baixadas do celular?')) { N.clearDownloads(); closeSheet(); } };
  });
}

// ---------------- gestos ----------------
(function swipeDownToClose() {
  const full = $('#full');
  let y0 = null, x0 = 0, dy = 0, t0 = 0;
  full.addEventListener('touchstart', (e) => {
    if (!$('#fullPanel').classList.contains('hidden') || e.target.closest('input')) { y0 = null; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0; t0 = Date.now();
    full.style.transition = 'none';
  }, { passive: true });
  full.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    dy = e.touches[0].clientY - y0;
    if (Math.abs(e.touches[0].clientX - x0) > Math.abs(dy) && dy < 30) return;
    if (dy > 0) full.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  full.addEventListener('touchend', () => {
    if (y0 === null) return;
    y0 = null;
    const fast = dy > 60 && Date.now() - t0 < 250;
    full.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1)';
    if (dy > 140 || fast) {
      full.style.transform = 'translateY(100%)';
      full.dataset.swiped = '1';
      setTimeout(() => history.back(), 200);
    } else full.style.transform = '';
  });
})();
(function swipeMini() {
  const row = $('.mini-row');
  let x0 = null, dx = 0;
  row.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; dx = 0; row.style.transition = 'none'; }, { passive: true });
  row.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    dx = e.touches[0].clientX - x0;
    row.style.transform = `translateX(${dx}px)`; row.style.opacity = String(1 - Math.min(Math.abs(dx) / 260, 0.6));
  }, { passive: true });
  row.addEventListener('touchend', () => {
    if (x0 === null) return;
    x0 = null;
    row.style.transition = 'transform .2s ease, opacity .2s ease';
    if (Math.abs(dx) > 80) {
      const dir = dx < 0 ? -1 : 1;
      row.style.transform = `translateX(${dir * 110}%)`; row.style.opacity = '0';
      setTimeout(() => {
        if (dir < 0) next(); else prev();
        row.style.transition = 'none'; row.style.transform = `translateX(${-dir * 40}%)`;
        void row.offsetWidth;
        row.style.transition = 'transform .25s ease, opacity .25s ease';
        row.style.transform = ''; row.style.opacity = '';
      }, 180);
    } else { row.style.transform = ''; row.style.opacity = ''; }
  });
})();

// ---------------- botões gerais ----------------
$('#miniPlay').onclick = $('#playBtn').onclick = togglePlay;
$('#miniNext').onclick = $('#nextBtn').onclick = () => next();
$('#prevBtn').onclick = prev;
$('#shuffleBtn').onclick = toggleShuffle;
$('#repeatBtn').onclick = cycleRepeat;
$('#likeBtn').onclick = () => { const id = S.queue[S.index]; if (id) toggleLike(id); };
$('#miniOpen').onclick = $('#miniCover').onclick = () => openLayer('full', $('#full'));
$('#fullClose').onclick = () => history.back();
$('#fullMore').onclick = () => { const id = S.queue[S.index]; if (id) trackMenu(id); };
$('#fullArtist').onclick = () => { const t = S.byId.get(S.queue[S.index]); if (t) goFromLayer({ type: 'artist', name: t.artist }); };
$('#backBtn').onclick = () => history.back();
$('#searchBtn').onclick = openSearch;
$('#menuBtn').onclick = mainMenu;
document.querySelectorAll('#nav button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

let searchT;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchT);
  searchT = setTimeout(() => { S.query = e.target.value.trim(); render(); }, 160);
});
$('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') { saveSearch(S.query); e.target.blur(); } });

function uploadPick() { if (N) N.pickUpload(); else $('#fileInput').click(); }
window.__nativeUpload = (n, err) => {
  if (err) toast('Falha no envio: ' + err);
  else { toast(`${n} arquivo(s) enviados`); pollScan(); }
};
window.__nativeUploadProgress = (txt) => { const st = $('#status'); st.classList.remove('hidden'); st.textContent = txt; };
$('#fileInput').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const fd = new FormData();
  files.forEach((f) => fd.append('files', f, f.name));
  const xhr = new XMLHttpRequest();
  const st = $('#status');
  st.classList.remove('hidden');
  xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) st.textContent = `Enviando ${files.length} arquivo(s)… ${Math.round((ev.loaded / ev.total) * 100)}%`; };
  xhr.onload = () => {
    if (xhr.status === 401) return showLogin();
    let r = {}; try { r = JSON.parse(xhr.responseText); } catch {}
    toast(`${r.received || 0} arquivo(s) enviados`);
    pollScan();
  };
  xhr.onerror = () => { st.classList.add('hidden'); toast('Falha no envio'); };
  xhr.open('POST', 'api/upload');
  xhr.send(fd);
});

// ---------------- login ----------------
let authMode = 'login';
function showLogin(mode) {
  if (mode) authMode = mode;
  const setup = authMode === 'setup';
  $('#loginSub').textContent = setup ? 'Bem-vindo! Crie o administrador do Sonora.' : 'Entre com seu usuário';
  $('#loginName').classList.toggle('hidden', !setup);
  $('#loginPass2').classList.toggle('hidden', !setup);
  $('#loginPass').autocomplete = setup ? 'new-password' : 'current-password';
  $('#loginBtn').textContent = setup ? 'Criar e entrar' : 'Entrar';
  $('#login').classList.remove('hidden');
  setTimeout(() => (setup ? $('#loginName') : $('#loginUser')).focus(), 50);
}
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  const err = $('#loginErr');
  err.textContent = '';
  const username = $('#loginUser').value.trim(), password = $('#loginPass').value;
  try {
    let r;
    if (authMode === 'setup') {
      if (password !== $('#loginPass2').value) { err.textContent = 'As senhas não são iguais'; return; }
      r = await api('setup', { method: 'POST', body: { name: $('#loginName').value, username, password }, raw: true });
    } else {
      r = await api('login', { method: 'POST', body: { username, password }, raw: true });
    }
    if (S.uid && S.uid !== r.user.id) { gstore.set('user', r.user); return location.reload(); }
    setUser(r.user);
    $('#login').classList.add('hidden');
    $('#loginPass').value = ''; $('#loginPass2').value = '';
    if (!started) start();
    else refreshLibrary();
    pullData();
  } catch (e2) { err.textContent = e2.message; }
};
$('#loginSrv').onclick = () => { if (N) settingsSheet(true); };

// ---------------- início ----------------
let started = false;
async function start() {
  started = true;
  S.sort = store.get('sort', 'recent');
  S.autoplay = store.get('autoplay', true);
  if (N) {
    try { applyDownloads(N.downloads()); } catch {}
    // abre na hora com a biblioteca guardada no celular e a última música; atualiza com o servidor em seguida
    try {
      const lib = JSON.parse(N.cachedLibrary() || 'null');
      const pls = JSON.parse(N.cachedPlaylists() || '[]');
      if (lib && lib.tracks && lib.tracks.length) {
        applyLibrary(lib.tracks, pls);
        libLoaded = true;
        restoreState();
        refreshLibrary();
        return;
      }
    } catch {}
  }
  try {
    await loadLibrary();
    libLoaded = true;
    restoreState();
  } catch (err) {
    if (err.message !== 'login') {
      view.innerHTML = `<div class="empty"><strong>Não consegui falar com o servidor</strong>${esc(err.message)}${N ? `<br><button class="pill white" id="cfgOpen">${ICON.server} Configurar servidor</button>` : ''}</div>`;
      if (N) $('#cfgOpen').onclick = () => settingsSheet(true);
    }
  }
}
// quem está usando? (no app, abre na hora com o último usuário e confere com o servidor em seguida)
function afterAuth(a) {
  if (!a) { if (!started) { if (S.user) start(); else showLogin('login'); } return; } // sem conexão
  if (a.setup) return showLogin('setup');
  if (!a.user) return showLogin('login');
  if (S.uid && S.uid !== a.user.id) { gstore.set('user', a.user); return location.reload(); }
  setUser(a.user);
  if (!started) start();
  pullData();
}
(async () => {
  const u = gstore.get('user', null);
  if (u && u.id) setUser(u);
  const authP = api('auth', { raw: true }).catch(() => null);
  if (N && S.user) start();
  afterAuth(await authP);
})();
