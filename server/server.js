// Sonora — player de música caseiro
// Lê as músicas de MUSIC_DIR, guarda biblioteca/playlists/capas em DATA_DIR
// e serve a interface web + uma API simples.

import express from 'express';
import multer from 'multer';
import { parseFile } from 'music-metadata';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT || 4600);
const MUSIC_DIR = path.resolve(process.env.MUSIC_DIR || '/music');
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/data');
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const SCAN_INTERVAL_MIN = Number(process.env.SCAN_INTERVAL_MIN || 30);
const UPLOAD_SUBDIR = process.env.UPLOAD_SUBDIR || 'Enviadas';

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.wma', '.alac', '.aiff', '.aif', '.webm']);
const COVER_NAMES = ['cover', 'folder', 'front', 'album', 'capa'];
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

const LIB_FILE = path.join(DATA_DIR, 'library.json');
const PL_FILE = path.join(DATA_DIR, 'playlists.json');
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

// ---------- playlists ----------
let playlists = readJSON(PL_FILE, []);
const savePlaylists = () => writeJSON(PL_FILE, playlists);

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Senha opcional (APP_PASSWORD). Sem senha, o acesso é livre (bom atrás do Tailscale).
const TOKEN = APP_PASSWORD ? crypto.createHmac('sha256', APP_PASSWORD).update('sonora').digest('hex') : '';
function hasToken(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sonora=([a-f0-9]+)/);
  return !!m && m[1] === TOKEN;
}
app.post('/api/login', (req, res) => {
  if (!APP_PASSWORD) return res.json({ ok: true });
  if ((req.body && req.body.password) !== APP_PASSWORD) return res.status(401).json({ error: 'Senha incorreta' });
  res.setHeader('Set-Cookie', `sonora=${TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  res.json({ ok: true });
});
app.get('/api/auth', (req, res) => res.json({ required: !!APP_PASSWORD, ok: !APP_PASSWORD || hasToken(req) }));
app.use('/api', (req, res, next) => {
  if (!APP_PASSWORD || hasToken(req)) return next();
  res.status(401).json({ error: 'Faça login' });
});

app.get('/api/library', (req, res) => {
  res.json({ tracks: library.tracks, scannedAt: library.scannedAt, scanning: scan.running });
});

app.get('/api/scan', (req, res) => res.json(scan));
app.post('/api/scan', (req, res) => { runScan(); res.json({ started: true }); });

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

app.get('/api/playlists', (req, res) => res.json(playlists));
app.post('/api/playlists', async (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 100);
  if (!name) return res.status(400).json({ error: 'Dê um nome à playlist' });
  const pl = { id: sha(name + Date.now() + Math.random()), name, trackIds: [], createdAt: new Date().toISOString() };
  playlists.push(pl);
  await savePlaylists();
  res.json(pl);
});
app.put('/api/playlists/:id', async (req, res) => {
  const pl = playlists.find((p) => p.id === req.params.id);
  if (!pl) return res.status(404).json({ error: 'Playlist não encontrada' });
  const b = req.body || {};
  if (typeof b.name === 'string' && b.name.trim()) pl.name = b.name.trim().slice(0, 100);
  if (Array.isArray(b.trackIds)) pl.trackIds = b.trackIds.filter((x) => typeof x === 'string');
  if (Array.isArray(b.add)) for (const id of b.add) if (typeof id === 'string') pl.trackIds.push(id);
  await savePlaylists();
  res.json(pl);
});
app.delete('/api/playlists/:id', async (req, res) => {
  playlists = playlists.filter((p) => p.id !== req.params.id);
  await savePlaylists();
  res.json({ ok: true });
});

// Upload pelo navegador → MUSIC_DIR/Enviadas/<Artista - Álbum ou nome do arquivo>
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(MUSIC_DIR, UPLOAD_SUBDIR);
      fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
    },
    filename: (req, file, cb) => {
      // multer entrega o nome em latin1; converte para UTF-8 (acentos)
      const name = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/:*?"<>|]/g, '_');
      cb(null, name);
    },
  }),
  fileFilter: (req, file, cb) => cb(null, AUDIO_EXT.has(path.extname(file.originalname).toLowerCase())),
  limits: { fileSize: 1024 * 1024 * 1024 },
});
app.post('/api/upload', upload.array('files', 200), (req, res) => {
  const n = (req.files || []).length;
  log(`Upload: ${n} arquivo(s)`);
  if (n) runScan();
  res.json({ received: n });
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get('/{*splat}', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  log(`Sonora rodando na porta ${PORT} — músicas em ${MUSIC_DIR}, dados em ${DATA_DIR}`);
  runScan();
  if (SCAN_INTERVAL_MIN > 0) setInterval(runScan, SCAN_INTERVAL_MIN * 60 * 1000);
});
