/* GestRest — vídeo comercial (90 s, 1920x1080).
 *
 * Motor de animação determinístico: render(t) desenha o quadro do segundo t. O
 * render.cjs chama render() quadro a quadro e grava cada um. Todas as telas são
 * capturas REAIS do GestRest rodando (pasta telas/), com as caixas dos elementos
 * medidas na captura (telas/boxes.json e telas/extra.json).
 *
 * Coordenadas "de tela" = pixels CSS da captura (1600x900 no painel, 390x664 no celular).
 */
'use strict';

const W = 1920, H = 1080;
const TOTAL = 90;
const BLUE = '#93B4F5';
let B = {}, X = {};
const EVENTS = []; // efeitos sonoros: { t, kind } — lido pelo gerador da trilha

// ───────────────────────── utilidades ─────────────────────────
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const E = {
  lin: (t) => t,
  io: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  expo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  back: (t) => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  sine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
};
const p = (t, a, b, e = 'io') => E[e](clamp((t - a) / (b - a)));
const mix = (a, b, k) => (Array.isArray(a) ? a.map((x, i) => x + (b[i] - x) * k) : a + (b - a) * k);
/** Interpola keyframes [[t, valor], ...] com easing. */
function kf(t, keys, e = 'io') {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1], [t1, v1] = keys[i];
      return mix(v0, v1, E[keys[i][2] || e](clamp((t - t0) / (t1 - t0))));
    }
  }
  return keys[keys.length - 1][1];
}
/** Janela de visibilidade com entrada e saída: 0..1..0 */
const win = (t, a, b, fi = 0.3, fo = 0.3) => Math.min(p(t, a, a + fi, 'out'), 1 - p(t, b - fo, b, 'in'));
function el(tag, cls, parent, css) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (css) Object.assign(e.style, css);
  if (parent) parent.appendChild(e);
  return e;
}
const img = (name) => `telas/${name}.png`;
const center = (b) => [b[0] + b[2] / 2, b[1] + b[3] / 2];
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function ev(t, kind) { EVENTS.push({ t: +t.toFixed(3), kind }); return t; }

/** Número no formato do painel ("R$ 4.174,00", "22,9%"): conta de 0 até o valor real. */
function countText(real, k) {
  const m = real.replace(/ /g, ' ').match(/^(.*?)(-?[\d.]+,?\d*)(.*)$/);
  if (!m) return real;
  const [, pre, num, suf] = m;
  const dec = num.includes(',') ? num.split(',')[1].length : 0;
  const v = parseFloat(num.replace(/\./g, '').replace(',', '.')) * k;
  return pre + v.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
}

// ───────────────────────── componentes ─────────────────────────
/** Janela do painel com câmera 3D, troca de estados, foco, cursor, contagem e revelação. */
class Screen {
  constructor(parent, states, opt = {}) {
    this.root = el('div', 'persp', parent);
    const first = B[states[0]];
    this.vw = opt.vw || first.w; this.vh = opt.vh || Math.min(first.h, 900);
    this.win = el('div', 'win', this.root, { width: this.vw + 'px', height: this.vh + 'px', background: opt.bg || '#F6F5F1' });
    this.content = el('div', 'abs', this.win);
    this.imgs = {};
    for (const s of states) {
      const b = B[s];
      this.imgs[s] = el('img', 'st', this.content, { width: b.w + 'px', height: b.h + 'px', opacity: 0 });
      this.imgs[s].src = img(s);
    }
    this.over = el('div', 'abs', this.content);
    this.spotEl = el('div', 'spot', this.over, { opacity: 0 });
    this.cur = el('img', 'cursor', this.over, { opacity: 0 });
    this.cur.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M4 2l15 11.5-6.6.9 3.9 7.2-2.9 1.5-3.9-7.3L4 20.5z' fill='white' stroke='%23111827' stroke-width='1.4' stroke-linejoin='round'/></svg>");
    this.rip = el('div', 'ripple', this.over, { opacity: 0 });
    this.sweep = el('div', 'sweep', this.win, { opacity: 0 });
    this.extra = {};
    this.z = 1;
  }
  /** Câmera: foco (fx, fy) da tela vai para o centro do palco + deslocamento (x, y). */
  cam({ fx = this.vw / 2, fy = this.vh / 2, z = 1, x = 0, y = 0, rx = 0, ry = 0, rz = 0, op = 1, blur = 0, scroll = 0, bright = 1 }) {
    this.z = z;
    // com zoom, não deixa a borda da janela aparecer no palco
    if (this.vw * z >= W) fx = clamp(fx, (W / 2 + x) / z, this.vw - (W / 2 - x) / z);
    if (this.vh * z >= H) fy = clamp(fy, (H / 2 + y) / z, this.vh - (H / 2 - y) / z);
    this.win.style.transform = `translate(${W / 2 - fx + x}px, ${H / 2 - fy + y}px) translate(${fx}px, ${fy}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${z}) translate(${-fx}px, ${-fy}px)`;
    this.root.style.opacity = op;
    this.root.style.display = op <= 0.001 ? 'none' : 'block';
    this.win.style.filter = (blur > 0.05 ? `blur(${blur}px) ` : '') + (bright !== 1 ? `brightness(${bright})` : '');
    this.content.style.transform = `translateY(${-scroll}px)`;
  }
  /** Opacidade de cada estado (os de baixo ficam em 1, o de cima cruza). */
  states(map, offsets = {}) {
    for (const [s, e] of Object.entries(this.imgs)) {
      const o = map[s] || 0;
      e.style.opacity = o;
      e.style.display = o <= 0.001 ? 'none' : 'block';
      e.style.transform = offsets[s] ? `translateY(${offsets[s]}px)` : '';
    }
  }
  /** Crossfade em sequência: [[t, estado], ...] */
  seq(t, list, dur = 0.22, offsets) {
    const map = {};
    let cur = list[0][1];
    map[cur] = 1;
    for (let i = 1; i < list.length; i++) {
      const [ti, s] = list[i];
      if (t >= ti) {
        const k = p(t, ti, ti + dur, 'io');
        if (k >= 1) { for (const key in map) map[key] = 0; map[s] = 1; cur = s; }
        else { for (const key in map) map[key] = map[key] ? 1 : 0; map[s] = k; }
      }
    }
    this.states(map, offsets);
  }
  spot(box, a, pad = 8, r = 12) {
    const s = this.spotEl.style;
    if (!box || a <= 0.001) { s.opacity = 0; return; }
    s.opacity = 1;
    s.left = box[0] - pad + 'px'; s.top = box[1] - pad + 'px';
    s.width = box[2] + 2 * pad + 'px'; s.height = box[3] + 2 * pad + 'px';
    s.borderRadius = r + 'px';
    const w = 2 / this.z;
    s.boxShadow = `0 0 0 4000px rgba(4,9,24,${0.6 * a}), 0 0 0 ${w}px rgba(147,180,245,${0.95 * a}), 0 0 ${40 / this.z}px ${6 / this.z}px rgba(80,130,255,${0.35 * a})`;
  }
  cursor(pos, a, press = 0) {
    const s = this.cur.style;
    if (!pos || a <= 0.001) { s.opacity = 0; return; }
    s.opacity = a;
    s.left = pos[0] + 'px'; s.top = pos[1] + 'px';
    s.transform = `scale(${(1.15 / this.z) * (1 - 0.18 * press)})`;
    s.transformOrigin = '5px 3px';
  }
  ripple(pos, k) {
    const s = this.rip.style;
    if (!pos || k <= 0 || k >= 1) { s.opacity = 0; return; }
    const r = (14 + 46 * E.out(k)) / this.z;
    s.opacity = 1 - k; s.left = pos[0] - r + 'px'; s.top = pos[1] - r + 'px';
    s.width = s.height = 2 * r + 'px'; s.borderWidth = 3 / this.z + 'px';
  }
  /** Contagem por cima do número real (some quando chega ao valor). */
  count(id, kpi, k, { bg = '#fff', op = 1, dy = 0 } = {}) {
    if (!kpi || !kpi.value) return;
    let e = this.extra['c' + id];
    if (!e) {
      e = this.extra['c' + id] = el('div', 'count', null);
      this.over.insertBefore(e, this.spotEl);
      const [x, y, w, h] = kpi.value;
      Object.assign(e.style, { left: x - 2 + 'px', top: y - 1 + 'px', width: w + 4 + 'px', height: h + 2 + 'px', lineHeight: h + 2 + 'px',
        paddingLeft: '2px', fontSize: kpi.size + 'px', fontWeight: kpi.weight, color: kpi.color, background: bg });
    }
    if (k >= 0.999 || op <= 0.001) { e.style.opacity = 0; return; }
    e.style.transform = dy ? `translateY(${dy}px)` : '';
    e.style.opacity = op;
    e.textContent = countText(kpi.text, E.out(k));
  }
  /** Revela da esquerda para a direita o que está dentro de box (gráficos de barra). */
  wipe(id, box, k, bg = '#fff') {
    let e = this.extra['w' + id];
    if (!e) { e = this.extra['w' + id] = el('div', 'wipe', null, { background: `linear-gradient(90deg, rgba(255,255,255,0) 0, ${bg} 60px)` }); this.over.insertBefore(e, this.spotEl); }
    if (k >= 0.999) { e.style.display = 'none'; return; }
    e.style.display = 'block';
    const x = box[0] + box[2] * k - 60;
    Object.assign(e.style, { left: x + 'px', top: box[1] + 'px', width: box[0] + box[2] - x + 'px', height: box[3] + 'px' });
  }
  /** Linhas entrando em cascata: clones da captura recortados por linha. */
  cascade(id, state, rows, region, t, t0, step = 0.05) {
    let c = this.extra['k' + id];
    if (!c) {
      c = this.extra['k' + id] = rows.map((r) => {
        const e = el('img', 'st', this.content, { width: B[state].w + 'px', height: B[state].h + 'px',
          clipPath: `inset(${r[1]}px ${B[state].w - r[0] - r[2]}px ${B[state].h - r[1] - r[3]}px ${r[0]}px)` });
        e.src = img(state);
        this.content.insertBefore(e, this.over);
        return e;
      });
    }
    const done = t > t0 + rows.length * step + 0.6 || t < t0 - 2;
    const base = this.imgs[state];
    const [x, y, w, h] = region;
    const bw = B[state].w, bh = B[state].h;
    base.style.clipPath = done ? '' : `polygon(evenodd, 0 0, ${bw}px 0, ${bw}px ${bh}px, 0 ${bh}px, 0 0, ${x}px ${y}px, ${x + w}px ${y}px, ${x + w}px ${y + h}px, ${x}px ${y + h}px, ${x}px ${y}px)`;
    c.forEach((e, i) => {
      const k = p(t, t0 + i * step, t0 + i * step + 0.5, 'out');
      const vis = !done && parseFloat(base.style.opacity) > 0;
      e.style.display = vis ? 'block' : 'none';
      e.style.opacity = k * parseFloat(base.style.opacity || 0);
      e.style.transform = `translateX(${(1 - k) * 70}px)`;
    });
  }
  lightSweep(k) {
    this.sweep.style.opacity = k > 0 && k < 1 ? Math.sin(k * Math.PI) : 0;
    this.sweep.style.transform = `translateX(${-60 + 120 * k}%)`;
  }
  /** Posição aproximada no palco de um ponto da tela (sem a rotação). */
  stagePos(c, cam) {
    const z = cam.z ?? 1, fx = cam.fx ?? this.vw / 2, fy = cam.fy ?? this.vh / 2;
    return [W / 2 + (cam.x || 0) + (c[0] - fx) * z, H / 2 + (cam.y || 0) + (c[1] - (cam.scroll || 0) - fy) * z];
  }
}

/** Celular com o site do restaurante. */
class Phone {
  constructor(parent, states) {
    this.root = el('div', 'phone', parent);
    el('div', 'notch', this.root);
    this.scr = el('div', 'scr', this.root);
    this.imgs = {};
    const k = 382 / 390;
    for (const s of states) {
      this.imgs[s] = el('img', '', this.scr, { opacity: 0, top: (824 - 664 * k) / 2 + 'px' });
      this.imgs[s].src = img(s);
    }
    this.k = k; this.off = (824 - 664 * k) / 2;
    this.tapEl = el('div', 'tap', this.scr, { opacity: 0 });
  }
  set({ x = 0, y = 0, s = 1, ry = 0, rx = 0, op = 1 }) {
    this.root.style.transform = `translate(${x - 205}px, ${y - 426}px) perspective(2000px) rotateY(${ry}deg) rotateX(${rx}deg) scale(${s})`;
    this.root.style.opacity = op;
    this.root.style.display = op <= 0.001 ? 'none' : 'block';
  }
  seq(t, list, dur = 0.18) {
    const map = {};
    map[list[0][1]] = 1;
    for (let i = 1; i < list.length; i++) {
      const [ti, s] = list[i];
      if (t >= ti) { const k = p(t, ti, ti + dur); if (k >= 1) { for (const q in map) map[q] = 0; map[s] = 1; } else map[s] = k; }
    }
    for (const [s, e] of Object.entries(this.imgs)) { e.style.opacity = map[s] || 0; e.style.display = map[s] ? 'block' : 'none'; }
  }
  tap(pos, k) {
    const s = this.tapEl.style;
    if (!pos || k <= 0 || k >= 1) { s.opacity = 0; return; }
    const r = 16 + 26 * E.out(k);
    s.opacity = (1 - k) * 0.9;
    s.left = pos[0] * this.k - r + 'px'; s.top = this.off + pos[1] * this.k - r + 'px';
    s.width = s.height = 2 * r + 'px';
  }
}

/** Texto cinético: palavras entram em sequência. "*palavra*" sai em azul. */
class Txt {
  constructor(parent, text, { x = 110, y = 930, size = 60, align = 'left', weight = 600, color = '#fff', lh = 1.06 } = {}) {
    this.root = el('div', 'txt', parent, { left: x + 'px', top: y + 'px', fontSize: size + 'px', fontWeight: weight, color, lineHeight: lh, textAlign: align });
    if (align === 'center') this.root.style.transform = 'translateX(-50%)';
    this.words = [];
    text.split('\n').forEach((line, li) => {
      if (li) el('br', '', this.root);
      line.split(' ').forEach((w, i) => {
        if (i) this.root.appendChild(document.createTextNode(' '));
        const hl = /^\*.*\*[.,?!]?$/.test(w);
        const s = el('span', 'w', this.root);
        s.textContent = w.replace(/\*/g, '');
        if (hl) s.style.color = BLUE;
        this.words.push(s);
      });
    });
  }
  set(t, tin, tout, { step = 0.075, dur = 0.6, rise = 40 } = {}) {
    const on = t >= tin - 0.01 && t <= tout + 0.01;
    this.root.style.display = on ? 'block' : 'none';
    if (!on) return;
    const out = p(t, tout - 0.35, tout, 'in');
    this.words.forEach((w, i) => {
      const k = p(t, tin + i * step, tin + i * step + dur, 'out');
      w.style.opacity = k * (1 - out);
      w.style.transform = `translateY(${(1 - k) * rise - out * 18}px)`;
      w.style.filter = k < 0.98 ? `blur(${(1 - k) * 10}px)` : out > 0.02 ? `blur(${out * 6}px)` : 'none';
    });
  }
}

/** Faixa escura embaixo, atrás do texto da cena. */
function scrimIn(root, from = 0.52) {
  return el('div', 'layer', root, { background: `linear-gradient(180deg, rgba(4,8,20,0) ${from * 100}%, rgba(4,8,20,.8) 86%, rgba(4,8,20,.92) 100%)` });
}

function logoSvg(parent, size) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 32 32');
  s.setAttribute('width', size); s.setAttribute('height', size);
  s.innerHTML = `<rect width="32" height="32" rx="7" fill="#1E3A8A"/>
    <path class="g" d="M22.6 11.2A8 8 0 1 0 24 16h-7.2" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/>
    <circle class="c" cx="16" cy="16" r="2.1" fill="#93B4F5"/>`;
  parent.appendChild(s);
  return s;
}

// ───────────────────────── cenas ─────────────────────────
const SCENES = [];
function scene(t0, t1, build) {
  const root = el('div', 'layer', null);
  const sc = { t0, t1, root, update: null };
  sc.update = build(root, sc);
  SCENES.push(sc);
}

function buildAll(stage) {
  // fundo vivo: duas luzes azuis que andam devagar
  const g1 = el('div', 'glow', stage, { width: '900px', height: '700px', background: 'rgba(30,58,138,.55)' });
  const g2 = el('div', 'glow', stage, { width: '700px', height: '600px', background: 'rgba(60,110,220,.22)' });
  const layers = el('div', 'layer', stage);
  const textLayer = el('div', 'layer', stage);
  const demo = el('div', 'demo', stage); demo.textContent = 'Telas reais do GestRest · dados de demonstração';
  el('div', 'grain', stage);
  const fade = el('div', 'layer', stage, { background: '#000', opacity: 0 });

  // ── CENA 1 — gancho (0–5,6) ──
  scene(0, 5.6, (root) => {
    const frags = [
      ['kitchen2', [320, 150, 1280, 560]], ['dash', [256, 500, 875, 370]], ['fin1full', [256, 536, 1320, 376]],
      ['kitchen2b', [256, 560, 1320, 340]], ['audit1', [257, 245, 1318, 480]], ['stock0', [257, 200, 1318, 480]],
      ['menu1', [257, 257, 1318, 480]], ['kitchen1', [256, 157, 990, 420]], ['buy1', [257, 80, 1318, 300]],
      ['rep1full', [256, 442, 1320, 398]], ['kitchen4', [256, 120, 1320, 520]], ['cost1', [256, 354, 1320, 300]],
    ].map(([s, box], i) => {
      const f = el('div', 'frag', root);
      const scale = 1.25;
      Object.assign(f.style, { width: box[2] * scale + 'px', height: box[3] * scale + 'px' });
      const im = el('img', '', f, { width: B[s].w * scale + 'px', height: B[s].h * scale + 'px', left: -box[0] * scale + 'px', top: -box[1] * scale + 'px' });
      im.src = img(s);
      seed = 11 + i * 7;
      return { f, w: box[2] * scale, h: box[3] * scale, x: 200 + rnd() * 1500, y: 160 + rnd() * 700, rot: (rnd() - 0.5) * 14, dir: rnd() > 0.5 ? 1 : -1 };
    });
    const toastsTxt = ['Pedido #93 recebido · Retirada', 'Pedido #94 recebido · Entrega', 'Pedido #95 recebido · Retirada', 'Pedido #96 recebido · Entrega', 'Pedido #97 recebido · Entrega', 'Pedido #98 recebido · Retirada'];
    const toasts = toastsTxt.map((s) => { const e = el('div', 'toast', root); el('i', '', e); e.appendChild(document.createTextNode(s)); return e; });
    const vig = el('div', 'layer', root, { background: 'radial-gradient(900px 420px at 50% 50%, rgba(3,6,15,.86), rgba(3,6,15,.35) 70%, rgba(3,6,15,.15))' });
    const t1 = new Txt(root, 'Seu restaurante está crescendo.', { x: 960, y: 495, size: 76, align: 'center' });
    const t2 = new Txt(root, 'Mas sua gestão está *acompanhando?*', { x: 960, y: 495, size: 76, align: 'center' });
    // cortes: cada um ~0,36 s; depois do segundo texto, mais rápidos
    const slots = [];
    let tt = 0.12, i = 0;
    while (tt < 5.05) { const d = tt < 2.75 ? 0.36 : 0.2; slots.push([tt, tt + d, i % frags.length, (i + 5) % frags.length]); tt += d; i++; }
    slots.forEach((s) => ev(s[0], tt < 2.75 ? 'tick' : 'tick'));
    toasts.forEach((_, j) => ev(0.35 + j * 0.38, 'notify'));
    ev(5.18, 'cut');
    return (t) => {
      const active = slots.find((s) => t >= s[0] && t < s[1]);
      frags.forEach((fr, j) => {
        const on = active && (active[2] === j || active[3] === j) && t < 5.15;
        fr.f.style.display = on ? 'block' : 'none';
        if (!on) return;
        const k = (t - active[0]) / (active[1] - active[0]);
        const second = active[3] === j;
        const x = (second ? 1920 - fr.x : fr.x) - fr.w / 2 + fr.dir * (60 - 120 * k);
        const y = (second ? 1080 - fr.y : fr.y) - fr.h / 2;
        fr.f.style.transform = `translate(${x}px, ${y}px) rotate(${fr.rot}deg) scale(${0.62 + 0.06 * k})`;
        fr.f.style.filter = `saturate(.35) brightness(${t < 2.75 ? 0.55 : 0.42}) contrast(1.1)`;
        fr.f.style.opacity = Math.min(1, k * 6);
      });
      toasts.forEach((e, j) => {
        const a = 0.35 + j * 0.38;
        const k = p(t, a, a + 0.3, 'back');
        const out = p(t, 4.9, 5.15, 'in');
        e.style.display = t >= a && t < 5.15 ? 'flex' : 'none';
        const gone = p(t, 2.6, 2.9, 'in');
        e.style.transform = `translate(${1440 - (j % 2) * 40}px, ${70 + j * 70}px) translateX(${(1 - k) * 120 + gone * 200}px)`;
        e.style.opacity = clamp(k) * (1 - out) * (1 - gone);
      });
      vig.style.opacity = t < 5.15 ? 1 : 0;
      t1.set(t, 0.45, 2.75);
      t2.set(t, 2.9, 5.1, { step: 0.09 });
      root.style.opacity = t < 5.15 ? 1 : 0;
    };
  });

  // ── CENA 2 — produto (5,6–12,4) ──
  scene(5.5, 12.6, (root) => {
    const logo = el('div', 'abs', root, { display: 'flex', alignItems: 'center', gap: '34px' });
    const svg = logoSvg(logo, 132);
    const word = el('div', '', logo, { fontSize: '104px', fontWeight: 600, letterSpacing: '-0.045em' });
    word.textContent = 'GestRest';
    const halo = el('div', 'glow', root, { width: '520px', height: '520px', background: 'rgba(59,103,214,.5)', left: '700px', top: '280px' });
    const sc = new Screen(root, ['dash']);
    const R = [[0, 0, 232, 900], [232, 0, 1368, 56], [232, 56, 1368, 92], [256, 150, 1320, 60],
      [256, 224, 264, 100], [520, 224, 264, 100], [784, 224, 264, 100], [1048, 224, 264, 100], [1312, 224, 264, 100],
      [256, 340, 875, 146], [1148, 341, 428, 276], [256, 500, 875, 400]];
    const clones = R.map((r) => { const e = el('img', 'st', sc.content, { width: '1600px', height: '900px', clipPath: `inset(${r[1]}px ${1600 - r[0] - r[2]}px ${900 - r[1] - r[3]}px ${r[0]}px)` }); e.src = img('dash'); sc.content.insertBefore(e, sc.over); return e; });
    const starts = [7.75, 7.85, 7.95, 8.1, 8.3, 8.38, 8.46, 8.54, 8.62, 8.85, 9.0, 9.15];
    const T = new Txt(root, 'Uma operação.\nUm sistema.\n*Controle completo.*', { x: 120, y: 370, size: 74, lh: 1.12 });
    ev(5.62, 'logo'); ev(7.55, 'whoosh'); starts.forEach((s) => ev(s, 'pop'));
    return (t) => {
      // logo: G se desenha, palavra entra
      const lk = p(t, 5.65, 6.6, 'out');
      const lo = p(t, 7.25, 7.75, 'in');
      logo.style.transform = `translate(${960 - 330}px, ${540 - 66 - lo * 40}px) scale(${0.92 + 0.08 * lk - 0.08 * lo})`;
      logo.style.opacity = Math.min(p(t, 5.6, 5.9), 1 - lo);
      logo.style.display = t < 7.8 ? 'flex' : 'none';
      svg.querySelector('.g').setAttribute('stroke-dashoffset', 100 * (1 - p(t, 5.7, 6.6, 'io')));
      svg.querySelector('.c').setAttribute('r', 2.1 * p(t, 6.45, 6.8, 'back'));
      word.style.opacity = p(t, 6.15, 6.7);
      word.style.transform = `translateX(${(1 - p(t, 6.15, 6.9, 'out')) * -30}px)`;
      word.style.filter = `blur(${(1 - p(t, 6.15, 6.8)) * 8}px)`;
      halo.style.opacity = 0.9 * win(t, 5.7, 7.8, 0.6, 0.5);
      // painel emerge
      const cam = {
        z: kf(t, [[7.5, 0.6], [8.9, 0.9], [9.9, 0.92], [10.6, 0.68], [12.4, 0.7]]),
        rx: kf(t, [[7.5, 24], [8.9, 5], [9.9, 3], [10.6, 2], [12.4, 1]]),
        ry: kf(t, [[7.5, 0], [9.9, 0], [10.6, -11], [12.4, -8]]),
        x: kf(t, [[7.5, 0], [9.9, 0], [10.6, 390], [12.4, 380]]),
        y: kf(t, [[7.5, 160], [8.9, 10], [12.4, 0]]),
        op: p(t, 7.5, 7.9) * (1 - p(t, 12.25, 12.6)),
      };
      sc.cam(cam);
      const allIn = t > 9.8;
      sc.states({ dash: allIn ? 1 : 0 });
      clones.forEach((e, i) => {
        const k = p(t, starts[i], starts[i] + 0.55, 'out');
        e.style.display = allIn ? 'none' : 'block';
        e.style.opacity = k;
        e.style.transform = `translateY(${(1 - k) * 26}px)`;
      });
      const kp = X.dash.kpis;
      ['Faturamento hoje', 'Ticket médio hoje', 'Últimos 7 dias', 'Últimos 30 dias'].forEach((n, i) => {
        const ck = p(t, starts[4 + i], starts[4 + i] + 0.55, 'out');
        sc.count('d' + i, kp[n], p(t, starts[4 + i] + 0.3, starts[4 + i] + 1.5, 'lin'), { op: allIn ? 1 : ck, dy: allIn ? 0 : (1 - ck) * 26 });
      });
      sc.lightSweep(p(t, 9.9, 10.8, 'sine'));
      T.set(t, 10.45, 12.35, { step: 0.11 });
    };
  });

  // ── CENA 3 — pedidos e operação (12,4–24,4) ──
  scene(12.3, 24.7, (root) => {
    const phone = new Phone(root, ['m3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
    const sc = new Screen(root, ['kitchen0', 'kitchen1', 'kitchen2', 'kitchen2b', 'kitchen3', 'kitchen4', 'kitchen5']);
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    Object.assign(svg.style, { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' });
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', BLUE); path.setAttribute('stroke-width', '3');
    path.setAttribute('stroke-linecap', 'round');
    path.style.filter = 'drop-shadow(0 0 8px rgba(120,160,255,.9))';
    svg.appendChild(path); root.appendChild(svg);
    const dot = el('div', 'dot', root, { opacity: 0 });
    const M = B.kitchen1.marks, M2 = B.kitchen2.marks, M2b = B.kitchen2b.marks, M3 = B.kitchen3.marks, M4 = B.kitchen4.marks, M5 = B.kitchen5.marks;
    const taps = [[13.35, center(B.m3.marks.prod)], [13.95, center(B.m4.marks.salvar)], [14.55, center(B.m5.marks.carrinho)],
      [15.05, center(B.m6.marks.continuar)], [15.55, center(B.m7.marks.continuar)], [16.05, center(B.m8.marks.fazer)]];
    taps.forEach(([tt]) => ev(tt, 'tap'));
    ev(16.45, 'whoosh'); ev(16.95, 'order');
    const clicks = [[18.7, center(M.aceitar)], [21.0, center(M2b.concluir)], [22.0, center(M3.prontos)], [23.35, center(M4.acao)]];
    clicks.forEach(([tt]) => ev(tt, 'click'));
    scrimIn(root);
    const T1 = new Txt(root, 'Pedidos *organizados.*', { x: 110, y: 935, size: 62 });
    const T2 = new Txt(root, 'Operação *integrada.*', { x: 110, y: 935, size: 62 });
    const T3 = new Txt(root, 'Menos retrabalho. *Mais eficiência.*', { x: 110, y: 935, size: 62 });
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '890px' }); eb.textContent = 'Pedidos · Cozinha';
    return (t) => {
      phone.set({ x: kf(t, [[12.4, 420], [16.9, 420], [17.5, -260]]), y: kf(t, [[12.4, 840], [13.1, 500]], 'out'), s: 0.86,
        ry: kf(t, [[12.4, 12], [13.1, 8], [16.5, 6]]), op: p(t, 12.4, 12.8) * (1 - p(t, 17.0, 17.5)) });
      phone.seq(t, [[0, 'm3'], [13.5, 'm4'], [14.1, 'm5'], [14.7, 'm6'], [15.2, 'm7'], [15.7, 'm8'], [16.2, 'm9']]);
      const tp = taps.find(([tt]) => t >= tt && t < tt + 0.45);
      phone.tap(tp && tp[1], tp ? (t - tp[0]) / 0.45 : 0);
      // câmera da cozinha
      const cOnline = center(M2.cardOnline);
      const cam = {
        fx: kf(t, [[16.9, 800], [18.2, center(M.card)[0]], [18.9, center(M.card)[0]], [19.4, cOnline[0]], [19.7, cOnline[0]], [20.2, center(M2b.cardFila)[0]], [21.2, center(M2b.cardFila)[0]], [21.7, 560], [22.3, center(M4.card)[0]], [23.4, center(M4.card)[0]], [23.9, center(M5.card)[0]]]),
        fy: kf(t, [[16.9, 450], [18.2, center(M.card)[1] + 40], [18.9, center(M.card)[1] + 40], [19.4, cOnline[1] + 30], [19.7, cOnline[1] + 30], [20.2, center(M2b.cardFila)[1] + 30], [21.2, center(M2b.cardFila)[1] + 30], [21.7, 260], [22.3, center(M4.card)[1] + 40], [23.4, center(M4.card)[1] + 40], [23.9, center(M5.card)[1] + 40]]),
        z: kf(t, [[12.4, 0.6], [16.9, 0.62], [18.2, 1.12], [19.4, 1.12], [19.7, 1.02], [20.2, 1.2], [21.2, 1.2], [21.7, 1.05], [22.3, 1.15], [23.9, 1.15], [24.6, 0.8]]),
        x: kf(t, [[12.4, 560], [13.1, 270], [16.9, 270], [18.2, 0]]),
        y: kf(t, [[12.4, 0], [16.9, -10], [18.2, -60]]),
        ry: kf(t, [[12.4, -24], [13.1, -10], [16.9, -8], [18.2, 0], [23.9, 0], [24.6, 10]]),
        rx: kf(t, [[23.9, 0], [24.6, 6]]),
        op: p(t, 12.45, 12.9) * (1 - p(t, 24.1, 24.6)),
        blur: p(t, 24.0, 24.6, 'in') * 6,
      };
      sc.cam(cam);
      sc.seq(t, [[0, 'kitchen0'], [16.95, 'kitchen1'], [18.8, 'kitchen2'], [19.75, 'kitchen2b'], [21.1, 'kitchen3'], [22.1, 'kitchen4'], [23.5, 'kitchen5']], 0.25,
        { kitchen2: -618 * p(t, 19.75, 20.2), kitchen2b: 618 * (1 - p(t, 19.75, 20.2)) });
      // conector celular → cozinha
      const pc = sc.stagePos(center(M.card), { ...cam, fx: 800, fy: 450, z: 0.62, x: 270, y: -10 });
      const a = [600, 330], b = [pc[0] - 120, pc[1] - 60];
      path.setAttribute('d', `M${a[0]},${a[1]} C${a[0] + 260},${a[1] - 220} ${b[0] - 260},${b[1] - 200} ${b[0]},${b[1]}`);
      const pk = p(t, 16.35, 16.95, 'io');
      const L = path.getTotalLength();
      path.setAttribute('stroke-dasharray', L);
      path.setAttribute('stroke-dashoffset', L * (1 - pk));
      svg.style.opacity = win(t, 16.3, 17.4, 0.1, 0.4);
      const dp = path.getPointAtLength(L * pk);
      dot.style.left = dp.x + 'px'; dot.style.top = dp.y + 'px';
      dot.style.opacity = win(t, 16.35, 17.05, 0.08, 0.2);
      // foco
      let spot = null, sa = 0;
      if (t >= 17.0 && t < 18.75) { spot = M.card; sa = win(t, 17.0, 18.75, 0.3, 0.15); }
      else if (t >= 18.9 && t < 19.75) { spot = M2.cardOnline; sa = win(t, 18.9, 19.75, 0.25, 0.15); }
      else if (t >= 20.2 && t < 21.05) { spot = M2b.cardFila; sa = win(t, 20.2, 21.05, 0.25, 0.1); }
      else if (t >= 21.4 && t < 22.05) { spot = M3.prontos; sa = win(t, 21.4, 22.05, 0.2, 0.1); }
      else if (t >= 22.3 && t < 23.4) { spot = M4.card; sa = win(t, 22.3, 23.4, 0.25, 0.1); }
      else if (t >= 23.6 && t < 24.4) { spot = M5.card; sa = win(t, 23.6, 24.4, 0.25, 0.3); }
      sc.spot(spot, sa);
      // cursor
      const cpos = kf(t, [[18.0, [700, 640]], [18.6, center(M.aceitar)], [19.6, center(M.aceitar)], [20.4, [560, 700]], [20.9, center(M2b.concluir)], [21.15, center(M2b.concluir)], [21.9, center(M3.prontos)], [22.5, center(M3.prontos)], [23.25, center(M4.acao)]]);
      const cw = [[18.0, 19.05], [20.25, 21.35], [21.45, 22.35], [22.6, 23.75]].reduce((m, [a, b]) => Math.max(m, t >= a && t <= b ? win(t, a, b, 0.2, 0.25) : 0), 0);
      sc.cursor(cpos, cw, clicks.some(([tt]) => t > tt - 0.06 && t < tt + 0.1) ? 1 : 0);
      const ck = clicks.find(([tt]) => t >= tt && t < tt + 0.5);
      sc.ripple(ck && ck[1], ck ? (t - ck[0]) / 0.5 : 0);
      sc.lightSweep(p(t, 12.6, 13.5, 'sine'));
      eb.style.opacity = win(t, 12.8, 24.2, 0.4, 0.3) * 0.95;
      T1.set(t, 12.9, 16.6); T2.set(t, 17.0, 20.3); T3.set(t, 20.5, 24.2);
    };
  });

  // ── CENA 4 — cardápio (24,4–32,4) ──
  scene(24.2, 32.7, (root) => {
    const sc = new Screen(root, ['menu1', 'menu2', 'menu3']);
    const M = B.menu1.marks, C = X.menu1;
    const rows = C._rows.slice(0, 12);
    scrimIn(root);
    const T1 = new Txt(root, 'Seu cardápio *sob controle.*', { x: 110, y: 935, size: 62 });
    const T2 = new Txt(root, 'Produtos, categorias e configurações\n*em um só lugar.*', { x: 110, y: 880, size: 54 });
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '835px' }); eb.textContent = 'Cardápio';
    const ING = [596, 488, 410, 112], DISP = [596, 655, 300, 90], PRICE = [596, 236, 410, 64];
    const clickAt = 28.55; ev(24.35, 'whoosh'); ev(clickAt, 'click'); ev(31.0, 'click');
    rows.forEach((_, i) => ev(24.75 + i * 0.05, i % 3 ? null : 'pop'));
    const col = (c) => [c[0], 257, c[2], 610];
    return (t) => {
      const lap = center(M.lapis);
      const cam = {
        fx: kf(t, [[24.4, 800], [26.3, 800], [26.8, center(C['Categoria'])[0]], [27.4, 1153], [28.0, 1351], [28.6, 1351], [29.3, 800], [31.0, 800]]),
        fy: kf(t, [[24.4, 450], [26.3, 430], [26.8, 470], [28.6, 470], [29.3, 470], [30.2, 545], [31.0, 470]]),
        z: kf(t, [[24.3, 0.7], [25.4, 0.94], [26.3, 0.96], [26.8, 1.18], [28.6, 1.18], [29.3, 1.12], [30.2, 1.35], [31.0, 1.0], [32.4, 0.98]]),
        x: kf(t, [[24.3, 600], [25.4, 0]]), y: kf(t, [[24.3, 40], [25.4, -40], [31.7, -40], [32.5, -420]]),
        ry: kf(t, [[24.3, 26], [25.4, -4], [26.3, -2], [27.5, 2], [29.3, 0]]), rx: kf(t, [[31.7, 0], [32.5, -10]]),
        op: p(t, 24.3, 24.75) * (1 - p(t, 31.9, 32.5)),
      };
      sc.cam(cam);
      sc.seq(t, [[0, 'menu1'], [28.65, 'menu2'], [31.05, 'menu3']], 0.25);
      sc.cascade('m', 'menu1', rows, [257, 293, 1318, 607], t, 24.75);
      let spot = null, sa = 0;
      if (t >= 25.5 && t < 26.3) { spot = [252, 150, 380, 40]; sa = win(t, 25.5, 26.3, 0.25, 0.15); }
      else if (t >= 26.4 && t < 27.05) { spot = col(C['Categoria']); sa = win(t, 26.4, 27.05, 0.2, 0.1); }
      else if (t >= 27.05 && t < 27.7) { spot = col(C['Preço']); sa = win(t, 27.05, 27.7, 0.1, 0.1); }
      else if (t >= 27.7 && t < 28.4) { spot = col(C['Situação']); sa = win(t, 27.7, 28.4, 0.1, 0.2); }
      else if (t >= 29.1 && t < 29.8) { spot = PRICE; sa = win(t, 29.1, 29.8, 0.25, 0.1); }
      else if (t >= 29.8 && t < 30.4) { spot = ING; sa = win(t, 29.8, 30.4, 0.1, 0.1); }
      else if (t >= 30.4 && t < 30.95) { spot = DISP; sa = win(t, 30.4, 30.95, 0.1, 0.2); }
      sc.spot(spot, sa);
      const cpos = kf(t, [[27.9, [1200, 640]], [28.45, lap], [29.0, lap], [30.6, [520, 330]], [30.95, [430, 169]]]);
      sc.cursor(cpos, t > 27.9 && t < 31.4 ? win(t, 27.9, 31.4, 0.2, 0.3) : 0, Math.abs(t - clickAt) < 0.08 || Math.abs(t - 31.0) < 0.08 ? 1 : 0);
      const rk = t >= clickAt && t < clickAt + 0.5 ? (t - clickAt) / 0.5 : t >= 31.0 && t < 31.5 ? (t - 31.0) / 0.5 : 0;
      sc.ripple(t < 30 ? lap : [430, 169], rk);
      sc.lightSweep(p(t, 24.6, 25.6, 'sine'));
      eb.style.opacity = win(t, 24.8, 32.1, 0.4, 0.3) * 0.95;
      T1.set(t, 25.0, 28.4); T2.set(t, 28.7, 32.2, { step: 0.06 });
    };
  });

  // ── CENA 5 — estoque e custos (32,4–42,4) ──
  scene(32.2, 42.7, (root) => {
    const sc = new Screen(root, ['stock0', 'stock2', 'stock1']);
    const sc2 = new Screen(root, ['cost1']);
    const rows = Array.from({ length: 15 }, (_, i) => [257, 236 + 44 * i, 1318, 44]);
    const FILTER = [1410, 88, 170, 22], ALERT = [256, 128, 1320, 54], COLS = [500, 203, 450, 690], MODAL = [416, 340, 768, 222];
    const S1 = [257, 125, 1318, 130];
    const K = X.cost1.kpis;
    scrimIn(root);
    const T1 = new Txt(root, 'Controle seus *insumos.*', { x: 110, y: 935, size: 62 });
    const T2 = new Txt(root, 'Entenda seus *custos.*', { x: 110, y: 935, size: 62 });
    const T3 = new Txt(root, 'Tenha mais clareza sobre *sua operação.*', { x: 110, y: 935, size: 62 });
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '890px' });
    ev(32.3, 'whoosh'); ev(35.6, 'click'); ev(36.7, 'pop'); ev(37.95, 'whoosh'); ev(38.6, 'count');
    return (t) => {
      eb.textContent = t < 38 ? 'Estoque' : 'Custos e CMV';
      const fcen = center(FILTER);
      sc.cam({
        fx: kf(t, [[32.4, 800], [33.4, 800], [34.0, 725], [34.6, 725], [35.0, 916], [35.6, 1300], [35.9, 916], [36.7, 916], [37.1, 800]]),
        fy: kf(t, [[32.4, 450], [33.4, 470], [34.0, 520], [34.6, 300], [35.0, 200], [35.6, 200], [35.9, 260], [36.7, 260], [37.1, 451]]),
        z: kf(t, [[32.3, 0.8], [33.1, 0.95], [33.4, 0.96], [34.0, 1.12], [34.6, 1.1], [35.0, 1.25], [35.6, 1.25], [35.9, 1.3], [36.7, 1.3], [37.1, 1.25], [37.8, 1.3], [38.4, 2.1]]),
        y: kf(t, [[32.3, 420], [33.1, -40]], 'out'), rx: kf(t, [[32.3, -16], [33.1, 0]]),
        op: p(t, 32.3, 32.8) * (1 - p(t, 37.95, 38.4)), blur: p(t, 37.9, 38.4, 'in') * 14,
      });
      sc.seq(t, [[0, 'stock0'], [35.65, 'stock1'], [36.75, 'stock2']], 0.25);
      if (t < 36.9) sc.seq(t, [[0, 'stock0'], [35.65, 'stock1']], 0.25);
      else sc.states({ stock2: 1 });
      sc.cascade('s', 'stock0', rows, [257, 236, 1318, 664], t, 32.6, 0.04);
      let spot = null, sa = 0;
      if (t >= 33.4 && t < 34.4) { spot = COLS; sa = win(t, 33.4, 34.4, 0.25, 0.15); }
      else if (t >= 34.5 && t < 35.4) { spot = ALERT; sa = win(t, 34.5, 35.4, 0.2, 0.15); }
      else if (t >= 35.85 && t < 36.7) { spot = S1; sa = win(t, 35.85, 36.7, 0.2, 0.15); }
      else if (t >= 37.0 && t < 37.9) { spot = MODAL; sa = win(t, 37.0, 37.9, 0.2, 0.1); }
      sc.spot(spot, sa);
      sc.cursor(kf(t, [[34.8, [1100, 420]], [35.5, [fcen[0] - 75, fcen[1]]]]), win(t, 34.8, 36.0, 0.2, 0.3), Math.abs(t - 35.6) < 0.08 ? 1 : 0);
      sc.ripple([fcen[0] - 75, fcen[1]], t >= 35.6 && t < 36.1 ? (t - 35.6) / 0.5 : 0);
      // custos
      sc2.cam({
        fx: kf(t, [[38.0, 800], [39.8, 800], [40.4, 800], [41.0, 800]]),
        fy: kf(t, [[38.0, 450], [38.6, 330], [39.8, 330], [40.4, 425], [41.0, 600], [42.4, 600]]),
        z: kf(t, [[37.95, 0.6], [38.6, 1.08], [39.8, 1.1], [40.4, 1.1], [41.0, 1.0], [42.4, 0.96]]),
        ry: kf(t, [[37.95, -18], [38.6, 0], [41.6, 0], [42.4, -14]]), x: kf(t, [[41.6, 0], [42.4, -380]]),
        op: p(t, 37.95, 38.35) * (1 - p(t, 41.9, 42.4)),
      });
      sc2.states({ cost1: 1 });
      ['Vendido', 'Custo da mercadoria', 'CMV', 'Cobertura'].forEach((n, i) => sc2.count('k' + i, K[n], p(t, 38.55 + i * 0.08, 39.7 + i * 0.08, 'lin')));
      let s2 = null, a2 = 0;
      if (t >= 38.5 && t < 39.85) { s2 = [256, 244, 1320, 94]; a2 = win(t, 38.5, 39.85, 0.25, 0.15); }
      else if (t >= 39.95 && t < 40.9) { s2 = [256, 354, 1320, 142]; a2 = win(t, 39.95, 40.9, 0.2, 0.15); }
      else if (t >= 41.0 && t < 41.85) { s2 = [256, 512, 1320, 380]; a2 = win(t, 41.0, 41.85, 0.2, 0.2); }
      sc2.spot(s2, a2);
      sc2.lightSweep(p(t, 38.2, 39.0, 'sine'));
      eb.style.opacity = win(t, 32.8, 42.1, 0.4, 0.3) * 0.95;
      T1.set(t, 33.0, 37.6); T2.set(t, 38.3, 40.5); T3.set(t, 40.65, 42.3, { step: 0.06 });
    };
  });

  // ── CENA 6 — financeiro (42,4–52,4) ──
  scene(42.2, 52.7, (root) => {
    const sc = new Screen(root, ['fin0', 'fin0_1', 'fin0_3', 'fin0_5', 'fin0_7', 'fin1full'], { vh: 900 });
    const M = B.fin1.marks, K = X.fin1.kpis, BL = X.fin1.blocks;
    const ENTRAR = center(B.fin0_btn.marks.entrar);
    const words = [['Entrou.', 44.75, 46.0, '#34D399'], ['Saiu.', 46.0, 47.25, '#F87171'], ['Quanto *sobrou?*', 47.25, 48.7, null], ['Você *acompanha.*', 48.85, 52.1, null]];
    scrimIn(root);
    const T = words.map(([s]) => new Txt(root, s, { x: 110, y: 925, size: 74 }));
    T[0].words[0].style.color = '#6EE7B7'; T[1].words[0].style.color = '#FCA5A5';
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '885px' }); eb.textContent = 'Financeiro · senha própria';
    const dia = BL['Dia a dia'], para = BL['Para onde foi o dinheiro'];
    ev(42.3, 'whoosh'); [43.1, 43.3, 43.5, 43.7].forEach((x) => ev(x, 'key')); ev(44.0, 'click'); ev(44.15, 'unlock');
    ev(44.8, 'count'); ev(46.0, 'count'); ev(47.25, 'count'); ev(49.6, 'rise');
    return (t) => {
      const lockC = [916, 340];
      const scroll = kf(t, [[49.4, 0], [50.0, 330]]);
      const cam = {
        fx: kf(t, [[42.4, 916], [44.2, 916], [44.8, center(M.entrou)[0]], [46.0, center(M.entrou)[0]], [46.3, center(M.saiu)[0]], [47.2, center(M.saiu)[0]], [47.5, center(M.sobrou)[0]], [48.4, center(M.sobrou)[0]], [49.0, 916], [52.4, 916]]),
        fy: kf(t, [[42.4, lockC[1]], [44.2, lockC[1]], [44.8, 330], [48.4, 330], [49.0, 400], [49.4, 400], [50.0, 420]]),
        z: kf(t, [[42.3, 0.8], [43.0, 1.4], [44.1, 1.4], [44.6, 1.0], [44.9, 1.6], [48.4, 1.6], [49.0, 1.05], [49.4, 1.0], [50.0, 1.02], [52.4, 0.95]]),
        y: kf(t, [[42.3, 0], [44.6, -40]]), ry: kf(t, [[42.3, 22], [43.0, 0], [51.6, 0], [52.4, 18]]), x: kf(t, [[51.6, 0], [52.4, 400]]),
        op: p(t, 42.3, 42.7) * (1 - p(t, 51.9, 52.4)), scroll,
      };
      sc.cam(cam);
      sc.seq(t, [[0, 'fin0'], [43.1, 'fin0_1'], [43.3, 'fin0_3'], [43.5, 'fin0_5'], [43.7, 'fin0_7'], [44.12, 'fin1full']], 0.06);
      if (t >= 44.12) sc.seq(t, [[0, 'fin0_7'], [44.12, 'fin1full']], 0.3);
      ['Entrou', 'Saiu', 'Sobrou no caixa', 'A pagar'].forEach((n, i) => sc.count('f' + i, K[n], p(t, [44.85, 46.05, 47.3, 47.3][i], [45.9, 47.1, 48.4, 48.4][i], 'lin'), { op: p(t, 44.12, 44.42) }));
      sc.wipe('d', [dia[0] + 16, dia[1] + 44, dia[2] - 32, dia[3] - 70], t < 44.3 ? 0 : p(t, 49.6, 51.4, 'io'));
      let spot = null, sa = 0;
      if (t >= 42.8 && t < 44.0) { spot = [729, 236, 374, 196]; sa = win(t, 42.8, 44.0, 0.3, 0.1); }
      else if (t >= 44.85 && t < 46.0) { spot = M.entrou; sa = win(t, 44.85, 46.0, 0.2, 0.05); }
      else if (t >= 46.0 && t < 47.25) { spot = M.saiu; sa = win(t, 46.0, 47.25, 0.05, 0.05); }
      else if (t >= 47.25 && t < 48.5) { spot = M.sobrou; sa = win(t, 47.25, 48.5, 0.05, 0.2); }
      else if (t >= 48.7 && t < 49.5) { spot = para; sa = win(t, 48.7, 49.5, 0.2, 0.15); }
      else if (t >= 50.0 && t < 51.8) { spot = dia; sa = win(t, 50.0, 51.8, 0.3, 0.3) * 0.7; }
      sc.spot(spot, sa);
      sc.cursor(kf(t, [[43.2, [1150, 520]], [43.85, ENTRAR]]), win(t, 43.2, 44.4, 0.2, 0.3), Math.abs(t - 44.0) < 0.08 ? 1 : 0);
      sc.ripple(ENTRAR, t >= 44.0 && t < 44.5 ? (t - 44.0) / 0.5 : 0);
      sc.lightSweep(p(t, 44.15, 44.9, 'sine'));
      eb.style.opacity = win(t, 42.7, 52.1, 0.4, 0.3) * 0.95;
      words.forEach((w, i) => T[i].set(t, w[1], w[2], { step: 0.09 }));
    };
  });

  // ── CENA 7 — relatórios (52,4–62,4) ──
  scene(52.2, 62.7, (root) => {
    const sc = new Screen(root, ['rep1full'], { vh: 900 });
    const K = X.rep1.kpis, BL = X.rep1.blocks;
    scrimIn(root);
    const T1 = new Txt(root, 'Transforme dados *em decisões.*', { x: 110, y: 935, size: 62 });
    const T2 = new Txt(root, 'Tenha uma visão mais clara\n*do seu negócio.*', { x: 110, y: 880, size: 58 });
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '840px' }); eb.textContent = 'Relatórios';
    const inner = (b, top = 44) => [b[0] + 16, b[1] + top, b[2] - 32, b[3] - top - 16];
    ev(52.3, 'whoosh'); ev(53.0, 'count'); ev(54.8, 'rise'); ev(57.2, 'rise'); ev(59.2, 'rise'); ev(60.7, 'whoosh');
    return (t) => {
      const scroll = kf(t, [[54.3, 0], [54.9, 330], [56.7, 330], [57.3, 760], [58.7, 760], [59.3, 1090], [60.7, 1090], [61.6, 560]]);
      sc.cam({
        fx: kf(t, [[52.4, 800], [56.7, 800], [57.3, 800], [60.7, 800]]),
        fy: kf(t, [[52.4, 420], [53.0, 330], [54.3, 330], [54.9, 430], [60.7, 430], [61.6, 450]]),
        z: kf(t, [[52.3, 0.62], [53.0, 1.08], [54.3, 1.1], [54.9, 1.02], [60.7, 1.0], [61.6, 0.66], [62.4, 0.6]]),
        rx: kf(t, [[52.3, 20], [53.0, 0], [60.7, 0], [61.6, 16]]), ry: kf(t, [[60.7, 0], [61.6, -18]]),
        y: kf(t, [[52.3, 200], [53.0, -40], [60.7, -40], [61.6, -60]]), x: kf(t, [[60.7, 0], [61.6, 120]]),
        op: p(t, 52.3, 52.7) * (1 - p(t, 61.9, 62.4)), scroll,
      });
      sc.states({ rep1full: 1 });
      ['Faturamento', 'Ticket médio', 'Taxas de entrega', 'Desconto dado'].forEach((n, i) => sc.count('r' + i, K[n], p(t, 53.0 + i * 0.08, 54.2 + i * 0.08, 'lin')));
      sc.wipe('a', inner(BL['Dia a dia']), p(t, 54.8, 56.5, 'io'));
      sc.wipe('b', inner(BL['Por horário']), p(t, 57.2, 58.5, 'io'));
      sc.wipe('c', inner(BL['Por canal']), p(t, 57.35, 58.65, 'io'));
      sc.wipe('d', inner(BL['Mais vendidos']), p(t, 59.2, 60.5, 'io'));
      sc.wipe('e', inner(BL['Por aba do cardápio']), p(t, 59.35, 60.6, 'io'));
      let spot = null, sa = 0;
      if (t >= 53.0 && t < 54.3) { spot = [256, 252, 1320, 104]; sa = win(t, 53.0, 54.3, 0.25, 0.15); }
      sc.spot(spot, sa);
      sc.lightSweep(p(t, 52.6, 53.5, 'sine'));
      eb.style.opacity = win(t, 52.8, 62.1, 0.4, 0.3) * 0.95;
      T1.set(t, 53.0, 57.3); T2.set(t, 57.6, 62.1);
    };
  });

  // ── CENA 8 — equipe e controle (62,4–70,4) ──
  scene(62.2, 70.7, (root) => {
    const sc = new Screen(root, ['team1', 'team2', 'audit1']);
    const C = X.team1, A = X.audit1;
    const PENCIL = [1494, 253], PERFIL = [598, 483, 404, 37], MODAL = [576, 208, 448, 486];
    scrimIn(root);
    const T1 = new Txt(root, 'Cada equipe com *seu acesso.*', { x: 110, y: 935, size: 62 });
    const T2 = new Txt(root, 'Mais organização. *Mais controle.*', { x: 110, y: 935, size: 62 });
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '890px' });
    ev(62.3, 'whoosh'); ev(65.8, 'click'); ev(67.45, 'whoosh');
    for (let i = 0; i < 6; i++) ev(64.45 + i * 0.16, 'tick');
    return (t) => {
      eb.textContent = t < 67.5 ? 'Equipe · perfis por função' : 'Auditoria';
      sc.cam({
        fx: kf(t, [[62.4, 800], [63.4, 800], [63.9, 1075], [65.3, 1075], [65.9, 1075], [66.4, 800], [67.4, 800], [68.0, 800], [68.6, 860], [70.4, 860]]),
        fy: kf(t, [[62.4, 380], [63.4, 330], [63.9, 300], [65.3, 300], [66.4, 470], [67.4, 470], [68.0, 450], [68.6, 470]]),
        z: kf(t, [[62.3, 0.75], [63.0, 1.05], [63.4, 1.05], [63.9, 1.3], [65.3, 1.3], [65.9, 1.25], [66.4, 1.45], [67.4, 1.45], [68.0, 0.98], [68.6, 1.12], [70.4, 1.12]]),
        ry: kf(t, [[62.3, -22], [63.0, 0], [67.4, 0], [67.7, 8], [68.0, 0]]), x: kf(t, [[62.3, -500], [63.0, 0]]), y: kf(t, [[62.3, 0], [63.0, -40]]),
        op: p(t, 62.3, 62.7) * (1 - p(t, 69.9, 70.4)), blur: kf(t, [[67.4, 0], [67.7, 5], [68.0, 0]]),
      });
      sc.seq(t, [[0, 'team1'], [65.9, 'team2'], [67.6, 'audit1']], 0.25);
      sc.cascade('t', 'team1', C._rows.slice(0, 6), [257, 187, 1318, 264], t, 62.6, 0.07);
      sc.cascade('a', 'audit1', A._rows.slice(0, 12), [257, 281, 1318, 619], t, 67.75, 0.05);
      let spot = null, sa = 0;
      if (t >= 63.4 && t < 64.4) { spot = [C['Perfil'][0], C['Perfil'][1], C['Perfil'][2], 300]; sa = win(t, 63.4, 64.4, 0.25, 0.05); }
      else if (t >= 64.4 && t < 65.4) { const i = Math.min(5, Math.floor((t - 64.4) / 0.16)); spot = [948, 187 + 44 * i, 254, 44]; sa = win(t, 64.4, 65.4, 0.05, 0.2); }
      else if (t >= 66.15 && t < 66.6) { spot = MODAL; sa = win(t, 66.15, 66.6, 0.15, 0.05); }
      else if (t >= 66.6 && t < 67.4) { spot = PERFIL; sa = win(t, 66.6, 67.4, 0.05, 0.2); }
      else if (t >= 68.5 && t < 69.4) { spot = [A['Ação'][0], 245, A['Ação'][2], 640]; sa = win(t, 68.5, 69.4, 0.25, 0.05); }
      else if (t >= 69.4 && t < 70.2) { spot = [A['Usuário'][0], 245, A['Usuário'][2], 640]; sa = win(t, 69.4, 70.2, 0.05, 0.25); }
      sc.spot(spot, sa);
      sc.cursor(kf(t, [[65.1, [1250, 520]], [65.7, PENCIL]]), win(t, 65.1, 66.3, 0.2, 0.3), Math.abs(t - 65.8) < 0.08 ? 1 : 0);
      sc.ripple(PENCIL, t >= 65.8 && t < 66.3 ? (t - 65.8) / 0.5 : 0);
      sc.lightSweep(p(t, 62.6, 63.5, 'sine'));
      eb.style.opacity = win(t, 62.8, 70.1, 0.4, 0.3) * 0.95;
      T1.set(t, 63.0, 66.9); T2.set(t, 67.2, 70.2);
    };
  });

  // ── CENA 9 — prova real: Rei do Suco (70,4–82,4) ──
  scene(70.2, 82.7, (root) => {
    const sc = new Screen(root, ['siteDesk'], { bg: '#F5F0F8' });
    const phone = new Phone(root, ['m1', 'm9']);
    const stages = [
      ['kitchen1', B.kitchen1.marks.card, 'Novo'],
      ['kitchen2', B.kitchen2.marks.cardOnline, 'Em preparo'],
      ['kitchen4', B.kitchen4.marks.card, 'Prontos'],
      ['kitchen5', B.kitchen5.marks.card, 'Concluídos'],
    ];
    const cw = 372, xs = [300, 740, 1180, 1620];
    const cards = stages.map(([s, box, label], i) => {
      const k = cw / box[2];
      const c = el('div', 'stagecard', root, { width: cw + 'px', height: box[3] * k + 'px' });
      const im = el('img', '', c, { width: B[s].w * k + 'px', height: B[s].h * k + 'px', left: -box[0] * k + 'px', top: -box[1] * k + 'px' });
      im.src = img(s);
      const lb = el('div', 'label', root, { width: '300px' }); lb.textContent = label;
      return { c, lb, h: box[3] * k, x: xs[i] };
    });
    const line = el('div', 'abs', root, { height: '2px', background: 'rgba(147,180,245,.25)' });
    const lineOn = el('div', 'abs', root, { height: '2px', background: BLUE, boxShadow: '0 0 14px rgba(120,160,255,.8)' });
    const nodes = xs.map(() => el('div', 'abs', root, { width: '14px', height: '14px', borderRadius: '50%', border: '2px solid ' + BLUE, background: '#081024' }));
    const dot = el('div', 'dot', root);
    scrimIn(root);
    const T1 = new Txt(root, 'Em *operação real.*', { x: 110, y: 935, size: 66 });
    const T2 = new Txt(root, 'GestRest aplicado à rotina do *Rei do Suco.*', { x: 110, y: 935, size: 62 });
    const eb = el('div', 'eyebrow', root, { left: '112px', top: '890px' }); eb.textContent = 'O Rei do Suco · pastelaria e sucaria';
    const arrive = [75.0, 76.45, 77.9, 79.35];
    ev(70.3, 'whoosh'); ev(74.0, 'whoosh'); arrive.forEach((a) => ev(a, 'order'));
    return (t) => {
      sc.cam({ z: kf(t, [[70.3, 0.78], [73.6, 0.86], [74.4, 0.7]]), x: kf(t, [[70.3, -120], [73.6, -150], [74.4, -150]]), y: kf(t, [[70.3, -30]]),
        ry: kf(t, [[70.3, 14], [73.6, 7]]), op: p(t, 70.3, 70.8) * (1 - p(t, 73.7, 74.4) * 0.88) * (1 - p(t, 81.6, 82.4)), blur: p(t, 73.7, 74.4) * 10 });
      sc.states({ siteDesk: 1 });
      phone.set({ x: kf(t, [[70.3, 1900], [71.1, 1560]], 'out'), y: kf(t, [[70.3, 560]]), s: 0.82, ry: -10, op: p(t, 70.4, 70.9) * (1 - p(t, 73.7, 74.2)) });
      phone.seq(t, [[0, 'm1'], [72.2, 'm9']], 0.3);
      // linha do tempo do pedido #99
      const LY = 300, x0 = xs[0], x1 = xs[3];
      const vis = win(t, 74.1, 82.2, 0.5, 0.5);
      const prog = kf(t, [[74.6, 0], [arrive[0], 0], [arrive[1], 1 / 3], [arrive[2], 2 / 3], [arrive[3], 1]], 'io');
      Object.assign(line.style, { left: x0 + 'px', top: LY + 'px', width: x1 - x0 + 'px', opacity: vis });
      Object.assign(lineOn.style, { left: x0 + 'px', top: LY + 'px', width: (x1 - x0) * prog + 'px', opacity: vis * (t > arrive[0] - 0.05 ? 1 : 0) });
      nodes.forEach((n, i) => { const on = t >= arrive[i]; Object.assign(n.style, { left: xs[i] - 9 + 'px', top: LY - 8 + 'px', opacity: vis, background: on ? BLUE : '#081024' }); });
      dot.style.left = x0 + (x1 - x0) * prog + 'px'; dot.style.top = LY + 1 + 'px';
      dot.style.opacity = vis * (t > arrive[0] - 0.1 && t < arrive[3] + 0.6 ? 1 : 0);
      cards.forEach((c, i) => {
        const appear = p(t, 74.2 + i * 0.12, 74.9 + i * 0.12, 'out');
        const act = p(t, arrive[i], arrive[i] + 0.4, 'out');
        const out = p(t, 81.5, 82.2, 'in');
        c.c.style.transform = `translate(${c.x - cw / 2 + (960 - c.x) * out * 0.6}px, ${370 + (1 - appear) * 80}px) scale(${(0.9 + 0.1 * act) * (1 - 0.3 * out)})`;
        c.c.style.opacity = appear * (0.35 + 0.65 * act) * (1 - out);
        c.c.style.boxShadow = act > 0 ? `0 30px 80px rgba(0,0,0,.5), 0 0 0 ${2 * act}px rgba(147,180,245,.9), 0 0 50px rgba(80,130,255,${0.35 * act})` : '';
        c.lb.style.transform = `translate(${c.x - 150}px, ${LY - 62}px)`;
        c.lb.style.opacity = vis * (0.4 + 0.6 * act);
        c.lb.style.color = act > 0.5 ? BLUE : 'rgba(255,255,255,.85)';
      });
      eb.style.opacity = win(t, 70.8, 82.1, 0.4, 0.3) * 0.95;
      T1.set(t, 70.9, 74.6); T2.set(t, 77.3, 82.1);
    };
  });

  // ── CENA 10 — encerramento (82,4–90) ──
  scene(82.2, 90.01, (root) => {
    const bg = el('img', 'abs', root, { width: '2200px', filter: 'blur(16px) saturate(.6)', opacity: 0 });
    bg.src = img('dash');
    const shade = el('div', 'layer', root, { background: 'radial-gradient(1000px 600px at 50% 46%, rgba(8,16,36,.55), rgba(4,7,15,.92))' });
    const logo = el('div', 'abs', root, { display: 'flex', alignItems: 'center', gap: '26px' });
    const svg = logoSvg(logo, 96);
    const word = el('div', '', logo, { fontSize: '76px', fontWeight: 600, letterSpacing: '-0.045em' }); word.textContent = 'GestRest';
    const T1 = new Txt(root, 'Seu restaurante merece uma gestão melhor.', { x: 960, y: 520, size: 60, align: 'center', weight: 500, color: 'rgba(255,255,255,.88)' });
    const T2 = new Txt(root, 'Conheça o *GestRest.*', { x: 960, y: 610, size: 84, align: 'center' });
    const rule = el('div', 'abs', root, { height: '1px', background: 'rgba(147,180,245,.35)' });
    ev(82.4, 'whoosh'); ev(82.9, 'logo'); ev(85.0, 'impact');
    return (t) => {
      root.style.opacity = p(t, 82.3, 82.8);
      bg.style.opacity = 0.32 * p(t, 82.4, 83.6);
      bg.style.transform = `translate(${-140 - (t - 82) * 8}px, ${-120 - (t - 82) * 3}px) rotate(-4deg)`;
      const lk = p(t, 82.8, 83.6, 'out');
      logo.style.transform = `translate(${960 - 255}px, ${330}px) scale(${0.94 + 0.06 * lk})`;
      logo.style.opacity = lk;
      svg.querySelector('.g').setAttribute('stroke-dashoffset', 100 * (1 - p(t, 82.85, 83.6)));
      svg.querySelector('.c').setAttribute('r', 2.1 * p(t, 83.4, 83.7, 'back'));
      T1.set(t, 83.6, 91, { step: 0.07 });
      T2.set(t, 85.0, 91, { step: 0.12 });
      // espaço reservado para WhatsApp, site e agendamento (inserir depois)
      const rk = p(t, 86.0, 87.0, 'out');
      Object.assign(rule.style, { left: 960 - 380 * rk + 'px', top: '800px', width: 760 * rk + 'px', opacity: rk });
    };
  });

  return (t) => {
    g1.style.transform = `translate(${300 + Math.sin(t * 0.21) * 220}px, ${160 + Math.cos(t * 0.17) * 120}px)`;
    g2.style.transform = `translate(${1050 + Math.cos(t * 0.19) * 260}px, ${420 + Math.sin(t * 0.23) * 140}px)`;
    g1.style.opacity = t < 5.2 ? 0.25 : 0.85; g2.style.opacity = t < 5.2 ? 0.2 : 0.8;
    for (const sc of SCENES) {
      const on = t >= sc.t0 && t < sc.t1;
      if (on && !sc.root.parentNode) layers.appendChild(sc.root);
      sc.root.style.display = on ? 'block' : 'none';
      if (on) sc.update(t);
    }
    demo.style.opacity = win(t, 12.6, 82.0, 0.5, 0.4);
    fade.style.opacity = t < 0.15 ? 1 - t / 0.15 : t > 5.18 && t < 5.6 ? 1 : 0;
  };
}

let draw = null;
window.ready = (async () => {
  B = await (await fetch('telas/boxes.json')).json();
  X = await (await fetch('telas/extra.json')).json();
  draw = buildAll(document.getElementById('stage'));
  for (const sc of SCENES) document.querySelector('#stage .layer').appendChild(sc.root);
  await document.fonts.ready;
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
  draw(0);
  return { total: TOTAL, events: EVENTS.filter((e) => e.kind) };
})();
window.render = (t) => draw(t);
