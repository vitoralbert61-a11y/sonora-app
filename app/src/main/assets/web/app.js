/* Sonora — interface do player (visual inspirado em apps de streaming) */
'use strict';

const $ = (s) => document.querySelector(s);
// dois elementos de áudio no navegador: um toca, o outro entra na transição suave (crossfade)
const A1 = $('#audio'), A2 = $('#audio2');
let audio = A1;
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
const SYNC_KEYS = ['plays', 'recent', 'searches', 'tastes'];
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
  for (const k of SYNC_KEYS) {
    const v = store.get(k, k === 'plays' ? {} : k === 'tastes' ? null : []);
    if (v !== null) body[k] = v;
  }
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
  // estilos preferidos: vale a escolha mais nova (feita neste ou em outro aparelho)
  const tl = store.get('tastes', null), tr = d.tastes;
  if (tr && Array.isArray(tr.styles) && (!tl || (tr.at || 0) > (tl.at || 0))) { gstore.set(ukey('tastes'), tr); changed = true; }
  else if (tl && (!tr || (tl.at || 0) > (tr.at || 0))) markSync();
  tastesPulled = true;
  gstore.set(ukey('plays'), plays); gstore.set(ukey('recent'), rec.slice(0, 24)); gstore.set(ukey('searches'), srch);
  // o que só este aparelho tinha sobe para o servidor
  const local = JSON.stringify([Object.keys(plays).length, rec.length]), remote = JSON.stringify([Object.keys(d.plays || {}).length, (d.recent || []).length]);
  if (local !== remote) markSync();
  if (changed && S.tab === 'home' && !S.stack.length && libLoaded) { buildQuickPicks(); render(); }
  maybeAskTastes();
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
  eq: '<svg viewBox="0 0 24 24"><path d="M5 4v9M5 17v3M12 4v3M12 11v9M19 4v11M19 19v1"/><circle cx="5" cy="15" r="2"/><circle cx="12" cy="9" r="2"/><circle cx="19" cy="17" r="2"/></svg>',
  palette: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.4-9-7.4z"/><circle cx="7.5" cy="11" r="1.2" class="fill"/><circle cx="10.5" cy="7.5" r="1.2" class="fill"/><circle cx="15" cy="7.8" r="1.2" class="fill"/></svg>',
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
const { STYLES, STYLE_NAME, styleText, styleFromArtist, styleFromTitle, styleFromTag, styleFromName, styleOf, styleInfo, artistParts } = window.Estilos;
function computeStyles(tracks) {
  const byArtist = new Map();
  const over = store.get('styleFix', {}); // estilos corrigidos pela pessoa (no menu da música)
  for (const t of tracks) {
    const info = over[t.id] && STYLE_NAME[over[t.id]] ? { style: over[t.id], src: 'user' } : styleInfo(t);
    const s = info.style;
    t._style = s; t._styleSrc = info.src;
    if (s) {
      // artista e pasta contam mais para decidir "o estilo do artista"
      const w = info.src === 'artist' || info.src === 'folder' || info.src === 'user' ? 3 : 1;
      for (const a of new Set([t.artist, t.albumArtist, ...artistParts(t.artist)].filter(Boolean))) {
        if (!byArtist.has(a)) byArtist.set(a, new Map());
        const m = byArtist.get(a); m.set(s, (m.get(s) || 0) + w);
      }
    }
  }
  // músicas sem nada: herdam o estilo mais comum do artista
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  S.artistStyle = new Map([...byArtist].map(([a, m]) => [a, top(m)]));
  for (const t of tracks) {
    if (t._style) continue;
    const m = byArtist.get(t.artist) || byArtist.get(t.albumArtist) || artistParts(t.artist).map((p) => byArtist.get(p)).find(Boolean);
    if (m) { t._style = top(m); t._styleSrc = 'inherit'; }
  }
  S.byStyle = new Map();
  for (const t of tracks) if (t._style) { if (!S.byStyle.has(t._style)) S.byStyle.set(t._style, []); S.byStyle.get(t._style).push(t.id); }
}
// uma cor fixa para cada estilo (cartões, prateleiras e tela de escolha)
const STYLE_HUE = { flashback: 318, rock: 6, rock_classico: 22, sertanejo: 34, nordeste: 44, pagode: 152, axe: 50, mpb: 96, rap_br: 262, rap: 238, reggae: 128,
  latina: 346, eletronica: 190, pop: 332, rnb: 278, jazz: 214, classica: 202, country: 28, gospel: 224, infantil: 170, funk: 300, phonk: 254 };
const styleHue = (st) => STYLE_HUE[st] ?? hue(st);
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

// ---- estilos preferidos de cada pessoa ----
// store 'tastes': { styles: [ids], at } — escolhidos no primeiro login e no menu "Meus estilos".
// Sem escolha (ou "Pular"), vale a biblioteca inteira; mas cada lista continua sendo de UM estilo só.
let tastesPulled = false;
/** Músicas que são mesmo desse estilo (sem as de pista fraca e sem os artistas que a pessoa tirou). */
function stylePool(st) {
  const bl = styleBlocked(st);
  return (S.byStyle?.get(st) || []).filter((id) => fitsStyle(S.byId.get(id), st, bl));
}
/** Estilos que dá para escolher: os que existem na biblioteca, do maior para o menor. */
function libraryStyles() {
  const blocked = new Set(S.blockedStyles || []);
  return [...(S.byStyle?.keys() || [])].filter((st) => STYLE_NAME[st] && !blocked.has(st) && S.byStyle.get(st).filter((id) => fitsStyle(S.byId.get(id), st)).length >= 3)
    .sort((a, b) => S.byStyle.get(b).length - S.byStyle.get(a).length);
}
/** Estilos escolhidos que existem na biblioteca, ou null se a pessoa não escolheu. */
function myStyles() {
  const t = store.get('tastes', null);
  if (!t || !t.styles || !t.styles.length) return null;
  const lib = new Set(libraryStyles());
  const l = t.styles.filter((st) => lib.has(st));
  return l.length ? new Set(l) : null;
}
const mainStyle = (name) => (S.artistStyle && S.artistStyle.get(name)) || null;

// escolhas rápidas: uma lista por estilo (nunca misturadas); metade dos artistas que você mais ouve, metade surpresa
function buildQuickPicks() {
  const plays = store.get('plays', {});
  const artistScore = new Map();
  for (const [id, n] of Object.entries(plays)) { const t = S.byId.get(id); if (t) artistScore.set(t.artist, (artistScore.get(t.artist) || 0) + n); }
  const pick = (pool, n) => {
    const fav = shuffleArr(pool.filter((id) => artistScore.has(S.byId.get(id).artist))).slice(0, n / 2);
    const rest = shuffleArr(pool.filter((id) => !fav.includes(id))).slice(0, n - fav.length);
    return shuffleArr([...fav, ...rest]);
  };
  const chosen = S.homeChip && Object.keys(STYLE_NAME).find((k) => STYLE_NAME[k] === S.homeChip && S.byStyle.has(k));
  const list = chosen ? [chosen] : S.homeChip ? [] : topStyles(4);
  S.qpBy = list.map((st) => ({ st, ids: pick(stylePool(st), chosen ? 20 : 12) })).filter((x) => x.ids.length);
  // biblioteca sem estilo reconhecido (ou filtro por um gênero solto): uma lista só
  S.qp = S.qpBy.length ? [] : pick(S.homeChip ? (S.genres.find((g) => g.name === S.homeChip)?.ids || []) : S.tracks.map((t) => t.id), 20);
}

function topArtists(n) {
  const plays = store.get('plays', {});
  const mine = myStyles();
  const score = new Map();
  for (const [id, c] of Object.entries(plays)) { const t = S.byId.get(id); if (t) score.set(t.artist, (score.get(t.artist) || 0) + c); }
  return S.artists.filter((a) => !mine || mine.has(mainStyle(a.name)))
    .sort((a, b) => (score.get(b.name) || 0) - (score.get(a.name) || 0) || b.ids.length - a.ids.length).slice(0, n);
}

// mix de um artista: músicas dele + de outros artistas do MESMO estilo (nunca de estilos parecidos)
function mixFor(name) {
  const ar = S.artistByName.get(name);
  if (!ar) return [];
  const st = mainStyle(name);
  const own = shuffleArr(ar.ids.filter((id) => !st || S.byId.get(id)._style === st)).slice(0, 18);
  let others = st ? stylePool(st).filter((id) => S.byId.get(id).artist !== name) : [];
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
  setTimeout(maybeAskTastes, 0);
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
  if (Array.isArray(lib.blockedStyles)) S.blockedStyles = lib.blockedStyles;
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
// tela larga (computador, tablet deitado): menu ao lado e a fila sempre aberta dentro do player
const wideMq = window.matchMedia ? window.matchMedia('(min-width: 900px)') : { matches: false };
const fullOpen = () => layers.some((l) => l.name === 'full');
const lockScroll = () => document.documentElement.classList.toggle('locked', layers.some((l) => l.name === 'full' || l.name === 'tastes'));
function openLayer(name, el) {
  clearTimeout(el._closeT);
  el.classList.remove('hidden', 'closing');
  el.style.transform = ''; el.style.transition = '';
  layers.push({ name, el }); history.pushState({ layer: name }, '');
  lockScroll();
  if (name === 'full' && wideMq.matches) renderPanel();
  document.body.classList.toggle('sheet-open', layers.some((l) => l.name === 'sheet'));
}
function goFromLayer(v) {
  while (layers.length) closeTopLayer();
  S.stack.push(v); history.replaceState({ v: S.stack.length }, ''); navDir = 'push'; render(); window.scrollTo(0, 0);
}
function closeTopLayer() {
  const l = layers.pop();
  if (!l) return;
  lockScroll();
  const el = l.el;
  if (l.name === 'sheet' && sheetOnClose) { const f = sheetOnClose; sheetOnClose = null; f(); }
  document.body.classList.toggle('sheet-open', layers.some((x) => x.name === 'sheet'));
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
  requestAnimationFrame(shelfArrows);
  const top = S.stack[S.stack.length - 1];
  $('#backBtn').classList.toggle('hidden', !top);
  $('#top').classList.toggle('clear', top ? ['artist', 'album', 'playlist'].includes(top.type) : S.tab === 'home');
  document.documentElement.classList.toggle('at-home', !top && S.tab === 'home');
  onTopScroll();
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
function onTopScroll() { $('#top').classList.toggle('scrolled', window.scrollY > (S.stack.length ? 140 : 24)); }
window.addEventListener('scroll', onTopScroll, { passive: true });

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
    <div class="shelf-side">${o.more ? `<button class="more-btn" ${o.more}>${o.moreLabel || 'Mais'}</button>` : ''}
      <span class="sh-nav"><button class="sh-btn" data-sh="-1" aria-label="Voltar"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><button class="sh-btn" data-sh="1" aria-label="Avançar"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></span></div></div>
    <div class="hscroll ${o.cls || ''}">${inner}</div></section>`;
}
// no computador não há dedo para arrastar: as prateleiras que passam da tela ganham setas
function shelfArrows() {
  if (!wideMq.matches) return;
  view.querySelectorAll('.shelf').forEach((sh) => {
    const h = sh.querySelector('.hscroll'), nav = sh.querySelector('.sh-nav');
    if (!h || !nav) return;
    const max = h.scrollWidth - h.clientWidth;
    nav.classList.toggle('on', max > 8);
    const upd = () => { nav.children[0].disabled = h.scrollLeft < 8; nav.children[1].disabled = h.scrollLeft > h.scrollWidth - h.clientWidth - 8; };
    upd(); h.onscroll = upd;
  });
}
window.addEventListener('resize', shelfArrows);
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
/** Prateleira de músicas de UM estilo: tocar qualquer uma continua só nesse estilo. */
function styleShelf({ st, ids }) {
  const label = `${STYLE_NAME[st]} para você`;
  const ctx = reg(ids, { type: 'qp', label });
  const cols = [];
  for (let i = 0; i < ids.length; i += 4) cols.push(`<div class="qp-col">${ids.slice(i, i + 4).map((id, k) => trackRow(S.byId.get(id), i + k, ctx)).join('')}</div>`);
  return `<div class="st-shelf" style="--h:${styleHue(st)}">${shelf(STYLE_NAME[st], cols.join(''), { kicker: 'Para você', more: `data-stylemix="${esc(st)}"`, moreLabel: 'Tocar mix' })}</div>`;
}
function renderHome() {
  const mine = myStyles();
  const chips = mine ? topStyles(20).map((st) => ({ name: STYLE_NAME[st] })) : S.genres.filter((g) => !(S.blockedStyles || []).some((b) => STYLE_NAME[b] === g.name)).slice(0, 8);
  if (S.homeChip && !chips.some((g) => g.name === S.homeChip)) { S.homeChip = ''; buildQuickPicks(); }
  const recents = store.get('recent', []).map(recentTile).filter(Boolean).slice(0, 16);
  const pool = S.homeChip ? new Set(S.genres.find((g) => g.name === S.homeChip)?.ids || []) : null;
  // álbum entra se a maior parte dele for dos estilos da pessoa
  const albumOk = (a) => (pool ? a.ids.some((id) => pool.has(id)) : !mine || a.ids.filter((id) => mine.has(S.byId.get(id)._style)).length * 2 >= a.ids.length);
  const albums = S.albums.filter(albumOk).sort((a, b) => b.mtime - a.mtime).slice(0, 16);
  const ranked = topArtists(Infinity).filter((ar) => !pool || ar.ids.some((id) => pool.has(id)));
  const artists = ranked.slice(0, 12), mixes = ranked.slice(0, 6);
  const on = (k) => homeSection(k);
  const styleQp = on('qp') ? S.qpBy.map(styleShelf) : [];
  let plainQp = '';
  if (on('qp') && S.qp.length) {
    const cols = [], ctx = reg(S.qp, { type: 'qp', label: 'Escolhas rápidas' });
    for (let i = 0; i < S.qp.length; i += 4) cols.push(`<div class="qp-col">${S.qp.slice(i, i + 4).map((id, k) => trackRow(S.byId.get(id), i + k, ctx)).join('')}</div>`);
    plainQp = shelf('Escolhas rápidas', cols.join(''), { kicker: 'Comece a ouvir com uma música', more: 'id="qpPlay"', moreLabel: 'Tocar tudo' });
  }
  const pls = S.playlists.filter((p) => p.trackIds.length);
  const styleMixes = topStyles(20).filter((st) => !S.homeChip || STYLE_NAME[st] === S.homeChip);
  const cur = S.byId.get(S.queue[S.index]);
  const canPick = libraryStyles().length >= 2;
  view.innerHTML =
    `<div class="greet"><div class="greet-hi">${greeting()}${S.user ? ', ' + esc(firstName(S.user.name)) : ''}</div></div>` +
    (isDemo() ? `<button class="demo-note" id="demoNote">${ICON.server}<span><b>Modo demonstração.</b> Você está ouvindo músicas de exemplo. Toque aqui para conectar o seu servidor Sonora.</span></button>` : '') +
    (chips.length ? `<div class="chips" id="homeChips"><button class="chip${!S.homeChip ? ' on' : ''}" data-chip="">Tudo</button>${chips.map((g) => `<button class="chip${S.homeChip === g.name ? ' on' : ''}" data-chip="${esc(g.name)}">${esc(g.name)}</button>`).join('')}${canPick ? `<button class="chip chip-edit" id="editTastes">${ICON.edit}Meus estilos</button>` : ''}</div>` : '') +
    (cur && on('continue') && !S.homeChip ? `<section class="cont" id="contCard">${img(cur.id, 'cont-pic')}
      <div class="cont-meta"><div class="kicker">Continuar ouvindo</div><div class="t1">${esc(cur.title)}</div><div class="t2">${esc(cur.artist)}${S.ctxLabel ? ' • ' + esc(S.ctxLabel) : ''}</div>
      <div class="cont-bar"><i style="width:${playing.dur ? Math.min(100, (playing.pos / playing.dur) * 100) : 0}%"></i></div></div>
      <button class="play-big sm play" id="contPlay" aria-label="Tocar"><svg viewBox="0 0 24 24"><path class="fill ico-play" d="M8 5l12 7-12 7z"/><path class="fill ico-pause" d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg></button></section>` : '') +
    (styleMixes.length && on('styles') ? shelf(mine ? 'Seus estilos' : 'Mixes por estilo', styleMixes.map(tileStyle).join(''), { kicker: 'Um mix para cada um' }) : '') +
    plainQp + (styleQp[0] || '') +
    (recents.length && on('again') && !S.homeChip ? shelf('Ouvir de novo', `<div class="again">${recents.join('')}</div>`) : '') +
    (styleQp[1] || '') +
    (mixes.length && on('mixes') ? shelf('Mixes para você', mixes.map(tileMix).join('')) : '') +
    (styleQp[2] || '') +
    (albums.length && on('albums') ? shelf('Adicionados recentemente', albums.map(tileAlbum).join(''), { more: 'data-goto="albums"' }) : '') +
    (styleQp[3] || '') +
    (artists.length && on('artists') ? shelf('Seus artistas', artists.map(tileArtist).join(''), { more: 'data-goto="artists"' }) : '') +
    (pls.length && on('playlists') && !S.homeChip ? shelf('Suas playlists', pls.map(tilePlaylist).join(''), { more: 'data-goto="playlists"' }) : '') +
    `<div class="home-edit"><button class="more-btn" id="homeEdit">${ICON.edit} Personalizar o Início</button></div>`;
  $('#homeEdit').onclick = () => lookSheet(true);
  const dn = $('#demoNote');
  if (dn) dn.onclick = () => settingsSheet(false);
  const cc = $('#contCard');
  if (cc) cc.onclick = (e) => { if (e.target.closest('#contPlay')) togglePlay(); else openLayer('full', $('#full')); };
  const qpBtn = $('#qpPlay');
  if (qpBtn) qpBtn.onclick = () => playList(S.qp, 0, false, { type: 'qp', label: 'Escolhas rápidas' });
  const hc = $('#homeChips');
  if (hc) hc.onclick = (e) => {
    if (e.target.closest('#editTastes')) return openTastes(false);
    const c = e.target.closest('[data-chip]'); if (!c) return;
    S.homeChip = c.dataset.chip; buildQuickPicks(); render();
  };
}

// ---- peças novas do Início ----
const HOME_SECTIONS = [['continue', 'Continuar ouvindo'], ['qp', 'Escolhas rápidas'], ['again', 'Ouvir de novo'], ['styles', 'Mixes por estilo'],
  ['mixes', 'Mixes para você'], ['albums', 'Adicionados recentemente'], ['artists', 'Seus artistas'], ['playlists', 'Suas playlists']];
const homeSection = (k) => store.get('homeOff', []).indexOf(k) < 0;
function greeting() { const h = new Date().getHours(); return h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
const firstName = (n) => String(n || '').trim().split(/\s+/)[0];
/** Estilos do Início: os escolhidos pela pessoa (ou todos), começando pelos que ela mais ouve. */
function topStyles(n) {
  if (!S.byStyle) return [];
  const plays = store.get('plays', {});
  const mine = myStyles();
  const score = new Map(libraryStyles().filter((st) => !mine || mine.has(st)).map((st) => [st, S.byStyle.get(st).reduce((a, id) => a + (plays[id] || 0), 0)]));
  return [...score.keys()].sort((a, b) => score.get(b) - score.get(a) || S.byStyle.get(b).length - S.byStyle.get(a).length).slice(0, n);
}
/** Capas de álbuns diferentes de um estilo (as 3 primeiras viram o leque do cartão). */
function stylePics(st, n = 3) {
  const seen = new Set(), out = [];
  for (const id of S.byStyle.get(st) || []) { const k = S.byId.get(id)._album; if (!seen.has(k)) { seen.add(k); out.push(id); if (out.length >= n) break; } }
  return out;
}
const fanHtml = (st) => `<div class="fan">${stylePics(st).map((id) => img(id)).join('')}</div>`;
function tileStyle(st) {
  return `<div class="tile stile" data-stylemix="${esc(st)}" style="--h:${styleHue(st)}">${fanHtml(st)}
    <div class="lab"><small>Mix</small>${esc(STYLE_NAME[st])}</div></div>`;
}
function playStyleMix(st) {
  const ids = shuffleArr(stylePool(st)).slice(0, 80);
  if (ids.length) playList(ids, 0, false, { type: 'style', name: st, label: `Mix ${STYLE_NAME[st]}` });
}

function recentTile(r) {
  if (r.type === 'style') return S.byStyle && S.byStyle.has(r.name) ? tileStyle(r.name) : null;
  if (r.type === 'album') { const a = S.albumByKey.get(r.key); return a && tileAlbum(a); }
  if (r.type === 'artist') { const ar = S.artistByName.get(r.name); return ar && tileArtist(ar); }
  if (r.type === 'playlist') { const p = S.playlists.find((x) => x.id === r.id); return p && tilePlaylist(p); }
  if (r.type === 'mix') { const ar = S.artistByName.get(r.name); return ar && tileMix(ar); }
  return null;
}
function addRecent(ctx) {
  if (!ctx || !['album', 'artist', 'playlist', 'mix', 'style'].includes(ctx.type)) return;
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
  const moods = (list, kind) => `<div class="mood-grid">${list.map((g) => {
    const st = kind === 'genre' ? Object.keys(STYLE_NAME).find((k) => STYLE_NAME[k] === g.name) : null;
    return `<button class="mood" style="--h:${st ? styleHue(st) : hue(g.name)}" data-filter="${kind}" data-value="${esc(kind === 'genre' ? g.name : g.d)}"><span>${esc(g.name)}</span>${img(g.ids[0])}</button>`;
  }).join('')}</div>`;
  view.innerHTML = `<div class="explore-btns">
      <button id="exNew">${ICON.spark}Novidades</button>
      <button id="exTop">${ICON.clock}Mais tocadas</button>
      <button id="exAll">${ICON.shuffle}Tudo aleatório</button>
    </div>` +
    (albums.length ? shelf('Novos na biblioteca', albums.map(tileAlbum).join('')) : '') +
    (S.genres.length ? `<div class="section-title">Gêneros</div>${moods(S.genres, 'genre')}` : '') +
    (S.decades.length ? `<div class="section-title">Décadas</div>${moods(S.decades, 'decade')}` : '') +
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
  const ar0 = e.target.closest('[data-sh]');
  if (ar0) { const h = ar0.closest('.shelf').querySelector('.hscroll'); h.scrollBy({ left: +ar0.dataset.sh * h.clientWidth * 0.85, behavior: 'smooth' }); return; }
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
  const sm = e.target.closest('[data-stylemix]');
  if (sm) return playStyleMix(sm.dataset.stylemix);
  const mx = e.target.closest('[data-mix]');
  if (mx) return playMix(mx.dataset.mix);
  const f = e.target.closest('[data-filter]');
  if (f) return go({ type: 'list', kind: f.dataset.filter, value: f.dataset.value, title: f.textContent.trim() });
  const g = e.target.closest('[data-goto]');
  if (g) { S.libTab = g.dataset.goto; S.sort = g.dataset.goto === 'playlists' ? S.sort : 'recent'; setTab('library'); }
});

// ---------------- menus (bottom sheet) ----------------
let sheetActions = [];
let sheetOnClose = null;
function sheet(title, headHtml, items, bodyHtml = '', bind, onClose = null) {
  const prevClose = sheetOnClose;
  sheetOnClose = onClose;
  if (prevClose && prevClose !== onClose) prevClose();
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
  const radioSt = S.autoFrom >= 0 ? [...radioProfile().share.keys()][0] : null;
  if (radioSt && S.queue.indexOf(id, S.autoFrom) >= 0) {
    items.push(['nofit', `Não tocar ${t.artist} no mix de ${STYLE_NAME[radioSt]}`, ICON.remove, () => notThisStyle(t, radioSt)]);
  }
  items.push(['style', `Estilo: ${STYLE_NAME[t._style] || 'sem estilo'} — corrigir`, ICON.eq, () => fixStyleSheet(t), true]);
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

function notThisStyle(t, st) {
  blockInStyle(st, t.artist);
  const from = Math.max(S.autoFrom, S.index + 1);
  for (let i = S.queue.length - 1; i >= from; i--) {
    if (S.byId.get(S.queue[i])?.artist === t.artist) { if (N) N.removeItem(i); S.queue.splice(i, 1); }
  }
  if (S.queue[S.index] === t.id && S.index >= S.autoFrom) next();
  extendQueue(); renderPanel(); saveState();
  toast(`Ok, ${t.artist} não entra mais no mix de ${STYLE_NAME[st]}`);
}
// corrigir o estilo de uma música: administrador move o arquivo para a pasta certa (vale para todos);
// os outros usuários corrigem só para si
function fixStyleSheet(t) {
  const opts = STYLES.filter(([id, name]) => name).map(([id, name]) => `<option value="${id}" ${t._style === id ? 'selected' : ''}>${esc(name)}</option>`).join('');
  sheet('Estilo da música', `${img(t.id)}<div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${esc(t.artist)} • hoje: ${esc(STYLE_NAME[t._style] || 'sem estilo')}</div></div>`, [],
    `<form id="fixForm" class="sheet-pad">
      <label class="lbl">Estilo certo</label><select id="fixSel">${opts}</select>
      <label class="chk"><input type="checkbox" id="fixArtist" checked> Todas as músicas de ${esc(t.artist)}</label>
      <p class="t2">${isAdmin() ? 'O arquivo vai para a pasta desse estilo no servidor (vale para todos os usuários).' : 'A correção vale para você.'}</p>
      <p class="err"></p>
      <button class="pill white" type="submit">Salvar</button>
    </form>`, (b) => {
      b.querySelector('#fixForm').onsubmit = async (e) => {
        e.preventDefault();
        const st = b.querySelector('#fixSel').value;
        const all = b.querySelector('#fixArtist').checked;
        const ids = all ? (S.artistByName.get(t.artist)?.ids || [t.id]) : [t.id];
        const fix = store.get('styleFix', {});
        for (const id of ids) fix[id] = st;
        store.set('styleFix', fix);
        if (isAdmin()) {
          try {
            const r = await api('tracks/style', { method: 'POST', body: { ids, style: st } });
            // o arquivo mudou de pasta: a correção passa a valer pela pasta (e pelos novos IDs)
            const f2 = store.get('styleFix', {});
            for (const [oldId, newId] of Object.entries(r.moved || {})) { delete f2[oldId]; f2[newId] = st; }
            store.set('styleFix', f2);
            toast(`${plural(Object.keys(r.moved || {}).length, 'música movida', 'músicas movidas')} para ${STYLE_NAME[st]}`);
            closeSheet();
            pollScan();
            return;
          } catch (err) { formMsg(b, err.message); return; }
        }
        indexLibrary(S.allTracks.length ? (S.offline ? S.allTracks.filter((x) => S.downloads.has(x.id)) : S.allTracks) : S.tracks);
        closeSheet(); render();
        toast(`Agora ${ids.length > 1 ? 'são' : 'é'} ${STYLE_NAME[st]}`);
      };
    });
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
    ['tastes', 'Meus estilos', ICON.heart, () => openTastes(false)],
    ['snd', 'Som: transição e equalizador', ICON.eq, () => soundSheet(), true],
    ['look', 'Aparência', ICON.palette, () => lookSheet(), true],
    ['me', 'Minha conta', ICON.artist, () => accountSheet(), true],
    ...(N ? [['srv', 'Servidor', ICON.server, () => settingsSheet(false), true]] : []),
    ...(N && N.batteryOk && !N.batteryOk() ? [['bat', 'Permitir tocar com a tela desligada', ICON.clock, () => N.askBattery()]] : []),
    ['out', isDemo() ? 'Sair da demonstração' : 'Sair', ICON.logout, logout, false, 'danger'],
  ]);
}

// ---------------- meus estilos (primeiro login e menu) ----------------
let tastesFirst = false, tastesSel = new Set(), tastesAsked = false;
function openTastes(first) {
  const list = libraryStyles();
  if (list.length < 2) { if (!first) toast('Ainda não há estilos suficientes na biblioteca'); return; }
  tastesFirst = first;
  const saved = store.get('tastes', null);
  tastesSel = new Set((saved && saved.styles || []).filter((st) => list.includes(st)));
  $('#tastesTitle').textContent = first ? `Oi, ${firstName(S.user?.name) || 'tudo bem'}! Do que você gosta?` : 'Meus estilos';
  $('#tastesSub').textContent = first ? 'Marque os seus estilos. O Sonora monta o seu Início com eles, cada mix em um estilo só.' : 'O seu Início e os seus mixes usam só os estilos marcados.';
  $('#tastesClose').classList.toggle('hidden', first);
  $('#tastesSkip').classList.toggle('hidden', !first);
  $('#tastesGrid').innerHTML = list.map((st) => `<button type="button" class="taste" data-taste="${esc(st)}" style="--h:${styleHue(st)}" aria-pressed="false">
    ${fanHtml(st)}<span class="taste-name">${esc(STYLE_NAME[st])}</span><span class="taste-n">${plural(S.byStyle.get(st).length, 'música', 'músicas')}</span>
    <span class="taste-ok"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg></span></button>`).join('');
  $('.tastes-scroll').scrollTop = 0;
  paintTastes();
  openLayer('tastes', $('#tastes'));
}
function paintTastes() {
  const all = document.querySelectorAll('#tastesGrid [data-taste]');
  all.forEach((b) => b.setAttribute('aria-pressed', tastesSel.has(b.dataset.taste)));
  const n = tastesSel.size, save = $('#tastesSave');
  save.disabled = !n;
  save.textContent = !n ? 'Escolha pelo menos 1 estilo' : tastesFirst ? `Começar com ${plural(n, 'estilo', 'estilos')}` : `Salvar ${plural(n, 'estilo', 'estilos')}`;
  $('#tastesAll').textContent = n === all.length ? 'Desmarcar todos' : 'Marcar todos';
}
const closeTastes = () => { if (layers.length && layers[layers.length - 1].name === 'tastes') history.back(); };
function saveTastes(styles) {
  store.set('tastes', { styles, at: Date.now() });
  pushData();
  S.homeChip = '';
  buildQuickPicks();
  closeTastes();
  if (!S.stack.length) { if (S.tab !== 'home' && tastesFirst) setTab('home'); else render(); window.scrollTo(0, 0); }
}
$('#tastesGrid').onclick = (e) => {
  const b = e.target.closest('[data-taste]'); if (!b) return;
  const st = b.dataset.taste;
  if (tastesSel.has(st)) tastesSel.delete(st); else tastesSel.add(st);
  paintTastes();
};
$('#tastesAll').onclick = () => {
  const all = [...document.querySelectorAll('#tastesGrid [data-taste]')].map((b) => b.dataset.taste);
  tastesSel = new Set(tastesSel.size === all.length ? [] : all);
  paintTastes();
};
$('#tastesSave').onclick = () => { if (tastesSel.size) { const msg = tastesFirst ? 'Pronto! Seu Início está com a sua cara' : 'Estilos salvos'; saveTastes([...tastesSel]); toast(msg); } };
$('#tastesSkip').onclick = () => { saveTastes([]); toast('Você pode escolher depois no menu'); };
$('#tastesClose').onclick = closeTastes;
/** Pergunta uma vez por pessoa, depois de saber (pelo servidor) que ela ainda não escolheu em outro aparelho. */
function maybeAskTastes() {
  if (tastesAsked || !tastesPulled || !S.uid || S.offline || !S.tracks.length || layers.length) return;
  if (store.get('tastes', null) || !$('#login').classList.contains('hidden') || libraryStyles().length < 2) return;
  tastesAsked = true;
  openTastes(true);
}

// ---------------- usuários ----------------
const isAdmin = () => !!(S.user && S.user.admin);
const isDemo = () => !!(S.user && S.user.demo);
/** Modo demonstração: o app passa a usar as músicas de exemplo que vêm dentro dele. */
function startDemo() {
  if (!N || !N.startDemo) return;
  N.startDemo();
  gstore.set('user', null);
  location.reload();
}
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
  // a rádio segue UM estilo só: o que mais pesa no que você pôs para tocar (sem misturar estilos)
  const main = [...styles.entries()].sort((a, b) => b[1] - a[1])[0];
  const share = new Map(main ? [[main[0], 1]] : []);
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

// "não combina": artistas que a pessoa tirou de um estilo (pelo menu ou pulando 2 vezes)
function styleBlocked(st) {
  const all = store.get('styleBlock', {}), now = Date.now(), out = new Set();
  for (const [a, until] of Object.entries(all[st] || {})) if (until > now) out.add(a);
  return out;
}
function blockInStyle(st, artist, days = 60) {
  const all = store.get('styleBlock', {});
  (all[st] = all[st] || {})[artist] = Date.now() + days * 864e5;
  store.set('styleBlock', all);
}
/** A música combina com o estilo do rádio? Estilo igual e, se ele veio de pista fraca (tag/título), o artista tem que ser desse estilo. */
function fitsStyle(t, st, blocked) {
  if (!t || t._style !== st) return false;
  if (blocked && blocked.has(t.artist)) return false;
  if (['artist', 'folder', 'user'].includes(t._styleSrc)) return true;
  const main = S.artistStyle && (S.artistStyle.get(t.artist) || S.artistStyle.get(t.albumArtist));
  return !main || main === st;
}
function radioFor(exclude, n) {
  const P = radioProfile();
  const avoid = radioAvoid();
  const offlineOk = (id) => !N || !S.offline || S.downloads.has(id);
  const blockedBy = new Map([...P.share.keys()].map((st) => [st, styleBlocked(st)]));
  const fits = (id) => { const t = S.byId.get(id); return !P.share.size || [...P.share.keys()].some((st) => fitsStyle(t, st, blockedBy.get(st))); };
  const ok = (id, ex) => !ex.has(id) && offlineOk(id) && !avoid.has(S.byId.get(id)?.artist) && fits(id);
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
  // estilo pequeno: repete músicas do mesmo estilo (as que tocaram há mais tempo) antes de pensar em outro estilo
  if (out.length < n) fill(new Set(S.queue.slice(-Math.min(40, Math.max(8, Math.floor(stylePoolSize(P) * 0.5))))));
  if (out.length < n) fill(new Set(S.queue.slice(-6)));
  // estilo bem pequeno: melhor repetir do que trazer música de outro estilo
  if (out.length < n) fill(new Set(S.queue.slice(-1)));
  // só sobraram artistas "pulados há pouco": melhor tocar o estilo do que a música parar
  if (!out.length) for (const st of P.share.keys()) push(shuffleArr(stylePool(st).filter((id) => id !== S.queue[S.queue.length - 1] && offlineOk(id))));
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
function stylePoolSize(P) {
  let n = 0;
  for (const st of P.share.keys()) { const bl = styleBlocked(st); n += (S.byStyle.get(st) || []).filter((id) => fitsStyle(S.byId.get(id), st, bl)).length; }
  return n;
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
      // pulou 2 vezes o mesmo artista no rádio de um estilo: ele sai desse estilo
      const st = [...radioProfile().share.keys()][0];
      if (st) {
        const sk = store.get('styleSkips', {});
        const k = st + '|' + t.artist;
        sk[k] = (sk[k] || 0) + 1;
        if (sk[k] >= 2) {
          // só tira o artista se o estilo continuar com músicas suficientes sem ele
          if (stylePool(st).filter((id) => S.byId.get(id).artist !== t.artist).length >= 6) blockInStyle(st, t.artist);
          delete sk[k];
        }
        store.set('styleSkips', sk);
      }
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
  endFade();
  const el = audio;
  el.volume = baseVol;
  el.src = `api/stream/${id}`;
  if (startAt) el.addEventListener('loadedmetadata', () => { el.currentTime = startAt; }, { once: true });
  if (autoplay) { resumeAudioCtx(); el.play().catch(() => {}); }
  updateNowPlaying(t);
  saveState();
}

function next(auto = false) {
  if (!S.queue.length) return;
  if (N) return N.next();
  if (!auto) endFade();
  if (auto && S.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
  if (S.index < S.queue.length - 1) S.index++;
  else if (S.repeat === 'all' || !auto) S.index = 0;
  else { audio.pause(); audio.currentTime = 0; return; }
  loadCurrent(true);
}
function prev() {
  if (!S.queue.length) return;
  if (N) return N.prev();
  endFade();
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  S.index = S.index > 0 ? S.index - 1 : (S.repeat === 'all' ? S.queue.length - 1 : 0);
  loadCurrent(true);
}
function togglePlay() {
  if (S.index < 0) { if (S.songsSorted && S.songsSorted.length) playList(S.songsSorted, 0, true, { label: 'Toda a biblioteca' }); return; }
  if (N) return N.toggle();
  if (audio.paused) { resumeAudioCtx(); audio.play().catch(() => {}); } else { endFade(); audio.pause(); }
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
  const sl = styleLabel(t), sc = $('#fullStyle');
  sc.textContent = sl; sc.classList.toggle('hidden', !sl);
  const bg = $('#fullBg'); bg.onerror = () => { bg.onerror = null; bg.src = BLANK; }; bg.src = coverUrl(t.id);
  $('#faDl').classList.toggle('done', S.downloads.has(t.id));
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

// cor de fundo do player, do mini player e do topo do Início a partir da capa (viva, mas sem estourar)
function vivid(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const s0 = !d ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { h: Math.round(h * 60), s: s0 < 0.08 ? Math.round(s0 * 100) : Math.round(Math.min(0.62, Math.max(0.34, s0 * 1.25)) * 100) };
}
function tintFrom(im) {
  const set = (h, s) => {
    $('#full').style.setProperty('--full-tint', `hsl(${h},${s}%,24%)`);
    document.documentElement.style.setProperty('--amb-h', h); document.documentElement.style.setProperty('--amb-s', s + '%');
    document.documentElement.classList.add('amb');
  };
  const run = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 8, 8);
      const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4, v = vivid(r / n, g / n, b / n); set(v.h, v.s);
    } catch { set(0, 0); }
  };
  if (im.complete && im.naturalWidth) run(); else im.onload = run;
}

// ---- painel "A seguir" / "Relacionado" ----
function openPanel(which) {
  S.panel = which;
  if (!wideMq.matches && $('#fullPanel').classList.contains('hidden')) openLayer('panel', $('#fullPanel'));
  renderPanel();
}
// "A seguir: …" embaixo dos controles
function updateUpNext() {
  const b = $('#upNext');
  const ni = S.index + 1 < S.queue.length ? S.index + 1 : (S.repeat === 'all' ? 0 : -1);
  const t = ni >= 0 && S.repeat !== 'one' ? S.byId.get(S.queue[ni]) : null;
  b.classList.toggle('hidden', !t);
  if (t) b.innerHTML = `<span class="kicker">A seguir</span> <b>${esc(t.title)}</b> · ${esc(t.artist)}`;
}
function renderPanel() {
  updateUpNext();
  if ($('#fullPanel').classList.contains('hidden') && !(wideMq.matches && fullOpen())) return;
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
if (wideMq.addEventListener) wideMq.addEventListener('change', () => { renderPanel(); shelfArrows(); });
// barra do player no computador: anterior, tempo, fila, volume e clique na linha para avançar
$('#miniPrev').onclick = () => prev();
$('#miniQueue').onclick = () => { S.panel = 'queue'; openLayer('full', $('#full')); };
$('#miniSeek').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect(), d = curDur();
  if (!wideMq.matches || !d) return;
  const to = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d;
  if (N) N.seek(Math.round(to * 1000)); else { endFade(); audio.currentTime = to; }
};

// eventos do áudio
const seek = $('#seek');
let seeking = false, lastSave = 0;
function paintRange(r) { r.style.setProperty('--p', (r.value / r.max) * 100 + '%'); }
// só o elemento que está tocando "de verdade" conta (o outro pode estar sumindo no crossfade)
const onAudio = (ev, fn) => { for (const el of [A1, A2]) el.addEventListener(ev, (e) => { if (e.target === audio) fn(e); }); };
onAudio('play', () => { document.body.classList.add('playing'); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; });
onAudio('pause', () => { document.body.classList.remove('playing'); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; saveState(); });
onAudio('ended', () => next(true));
onAudio('error', () => {
  if (!audio.getAttribute('src') || S.index < 0) return;
  toast('Não foi possível tocar este arquivo — pulando');
  setTimeout(() => next(true), 800);
});
function paintTime(c, d) {
  playing.pos = c || 0; if (d) playing.dur = d;
  $('#miniBar').style.width = d ? (c / d) * 100 + '%' : '0';
  $('#tCur').textContent = fmt(c); $('#tDur').textContent = fmt(d);
  $('#miniTime').textContent = d ? `${fmt(c)} / ${fmt(d)}` : '';
  if (!seeking && d) { seek.value = (c / d) * 1000; paintRange(seek); }
  if (!N && 'mediaSession' in navigator && d && isFinite(d) && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: audio.playbackRate }); } catch {}
  }
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); saveState(); }
}
onAudio('timeupdate', () => {
  if (N) return;
  paintTime(audio.currentTime, audio.duration || S.byId.get(S.queue[S.index])?.duration || 0);
  maybeCrossfade();
});

// ---------------- aparência: tema e cor de destaque ----------------
const ACCENTS = { vermelho: ['Vermelho', '#ff3d3d'], azul: ['Azul', '#3ea6ff'], verde: ['Verde', '#2fd07f'], roxo: ['Roxo', '#a970ff'], laranja: ['Laranja', '#ff8a3d'], rosa: ['Rosa', '#ff5fa2'] };
const LOOK = Object.assign({ theme: 'dark', accent: 'vermelho' }, gstore.get('look', {}));
const darkMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function applyLook() {
  const light = LOOK.theme === 'light' || (LOOK.theme === 'auto' && darkMq && !darkMq.matches);
  const root = document.documentElement;
  root.classList.toggle('light', light);
  const ac = (ACCENTS[LOOK.accent] || ACCENTS.vermelho)[1];
  root.style.setProperty('--accent', ac);
  root.style.setProperty('--accent2', ac);
  const bar = light ? '#ffffff' : '#030303';
  document.querySelector('meta[name=theme-color]').setAttribute('content', bar);
  if (N && N.setBars) try { N.setBars(bar, light); } catch {}
}
if (darkMq && darkMq.addEventListener) darkMq.addEventListener('change', () => LOOK.theme === 'auto' && applyLook());
applyLook();
function lookSheet(homeOnly = false) {
  const off = store.get('homeOff', []);
  sheet(homeOnly ? 'Personalizar o Início' : 'Aparência', `<div class="meta"><h4>${homeOnly ? 'Personalizar o Início' : 'Aparência'}</h4><div class="t2">${homeOnly ? 'Escolha o que aparece na tela inicial' : 'Tema, cor e tela inicial'}</div></div>`, [], `<div class="sheet-pad">
    ${homeOnly ? '' : `<label class="lbl">Tema</label>
    <div class="chips seg" id="lkTheme">${[['dark', 'Escuro'], ['light', 'Claro'], ['auto', 'Automático']].map(([k, l]) => `<button type="button" class="chip${LOOK.theme === k ? ' on' : ''}" data-th="${k}">${l}</button>`).join('')}</div>
    <label class="lbl">Cor de destaque</label>
    <div class="swatches" id="lkAcc">${Object.entries(ACCENTS).map(([k, [l, c]]) => `<button type="button" class="sw${LOOK.accent === k ? ' on' : ''}" data-ac="${k}" style="--c:${c}" aria-label="${l}" title="${l}"></button>`).join('')}</div>
    <label class="lbl">Seções do Início</label>`}
    <div class="sect-list" id="lkHome">${HOME_SECTIONS.map(([k, l]) => `<label class="chk"><input type="checkbox" data-hs="${k}" ${off.indexOf(k) < 0 ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>`, (b) => {
      const th = b.querySelector('#lkTheme');
      if (th) th.onclick = (e) => { const c = e.target.closest('[data-th]'); if (!c) return; LOOK.theme = c.dataset.th; gstore.set('look', LOOK); applyLook(); th.querySelectorAll('[data-th]').forEach((x) => x.classList.toggle('on', x === c)); };
      const ac = b.querySelector('#lkAcc');
      if (ac) ac.onclick = (e) => { const c = e.target.closest('[data-ac]'); if (!c) return; LOOK.accent = c.dataset.ac; gstore.set('look', LOOK); applyLook(); ac.querySelectorAll('[data-ac]').forEach((x) => x.classList.toggle('on', x === c)); };
      b.querySelector('#lkHome').onchange = () => {
        const o = [...b.querySelectorAll('[data-hs]')].filter((x) => !x.checked).map((x) => x.dataset.hs);
        store.set('homeOff', o);
        if (S.tab === 'home' && !S.stack.length) render();
      };
    });
}

// ---------------- som: transição suave (crossfade) e equalizador ----------------
// Ajustes deste aparelho: { xf: segundos de transição (0 = desligada), eqOn, preset, gains: dB por banda }
const AUD = Object.assign({ xf: 0, eqOn: false, preset: 'normal', gains: null }, gstore.get('audio', {}));
let baseVol = 1;
const xf = { on: false, old: null, t0: 0, ms: 0, timer: 0, preloaded: null };

function nextIndexAuto() {
  if (S.repeat === 'one') return -1;
  if (S.index < S.queue.length - 1) return S.index + 1;
  return S.repeat === 'all' && S.queue.length > 1 ? 0 : -1;
}
function maybeCrossfade() {
  const secs = AUD.xf;
  if (!secs || N || xf.on || audio.paused) return;
  const d = audio.duration, left = d - audio.currentTime;
  if (!d || !isFinite(d) || d < secs * 2 + 4) return;
  const ni = nextIndexAuto();
  if (ni < 0) return;
  const nid = S.queue[ni];
  const other = audio === A1 ? A2 : A1;
  // alguns segundos antes já começa a carregar a próxima
  if (left <= secs + 6 && xf.preloaded !== nid) { xf.preloaded = nid; other.volume = 0; other.src = `api/stream/${nid}`; other.load(); }
  if (left > secs) return;
  if (xf.preloaded !== nid) { other.src = `api/stream/${nid}`; }
  const old = audio;
  audio = other;
  connectEq(other);
  other.volume = 0;
  other.play().catch(() => {});
  S.index = ni;
  Object.assign(xf, { on: true, old, t0: performance.now(), ms: secs * 1000, preloaded: null });
  updateNowPlaying(S.byId.get(nid));
  saveState();
  stepFade();
}
function stepFade() {
  if (!xf.on) return;
  const p = Math.min(1, (performance.now() - xf.t0) / xf.ms);
  // curva de mesma potência: o volume total não "afunda" no meio
  xf.old.volume = baseVol * Math.cos((p * Math.PI) / 2);
  audio.volume = baseVol * Math.sin((p * Math.PI) / 2);
  if (p >= 1) return endFade();
  xf.timer = setTimeout(stepFade, 50);
}
function endFade() {
  xf.preloaded = null;
  if (!xf.on) { const other = audio === A1 ? A2 : A1; if (other.getAttribute('src')) { other.pause(); other.removeAttribute('src'); } return; }
  clearTimeout(xf.timer);
  xf.on = false;
  xf.old.pause(); xf.old.removeAttribute('src'); xf.old.load();
  audio.volume = baseVol;
}

// equalizador do navegador (Web Audio): mesmas 5 faixas do Android
const WEB_BANDS = [60, 230, 910, 3600, 14000];
let actx = null, eqNodes = [];
const eqSources = new Map();
function ensureEq() {
  if (actx || N) return;
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    eqNodes = WEB_BANDS.map((f, i) => {
      const b = actx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === WEB_BANDS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 1.1; b.gain.value = 0;
      return b;
    });
    eqNodes.reduce((a, b) => (a.connect(b), b)).connect(actx.destination);
    connectEq(A1); connectEq(A2);
  } catch { actx = null; }
}
function connectEq(el) {
  if (!actx || eqSources.has(el)) return;
  try { const src = actx.createMediaElementSource(el); src.connect(eqNodes[0]); eqSources.set(el, src); } catch {}
}
function resumeAudioCtx() { if (actx && actx.state === 'suspended') actx.resume().catch(() => {}); }

// presets: ganho (dB) por frequência, interpolado — funciona com qualquer número de faixas
const EQ_PRESETS = {
  normal: ['Normal', [[60, 0], [16000, 0]]],
  graves: ['Mais graves', [[60, 6], [150, 5], [400, 2], [1000, 0], [16000, 0]]],
  rock: ['Rock', [[60, 4], [250, 2], [900, -1], [3000, 2], [14000, 4]]],
  pop: ['Pop', [[60, -1], [250, 2], [900, 4], [3600, 2], [14000, -1]]],
  vocal: ['Voz', [[60, -2], [250, 0], [1000, 4], [3600, 3], [14000, 0]]],
  eletronica: ['Eletrônica', [[60, 5], [250, 3], [900, 0], [3600, 2], [14000, 4]]],
  agudos: ['Mais agudos', [[60, 0], [1000, 0], [3600, 4], [14000, 6]]],
};
function presetGain(id, f) {
  const pts = (EQ_PRESETS[id] || EQ_PRESETS.normal)[1];
  const lf = Math.log10(f);
  if (lf <= Math.log10(pts[0][0])) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [f1, g1] = pts[i - 1], [f2, g2] = pts[i];
    if (lf <= Math.log10(f2)) return g1 + ((g2 - g1) * (lf - Math.log10(f1))) / (Math.log10(f2) - Math.log10(f1));
  }
  return pts[pts.length - 1][1];
}
// faixas do equalizador deste aparelho: Android informa as dele; no navegador são as 5 fixas
function eqBands() {
  if (N && N.eqInfo) {
    try { const i = JSON.parse(N.eqInfo()); if (i && i.bands && i.bands.length) return { hz: i.bands, min: i.min / 100, max: i.max / 100 }; } catch {}
    return null;
  }
  return { hz: WEB_BANDS, min: -12, max: 12 };
}
function currentGains(b) {
  if (!AUD.gains || AUD.gains.length !== b.hz.length) AUD.gains = b.hz.map((f) => presetGain(AUD.preset, f));
  return AUD.gains.map((g) => Math.max(b.min, Math.min(b.max, g)));
}
let applyT;
function applyAudio(save = true) {
  if (save) gstore.set('audio', AUD);
  const b = eqBands();
  if (N) {
    if (N.setCrossfade) N.setCrossfade(AUD.xf);
    if (b && N.setEq) {
      clearTimeout(applyT);
      const levels = currentGains(b).map((g) => Math.round(g * 100));
      applyT = setTimeout(() => N.setEq(JSON.stringify({ enabled: !!AUD.eqOn, levels })), 80);
    }
    return;
  }
  if (AUD.eqOn) ensureEq();
  if (actx) { const g = currentGains(b); eqNodes.forEach((n, i) => (n.gain.value = AUD.eqOn ? g[i] : 0)); resumeAudioCtx(); }
}
function soundSheet() {
  const b = eqBands();
  const fmtHz = (f) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
  const fmtDb = (g) => `${g > 0 ? '+' : ''}${Math.round(g)} dB`;
  const g = b ? currentGains(b) : [];
  sheet('Som', `<div class="meta"><h4>Som</h4><div class="t2">Ajustes deste aparelho</div></div>`, [], `<form id="sndForm" onsubmit="return false">
      <label class="lbl">Transição suave entre músicas: <b id="xfVal">${AUD.xf ? AUD.xf + ' s' : 'desligada'}</b></label>
      <input type="range" id="xfIn" min="0" max="12" step="1" value="${AUD.xf}">
      ${b ? `<div class="auto-row" style="padding:14px 0 4px"><div><div class="t1">Equalizador</div><div class="t2">Graves, médios e agudos</div></div>
        <button type="button" class="switch${AUD.eqOn ? ' on' : ''}" id="eqSw" role="switch" aria-checked="${!!AUD.eqOn}"><i></i></button></div>
      <div class="chips eq-chips" id="eqPre">${Object.entries(EQ_PRESETS).map(([k, [l]]) => `<button type="button" class="chip${AUD.preset === k ? ' on' : ''}" data-pre="${k}">${l}</button>`).join('')}<button type="button" class="chip${AUD.preset === 'custom' ? ' on' : ''}" data-pre="custom" disabled>Personalizado</button></div>
      <div id="eqBands" class="eq-bands${AUD.eqOn ? '' : ' off'}">${b.hz.map((f, i) => `<div class="eq-band"><span class="eq-hz">${fmtHz(f)}</span>
        <input type="range" min="${b.min}" max="${b.max}" step="0.5" value="${g[i]}" data-band="${i}"><span class="eq-db" id="eqDb${i}">${fmtDb(g[i])}</span></div>`).join('')}</div>`
      : '<p class="t2">O equalizador não está disponível neste aparelho.</p>'}
    </form>`, (box) => {
      const xfIn = box.querySelector('#xfIn');
      paintRange(xfIn);
      xfIn.oninput = () => { AUD.xf = +xfIn.value; paintRange(xfIn); box.querySelector('#xfVal').textContent = AUD.xf ? AUD.xf + ' s' : 'desligada'; applyAudio(); };
      if (!b) return;
      const refresh = () => {
        const gg = currentGains(b);
        box.querySelectorAll('[data-band]').forEach((r) => { r.value = gg[+r.dataset.band]; paintRange2(r, b); box.querySelector('#eqDb' + r.dataset.band).textContent = fmtDb(gg[+r.dataset.band]); });
        box.querySelectorAll('[data-pre]').forEach((c) => c.classList.toggle('on', c.dataset.pre === AUD.preset));
        box.querySelector('#eqBands').classList.toggle('off', !AUD.eqOn);
      };
      box.querySelectorAll('[data-band]').forEach((r) => {
        paintRange2(r, b);
        r.oninput = () => {
          const gg = currentGains(b); gg[+r.dataset.band] = +r.value; AUD.gains = gg; AUD.preset = 'custom';
          if (!AUD.eqOn) { AUD.eqOn = true; box.querySelector('#eqSw').classList.add('on'); }
          refresh(); applyAudio();
        };
      });
      box.querySelector('#eqSw').onclick = (e) => { AUD.eqOn = !AUD.eqOn; e.currentTarget.classList.toggle('on', AUD.eqOn); refresh(); applyAudio(); };
      box.querySelector('#eqPre').onclick = (e) => {
        const c = e.target.closest('[data-pre]'); if (!c || c.dataset.pre === 'custom') return;
        AUD.preset = c.dataset.pre; AUD.gains = b.hz.map((f) => presetGain(AUD.preset, f)); AUD.eqOn = AUD.preset !== 'normal' || AUD.eqOn;
        box.querySelector('#eqSw').classList.toggle('on', AUD.eqOn);
        refresh(); applyAudio();
      };
    });
}
// slider com o zero no meio: pinta do centro até o valor
function paintRange2(r, b) {
  const p = ((r.value - b.min) / (b.max - b.min)) * 100, z = ((0 - b.min) / (b.max - b.min)) * 100;
  r.style.setProperty('--a', Math.min(p, z) + '%'); r.style.setProperty('--b', Math.max(p, z) + '%');
}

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
  if (d) { if (N) N.seek(Math.round((seek.value / 1000) * d * 1000)); else { endFade(); audio.currentTime = (seek.value / 1000) * d; } }
  seeking = false;
});
const vol = $('#volume');
const mvol = $('#miniVol');
function setVol(v) { baseVol = v / 100; if (!xf.on) audio.volume = baseVol; for (const r of [vol, mvol]) { r.value = v; paintRange(r); } store.set('volume', baseVol); }
for (const r of [vol, mvol]) r.addEventListener('input', () => setVol(+r.value));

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
  baseVol = v; audio.volume = v; for (const r of [vol, mvol]) { r.value = Math.round(v * 100); paintRange(r); }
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
      <label class="lbl">Endereço do servidor</label>
      <input type="text" id="cfgHome" placeholder="192.168.0.10:4600" value="${esc(c.home || '')}" autocapitalize="off" autocorrect="off">
      <label class="lbl">Endereço fora de casa (opcional, ex.: Tailscale)</label>
      <input type="text" id="cfgRemote" placeholder="100.x.x.x:4600" value="${esc(c.remote || '')}" autocapitalize="off" autocorrect="off">
      <p class="t2">${c.demo ? 'Agora você está no <b>modo demonstração</b>. Coloque o endereço do seu Sonora e toque em Salvar para usar as suas músicas.' : first ? 'Confira o endereço do seu Sonora.' : `Conectado agora em: <b>${esc(c.active || 'nenhum')}</b>`}<br>O app tenta o primeiro e, se não achar, usa o de fora de casa.</p>
      <button class="pill white" type="submit">Salvar</button>
      ${!c.demo && N.startDemo && !(S.user && !isDemo()) ? `<p class="t2" style="margin-top:14px">Ainda não tem um servidor Sonora? Experimente o app com algumas músicas de exemplo.</p><button class="pill" type="button" id="cfgDemo">Experimentar sem servidor</button>` : ''}
      ${S.downloads.size ? `<button class="pill" type="button" id="cfgClear" style="color:var(--accent)">Apagar todos os downloads (${S.downloads.size})</button>` : ''}
    </form>`, (b) => {
    const demoBtn = b.querySelector('#cfgDemo');
    if (demoBtn) demoBtn.onclick = startDemo;
    b.querySelector('#cfgForm').onsubmit = async (e) => {
      e.preventDefault();
      if (c.demo) {
        // sai da demonstração e vai para o login do servidor de verdade
        try { N.logout(); } catch {}
        N.setConfig(JSON.stringify({ home: b.querySelector('#cfgHome').value, remote: b.querySelector('#cfgRemote').value }));
        gstore.set('user', null);
        return location.reload();
      }
      N.setConfig(JSON.stringify({ home: b.querySelector('#cfgHome').value, remote: b.querySelector('#cfgRemote').value }));
      closeSheet();
      toast('Conectando…');
      try { await loadLibrary(); toast(S.offline ? 'Servidor não encontrado' : 'Conectado'); } catch (err) { if (err.message !== 'login') toast(err.message); }
    };
    const clr = b.querySelector('#cfgClear');
    if (clr) clr.onclick = () => { if (window.confirm('Apagar todas as músicas baixadas do celular?')) { N.clearDownloads(); closeSheet(); } };
  });
}

// ---------------- ações rápidas do player ----------------
$('#upNext').onclick = () => openPanel('queue');
$('#faSave').onclick = () => { const id = S.queue[S.index]; if (id) addToPlaylistSheet([id]); };
$('#faMix').onclick = () => { const t = S.byId.get(S.queue[S.index]); if (t) { if (t._style && S.byStyle.has(t._style)) playStyleMix(t._style); else playMix(t.artist); toast('Tocando um mix parecido'); } };
$('#faSnd').onclick = () => soundSheet();
$('#faDl').onclick = () => { const id = S.queue[S.index]; if (id && N) { if (S.downloads.has(id)) toast('Já está baixada'); else download([id]); } };

// ---------------- tela pequena (tela frontal do Galaxy Z Flip) ----------------
// Ao abrir o app na tela de fora (ou fechar o celular com ele aberto), a música que está tocando vira a tela principal.
const compactMq = window.matchMedia ? window.matchMedia('(max-width: 520px) and (max-height: 560px)') : null;
function onCompact() {
  const on = !!(compactMq && compactMq.matches);
  document.documentElement.classList.toggle('compact', on);
  if (on && S.index >= 0 && $('#full').classList.contains('hidden') && !layers.length) openLayer('full', $('#full'));
}
if (compactMq && compactMq.addEventListener) compactMq.addEventListener('change', onCompact);

// ---------------- gestos ----------------
(function swipeCover() {
  const cov = $('#fullCover');
  let x0 = null, y0 = 0, dx = 0;
  cov.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; cov.style.transition = 'none'; }, { passive: true });
  cov.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    dx = e.touches[0].clientX - x0;
    if (Math.abs(dx) < Math.abs(e.touches[0].clientY - y0)) { dx = 0; return; }
    cov.style.transform = `translateX(${dx}px) rotate(${dx / 40}deg)`;
    cov.style.opacity = String(1 - Math.min(Math.abs(dx) / 300, 0.5));
  }, { passive: true });
  cov.addEventListener('touchend', () => {
    if (x0 === null) return;
    x0 = null;
    cov.style.transition = 'transform .22s ease, opacity .22s ease';
    if (Math.abs(dx) > 70) {
      const dir = dx < 0 ? -1 : 1;
      cov.style.transform = `translateX(${dir * 120}%)`; cov.style.opacity = '0';
      setTimeout(() => {
        if (dir < 0) next(); else prev();
        cov.style.transition = 'none'; cov.style.transform = `translateX(${-dir * 40}%)`;
        void cov.offsetWidth;
        cov.style.transition = 'transform .28s ease, opacity .28s ease';
        cov.style.transform = ''; cov.style.opacity = '';
      }, 200);
    } else { cov.style.transform = ''; cov.style.opacity = ''; }
  });
})();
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
window.__nativeUpload = (n, err, body) => {
  $('#status').classList.add('hidden');
  if (err) return toast('Falha no envio: ' + err);
  let r = null;
  try { r = JSON.parse(body || 'null'); } catch {}
  if (r && r.batch) handleUpload(r);
  else { toast(`${n} arquivo(s) enviados`); pollScan(); }
};

// ---- envio: cada música vai para a pasta do seu estilo; pergunta quando não souber ----
async function commitUpload(batch, choices) {
  try {
    const r = await api('upload/commit', { method: 'POST', body: { batch, choices } });
    const by = {};
    for (const x of r.saved) by[x.styleName] = (by[x.styleName] || 0) + 1;
    const parts = Object.entries(by).map(([k, n]) => `${k} (${n})`);
    toast(r.saved.length ? `${plural(r.saved.length, 'música salva', 'músicas salvas')}: ${parts.join(', ')}` : 'Nenhuma música foi salva');
    if (r.saved.length) pollScan();
  } catch (e) { toast(e.message); }
}
function handleUpload(r) {
  $('#status').classList.add('hidden');
  const items = r.items || [];
  if (!items.length) return toast('Nenhum arquivo de música foi enviado');
  const unknown = items.filter((i) => i.status === 'unknown');
  const blocked = items.filter((i) => i.status === 'blocked');
  const ok = items.filter((i) => i.status === 'ok');
  if (blocked.length) toast(`${plural(blocked.length, 'música recusada', 'músicas recusadas')} (${[...new Set(blocked.map((b) => b.styleName))].join(', ')})`);
  if (!unknown.length) return commitUpload(r.batch, {});
  const opts = `<option value="">Escolha o estilo…</option>${(r.styles || []).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}<option value="-">Não salvar</option>`;
  let done = false;
  const finish = (choices) => { if (done) return; done = true; commitUpload(r.batch, choices); };
  sheet('Qual é o estilo?', `<div class="meta"><h4>Qual é o estilo?</h4><div class="t2">Não consegui descobrir o estilo ${unknown.length > 1 ? 'destas músicas' : 'desta música'}. Escolha a pasta.</div></div>`, [],
    `<form id="upForm">
      ${unknown.map((u, i) => `<div class="up-item"><div class="t1">${esc(u.title)}</div><div class="t2">${esc(u.artist || 'Artista desconhecido')} • ${esc(u.file)}</div>
        <select class="up-sel" data-i="${i}">${opts}</select></div>`).join('')}
      ${unknown.length > 1 ? `<label class="lbl">Mesmo estilo para todas</label><select id="upAll">${opts}</select>` : ''}
      ${ok.length ? `<p class="t2">E mais ${plural(ok.length, 'música', 'músicas')} com estilo descoberto: ${esc([...new Set(ok.map((o) => o.styleName))].join(', '))}.</p>` : ''}
      <p class="err"></p>
      <button class="pill white" type="submit">Salvar</button>
    </form>`, (b) => {
      const all = b.querySelector('#upAll');
      if (all) all.onchange = () => b.querySelectorAll('.up-sel').forEach((s) => (s.value = all.value));
      b.querySelector('#upForm').onsubmit = (e) => {
        e.preventDefault();
        const choices = {};
        for (const sel of b.querySelectorAll('.up-sel')) {
          if (!sel.value) { formMsg(b, 'Escolha o estilo de todas (ou "Não salvar")'); return; }
          choices[unknown[+sel.dataset.i].file] = sel.value === '-' ? '' : sel.value;
        }
        finish(choices);
        closeSheet();
      };
    }, () => {
      // fechou sem escolher: salva as que têm estilo e descarta as sem estilo
      const choices = {};
      for (const u of unknown) choices[u.file] = '';
      finish(choices);
    });
}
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
    if (xhr.status >= 400) { st.classList.add('hidden'); return toast(r.error || 'Falha no envio'); }
    if (r.batch) return handleUpload(r);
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
$('#loginDemo').onclick = startDemo;

// ---------------- início ----------------
let started = false;
async function start() {
  started = true;
  S.sort = store.get('sort', 'recent');
  S.autoplay = store.get('autoplay', true);
  applyAudio(false);
  if (N) {
    try { applyDownloads(N.downloads()); } catch {}
    // abre na hora com a biblioteca guardada no celular e a última música; atualiza com o servidor em seguida
    try {
      const lib = JSON.parse(N.cachedLibrary() || 'null');
      const pls = JSON.parse(N.cachedPlaylists() || '[]');
      if (lib && lib.tracks && lib.tracks.length) {
        if (Array.isArray(lib.blockedStyles)) S.blockedStyles = lib.blockedStyles;
        applyLibrary(lib.tracks, pls);
        libLoaded = true;
        restoreState();
        refreshLibrary();
        setTimeout(onCompact, 400);
        return;
      }
    } catch {}
  }
  try {
    await loadLibrary();
    libLoaded = true;
    restoreState();
    setTimeout(onCompact, 400);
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
  // primeira vez no app, sem servidor configurado: já abre a tela do endereço
  if (N) { try { const c = JSON.parse(N.getConfig()); if (!c.home && !c.remote && !c.demo) settingsSheet(true); } catch {} }
})();
