// Sonora — player de música caseiro
// Lê as músicas de MUSIC_DIR, guarda biblioteca/capas/usuários/playlists em DATA_DIR
// e serve a interface web + uma API simples.

import express from 'express';
import compression from 'compression';
import multer from 'multer';
import { parseFile } from 'music-metadata';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const Estilos = await (async () => {
  for (const dir of ['./public/', '../app/src/main/assets/web/']) {
    try {
      await import(dir + 'estilos-artistas.js'); // define globalThis.ESTILO_ARTISTAS
      await import(dir + 'estilos.js');          // define globalThis.Estilos
      if (globalThis.Estilos) return globalThis.Estilos;
    } catch { /* tenta o próximo */ }
  }
  throw new Error('estilos.js não encontrado');
})();

const PORT = Number(process.env.PORT || 4600);
const MUSIC_DIR = path.resolve(process.env.MUSIC_DIR || '/music');
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/data');
const SCAN_INTERVAL_MIN = Number(process.env.SCAN_INTERVAL_MIN || 30);
const UPLOAD_SUBDIR = process.env.UPLOAD_SUBDIR || 'Enviadas';
// estilos que não entram no Sonora (o envio recusa). Ex.: BLOCKED_STYLES="funk,phonk"
const BLOCKED_STYLES = new Set(String(process.env.BLOCKED_STYLES ?? 'funk,phonk').split(',').map((x) => x.trim()).filter(Boolean));

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.wma', '.alac', '.aiff', '.aif', '.webm']);
const COVER_NAMES = ['cover', 'folder', 'front', 'album', 'capa'];
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

const LIB_FILE = path.join(DATA_DIR, 'library.json');
const COVER_DIR = path.join(DATA_DIR, 'covers');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(COVER_DIR, { recursive: true });
fs.mkdirSync(MUSIC_DIR, { recursive: true });

// ---------- utilidades ----------
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const log = (...a) => console.log(new Date().toISOString(), ...a);

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
async function writeJSON(file, data) {
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}

// Garante que o caminho fica dentro de MUSIC_DIR
function safeMusicPath(rel) {
  const abs = path.resolve(MUSIC_DIR, rel);
  if (abs !== MUSIC_DIR && !abs.startsWith(MUSIC_DIR + path.sep)) throw new Error('caminho inválido');
  return abs;
}

// ---------- biblioteca ----------
let library = readJSON(LIB_FILE, { tracks: [], scannedAt: null });
let byId = new Map(library.tracks.map((t) => [t.id, t]));
const scan = { running: false, done: 0, total: 0, startedAt: null, lastError: null };

async function walk(dir, out = []) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
  }
  return out;
}

async function readTrack(abs, st) {
  const rel = path.relative(MUSIC_DIR, abs);
  const parts = rel.split(path.sep);
  const fileBase = path.basename(abs, path.extname(abs));
  const folder = parts.length > 1 ? parts[parts.length - 2] : '';
  const base = {
    id: sha(rel), path: rel, size: st.size, mtime: st.mtimeMs,
    title: fileBase, artist: 'Artista desconhecido', album: folder || 'Sem álbum',
    albumArtist: '', track: 0, disc: 0, year: 0, genre: '', duration: 0, hasCover: false,
  };
  try {
    let mm = await parseFile(abs, { duration: false });
    // alguns formatos (opus, mp3 sem cabeçalho Xing) só dão a duração lendo o arquivo todo
    if (!mm.format.duration) mm = await parseFile(abs, { duration: true });
    const c = mm.common;
    return {
      ...base,
      title: c.title || base.title,
      artist: c.artist || (c.artists && c.artists[0]) || c.albumartist || base.artist,
      album: c.album || base.album,
      albumArtist: c.albumartist || '',
      track: (c.track && c.track.no) || 0,
      disc: (c.disk && c.disk.no) || 0,
      year: c.year || 0,
      genre: (c.genre && c.genre[0]) || '',
      duration: Math.round(mm.format.duration || 0),
      hasCover: !!(c.picture && c.picture.length),
    };
  } catch (err) {
    log('Não consegui ler as tags de', rel, '-', err.message);
    return base;
  }
}

async function runScan() {
  if (scan.running) return;
  Object.assign(scan, { running: true, done: 0, total: 0, startedAt: Date.now(), lastError: null });
  log('Varredura iniciada em', MUSIC_DIR);
  try {
    const files = await walk(MUSIC_DIR);
    scan.total = files.length;
    const old = new Map(library.tracks.map((t) => [t.path, t]));
    const result = [];
    let i = 0;
    const worker = async () => {
      while (i < files.length) {
        const abs = files[i++];
        try {
          const st = await fsp.stat(abs);
          const rel = path.relative(MUSIC_DIR, abs);
          const prev = old.get(rel);
          result.push(prev && prev.size === st.size && prev.mtime === st.mtimeMs ? prev : await readTrack(abs, st));
        } catch (err) { log('Erro em', abs, err.message); }
        scan.done++;
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker)); // 4 em paralelo: leve para o Pi
    result.sort(sortTracks);
    library = { tracks: result, scannedAt: new Date().toISOString() };
    byId = new Map(result.map((t) => [t.id, t]));
    await writeJSON(LIB_FILE, library);
    log(`Varredura concluída: ${result.length} músicas`);
  } catch (err) {
    scan.lastError = err.message;
    log('Falha na varredura:', err);
  } finally {
    scan.running = false;
  }
}

function sortTracks(a, b) {
  const aa = (a.albumArtist || a.artist).toLowerCase(), bb = (b.albumArtist || b.artist).toLowerCase();
  return aa.localeCompare(bb, 'pt') || a.album.localeCompare(b.album, 'pt') ||
    a.disc - b.disc || a.track - b.track || a.title.localeCompare(b.title, 'pt');
}

// ---------- capas ----------
const coverMiss = new Set();

async function findFolderCover(dir) {
  let entries;
  try { entries = await fsp.readdir(dir); } catch { return null; }
  const imgs = entries.filter((n) => IMG_EXT.includes(path.extname(n).toLowerCase()));
  const pref = imgs.find((n) => COVER_NAMES.includes(path.basename(n, path.extname(n)).toLowerCase()));
  const pick = pref || imgs[0];
  return pick ? path.join(dir, pick) : null;
}

async function getCover(track) {
  const cached = path.join(COVER_DIR, track.id);
  if (fs.existsSync(cached)) return { file: cached };
  if (coverMiss.has(track.id)) return null;
  const abs = safeMusicPath(track.path);
  if (track.hasCover) {
    try {
      const mm = await parseFile(abs, { duration: false });
      const pic = mm.common.picture && mm.common.picture[0];
      if (pic) {
        await fsp.writeFile(cached, pic.data);
        await fsp.writeFile(cached + '.type', pic.format || 'image/jpeg');
        return { file: cached };
      }
    } catch { /* cai para a capa da pasta */ }
  }
  const folderImg = await findFolderCover(path.dirname(abs));
  if (folderImg) return { file: folderImg, direct: true };
  coverMiss.add(track.id);
  return null;
}

// ---------- usuários ----------
// users.json: [{ id, username, name, admin, salt, hash, ver, createdAt }]
// Cada usuário tem a própria pasta em DATA_DIR/users/<id> com playlists.json e data.json (gostos/histórico).
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const USERS_DIR = path.join(DATA_DIR, 'users');
fs.mkdirSync(USERS_DIR, { recursive: true });
let users = readJSON(USERS_FILE, []);
const saveUsers = () => writeJSON(USERS_FILE, users);

// segredo que assina as sessões (gerado uma vez e guardado)
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
let SECRET;
try { SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch { SECRET = ''; }
if (SECRET.length < 32) { SECRET = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(SECRET_FILE, SECRET, { mode: 0o600 }); }

const hashPass = (pass, salt) => crypto.scryptSync(String(pass), salt, 64).toString('hex');
function checkPass(u, pass) {
  const h = Buffer.from(hashPass(pass, u.salt), 'hex');
  const ref = Buffer.from(u.hash, 'hex');
  return h.length === ref.length && crypto.timingSafeEqual(h, ref);
}
function setPass(u, pass) { u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPass(pass, u.salt); u.ver = (u.ver || 0) + 1; }
const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, admin: !!u.admin });
const cleanUsername = (s) => String(s || '').trim().toLowerCase();
const validUsername = (s) => /^[a-z0-9._-]{2,32}$/.test(s);
const validPass = (p) => typeof p === 'string' && p.length >= 4 && p.length <= 200;
const userDir = (u) => { const d = path.join(USERS_DIR, u.id); fs.mkdirSync(d, { recursive: true }); return d; };

// sessão = id do usuário + versão da senha + validade, assinados (trocar a senha derruba as sessões antigas)
const SESSION_DAYS = 365;
function makeToken(u) {
  const body = `${u.id}.${u.ver || 0}.${Date.now() + SESSION_DAYS * 864e5}`;
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('hex').slice(0, 40);
  return `${body}.${sig}`;
}
function userFromReq(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sonora=([^;]+)/);
  if (!m) return null;
  const parts = decodeURIComponent(m[1]).split('.');
  if (parts.length !== 4) return null;
  const [id, ver, exp, sig] = parts;
  const good = crypto.createHmac('sha256', SECRET).update(`${id}.${ver}.${exp}`).digest('hex').slice(0, 40);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  if (Date.now() > Number(exp)) return null;
  const u = users.find((x) => x.id === id);
  if (!u || String(u.ver || 0) !== ver) return null;
  return u;
}
function setSession(res, u) {
  res.setHeader('Set-Cookie', `sonora=${makeToken(u)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
}

// trava tentativas de senha em sequência (10 erros em 5 minutos por endereço)
const attempts = new Map();
function tooMany(ip) {
  const a = attempts.get(ip);
  return !!a && a.n >= 10 && Date.now() - a.t < 5 * 60 * 1000;
}
function failed(ip) {
  const a = attempts.get(ip);
  if (!a || Date.now() - a.t > 5 * 60 * 1000) attempts.set(ip, { n: 1, t: Date.now() });
  else a.n++;
}

// ---------- playlists e dados de cada usuário ----------
const plCache = new Map();
function getPlaylists(u) {
  if (!plCache.has(u.id)) plCache.set(u.id, readJSON(path.join(userDir(u), 'playlists.json'), []));
  return plCache.get(u.id);
}
const savePlaylists = (u) => writeJSON(path.join(userDir(u), 'playlists.json'), getPlaylists(u));

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
// compacta as respostas de texto (a biblioteca em JSON fica ~8x menor): abre mais rápido pela
// Tailscale e no 4G. Música e capas já são comprimidas e passam direto.
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: '2mb' }));

// estado do acesso: precisa criar o administrador? quem está logado?
app.get('/api/auth', (req, res) => {
  const u = userFromReq(req);
  res.json({ setup: users.length === 0, user: u ? publicUser(u) : null });
});

// primeiro acesso: cria o administrador e herda as playlists que já existiam
app.post('/api/setup', async (req, res) => {
  if (users.length) return res.status(409).json({ error: 'O administrador já foi criado' });
  const b = req.body || {};
  const username = cleanUsername(b.username);
  const name = String(b.name || '').trim().slice(0, 60) || username;
  if (!validUsername(username)) return res.status(400).json({ error: 'Usuário: 2 a 32 letras/números, sem espaços' });
  if (!validPass(b.password)) return res.status(400).json({ error: 'A senha precisa ter pelo menos 4 caracteres' });
  const u = { id: sha(username + Date.now() + Math.random()), username, name, admin: true, createdAt: new Date().toISOString() };
  setPass(u, b.password);
  users.push(u);
  await saveUsers();
  const oldPl = path.join(DATA_DIR, 'playlists.json');
  if (fs.existsSync(oldPl)) {
    await fsp.copyFile(oldPl, path.join(userDir(u), 'playlists.json'));
    await fsp.rename(oldPl, oldPl + '.migrado');
  }
  log(`Administrador criado: ${username}`);
  setSession(res, u);
  res.json({ user: publicUser(u) });
});

app.post('/api/login', (req, res) => {
  const ip = req.ip || '';
  if (tooMany(ip)) return res.status(429).json({ error: 'Muitas tentativas. Espere alguns minutos.' });
  const b = req.body || {};
  const u = users.find((x) => x.username === cleanUsername(b.username));
  if (!u || !checkPass(u, b.password || '')) {
    failed(ip);
    return res.status(401).json({ error: 'Usuário ou senha incorretos' });
  }
  attempts.delete(ip);
  setSession(res, u);
  res.json({ user: publicUser(u) });
});

app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'sonora=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

// daqui para baixo precisa estar logado
app.use('/api', (req, res, next) => {
  const u = userFromReq(req);
  if (!u) return res.status(401).json({ error: users.length ? 'Faça login' : 'Crie o administrador' });
  req.user = u;
  next();
});
const adminOnly = (req, res, next) => (req.user.admin ? next() : res.status(403).json({ error: 'Só o administrador pode fazer isso' }));

// ---- minha conta ----
app.get('/api/me', (req, res) => res.json(publicUser(req.user)));
app.put('/api/me', async (req, res) => {
  const u = req.user, b = req.body || {};
  if (typeof b.name === 'string' && b.name.trim()) u.name = b.name.trim().slice(0, 60);
  if (b.newPassword) {
    if (!checkPass(u, b.password || '')) return res.status(400).json({ error: 'Senha atual incorreta' });
    if (!validPass(b.newPassword)) return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 4 caracteres' });
    setPass(u, b.newPassword);
  }
  await saveUsers();
  setSession(res, u); // a sessão deste aparelho continua valendo
  res.json(publicUser(u));
});
// gostos e histórico (mais tocadas, ouvir de novo, buscas): seguem a pessoa em qualquer aparelho
app.get('/api/me/data', (req, res) => res.json(readJSON(path.join(userDir(req.user), 'data.json'), {})));
app.put('/api/me/data', async (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  // junta com o que já estava guardado: um app mais antigo não conhece os campos novos (ex.: "tastes")
  // e não pode apagar a escolha de estilos da pessoa
  const file = path.join(userDir(req.user), 'data.json');
  await writeJSON(file, { ...readJSON(file, {}), ...b });
  res.json({ ok: true });
});

// ---- usuários (só administrador) ----
app.get('/api/users', adminOnly, (req, res) => res.json(users.map(publicUser)));
app.post('/api/users', adminOnly, async (req, res) => {
  const b = req.body || {};
  const username = cleanUsername(b.username);
  if (!validUsername(username)) return res.status(400).json({ error: 'Usuário: 2 a 32 letras/números, sem espaços' });
  if (users.some((x) => x.username === username)) return res.status(409).json({ error: 'Esse usuário já existe' });
  if (!validPass(b.password)) return res.status(400).json({ error: 'A senha precisa ter pelo menos 4 caracteres' });
  const u = { id: sha(username + Date.now() + Math.random()), username, name: String(b.name || '').trim().slice(0, 60) || username, admin: !!b.admin, createdAt: new Date().toISOString() };
  setPass(u, b.password);
  users.push(u);
  await saveUsers();
  log(`Usuário criado: ${username}${u.admin ? ' (admin)' : ''}`);
  res.json(publicUser(u));
});
app.put('/api/users/:id', adminOnly, async (req, res) => {
  const u = users.find((x) => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado' });
  const b = req.body || {};
  if (typeof b.name === 'string' && b.name.trim()) u.name = b.name.trim().slice(0, 60);
  if (typeof b.admin === 'boolean' && b.admin !== !!u.admin) {
    if (!b.admin && users.filter((x) => x.admin).length === 1) return res.status(400).json({ error: 'Precisa sobrar pelo menos um administrador' });
    u.admin = b.admin;
  }
  if (b.password) {
    if (!validPass(b.password)) return res.status(400).json({ error: 'A senha precisa ter pelo menos 4 caracteres' });
    setPass(u, b.password);
  }
  await saveUsers();
  if (u.id === req.user.id) setSession(res, u);
  res.json(publicUser(u));
});
app.delete('/api/users/:id', adminOnly, async (req, res) => {
  const u = users.find((x) => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Você não pode apagar a si mesmo' });
  if (u.admin && users.filter((x) => x.admin).length === 1) return res.status(400).json({ error: 'Precisa sobrar pelo menos um administrador' });
  users = users.filter((x) => x.id !== u.id);
  await saveUsers();
  plCache.delete(u.id);
  await fsp.rm(path.join(USERS_DIR, u.id), { recursive: true, force: true });
  log(`Usuário apagado: ${u.username}`);
  res.json({ ok: true });
});

app.get('/api/library', (req, res) => {
  res.json({ tracks: library.tracks, scannedAt: library.scannedAt, scanning: scan.running, blockedStyles: [...BLOCKED_STYLES] });
});

app.get('/api/scan', (req, res) => res.json(scan));
app.post('/api/scan', adminOnly, (req, res) => { runScan(); res.json({ started: true }); });

app.get('/api/stream/:id', (req, res) => {
  const t = byId.get(req.params.id);
  if (!t) return res.status(404).end();
  let abs;
  try { abs = safeMusicPath(t.path); } catch { return res.status(400).end(); }
  // sendFile já trata o cabeçalho Range (necessário para avançar/voltar na música)
  res.sendFile(abs, { acceptRanges: true, maxAge: '7d', dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

app.get('/api/cover/:id', async (req, res) => {
  const t = byId.get(req.params.id);
  if (!t) return res.status(404).end();
  try {
    const c = await getCover(t);
    if (!c) return res.status(404).end();
    if (!c.direct) {
      let type = 'image/jpeg';
      try { type = fs.readFileSync(c.file + '.type', 'utf8'); } catch {}
      res.type(type);
    }
    res.sendFile(c.file, { maxAge: '30d', dotfiles: 'allow' });
  } catch { res.status(404).end(); }
});

// ---- playlists (de cada usuário) ----
app.get('/api/playlists', (req, res) => res.json(getPlaylists(req.user)));
app.post('/api/playlists', async (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ error: 'Dê um nome à playlist' });
  const pl = { id: sha(name + Date.now() + Math.random()), name, trackIds: [], createdAt: new Date().toISOString() };
  getPlaylists(req.user).push(pl);
  await savePlaylists(req.user);
  res.json(pl);
});
app.put('/api/playlists/:id', async (req, res) => {
  const pl = getPlaylists(req.user).find((p) => p.id === req.params.id);
  if (!pl) return res.status(404).json({ error: 'Playlist não encontrada' });
  const b = req.body || {};
  if (typeof b.name === 'string' && b.name.trim()) pl.name = b.name.trim().slice(0, 100);
  if (Array.isArray(b.trackIds)) pl.trackIds = b.trackIds.filter((x) => typeof x === 'string');
  if (Array.isArray(b.add)) for (const id of b.add) if (typeof id === 'string') pl.trackIds.push(id);
  await savePlaylists(req.user);
  res.json(pl);
});
app.delete('/api/playlists/:id', async (req, res) => {
  const list = getPlaylists(req.user);
  const i = list.findIndex((p) => p.id === req.params.id);
  if (i >= 0) list.splice(i, 1);
  await savePlaylists(req.user);
  res.json({ ok: true });
});

// ---------- envio de músicas: cada uma vai para a pasta do seu estilo ----------
// 1) POST /api/upload recebe os arquivos numa área temporária e descobre o estilo de cada um.
// 2) POST /api/upload/commit move para a pasta do estilo (o app pergunta quando não souber).
const STAGING = path.join(DATA_DIR, 'envios');
fs.mkdirSync(STAGING, { recursive: true });

// estilo de cada artista que já está na biblioteca (pela pasta/tag das músicas dele)
let artistStyleCache = { at: null, map: new Map() };
function artistStyles() {
  if (artistStyleCache.at === library.scannedAt) return artistStyleCache.map;
  const counts = new Map();
  for (const t of library.tracks) {
    const st = Estilos.styleOf(t);
    if (!st) continue;
    for (const a of [t.artist, t.albumArtist]) {
      if (!a) continue;
      const k = Estilos.artistKey(a);
      if (!counts.has(k)) counts.set(k, new Map());
      const m = counts.get(k); m.set(st, (m.get(st) || 0) + 1);
    }
  }
  const map = new Map([...counts].map(([k, m]) => [k, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]]));
  artistStyleCache = { at: library.scannedAt, map };
  return map;
}
function detectStyle(t) {
  const st = Estilos.styleOf(t);
  if (st) return st;
  const m = artistStyles();
  for (const a of [t.artist, t.albumArtist]) {
    if (!a) continue;
    const k = Estilos.artistKey(a), first = Estilos.artistKey(String(a).split(/[,，]| feat\.? | ft\.? /i)[0]);
    if (m.has(k)) return m.get(k);
    if (m.has(first)) return m.get(first);
  }
  return null;
}
const styleName = (id) => Estilos.STYLE_NAME[id] || id;
const selectableStyles = () => Estilos.STYLES.filter(([id, name]) => name && !BLOCKED_STYLES.has(id)).map(([id, name]) => ({ id, name }));

// pasta do estilo: usa a que já existe (ex.: "Rock Nacional" → rock) ou cria uma com o nome do estilo
async function styleFolder(id) {
  let dirs = [];
  try { dirs = (await fsp.readdir(MUSIC_DIR, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name); } catch {}
  const want = Estilos.norm(styleName(id));
  const found = dirs.find((d) => Estilos.norm(d) === want) || dirs.find((d) => Estilos.styleFromName(d) === id);
  const name = found || styleName(id).replace(/[\\/:*?"<>|]/g, '_');
  const abs = path.join(MUSIC_DIR, name);
  await fsp.mkdir(abs, { recursive: true });
  return abs;
}
// se a pasta do estilo é organizada por artista (só subpastas), a música vai para a subpasta do artista
async function targetDir(styleDir, artist) {
  let entries = [];
  try { entries = await fsp.readdir(styleDir, { withFileTypes: true }); } catch {}
  const subdirs = entries.filter((e) => e.isDirectory()).length;
  const files = entries.filter((e) => e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())).length;
  if (subdirs > 0 && files === 0 && artist) {
    const want = Estilos.artistKey(artist);
    const existing = entries.find((e) => e.isDirectory() && Estilos.artistKey(e.name) === want);
    const d = path.join(styleDir, existing ? existing.name : artist.replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 80) || 'Outros');
    await fsp.mkdir(d, { recursive: true });
    return d;
  }
  return styleDir;
}
async function moveFile(src, destDir, name) {
  const ext = path.extname(name), base = path.basename(name, ext);
  let dest = path.join(destDir, name), n = 2;
  // a mesma música já está lá (mesmo nome e tamanho): não duplica
  try { if ((await fsp.stat(dest)).size === (await fsp.stat(src)).size) { await fsp.unlink(src); return dest; } } catch {}
  while (fs.existsSync(dest)) dest = path.join(destDir, `${base} (${n++})${ext}`);
  try { await fsp.rename(src, dest); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fsp.copyFile(src, dest); await fsp.unlink(src); // pastas em discos diferentes
  }
  return dest;
}
async function cleanStaging() {
  try {
    for (const d of await fsp.readdir(STAGING)) {
      const p = path.join(STAGING, d);
      const st = await fsp.stat(p);
      if (Date.now() - st.mtimeMs > 24 * 3600 * 1000) await fsp.rm(p, { recursive: true, force: true });
    }
  } catch {}
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, req.batchDir),
    filename: (req, file, cb) => {
      // multer entrega o nome em latin1; converte para UTF-8 (acentos)
      const name = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/:*?"<>|]/g, '_');
      cb(null, name);
    },
  }),
  fileFilter: (req, file, cb) => cb(null, AUDIO_EXT.has(path.extname(file.originalname).toLowerCase())),
  limits: { fileSize: 1024 * 1024 * 1024 },
});
function newBatch(req, res, next) {
  req.batch = crypto.randomBytes(8).toString('hex');
  req.batchDir = path.join(STAGING, req.batch);
  fs.mkdir(req.batchDir, { recursive: true }, next);
}
const batchPath = (b) => (/^[a-f0-9]{16}$/.test(String(b)) ? path.join(STAGING, b) : null);

app.post('/api/upload', adminOnly, newBatch, upload.array('files', 200), async (req, res) => {
  cleanStaging();
  const items = [];
  for (const f of req.files || []) {
    let t = { title: path.basename(f.filename, path.extname(f.filename)), artist: '', album: '', albumArtist: '', genre: '', year: 0, path: f.filename };
    try {
      const c = (await parseFile(f.path, { duration: false, skipCovers: true })).common;
      t = { ...t, title: c.title || t.title, artist: c.artist || c.albumartist || '', album: c.album || '', albumArtist: c.albumartist || '', genre: (c.genre && c.genre[0]) || '', year: c.year || 0 };
    } catch {}
    const st = detectStyle(t);
    items.push({ file: f.filename, title: t.title, artist: t.artist, style: st, styleName: st ? styleName(st) : '', status: !st ? 'unknown' : BLOCKED_STYLES.has(st) ? 'blocked' : 'ok' });
  }
  log(`Envio de ${req.user.username}: ${items.length} arquivo(s) (${items.filter((i) => i.status === 'unknown').length} sem estilo, ${items.filter((i) => i.status === 'blocked').length} recusado(s))`);
  res.json({ batch: req.batch, received: items.length, items, styles: selectableStyles() });
});

// corrigir o estilo: move as músicas para a pasta do estilo certo (e atualiza as playlists de todos com os novos IDs)
app.post('/api/tracks/style', adminOnly, async (req, res) => {
  const b = req.body || {};
  const st = String(b.style || '');
  if (!Estilos.STYLE_NAME[st]) return res.status(400).json({ error: 'Estilo inválido' });
  const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string').slice(0, 500) : [];
  const moved = {};
  const styleDir = await styleFolder(st);
  for (const id of ids) {
    const t = byId.get(id);
    if (!t) continue;
    let abs;
    try { abs = safeMusicPath(t.path); } catch { continue; }
    if (!fs.existsSync(abs)) continue;
    // já está dentro da pasta desse estilo: não precisa mover
    if (abs.startsWith(styleDir + path.sep)) continue;
    const dest = await moveFile(abs, await targetDir(styleDir, t.albumArtist || t.artist), path.basename(abs));
    moved[id] = sha(path.relative(MUSIC_DIR, dest));
    // a capa ao lado (cover.jpg) fica onde estava; a embutida no arquivo vai junto
  }
  if (Object.keys(moved).length) {
    // playlists de todos os usuários passam a apontar para os novos IDs
    for (const u of users) {
      const list = getPlaylists(u);
      let changed = false;
      for (const p of list) p.trackIds = p.trackIds.map((x) => (moved[x] ? ((changed = true), moved[x]) : x));
      if (changed) await savePlaylists(u);
    }
    log(`Estilo corrigido por ${req.user.username}: ${Object.keys(moved).length} música(s) → ${styleName(st)}`);
    runScan();
  }
  res.json({ moved, style: st, styleName: styleName(st) });
});

app.post('/api/upload/commit', adminOnly, async (req, res) => {
  const b = req.body || {};
  const dir = batchPath(b.batch);
  if (!dir || !fs.existsSync(dir)) return res.status(404).json({ error: 'Envio não encontrado (expira em 24 h)' });
  const choices = b.choices && typeof b.choices === 'object' ? b.choices : {};
  const saved = [], skipped = [];
  for (const name of await fsp.readdir(dir)) {
    const src = path.join(dir, name);
    let t = { title: name, artist: '', album: '', albumArtist: '', genre: '', year: 0, path: name };
    try {
      const c = (await parseFile(src, { duration: false, skipCovers: true })).common;
      t = { ...t, title: c.title || name, artist: c.artist || c.albumartist || '', album: c.album || '', albumArtist: c.albumartist || '', genre: (c.genre && c.genre[0]) || '', year: c.year || 0 };
    } catch {}
    // escolha da pessoa (estilo ou "" = não salvar) vale mais que o estilo descoberto
    let st = Object.prototype.hasOwnProperty.call(choices, name) ? choices[name] : detectStyle(t);
    if (st && !Estilos.STYLE_NAME[st]) st = null;
    if (!st || BLOCKED_STYLES.has(st)) { skipped.push({ file: name, style: st }); await fsp.unlink(src).catch(() => {}); continue; }
    const dest = await moveFile(src, await targetDir(await styleFolder(st), t.albumArtist || t.artist), name);
    saved.push({ file: name, style: st, styleName: styleName(st), path: path.relative(MUSIC_DIR, dest) });
  }
  await fsp.rm(dir, { recursive: true, force: true });
  if (saved.length) runScan();
  log(`Envio salvo: ${saved.length} música(s), ${skipped.length} descartada(s)`);
  res.json({ saved, skipped });
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get('/{*splat}', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  log(`Sonora rodando na porta ${PORT} — músicas em ${MUSIC_DIR}, dados em ${DATA_DIR}`);
  runScan();
  if (SCAN_INTERVAL_MIN > 0) setInterval(runScan, SCAN_INTERVAL_MIN * 60 * 1000);
});
