/* Sonora — interface do player */
'use strict';

const $ = (s) => document.querySelector(s);
const audio = $('#audio');
// Dentro do app Android existe window.SonoraNative (ponte para o player nativo, downloads e servidor)
const N = window.SonoraNative || null;
if (N) document.documentElement.classList.add('native');

// ---------------- estado ----------------
const S = {
  tracks: [], byId: new Map(), albums: [], albumByKey: new Map(), artists: [],
  playlists: [],
  tab: 'songs', stack: [], query: '',
  downloads: new Set(), dlPending: new Set(), offline: false, allTracks: [],
  queue: [], original: [], index: -1, shuffle: false, repeat: 'off', // off | all | one
};

// ---------------- utilidades ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const coverUrl = (id) => `api/cover/${id}`;
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const shuffleArr = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const store = {
  get(k, d) { try { const v = localStorage.getItem('sonora.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sonora.' + k, JSON.stringify(v)); } catch {} },
};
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
    if (r.status === 401) { showLogin(); throw new Error('login'); }
    let data = {};
    try { data = JSON.parse(r.text); } catch {}
    if (r.status === 0) throw new Error(data.error || 'Sem conexão com o servidor');
    if (path === 'library') S.offline = !!r.offline;
    if (r.status >= 400) throw new Error(data.error || 'Erro ' + r.status);
    return data;
  }
  const res = await fetch('api/' + path, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  if (res.status === 401) { showLogin(); throw new Error('login'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro ' + res.status);
  return data;
}
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2200);
}
function img(id, cls) {
  return `<img class="cover ${cls}" loading="lazy" src="${coverUrl(id)}" alt="" onerror="this.onerror=null;this.src=BLANK">`;
}

// ---------------- biblioteca ----------------
function indexLibrary(tracks) {
  S.tracks = tracks;
  S.byId = new Map(tracks.map((t) => [t.id, t]));
  const albums = new Map(), artists = new Map();
  for (const t of tracks) {
    const dir = t.path.includes('/') ? t.path.slice(0, t.path.lastIndexOf('/')) : '';
    const key = t.albumArtist ? `${t.albumArtist}||${t.album}` : `${t.album}||${dir}`;
    t._album = key;
    let a = albums.get(key);
    if (!a) albums.set(key, a = { key, name: t.album, artist: t.albumArtist || t.artist, year: t.year, ids: [], artistsSet: new Set() });
    a.ids.push(t.id); a.artistsSet.add(t.artist);
    if (!a.year && t.year) a.year = t.year;
    for (const name of new Set([t.artist, t.albumArtist].filter(Boolean))) {
      let ar = artists.get(name);
      if (!ar) artists.set(name, ar = { name, ids: [], albums: new Set() });
      ar.ids.push(t.id); ar.albums.add(key);
    }
  }
  for (const a of albums.values()) {
    if (!a.artist || (a.artistsSet.size > 2 && !S.byId.get(a.ids[0]).albumArtist)) a.artist = a.artistsSet.size > 2 ? 'Vários artistas' : a.artist;
    a.ids.sort((x, y) => { const A = S.byId.get(x), B = S.byId.get(y); return A.disc - B.disc || A.track - B.track || A.title.localeCompare(B.title, 'pt'); });
  }
  S.albums = [...albums.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  S.albumByKey = albums;
  S.artists = [...artists.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  S.songsSorted = [...tracks].sort((a, b) => a.title.localeCompare(b.title, 'pt')).map((t) => t.id);
}

async function loadLibrary() {
  const [lib, pls] = await Promise.all([api('library'), api('playlists')]);
  S.allTracks = lib.tracks;
  // sem conexão: mostra só o que está baixado no celular
  indexLibrary(S.offline ? lib.tracks.filter((t) => S.downloads.has(t.id)) : lib.tracks);
  S.playlists = pls;
  showOffline();
  if (lib.scanning && !S.offline) pollScan();
  render();
}

function showOffline() {
  const st = $('#status');
  if (S.offline) { st.classList.remove('hidden'); st.textContent = 'Sem conexão com o servidor — mostrando só as músicas baixadas.'; }
  else if (st.textContent.startsWith('Sem conexão')) st.classList.add('hidden');
}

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
        else if (S.tracks.length !== before) toast(`Biblioteca atualizada: ${S.tracks.length} músicas`);
      }
    } catch { scanPoll = setTimeout(tick, 3000); }
  };
  tick();
}

// ---------------- navegação ----------------
const TAB_NAMES = { songs: 'Músicas', albums: 'Álbuns', artists: 'Artistas', playlists: 'Playlists', downloads: 'Baixadas' };

function go(view) { S.stack.push(view); history.pushState({ v: S.stack.length }, ''); render(); window.scrollTo(0, 0); }
function setTab(tab) {
  S.tab = tab; S.stack = [];
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render(); window.scrollTo(0, 0);
}

// camadas (tela cheia / menu) também entram no histórico para o "voltar" do celular funcionar
const layers = [];
function openLayer(name, el) { el.classList.remove('hidden'); layers.push({ name, el }); history.pushState({ layer: name }, ''); }
// navega a partir de um menu/tela cheia: troca a entrada do histórico da camada pela da tela nova
function goFromLayer(v) {
  while (layers.length) closeTopLayer();
  S.stack.push(v); history.replaceState({ v: S.stack.length }, ''); render(); window.scrollTo(0, 0);
}
function closeTopLayer() { const l = layers.pop(); if (l) l.el.classList.add('hidden'); }
window.addEventListener('popstate', () => {
  if (layers.length) return closeTopLayer();
  if (S.stack.length) { S.stack.pop(); render(); }
});

// ---------------- renderização ----------------
const view = $('#view');
let observer;

function render() {
  if (observer) observer.disconnect();
  const top = S.stack[S.stack.length - 1];
  $('#backBtn').classList.toggle('hidden', !top);
  $('#tabs').classList.toggle('hidden', !!top || !!S.query);
  if (S.query && !top) return renderSearch();
  if (!top) {
    $('#title').textContent = TAB_NAMES[S.tab];
    if (!S.tracks.length && S.tab !== 'playlists' && S.tab !== 'downloads') return renderEmpty();
    return ({ songs: renderSongs, albums: renderAlbums, artists: renderArtists, playlists: renderPlaylists, downloads: renderDownloads })[S.tab]();
  }
  if (top.type === 'album') return renderAlbum(top.key);
  if (top.type === 'artist') return renderArtist(top.name);
  if (top.type === 'playlist') return renderPlaylist(top.id);
}

function renderEmpty() {
  view.innerHTML = `<div class="empty"><strong>Nenhuma música ainda</strong>
    Coloque arquivos na pasta de músicas do servidor ou toque em <b>Enviar</b> lá em cima.<br><br>
    <button class="btn primary" onclick="document.getElementById('fileInput').click()">Enviar músicas</button></div>`;
}

function trackRow(t, i, opts) {
  const cur = (S.queue[S.index] === t.id ? ' current' : '') + (S.downloads.has(t.id) ? ' dl' : '');
  const left = opts.numbered ? `<span class="num">${t.track || i + 1}</span>` : img(t.id, 'sm');
  const sub = opts.numbered ? esc(t.artist) : `${esc(t.artist)} · ${esc(t.album)}`;
  return `<div class="row${cur}" data-i="${i}" data-id="${t.id}">${left}
    <div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${sub}</div></div>
    <span class="dur">${t.duration ? fmt(t.duration) : ''}</span>
    <button class="icon-btn more" data-more="${i}" aria-label="Mais opções"><svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="12" cy="19" r="1.6" class="fill"/></svg></button>
  </div>`;
}

// Lista de músicas em blocos (bibliotecas grandes não travam o celular)
function mountTrackList(container, ids, opts = {}) {
  const CHUNK = 150;
  let shown = 0;
  const list = document.createElement('div');
  container.appendChild(list);
  const sentinel = document.createElement('div');
  sentinel.className = 'sentinel';
  container.appendChild(sentinel);
  const more = () => {
    const slice = ids.slice(shown, shown + CHUNK);
    list.insertAdjacentHTML('beforeend', slice.map((id, k) => trackRow(S.byId.get(id), shown + k, opts)).join(''));
    shown += slice.length;
    if (shown >= ids.length && observer) observer.unobserve(sentinel);
  };
  more();
  if (shown < ids.length) {
    observer = observer || new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target._more && e.target._more()), { rootMargin: '600px' });
    sentinel._more = more;
    observer.observe(sentinel);
  }
  list.addEventListener('click', (e) => {
    const m = e.target.closest('[data-more]');
    if (m) { e.stopPropagation(); return trackMenu(ids[+m.dataset.more], opts); }
    const row = e.target.closest('.row');
    if (row) playList(ids, +row.dataset.i);
  });
}

function renderSongs() {
  view.innerHTML = `<div class="hero" style="padding-top:0"><div class="actions" style="margin:0">
    <button class="btn primary" id="playAll">Tocar tudo</button><button class="btn" id="shufAll">Aleatório</button>
    <span class="t2" style="align-self:center">${S.tracks.length} músicas</span></div></div>`;
  $('#playAll').onclick = () => playList(S.songsSorted, 0);
  $('#shufAll').onclick = () => playList(S.songsSorted, 0, true);
  mountTrackList(view, S.songsSorted);
}

function albumCard(a) {
  return `<div class="card" data-album="${esc(a.key)}">${img(a.ids[0], 'md')}
    <div class="t1">${esc(a.name)}</div><div class="t2">${esc(a.artist)}${a.year ? ' · ' + a.year : ''}</div></div>`;
}
function bindCards(root) {
  root.addEventListener('click', (e) => {
    const a = e.target.closest('[data-album]');
    if (a) return go({ type: 'album', key: a.dataset.album });
    const ar = e.target.closest('[data-artist]');
    if (ar) return go({ type: 'artist', name: ar.dataset.artist });
    const pl = e.target.closest('[data-pl]');
    if (pl) return go({ type: 'playlist', id: pl.dataset.pl });
  });
}
function renderAlbums() {
  view.innerHTML = `<div class="grid">${S.albums.map(albumCard).join('')}</div>`;
  bindCards(view.firstElementChild);
}
function artistCard(ar) {
  const first = [...ar.albums][0];
  const a = S.albumByKey.get(first);
  return `<div class="card" data-artist="${esc(ar.name)}">${a ? img(a.ids[0], 'md') : ''}
    <div class="t1">${esc(ar.name)}</div><div class="t2">${ar.ids.length} música${ar.ids.length > 1 ? 's' : ''}</div></div>`;
}
function renderArtists() {
  view.innerHTML = `<div class="grid">${S.artists.map(artistCard).join('')}</div>`;
  view.querySelectorAll('.card .cover').forEach((c) => (c.style.borderRadius = '50%'));
  bindCards(view.firstElementChild);
}

function renderPlaylists() {
  const items = S.playlists.map((p) => {
    const first = p.trackIds.find((id) => S.byId.has(id));
    return `<div class="row" data-pl="${p.id}">${first ? img(first, 'sm') : '<div class="cover sm"></div>'}
      <div class="meta"><div class="t1">${esc(p.name)}</div><div class="t2">${p.trackIds.length} música${p.trackIds.length === 1 ? '' : 's'}</div></div></div>`;
  }).join('');
  view.innerHTML = `<div style="padding:4px 6px 10px"><button class="btn primary" id="newPl">+ Nova playlist</button></div>
    <div id="plList">${items || '<div class="empty">Você ainda não tem playlists.</div>'}</div>`;
  $('#newPl').onclick = () => newPlaylistSheet();
  bindCards($('#plList'));
}

function hero(coverId, title, sub, round) {
  const r = round ? ' style="border-radius:50%"' : '';
  const pic = coverId ? img(coverId, 'lg').replace('<img ', `<img${r} `) : `<div class="cover lg"${r}></div>`;
  return `<div class="hero">${pic}
    <div class="info"><h2>${esc(title)}</h2><div class="t2">${sub}</div>
    <div class="actions"><button class="btn primary" id="hPlay">Tocar</button><button class="btn" id="hShuf">Aleatório</button><span id="hExtra"></span></div></div></div>`;
}
function bindHero(ids) {
  $('#hPlay').onclick = () => playList(ids, 0);
  $('#hShuf').onclick = () => playList(ids, 0, true);
}

function renderAlbum(key) {
  const a = S.albumByKey.get(key);
  if (!a) { S.stack.pop(); return render(); }
  $('#title').textContent = 'Álbum';
  const total = a.ids.reduce((s, id) => s + (S.byId.get(id).duration || 0), 0);
  view.innerHTML = hero(a.ids[0], a.name,
    `<span class="link" id="hArtist">${esc(a.artist)}</span>${a.year ? ' · ' + a.year : ''} · ${a.ids.length} músicas${total ? ' · ' + fmt(total) : ''}`);
  bindHero(a.ids);
  downloadButton(a.ids);
  $('#hArtist').onclick = () => S.artists.some((x) => x.name === a.artist) && go({ type: 'artist', name: a.artist });
  mountTrackList(view, a.ids, { numbered: true });
}

function renderArtist(name) {
  const ar = S.artists.find((x) => x.name === name);
  if (!ar) { S.stack.pop(); return render(); }
  $('#title').textContent = 'Artista';
  const albums = [...ar.albums].map((k) => S.albumByKey.get(k)).filter(Boolean).sort((x, y) => (y.year || 0) - (x.year || 0));
  const ids = albums.flatMap((a) => a.ids.filter((id) => ar.ids.includes(id)));
  view.innerHTML = hero(albums[0] && albums[0].ids[0], name, `${albums.length} álbu${albums.length > 1 ? 'ns' : 'm'} · ${ids.length} músicas`, true) +
    `<div class="section-title">Álbuns</div><div class="grid" id="arAlbums">${albums.map(albumCard).join('')}</div><div class="section-title">Músicas</div>`;
  bindHero(ids);
  downloadButton(ids);
  bindCards($('#arAlbums'));
  mountTrackList(view, ids);
}

function renderPlaylist(id) {
  const p = S.playlists.find((x) => x.id === id);
  if (!p) { S.stack.pop(); return render(); }
  $('#title').textContent = 'Playlist';
  const ids = p.trackIds.filter((x) => S.byId.has(x));
  const total = ids.reduce((s, x) => s + (S.byId.get(x).duration || 0), 0);
  view.innerHTML = hero(ids[0], p.name, `${ids.length} músicas${total ? ' · ' + fmt(total) : ''}`);
  bindHero(ids);
  $('#hExtra').innerHTML = `<button class="btn" id="plRen">Renomear</button> <button class="btn danger" id="plDel">Excluir</button>`;
  downloadButton(ids);
  $('#plRen').onclick = () => renamePlaylistSheet(p);
  $('#plDel').onclick = async () => {
    if (!window.confirm(`Excluir a playlist "${p.name}"?`)) return;
    await api('playlists/' + p.id, { method: 'DELETE' });
    S.playlists = S.playlists.filter((x) => x.id !== p.id);
    history.back();
  };
  if (!ids.length) view.insertAdjacentHTML('beforeend', '<div class="empty">Playlist vazia. Use o menu ⋮ de uma música para adicionar.</div>');
  else mountTrackList(view, ids, { playlist: p });
}

function renderDownloads() {
  const ids = (S.songsSorted || []).filter((id) => S.downloads.has(id));
  const pend = S.dlPending.size ? ` · baixando ${S.dlPending.size}…` : '';
  if (!ids.length) {
    view.innerHTML = `<div class="empty"><strong>Nenhuma música baixada${pend}</strong>Abra um álbum, artista ou playlist e toque em <b>Baixar</b>, ou use o menu ⋮ de uma música.</div>`;
    return;
  }
  view.innerHTML = `<div class="hero" style="padding-top:0"><div class="actions" style="margin:0">
    <button class="btn primary" id="hPlay">Tocar</button><button class="btn" id="hShuf">Aleatório</button>
    <span class="t2" style="align-self:center">${ids.length} música${ids.length > 1 ? 's' : ''}${pend}</span></div></div>`;
  bindHero(ids);
  mountTrackList(view, ids);
}

// ---- downloads (só no app) ----
const meta = (id) => { const t = S.byId.get(id) || S.allTracks.find((x) => x.id === id); return t ? { id: t.id, title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, track: t.track, disc: t.disc, year: t.year, duration: t.duration, path: t.path } : { id }; };
const metaList = (ids) => JSON.stringify(ids.map(meta));
function download(ids) {
  const todo = ids.filter((id) => !S.downloads.has(id));
  if (!todo.length) return toast('Já está tudo baixado');
  N.download(metaList(todo));
  toast(`Baixando ${todo.length} música${todo.length > 1 ? 's' : ''}…`);
}
function applyDownloads(json) {
  try {
    const d = JSON.parse(json);
    const before = S.dlPending.size;
    S.downloads = new Set(d.done || []);
    S.dlPending = new Set(d.pending || []);
    document.querySelectorAll('.row[data-id]').forEach((r) => r.classList.toggle('dl', S.downloads.has(r.dataset.id)));
    document.querySelectorAll('[data-dlbtn]').forEach((b) => {
      b.textContent = b._ids.every((id) => S.downloads.has(id)) ? 'Baixado ✓' : b._ids.some((id) => S.dlPending.has(id)) ? 'Baixando…' : 'Baixar';
    });
    if (before && !S.dlPending.size) toast(d.failed ? `Downloads concluídos (${d.failed} com erro)` : 'Downloads concluídos');
    if (S.tab === 'downloads' && !S.stack.length && !S.query) render();
  } catch {}
}
window.__nativeDownloads = applyDownloads;
function downloadButton(ids) {
  if (!N || !ids.length) return;
  const b = document.createElement('button');
  b.className = 'btn';
  b.textContent = ids.every((id) => S.downloads.has(id)) ? 'Baixado ✓' : 'Baixar';
  b.onclick = () => download(ids);
  b.dataset.dlbtn = '1';
  b._ids = ids;
  $('#hExtra').prepend(b);
}

function renderSearch() {
  $('#title').textContent = 'Busca';
  const q = norm(S.query).split(/\s+/).filter(Boolean);
  const hit = (s) => q.every((w) => s.includes(w));
  const songs = S.tracks.filter((t) => hit(norm(`${t.title} ${t.artist} ${t.album}`))).slice(0, 300).map((t) => t.id);
  const albums = S.albums.filter((a) => hit(norm(`${a.name} ${a.artist}`))).slice(0, 24);
  const artists = S.artists.filter((a) => hit(norm(a.name))).slice(0, 24);
  if (!songs.length && !albums.length && !artists.length) {
    view.innerHTML = `<div class="empty">Nada encontrado para “${esc(S.query)}”.</div>`;
    return;
  }
  view.innerHTML =
    (artists.length ? `<div class="section-title">Artistas</div><div class="grid" id="sAr">${artists.map(artistCard).join('')}</div>` : '') +
    (albums.length ? `<div class="section-title">Álbuns</div><div class="grid" id="sAl">${albums.map(albumCard).join('')}</div>` : '') +
    (songs.length ? `<div class="section-title">Músicas</div>` : '');
  if (artists.length) { bindCards($('#sAr')); $('#sAr').querySelectorAll('.cover').forEach((c) => (c.style.borderRadius = '50%')); }
  if (albums.length) bindCards($('#sAl'));
  if (songs.length) mountTrackList(view, songs);
}

// ---------------- menus ----------------
function sheet(title, html, bind) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').onclick = null;
  $('#sheetBody').innerHTML = html;
  const top = layers[layers.length - 1];
  if (!top || top.name !== 'sheet') openLayer('sheet', $('#sheet'));
  bind && bind($('#sheetBody'));
}
const closeSheet = () => { if (layers.length && layers[layers.length - 1].name === 'sheet') history.back(); };
$('#sheetCancel').onclick = closeSheet;
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

function trackMenu(id, opts = {}) {
  const t = S.byId.get(id);
  const items = [
    ['next', 'Tocar em seguida'], ['queue', 'Adicionar à fila'], ['pl', 'Adicionar à playlist…'],
    ['album', 'Ir para o álbum'], ['artist', 'Ir para o artista'],
  ];
  if (opts.playlist) items.push(['rm', 'Remover desta playlist']);
  if (N) items.push(S.downloads.has(id) ? ['undl', 'Remover download'] : ['dl', 'Baixar para ouvir offline']);
  sheet(`${t.title} — ${t.artist}`, items.map(([k, l]) => `<button class="sheet-item" data-k="${k}">${l}</button>`).join(''), (b) => {
    b.onclick = async (e) => {
      const k = e.target.closest('[data-k]')?.dataset.k;
      if (!k) return;
      if (k === 'pl') return addToPlaylistSheet([id]);
      if (k === 'album') return goFromLayer({ type: 'album', key: t._album });
      if (k === 'artist') return goFromLayer({ type: 'artist', name: t.artist });
      closeSheet();
      if (k === 'next') { playNext([id]); toast('Toca em seguida'); }
      if (k === 'dl') download([id]);
      if (k === 'undl') { N.removeDownload(id); toast('Download removido'); }
      if (k === 'queue') { enqueue([id]); toast('Adicionada à fila'); }
      if (k === 'rm') {
        const p = opts.playlist;
        const idx = p.trackIds.indexOf(id);
        if (idx >= 0) p.trackIds.splice(idx, 1);
        await api('playlists/' + p.id, { method: 'PUT', body: { trackIds: p.trackIds } });
        render();
      }
    };
  });
}

function addToPlaylistSheet(ids) {
  const list = S.playlists.map((p) => `<button class="sheet-item" data-pl="${p.id}">${esc(p.name)}</button>`).join('');
  sheet('Adicionar à playlist', `<button class="sheet-item" data-new="1"><b>+ Nova playlist</b></button>${list}`, (b) => {
    b.onclick = async (e) => {
      const el = e.target.closest('[data-pl],[data-new]');
      if (!el) return;
      if (el.dataset.new) return newPlaylistSheet(ids);
      const p = await api('playlists/' + el.dataset.pl, { method: 'PUT', body: { add: ids } });
      S.playlists = S.playlists.map((x) => (x.id === p.id ? p : x));
      closeSheet(); toast(`Adicionada a “${p.name}”`);
    };
  });
}

function nameSheet(title, value, onSave) {
  sheet(title, `<form id="nameForm"><input type="text" id="nameIn" maxlength="100" placeholder="Nome da playlist" value="${esc(value)}" required>
    <button class="btn primary block" type="submit">Salvar</button></form>`, (b) => {
    const inp = b.querySelector('#nameIn'); setTimeout(() => inp.focus(), 50);
    b.querySelector('#nameForm').onsubmit = async (e) => { e.preventDefault(); await onSave(inp.value.trim()); };
  });
}
function newPlaylistSheet(ids = []) {
  nameSheet('Nova playlist', '', async (name) => {
    let p = await api('playlists', { method: 'POST', body: { name } });
    if (ids.length) p = await api('playlists/' + p.id, { method: 'PUT', body: { add: ids } });
    S.playlists.push(p);
    closeSheet(); toast(ids.length ? `Adicionada a “${p.name}”` : 'Playlist criada');
    render();
  });
}
function renamePlaylistSheet(p) {
  nameSheet('Renomear playlist', p.name, async (name) => {
    const np = await api('playlists/' + p.id, { method: 'PUT', body: { name } });
    Object.assign(p, np); closeSheet(); render();
  });
}

// ---------------- player ----------------
function playList(ids, start = 0, shuffled = false) {
  if (!ids.length) return;
  S.original = ids.slice();
  S.shuffle = shuffled;
  if (shuffled) {
    S.queue = shuffleArr(ids.slice());
    S.index = 0;
  } else {
    S.queue = ids.slice();
    S.index = start;
  }
  loadCurrent(true);
}
function enqueue(ids) {
  if (S.index < 0) return playList(ids, 0);
  if (N) N.addItems(metaList(ids), S.queue.length);
  S.queue.push(...ids); S.original.push(...ids); saveState(); renderQueue();
}
function playNext(ids) {
  if (S.index < 0) return playList(ids, 0);
  if (N) N.addItems(metaList(ids), S.index + 1);
  S.queue.splice(S.index + 1, 0, ...ids);
  const oi = S.original.indexOf(S.queue[S.index]);
  S.original.splice(oi + 1, 0, ...ids);
  saveState(); renderQueue();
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
  if (S.index < 0) { if (S.songsSorted && S.songsSorted.length) playList(S.songsSorted, 0, true); return; }
  if (N) return N.toggle();
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
function toggleShuffle() {
  const cur = S.queue[S.index];
  S.shuffle = !S.shuffle;
  if (S.shuffle) {
    const rest = S.queue.filter((_, i) => i !== S.index);
    S.queue = [cur, ...shuffleArr(rest)]; S.index = 0;
  } else {
    S.queue = S.original.slice(); S.index = Math.max(0, S.queue.indexOf(cur));
  }
  if (N) N.reorder(metaList(S.queue), S.index);
  updateToggles(); renderQueue(); saveState();
}
function cycleRepeat() {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat];
  if (N) N.setRepeat(S.repeat);
  updateToggles(); saveState();
  toast({ off: 'Repetir desligado', all: 'Repetir tudo', one: 'Repetir esta música' }[S.repeat]);
}
function updateToggles() {
  $('#shuffleBtn').classList.toggle('on', S.shuffle);
  $('#repeatBtn').classList.toggle('on', S.repeat !== 'off');
  $('#repeatOne').classList.toggle('hidden', S.repeat !== 'one');
}

function updateNowPlaying(t) {
  if (!t) return;
  $('#mini').classList.remove('hidden');
  for (const el of ['#miniCover', '#fullCover']) {
    const im = $(el); im.src = coverUrl(t.id); im.onerror = () => { im.onerror = null; im.src = BLANK; };
  }
  $('#miniTitle').textContent = $('#fullTitle').textContent = t.title;
  $('#miniArtist').textContent = t.artist;
  $('#fullArtist').textContent = t.artist;
  $('#fullAlbum').textContent = t.album;
  document.title = `${t.title} · ${t.artist}`;
  document.querySelectorAll('.row.current').forEach((r) => r.classList.remove('current'));
  document.querySelectorAll(`.row[data-id="${t.id}"]`).forEach((r) => r.classList.add('current'));
  tintFrom($('#fullCover'));
  renderQueue();
  if (!N && 'mediaSession' in navigator) {
    const art = new URL(coverUrl(t.id), location.href).href;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album,
      artwork: [{ src: art, sizes: '512x512' }],
    });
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
      const n = d.length / 4; set(`rgb(${(r / n) * 0.55 | 0},${(g / n) * 0.55 | 0},${(b / n) * 0.55 | 0})`);
    } catch { set('#1b2a24'); }
  };
  if (im.complete && im.naturalWidth) run(); else { im.onload = run; set('#1b2a24'); }
}

function renderQueue() {
  const q = $('#queueList');
  if ($('#queuePanel').classList.contains('hidden')) return;
  const from = Math.max(0, S.index), ids = S.queue.slice(from, from + 100);
  q.innerHTML = ids.map((id, k) => {
    const t = S.byId.get(id); if (!t) return '';
    return `<div class="row${k === 0 ? ' current' : ''}" data-q="${from + k}">${img(id, 'sm')}
      <div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${esc(t.artist)}</div></div>
      ${k ? `<button class="icon-btn more" data-rm="${from + k}" aria-label="Tirar da fila"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : ''}</div>`;
  }).join('') + (S.queue.length - from > 100 ? `<div class="t2" style="padding:8px">+ ${S.queue.length - from - 100} músicas</div>` : '');
}
$('#queueList').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-rm]');
  if (rm) {
    const i = +rm.dataset.rm, id = S.queue[i];
    S.queue.splice(i, 1);
    if (N) N.removeItem(i);
    const oi = S.original.indexOf(id); if (oi >= 0) S.original.splice(oi, 1);
    renderQueue(); saveState(); return;
  }
  const row = e.target.closest('[data-q]');
  if (row) {
    S.index = +row.dataset.q;
    if (N) { N.skipTo(S.index); updateNowPlaying(S.byId.get(S.queue[S.index])); return; }
    loadCurrent(true);
  }
});
$('#queueClear').onclick = () => {
  const cur = S.queue[S.index];
  S.queue = cur ? [cur] : []; S.original = S.queue.slice(); S.index = cur ? 0 : -1;
  if (N) N.keepOnlyCurrent();
  renderQueue(); saveState();
};
$('#queueBtn').onclick = () => {
  const p = $('#queuePanel'); p.classList.toggle('hidden'); renderQueue();
  if (!p.classList.contains('hidden')) p.scrollIntoView({ behavior: 'smooth' });
};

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

// controles na tela de bloqueio / fone bluetooth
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
  store.set('state', { queue: S.queue, original: S.original, index: S.index, shuffle: S.shuffle, repeat: S.repeat, time: (N ? nativePos : audio.currentTime) || 0 });
}
function restoreState() {
  const st = store.get('state', null);
  const v = store.get('volume', 1);
  audio.volume = v; vol.value = Math.round(v * 100); paintRange(vol);
  if (N) return restoreNative(st);
  if (!st || !st.queue) return;
  S.queue = st.queue.filter((id) => S.byId.has(id));
  S.original = (st.original || st.queue).filter((id) => S.byId.has(id));
  S.shuffle = !!st.shuffle; S.repeat = st.repeat || 'off';
  S.index = Math.min(st.index, S.queue.length - 1);
  updateToggles();
  if (S.index >= 0) loadCurrent(false, st.time || 0);
}

// No app: se o player nativo já está tocando, adota a fila dele; senão retoma a última fila salva
let nativeQ = null, libLoaded = false, restored = false;
window.__nativeReady = (json) => { try { nativeQ = JSON.parse(json); } catch { nativeQ = { ids: [] }; } maybeRestore(); };
function maybeRestore() { if (N && libLoaded && nativeQ && !restored) { restored = true; doRestoreNative(); } }
function restoreNative() { maybeRestore(); }
function doRestoreNative() {
  const st = store.get('state', null);
  if (nativeQ.ids && nativeQ.ids.length) {
    S.queue = nativeQ.ids.slice();
    const orig = st && st.original && st.original.length >= S.queue.length ? st.original : S.queue;
    S.original = orig.slice();
    S.index = Math.max(0, nativeQ.index);
    S.repeat = nativeQ.repeat || 'off';
    S.shuffle = !!(st && st.shuffle);
    updateToggles();
    lastNativeId = S.queue[S.index];
    updateNowPlaying(S.byId.get(lastNativeId) || meta(lastNativeId));
    return;
  }
  if (!st || !st.queue) return;
  S.queue = st.queue.filter((id) => S.byId.has(id));
  S.original = (st.original || st.queue).filter((id) => S.byId.has(id));
  S.shuffle = !!st.shuffle; S.repeat = st.repeat || 'off';
  S.index = Math.min(st.index, S.queue.length - 1);
  updateToggles();
  N.setRepeat(S.repeat);
  if (S.index >= 0) loadCurrent(false, st.time || 0);
}

// ---------------- configurações do app ----------------
function settingsSheet(first) {
  let c = {};
  try { c = JSON.parse(N.getConfig()); } catch {}
  sheet('Servidor', `<form id="cfgForm">
      <label class="lbl">Endereço em casa</label>
      <input type="text" id="cfgHome" placeholder="192.168.0.249:4600" value="${esc(c.home || '')}" autocapitalize="off" autocorrect="off">
      <label class="lbl">Endereço fora de casa (Tailscale)</label>
      <input type="text" id="cfgRemote" placeholder="100.x.x.x:4600" value="${esc(c.remote || '')}" autocapitalize="off" autocorrect="off">
      <p class="t2">${first ? 'Confira o endereço do seu Sonora.' : `Conectado agora em: <b>${esc(c.active || 'nenhum')}</b>`}<br>O app tenta o de casa primeiro e, se não achar, usa o do Tailscale.</p>
      <button class="btn primary block" type="submit">Salvar</button>
      ${S.downloads.size ? `<button class="btn block danger" type="button" id="cfgClear">Apagar todos os downloads (${S.downloads.size})</button>` : ''}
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

// ---------------- botões gerais ----------------
$('#miniPlay').onclick = $('#playBtn').onclick = togglePlay;
$('#miniNext').onclick = $('#nextBtn').onclick = () => next();
$('#miniPrev').onclick = $('#prevBtn').onclick = prev;
$('#shuffleBtn').onclick = toggleShuffle;
$('#repeatBtn').onclick = cycleRepeat;
$('#miniOpen').onclick = $('#miniCover').onclick = () => openLayer('full', $('#full'));
$('#fullClose').onclick = () => history.back();
$('#fullArtist').onclick = () => { const t = S.byId.get(S.queue[S.index]); if (t) goFromLayer({ type: 'artist', name: t.artist }); };
$('#fullAlbum').onclick = () => { const t = S.byId.get(S.queue[S.index]); if (t) goFromLayer({ type: 'album', key: t._album }); };
$('#backBtn').onclick = () => history.back();
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

let searchT;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchT);
  searchT = setTimeout(() => { S.query = e.target.value.trim(); S.stack = []; render(); }, 180);
});

$('#scanBtn').onclick = async () => { await api('scan', { method: 'POST' }); toast('Atualizando biblioteca…'); pollScan(); };
$('#uploadBtn').onclick = () => (N ? N.pickUpload() : $('#fileInput').click());
$('#setBtn').onclick = () => N && settingsSheet(false);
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
function showLogin() { $('#login').classList.remove('hidden'); $('#loginPass').focus(); }
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('login', { method: 'POST', body: { password: $('#loginPass').value } });
    $('#login').classList.add('hidden'); start();
  } catch (err) { $('#loginErr').textContent = err.message === 'login' ? '' : err.message; }
};

// ---------------- início ----------------
async function start() {
  if (N) {
    try { applyDownloads(N.downloads()); } catch {}
    try { S.repeat = 'off'; } catch {}
  }
  try {
    await loadLibrary();
    libLoaded = true;
    restoreState();
  } catch (err) {
    if (err.message !== 'login') {
      view.innerHTML = `<div class="empty"><strong>Não consegui falar com o servidor</strong>${esc(err.message)}${N ? '<br><br><button class="btn primary" id="cfgOpen">Configurar servidor</button>' : ''}</div>`;
      if (N) { $('#cfgOpen').onclick = () => settingsSheet(true); }
    }
  }
}
(async () => {
  if (!N) {
    try {
      const a = await fetch('api/auth').then((r) => r.json());
      if (a.required && !a.ok) return showLogin();
    } catch {}
  }
  start();
})();
