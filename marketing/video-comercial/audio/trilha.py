"""Trilha instrumental ORIGINAL do vídeo do GestRest, sintetizada do zero (sem samples).

Estrutura (96 BPM, compasso = 2,5 s):
  0–5,2   tensão: drone grave, cluster dissonante, tique-taque acelerando, notificações
  5,2–5,6 silêncio (corte seco)
  5,6–12,4 abertura: impacto do logo, pad Am9 → Fmaj7, arpejo esparso
  12,4–42 operação: pulso suave, baixo, arpejo pluck (Am – F – C – G)
  42–62   crescendo: pad mais aberto, risers, mais camadas
  62–82   cheio: tudo + linha melódica discreta
  82–90   conclusão: acorde final de Dó (add9) com impacto e cauda

Efeitos de interface (clique, toque, notificação, contagem, whoosh) entram nos tempos
exatos das animações, lidos de eventos.json (gerado por `node video/render.cjs eventos`).

Uso: python3 trilha.py eventos.json saida.wav
"""
import json
import sys
import wave

import numpy as np

SR = 48000
DUR = 90.0
N = int(SR * DUR)
rng = np.random.default_rng(42)
BEAT = 60 / 96
BAR = 4 * BEAT


def t_arr(d):
    return np.arange(int(SR * d)) / SR


def note(n):  # MIDI -> Hz
    return 440.0 * 2 ** ((n - 69) / 12)


def env(d, a=0.01, r=0.2, sus=1.0):
    t = t_arr(d)
    e = np.minimum(1, t / max(a, 1e-4)) * sus
    rel = np.clip((d - t) / max(r, 1e-4), 0, 1)
    return e * rel


def lowpass(x, cutoff):
    """Filtro passa-baixa de 1 polo (cutoff pode variar no tempo)."""
    cutoff = np.broadcast_to(np.asarray(cutoff, dtype=float), x.shape)
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):  # loop simples; sinais curtos
        acc = (1 - a[i]) * x[i] + a[i] * acc
        y[i] = acc
    return y


def lp_fast(x, cutoff):
    """Passa-baixa por FFT (cutoff fixo) para sinais longos."""
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / np.sqrt(1 + (f / cutoff) ** 4)
    return np.fft.irfft(X, len(x))


def hp_fast(x, cutoff):
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= (f / cutoff) ** 2 / np.sqrt(1 + (f / cutoff) ** 4)
    return np.fft.irfft(X, len(x))


def reverb(x, secs=2.2, mix=0.25, seed=1):
    r = np.random.default_rng(seed)
    n = int(SR * secs)
    ir = r.standard_normal(n) * np.exp(-np.arange(n) / (SR * secs / 6.5))
    ir = lp_fast(ir, 5000)
    ir /= np.sqrt((ir ** 2).sum())
    L = len(x) + n
    nfft = 1 << (L - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)[: len(x)]
    return x * (1 - mix) + y * mix * 1.6


class Bus:
    def __init__(self):
        self.L = np.zeros(N)
        self.R = np.zeros(N)

    def add(self, sig, at, gain=1.0, pan=0.0):
        i = int(at * SR)
        if i >= N:
            return
        sig = sig[: N - i]
        if i < 0:
            sig = sig[-i:]
            i = 0
        gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        self.L[i:i + len(sig)] += sig * gain * gl * 1.414
        self.R[i:i + len(sig)] += sig * gain * gr * 1.414


music, sfx = Bus(), Bus()

# ───────────── instrumentos ─────────────


def pad(notes, d, bright=1.0):
    t = t_arr(d)
    s = np.zeros_like(t)
    for n in notes:
        for det in (-0.07, 0.0, 0.07):
            f = note(n + det)
            ph = rng.uniform(0, 2 * np.pi)
            s += np.sin(2 * np.pi * f * t + ph) + 0.25 * bright * np.sin(4 * np.pi * f * t + ph) + 0.08 * bright * np.sin(6 * np.pi * f * t)
    s /= len(notes) * 3
    return s * env(d, a=min(1.2, d / 3), r=min(1.5, d / 2.5))


_PLUCK = {}


def pluck(n, d=0.6, bright=1.0):
    key = (n, d, bright)
    if key not in _PLUCK:
        _PLUCK[key] = _pluck(n, d, bright)
    return _PLUCK[key]


def _pluck(n, d, bright):
    t = t_arr(d)
    f = note(n)
    s = np.sign(np.sin(2 * np.pi * f * t)) * 0.35 + np.sin(2 * np.pi * f * t)
    s = s * np.exp(-t * 7)
    cut = 600 + 3500 * bright * np.exp(-t * 14)
    return lowpass(s, cut) * env(d, a=0.003, r=0.05)


def bass(n, d):
    t = t_arr(d)
    f = note(n)
    s = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)
    return s * env(d, a=0.01, r=0.12) * (0.75 + 0.25 * np.exp(-t * 6))


def kick(g=1.0):
    t = t_arr(0.45)
    f = 48 + 90 * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 7.5) * g


def hat(d=0.06, g=1.0):
    t = t_arr(d)
    s = hp_fast(rng.standard_normal(len(t)), 7000)
    return s * np.exp(-t * 60) * 0.25 * g


def boom(d=3.0):
    t = t_arr(d)
    f = 34 + 60 * np.exp(-t * 6)
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 1.4)
    noise = lp_fast(rng.standard_normal(len(t)), 900) * np.exp(-t * 5) * 0.3
    return s + noise


def riser(d=1.0, up=True):
    t = t_arr(d)
    x = rng.standard_normal(len(t))
    k = t / d if up else 1 - t / d
    out = lowpass(x, 300 + 7000 * k ** 2) * (k ** 2 if up else (1 - t / d) ** 0.5 * (1 - k) ** 0)
    return out * 0.5


def whoosh(d=0.55):
    t = t_arr(d)
    x = rng.standard_normal(len(t))
    k = np.sin(np.pi * t / d)
    return lowpass(x, 400 + 5000 * k) * k ** 1.5 * 0.55


def blip(f, d=0.05, g=1.0):
    t = t_arr(d)
    return np.sin(2 * np.pi * f * t) * np.exp(-t * 60) * g


def bell(fs, d=1.2, g=1.0):
    t = t_arr(d)
    s = np.zeros_like(t)
    for i, f in enumerate(fs):
        tt = np.clip(t - i * 0.07, 0, None)
        s += (np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(2 * np.pi * f * 2.76 * tt) * np.exp(-tt * 9)) * np.exp(-tt * 4.5) * (t >= i * 0.07)
    return s * g / len(fs)


def click():
    t = t_arr(0.04)
    n = hp_fast(rng.standard_normal(len(t)), 2500) * np.exp(-t * 180) * 0.5
    return n + blip(1900, 0.04, 0.35)


# ───────────── música ─────────────
# progressão: Am9 – Fmaj7 – Cadd9 – G6 (2 compassos cada)
CH = [[57, 60, 64, 67, 71], [53, 57, 60, 64, 69], [48, 55, 60, 62, 64], [55, 59, 62, 64, 67]]
ROOT = [45, 41, 48, 43]
ARP = [[69, 72, 76, 79], [69, 72, 77, 81], [67, 72, 74, 76], [67, 71, 74, 79]]

# 0–5,2: tensão
drone = pad([33, 40, 45], 5.4, 0.5) * 0.9
music.add(drone, 0.0, 0.55)
cl = pad([57, 58, 63, 64], 5.2, 0.8)
music.add(cl * np.linspace(0.1, 1, len(cl)), 0.0, 0.22)
tt = 0.15
while tt < 5.1:  # tique-taque acelerando
    music.add(hat(0.04, 1.4), tt, 0.5, 0.3 if int(tt * 10) % 2 else -0.3)
    tt += 0.36 if tt < 2.75 else 0.2
for b in np.arange(0.3, 5.1, BEAT * 2):  # pulso grave tipo batimento
    music.add(kick(0.6), b, 0.35)
    music.add(kick(0.4), b + 0.22, 0.25)
music.add(riser(1.6), 3.55, 0.55)

# 5,6: logo
music.add(boom(3.5), 5.6, 0.9)
music.add(pad([57, 64, 71, 76], 7.0, 1.2), 5.6, 0.32)
music.add(bell([note(76), note(83), note(88)], 2.5), 5.65, 0.18)

start = 5.6
for i, b in enumerate(np.arange(7.5, 82.4, BAR)):
    ci = (i // 2) % 4
    sec = 'intro' if b < 12.4 else 'op' if b < 42.4 else 'build' if b < 62.4 else 'full'
    music.add(pad(CH[ci], BAR + 0.6, 0.9 if sec in ('intro', 'op') else 1.3), b, 0.20 if sec != 'full' else 0.24, 0.0)
    music.add(bass(ROOT[ci] - 12, BEAT * 1.8), b, 0.42)
    music.add(bass(ROOT[ci] - 12, BEAT * 0.9), b + BEAT * 2.5, 0.32)
    for q in range(4):
        bt = b + q * BEAT
        if sec != 'intro':
            music.add(kick(0.9), bt, 0.5)
            music.add(hat(0.05), bt + BEAT / 2, 0.55, 0.35)
            if sec in ('build', 'full'):
                music.add(hat(0.03, 0.7), bt + BEAT / 4 * 3, 0.4, -0.35)
        # arpejo em colcheias
        steps = 2 if sec == 'intro' else 4 if sec == 'op' else 4
        for s in range(steps):
            n = ARP[ci][(q * steps + s) % 4] + (12 if sec == 'full' and s % 2 else 0)
            pan = -0.45 if s % 2 else 0.45
            music.add(pluck(n, 0.5, 0.7 if sec == 'op' else 1.0), bt + s * BEAT / (steps / 2) / 2 * (2 if steps == 2 else 1), 0.16, pan)
    if sec == 'full' and i % 2 == 0:  # linha melódica discreta
        mel = [76, 74, 72, 71] if ci in (0, 1) else [72, 74, 76, 79]
        for k, n in enumerate(mel):
            music.add(pad([n], BEAT * 1.9, 0.6), b + k * BEAT * 2, 0.11, 0.1)

# conclusão
music.add(riser(1.2), 81.2, 0.5)
music.add(boom(5.0), 82.4, 0.75)
music.add(pad([36, 48, 55, 60, 62, 64, 67, 74], 7.6, 1.0), 82.4, 0.34)
music.add(pad([60, 64, 67, 74, 79], 5.0, 1.2), 85.0, 0.2)
music.add(boom(4.0), 85.0, 0.55)
music.add(bell([note(72), note(76), note(79), note(84)], 4.0), 85.0, 0.16)

# ───────────── efeitos (eventos das animações) ─────────────
FX = {
    'click': lambda: click(),
    'tap': lambda: blip(1250, 0.07, 0.6) + np.pad(click() * 0.4, (0, int(0.07 * SR) - int(0.04 * SR))),
    'pop': lambda: blip(1500, 0.05, 0.25),
    'tick': lambda: blip(2600, 0.02, 0.35),
    'key': lambda: click() * 0.5,
    'notify': lambda: bell([1318.5, 1760.0], 0.7, 0.5),
    'order': lambda: bell([note(79), note(84), note(88)], 1.1, 0.55),
    'whoosh': lambda: whoosh(0.55),
    'rise': lambda: riser(0.9) * 0.6,
    'count': lambda: np.concatenate([np.concatenate([blip(2200 + 40 * k, 0.03, 0.25), np.zeros(int(SR * 0.035))]) for k in range(14)]),
    'unlock': lambda: np.concatenate([click(), np.zeros(int(SR * 0.08)), bell([note(84), note(91)], 0.9, 0.6)]),
    'logo': lambda: bell([note(81), note(88)], 1.5, 0.3),
    'impact': lambda: boom(2.0) * 0.4,
    'cut': lambda: np.zeros(10),
}
GAIN = {'whoosh': 0.5, 'click': 0.6, 'tap': 0.55, 'notify': 0.45, 'order': 0.5, 'count': 0.5, 'rise': 0.45}
events = json.load(open(sys.argv[1]))
for e in events:
    f = FX.get(e['kind'])
    if f:
        sfx.add(f(), e['t'], GAIN.get(e['kind'], 0.5), rng.uniform(-0.25, 0.25))

# corte seco antes do logo: silêncio total 5,18–5,6
for bus in (music,):
    a, b = int(5.18 * SR), int(5.6 * SR)
    fade = np.linspace(1, 0, int(0.03 * SR))
    for ch in (bus.L, bus.R):
        ch[a - len(fade):a] *= fade
        ch[a:b] = 0

mL, mR = reverb(music.L, 2.6, 0.3, 1), reverb(music.R, 2.6, 0.3, 2)
sL, sR = reverb(sfx.L, 0.9, 0.18, 3), reverb(sfx.R, 0.9, 0.18, 4)
L, R = mL * 0.85 + sL, mR * 0.85 + sR
# fade final
fo = int(2.5 * SR)
L[-fo:] *= np.linspace(1, 0, fo) ** 1.5
R[-fo:] *= np.linspace(1, 0, fo) ** 1.5
peak = max(np.abs(L).max(), np.abs(R).max())
L, R = np.tanh(L / peak * 1.3) * 0.89, np.tanh(R / peak * 1.3) * 0.89
out = np.stack([L, R], 1)
with wave.open(sys.argv[2], 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((out * 32767).astype(np.int16).tobytes())
print('ok', sys.argv[2])
