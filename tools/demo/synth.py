"""Gera as músicas da demonstração do Sonora (todas feitas aqui, sem direitos de terceiros)."""
import numpy as np, sys, os
from scipy.signal import lfilter, butter, fftconvolve

SR = 44100
rng_global = np.random.default_rng(7)

def mf(m): return 440.0 * 2 ** ((m - 69) / 12)

def env_adsr(n, a, d, s, r, sr=SR):
    a, d, r = int(a * sr), int(d * sr), int(r * sr)
    e = np.full(n, s, dtype=np.float32)
    a = min(a, n); e[:a] = np.linspace(0, 1, a, endpoint=False) if a else e[:a]
    d2 = min(d, n - a)
    if d2 > 0: e[a:a + d2] = np.linspace(1, s, d2, endpoint=False)
    if r > 0 and n > r: e[n - r:] *= np.linspace(1, 0, r)
    return e

def saw(f, n, phase=0.0, harm=None):
    t = np.arange(n) / SR
    if harm is None: harm = max(1, min(40, int(SR / 2 / f) - 1))
    out = np.zeros(n, dtype=np.float32)
    for k in range(1, harm + 1):
        out += np.sin(2 * np.pi * k * f * t + phase * k) / k
    return out * 0.6

def square(f, n, harm=None):
    t = np.arange(n) / SR
    if harm is None: harm = max(1, min(31, int(SR / 2 / f) - 1))
    out = np.zeros(n, dtype=np.float32)
    for k in range(1, harm + 1, 2):
        out += np.sin(2 * np.pi * k * f * t) / k
    return out * 0.8

def lp(x, fc, order=2):
    b, a = butter(order, min(fc, SR / 2 - 100) / (SR / 2), 'low'); return lfilter(b, a, x).astype(np.float32)
def hp(x, fc, order=2):
    b, a = butter(order, fc / (SR / 2), 'high'); return lfilter(b, a, x).astype(np.float32)
def bp(x, lo, hi):
    b, a = butter(2, [lo / (SR / 2), hi / (SR / 2)], 'band'); return lfilter(b, a, x).astype(np.float32)

class Mix:
    def __init__(self, secs):
        self.n = int(secs * SR) + SR * 4
        self.L = np.zeros(self.n, np.float32); self.R = np.zeros(self.n, np.float32)
        self.buses = {}
    def bus(self, name):
        if name not in self.buses: self.buses[name] = [np.zeros(self.n, np.float32), np.zeros(self.n, np.float32)]
        return self.buses[name]
    def add(self, name, t, sig, pan=0.0, gain=1.0):
        i = int(t * SR)
        if i >= self.n: return
        sig = sig[: self.n - i] * gain
        l, r = self.bus(name)
        l[i:i + len(sig)] += sig * np.sqrt(0.5 * (1 - pan)); r[i:i + len(sig)] += sig * np.sqrt(0.5 * (1 + pan))

def reverb_ir(secs, damp=4000, seed=1):
    r = np.random.default_rng(seed); n = int(secs * SR)
    t = np.arange(n) / SR; dec = np.exp(-6.9 * t / secs)
    irs = []
    for _ in range(2):
        x = r.standard_normal(n).astype(np.float32) * dec
        irs.append(lp(x, damp) * 0.08)
    return irs

def reverb(stereo, ir, wet):
    l, r = stereo
    m = (l + r) * 0.5
    wl = fftconvolve(m, ir[0])[: len(l)]; wr = fftconvolve(m, ir[1])[: len(r)]
    return [l + wl * wet, r + wr * wet]

# ---------------- instrumentos ----------------
def kick(n=None):
    n = int(0.42 * SR); t = np.arange(n) / SR
    f = 45 + 110 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph) * np.exp(-t * 7.5)
    click = np.exp(-t * 400) * 0.4
    return np.tanh((x + click) * 1.6).astype(np.float32) * 0.9

def snare(gated=False, seed=0):
    r = np.random.default_rng(seed); n = int((0.45 if gated else 0.22) * SR); t = np.arange(n) / SR
    noise = bp(r.standard_normal(n).astype(np.float32), 1200, 7000)
    body = np.sin(2 * np.pi * 185 * t) * np.exp(-t * 30)
    if gated:
        e = np.where(t < 0.30, np.exp(-t * 3.0), np.exp(-0.9) * np.exp(-(t - 0.30) * 60))
    else:
        e = np.exp(-t * 22)
    return ((noise * 0.55 + body * 0.6) * e).astype(np.float32)

def clap(seed=0):
    r = np.random.default_rng(seed); n = int(0.25 * SR); t = np.arange(n) / SR
    noise = bp(r.standard_normal(n).astype(np.float32), 900, 4500)
    e = np.zeros(n, np.float32)
    for o in (0, 0.010, 0.021):
        e += (t >= o) * np.exp(-np.maximum(t - o, 0) * 90) * 0.7
    e += (t >= 0.03) * np.exp(-np.maximum(t - 0.03, 0) * 16)
    return noise * e * 0.6

def hat(open_=False, seed=0):
    r = np.random.default_rng(seed); n = int((0.22 if open_ else 0.06) * SR); t = np.arange(n) / SR
    x = hp(r.standard_normal(n).astype(np.float32), 7000)
    return (x * np.exp(-t * (14 if open_ else 70))).astype(np.float32) * 0.35

def bass(m, dur, cutoff=700, kind='saw'):
    n = int(dur * SR); f = mf(m)
    x = (saw(f, n, harm=20) if kind == 'saw' else square(f, n, harm=15)) + 0.6 * np.sin(2 * np.pi * f / 2 * np.arange(n) / SR)
    t = np.arange(n) / SR
    fenv = cutoff * (0.5 + 1.5 * np.exp(-t * 12))
    # filtro variando: aproxima em 3 blocos
    y = np.concatenate([lp(x[i:i + 2048], float(fenv[i])) for i in range(0, n, 2048)])
    return y * env_adsr(n, 0.004, 0.08, 0.7, 0.03) * 0.55

def pad(chord, dur, bright=1800, seed=0):
    n = int(dur * SR); out = np.zeros(n, np.float32)
    for k, m in enumerate(chord):
        for det in (-0.08, 0.0, 0.08):
            out += saw(mf(m + det), n, phase=(seed + k + det) * 1.3, harm=14)
    out = lp(out, bright) / (len(chord) * 3)
    return out * env_adsr(n, 0.35, 0.3, 0.85, min(0.6, dur * 0.4)) * 0.9

def stab(chord, dur):
    n = int(dur * SR); out = np.zeros(n, np.float32)
    for m in chord:
        out += square(mf(m), n, harm=9) * 0.5 + saw(mf(m + 12), n, harm=8) * 0.25
    out = lp(out, 2600) / len(chord)
    return out * env_adsr(n, 0.003, 0.12, 0.25, 0.05)

def lead(m, dur, kind='saw', vib=True, cutoff=3500):
    n = int(dur * SR); t = np.arange(n) / SR
    f = mf(m) * (1 + (0.004 * np.sin(2 * np.pi * 5.5 * t) * np.clip(t * 3, 0, 1) if vib else 0))
    ph = 2 * np.pi * np.cumsum(f) / SR
    if kind == 'saw':
        x = sum(np.sin(ph * k) / k for k in range(1, 16)) * 0.55
    else:
        x = sum(np.sin(ph * k) / k for k in range(1, 16, 2)) * 0.7
    x = lp(x.astype(np.float32), cutoff)
    return x * env_adsr(n, 0.01, 0.15, 0.7, 0.08) * 0.42

def pluck(m, dur):
    n = int(dur * SR); t = np.arange(n) / SR; f = mf(m)
    x = sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * (6 + 5 * k)) / k for k in range(1, 9))
    return (x * np.exp(-t * 4)).astype(np.float32) * 0.45

def piano(m, dur, vel=0.8):
    n = int(min(dur + 1.2, 4.5) * SR); t = np.arange(n) / SR; f = mf(m)
    B = 0.0004
    x = np.zeros(n, np.float32)
    amps = [1, 0.55, 0.32, 0.22, 0.12, 0.08, 0.05, 0.035, 0.02]
    for k, a in enumerate(amps, 1):
        fk = f * k * np.sqrt(1 + B * k * k)
        if fk > SR / 2 - 500: break
        dec = (0.9 + 0.35 * k) * (1 + (m - 60) / 40)
        x += a * np.sin(2 * np.pi * fk * t) * (0.6 * np.exp(-t * dec) + 0.4 * np.exp(-t * dec * 0.25))
    x *= np.minimum(1, t / 0.003)
    # solta a tecla
    rel = int(dur * SR)
    if rel < n: x[rel:] *= np.exp(-np.arange(n - rel) / SR * 9)
    soft = lp(x, 1800 + 4000 * vel)
    return soft * vel * 0.35

def strings(chord, dur):
    n = int(dur * SR); out = np.zeros(n, np.float32); t = np.arange(n) / SR
    for m in chord:
        for det in (-0.06, 0.05):
            f = mf(m + det) * (1 + 0.003 * np.sin(2 * np.pi * 5 * t + m))
            ph = 2 * np.pi * np.cumsum(f) / SR
            out += sum(np.sin(ph * k) / k for k in range(1, 10)).astype(np.float32)
    out = lp(out, 2200) / (len(chord) * 2)
    return out * env_adsr(n, 0.8, 0.5, 0.9, min(1.0, dur * 0.45)) * 0.35

# ---------------- teoria ----------------
MAJ = [0, 2, 4, 5, 7, 9, 11]; MIN = [0, 2, 3, 5, 7, 8, 10]
def triad(root, minor, inv_base=60, sev=False):
    ints = [0, 3, 7] if minor else [0, 4, 7]
    if sev: ints = ints + [10 if minor else 11]
    notes = [root + i for i in ints]
    while min(notes) < inv_base - 5: notes = [x + 12 for x in notes]
    while min(notes) > inv_base + 6: notes = [x - 12 for x in notes]
    return sorted(notes)

def melody(rng, chords, scale, key, bars, beats=4, low=72, high=86, density=0.6):
    """Melodia de 2 compassos repetida com variações. chords: lista (root, minor) por compasso."""
    pool = [key + o + 12 * k for k in range(-2, 4) for o in scale]
    pool = [p for p in pool if low <= p <= high]
    rhythms = [[1, 1, 1, 1], [1.5, 0.5, 1, 1], [0.5, 0.5, 1, 2], [2, 1, 1], [1, 0.5, 0.5, 2], [0.5, 1, 0.5, 2], [3, 1], [1, 1, 2]]
    motif = []
    for b in range(2):
        r = rhythms[rng.integers(len(rhythms))]
        motif.append(r)
    notes = []
    prev = pool[len(pool) // 2]
    for bar in range(bars):
        root, minor = chords[bar % len(chords)]
        ct = [p for p in pool if (p - root) % 12 in ((0, 3, 7) if minor else (0, 4, 7))]
        r = motif[bar % 2] if rng.random() > 0.25 else rhythms[rng.integers(len(rhythms))]
        t = 0.0
        for i, d in enumerate(r):
            if rng.random() > density + 0.25 and i > 0:
                t += d; continue
            cand = ct if (t == 0 or rng.random() < 0.6) else pool
            cand = sorted(cand, key=lambda p: abs(p - prev) + rng.random() * 3)
            p = cand[0] if rng.random() < 0.7 else cand[min(len(cand) - 1, 1 + rng.integers(3))]
            notes.append((bar * beats + t, d, p)); prev = p; t += d
    return notes

def master(mix, fade_in=0.5, fade_out=6.0, length=None):
    L, R = mix.L.copy(), mix.R.copy()
    for name, (l, r) in mix.buses.items():
        L += l; R += r
    n = int(length * SR) if length else len(L)
    L, R = L[:n], R[:n]
    L, R = hp(L, 28), hp(R, 28)
    peak = max(np.abs(L).max(), np.abs(R).max()) + 1e-9
    L, R = L / peak * 1.25, R / peak * 1.25
    L, R = np.tanh(L) / np.tanh(1.25), np.tanh(R) / np.tanh(1.25)
    fi, fo = int(fade_in * SR), int(fade_out * SR)
    for x in (L, R):
        x[:fi] *= np.linspace(0, 1, fi); x[-fo:] *= np.linspace(1, 0, fo) ** 1.5
    st = np.stack([L, R], 1) * 0.89
    return st

# ---------------- estilos ----------------
def house(seed, key, bpm, prog_deg, bars=36):
    rng = np.random.default_rng(seed)
    spb = 60 / bpm; bar = spb * 4; total = bars * bar
    mix = Mix(total)
    scale = MIN
    chords = []
    for d in prog_deg:
        root = key + scale[d % 7] + 12 * (d // 7)
        minor = (scale[(d + 2) % 7] - scale[d % 7]) % 12 == 3
        chords.append((root, minor))
    K, S, C, H, OH = kick(), snare(seed=seed), clap(seed), hat(seed=seed), hat(True, seed)
    mel = melody(rng, chords, scale, key + 12, bars, low=69, high=84, density=0.55)
    sc = np.ones(mix.n, np.float32)  # sidechain
    kn = int(0.32 * SR); duck = 1 - 0.65 * np.exp(-np.arange(kn) / SR * 11)
    for b in range(bars):
        t0 = b * bar
        root, minor = chords[b % len(chords)]
        sec = 0 if b < 4 else 1 if b < 12 else 2 if b < 20 else 3 if b < 28 else 4
        for beat in range(4):
            tb = t0 + beat * spb
            if sec in (1, 2, 3) or (sec == 4 and b < bars - 3):
                mix.add('drums', tb, K, gain=1.0)
                i = int(tb * SR); sc[i:i + kn] = np.minimum(sc[i:i + kn], duck[: len(sc[i:i + kn])])
            if sec >= 1 and beat in (1, 3): mix.add('drums', tb, C, gain=0.7, pan=0.05)
            if sec >= 1: mix.add('drums', tb + spb / 2, OH, gain=0.55, pan=0.25)
            if sec >= 2:
                mix.add('drums', tb, H, gain=0.35, pan=-0.3); mix.add('drums', tb + spb * 0.75, H, gain=0.3, pan=-0.3)
            # baixo nos contratempos
            if sec >= 1 and sec < 4 or (sec == 4 and b < bars - 4):
                mix.add('bass', tb + spb / 2, bass(root - 24 + (12 if beat == 3 and b % 2 else 0), spb * 0.45, cutoff=600), gain=0.9)
        ch = triad(root, minor, 62, sev=True)
        mix.add('pad', t0, pad(ch, bar + 0.1, bright=1400 if sec in (0, 4) else 2400, seed=b), pan=0.0, gain=0.8)
        if sec in (2, 3):
            for s in (1.5, 2.5, 3.5):
                if rng.random() < 0.8: mix.add('stab', t0 + s * spb, stab(ch, spb * 0.4), pan=0.15, gain=0.55)
    for (bt, d, p) in mel:
        if 12 * 4 <= bt < 28 * 4:
            mix.add('lead', bt * spb, pluck(p, d * spb), pan=-0.15, gain=0.9)
            mix.add('lead', bt * spb + spb * 0.75, pluck(p, d * spb), pan=0.4, gain=0.25)  # eco
    for name in ('pad', 'bass', 'stab'):
        l, r = mix.bus(name); l *= sc; r *= sc
    ir = reverb_ir(2.2, seed=seed)
    for name, wet in (('pad', 0.5), ('lead', 0.6), ('stab', 0.4), ('drums', 0.08)):
        mix.buses[name] = reverb(mix.bus(name), ir, wet)
    return master(mix, length=total + 1.5)

def synthpop(seed, key, bpm, prog_deg, bars=32, mode=MAJ):
    rng = np.random.default_rng(seed)
    spb = 60 / bpm; bar = spb * 4; total = bars * bar
    mix = Mix(total)
    chords = []
    for d in prog_deg:
        root = key + mode[d % 7]
        minor = (mode[(d + 2) % 7] - mode[d % 7]) % 12 == 3
        chords.append((root, minor))
    K, S, H = kick(), snare(gated=True, seed=seed), hat(seed=seed)
    mel = melody(rng, chords, mode, key + 12, bars, low=67, high=83, density=0.7)
    for b in range(bars):
        t0 = b * bar; root, minor = chords[b % len(chords)]
        sec = 0 if b < 4 else 1 if b < 12 else 2 if b < 24 else 3
        ch = triad(root, minor, 64)
        for beat in range(4):
            tb = t0 + beat * spb
            if sec >= 1 and not (sec == 3 and b >= bars - 2):
                if beat in (0, 2) or (beat == 3 and b % 4 == 3): mix.add('drums', tb, K * 0.85)
                if beat in (1, 3): mix.add('snare', tb, S, gain=0.9)
                for e in range(2): mix.add('drums', tb + e * spb / 2, H, gain=0.35, pan=0.3)
            # baixo em colcheias
            if sec >= 1 and not (sec == 3 and b >= bars - 2):
                for e in range(2):
                    mix.add('bass', tb + e * spb / 2, bass(root - 24, spb * 0.42, cutoff=900, kind='square'), gain=0.75)
        # arpejo em semicolcheias (o som clássico dos anos 80)
        arp = ch + [ch[0] + 12]
        pattern = [0, 1, 2, 3, 2, 1, 0, 2]
        for s in range(16):
            if sec == 0 and s % 2: continue
            m = arp[pattern[s % 8] % len(arp)] + 12
            mix.add('arp', t0 + s * spb / 4, lead(m, spb / 4 * 0.9, kind='square', vib=False, cutoff=2800), pan=(0.35 if s % 2 else -0.35), gain=0.45)
        mix.add('pad', t0, pad(ch, bar + 0.1, bright=1600, seed=b + seed), gain=0.6)
    for (bt, d, p) in mel:
        if 12 * 4 <= bt < 30 * 4:
            mix.add('lead', bt * spb, lead(p, d * spb * 0.95, kind='saw', cutoff=3200), pan=0.0, gain=0.8)
    ir = reverb_ir(1.8, seed=seed)
    for name, wet in (('pad', 0.5), ('lead', 0.45), ('arp', 0.35), ('snare', 0.55), ('drums', 0.05)):
        mix.buses[name] = reverb(mix.bus(name), ir, wet)
    return master(mix, length=total + 1.5)

def pianoPiece(seed, key, bpm, prog, bars=24, minor_key=False):
    rng = np.random.default_rng(seed)
    spb = 60 / bpm; bar = spb * 4; total = bars * bar
    mix = Mix(total)
    mode = MIN if minor_key else MAJ
    chords = []
    for d in prog:
        root = key + mode[d % 7]
        minor = (mode[(d + 2) % 7] - mode[d % 7]) % 12 == 3
        chords.append((root, minor))
    mel = melody(rng, chords, mode, key + 12, bars, low=67, high=84, density=0.45)
    for b in range(bars):
        t0 = b * bar; root, minor = chords[b % len(chords)]
        ch = triad(root, minor, 55, sev=True)
        swingv = lambda: 0.55 + rng.random() * 0.2
        mix.add('pianoL', t0, piano(root - 12, bar, vel=0.55), pan=-0.25)
        arp = [ch[0], ch[1], ch[2], ch[-1], ch[2], ch[1]] if len(ch) > 3 else ch + ch[::-1]
        for s in range(8):
            m = arp[s % len(arp)]
            mix.add('pianoL', t0 + s * spb / 2 + rng.random() * 0.012, piano(m, spb / 2 * 1.6, vel=swingv() * 0.8), pan=-0.1 + 0.05 * (m - 60) / 12)
        if 4 <= b < bars - 2:
            mix.add('str', t0, strings(triad(root, minor, 60), bar + 0.2), gain=0.9 if b >= 8 else 0.5)
    for (bt, d, p) in mel:
        if 4 * 4 <= bt < (bars - 2) * 4:
            mix.add('pianoR', bt * spb + rng.random() * 0.01, piano(p, d * spb, vel=0.7 + rng.random() * 0.2), pan=0.2)
    ir = reverb_ir(2.8, damp=3500, seed=seed)
    for name, wet in (('pianoL', 0.35), ('pianoR', 0.4), ('str', 0.6)):
        mix.buses[name] = reverb(mix.bus(name), ir, wet)
    return master(mix, fade_out=7, length=total + 2.5)

TRACKS = {
    # id: (função, args)
    'luzes': lambda: house(11, 57, 122, [0, 5, 2, 6]),         # Am F C G
    'madrugada': lambda: house(23, 53, 124, [0, 3, 6, 4], bars=36),  # Fm Bbm Eb Cm
    'pulso': lambda: house(37, 55, 120, [0, 6, 5, 6], bars=34),
    'fita': lambda: synthpop(41, 52, 108, [0, 5, 3, 4]),        # E: E C#m A B
    'verao': lambda: synthpop(53, 55, 116, [0, 4, 5, 3], bars=34),  # G D Em C
    'radio': lambda: synthpop(67, 50, 100, [5, 3, 0, 4], bars=30),  # D: Bm G D A
    'primavera': lambda: pianoPiece(71, 60, 78, [0, 5, 3, 4]),  # C Am F G
    'chuva': lambda: pianoPiece(83, 57, 70, [0, 5, 2, 6], bars=22, minor_key=True),
    'tarde': lambda: pianoPiece(97, 62, 84, [3, 4, 2, 5], bars=26),
}

if __name__ == '__main__':
    from scipy.io import wavfile
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    names = sys.argv[2:] or list(TRACKS)
    for k in names:
        y = TRACKS[k]()
        wavfile.write(os.path.join(out, k + '.wav'), SR, (np.clip(y, -1, 1) * 32767).astype(np.int16))
        print(k, round(len(y) / SR, 1), 's')
