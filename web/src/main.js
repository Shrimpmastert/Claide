// Goblin Tunnels front end: draws the mine and plays back book events.
import { createClient, eventsOf, API_MULT, launch } from './rgs.js';
import { t, setLanguage, setCurrency, formatMoney } from './text.js';
import { loadAll, drawImg, fillImg, img, IMAGES, play as sfx, playMusic, setMuted, isMuted } from './assets.js';

const TUNNELS = 5, LAYERS = 6;
const W = 600, TOP = 110, ROW = 100, H = TOP + 6 * ROW, COLW = W / TUNNELS;
const ZONES = [
  { from: 1, to: 2, name: 'TOPSOIL', color: '#5b3a22', img: 'zone_topsoil' },
  { from: 3, to: 4, name: 'STONE', color: '#4a4440', img: 'zone_stone' },
  { from: 5, to: 6, name: 'DEEP VEIN', color: '#2d2438', img: 'zone_deep' },
];
const PICK_MS = { normal: 3000, turbo: 1000 };   // Goblin Frenzy pick countdown

const $ = id => document.getElementById(id);
const canvas = $('board');
let ctx = canvas.getContext('2d');

const state = {
  board: null,            // [tunnel][layer-1] symbol (screen columns)
  dug: [],                // [tunnel] deepest dug layer
  surface: Array(TUNNELS).fill({ kind: 'empty' }),
  goblins: [],            // {tunnel, x, y, size, power, haul, mult, alpha, player}
  popups: [],             // floating text
  particles: [],          // {x, y, vx, vy, life, max, color, r}
  streaks: [],            // smashed-wall streaks {x1, g, y, a}
  smashed: new Set(),     // `${wallColumn}:${layer}` walls broken this dig
  shake: 0,
  mineMult: 1,
  freeSpins: null,        // {i, n}
  pick: null,             // active Goblin Frenzy pick prompt {start, ms, done}
};

// ---------- tunnel picking ----------
let picked = 2;           // screen column of the player's goblin (default: middle)
let hover = null;         // column under the pointer
let busy = false;

// ---------- display mapping (cosmetic; the book fixes the outcome) ----------
// Books put the player's goblin in one tunnel (surface[i].player, normally 0).
// We show it in the column the player picked and deal the other book tunnels
// onto the remaining columns at random. perm[bookTunnel] = screen column.
// Every tunnel index in a spin goes through mapEvent() with that spin's perm.
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function makePerm(reveal, col) {
  const identity = [...Array(TUNNELS).keys()];
  const p = (reveal.surface || []).findIndex(s => s?.player);
  if (p < 0) return identity;                         // old-format book: show as recorded
  const rest = shuffle(identity.filter(c => c !== col));
  return identity.map(bt => (bt === p ? col : rest.shift()));
}
function mapEvent(e, perm) {
  const m = tn => perm[tn] ?? tn;
  const toScreen = arr => { const out = arr.slice(); arr.forEach((v, bt) => { out[m(bt)] = v; }); return out; };
  switch (e.type) {
    case 'reveal': return { ...e, board: toScreen(e.board), surface: toScreen(e.surface) };
    case 'digOrder': return { ...e, order: e.order.map(m) };
    case 'dig': return { ...e, tunnel: m(e.tunnel) };
    case 'merge': return { ...e, from: m(e.from), into: m(e.into) };
    case 'spinWin': return { ...e, goblins: e.goblins.map(g => ({ ...g, tunnel: m(g.tunnel) })) };
    case 'freeSpinTrigger': return e.positions ? { ...e, positions: e.positions.map(m) } : e;
    default: return e;
  }
}

// ---------- drawing ----------
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function cellCenter(t, layer) { return [t * COLW + COLW / 2, TOP + (layer - 0.5) * ROW]; }

function drawSymbol(sym, x, y, s = 1) {
  if (drawImg(ctx, sym, x, y, 76 * s, 76 * s)) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  switch (sym) {
    case 'coin':
      circle(0, 0, 16, '#f2b632'); circle(0, 0, 11, '#ffd766'); label('¢', 0, 1, '#8a5a00', 14); break;
    case 'ring':
      ctx.lineWidth = 6; ctx.strokeStyle = '#e8c45a'; ctx.beginPath(); ctx.arc(0, 4, 13, 0, Math.PI * 2); ctx.stroke();
      poly([[0, -18], [7, -10], [0, -4], [-7, -10]], '#ff5fa2'); break;
    case 'gem':
      poly([[0, -20], [18, -4], [0, 20], [-18, -4]], '#36d4e6'); poly([[0, -20], [8, -4], [0, 20], [-8, -4]], '#9ff3fb'); break;
    case 'crown':
      poly([[-20, 14], [-20, -10], [-10, 2], [0, -16], [10, 2], [20, -10], [20, 14]], '#f2b632');
      circle(0, 6, 4, '#e0334a'); break;
    case 'hoard':
      rect(-22, -10, 44, 26, '#8a4b1c'); rect(-22, -18, 44, 10, '#a85d24'); rect(-22, -4, 44, 4, '#f2b632');
      rect(-4, -6, 8, 10, '#f2b632'); circle(-12, -20, 5, '#ffd766'); circle(10, -21, 5, '#ffd766'); break;
    case 'boulder':
      circle(0, 2, 22, '#7d7873'); circle(-6, -4, 7, '#948f89'); break;
    case 'rock': poly([[-12, 8], [-6, -8], [8, -6], [12, 8]], '#6d6661'); break;
    case 'bones':
      ctx.strokeStyle = '#e8dfcf'; ctx.lineWidth = 5; ctx.lineCap = 'round';
      line(-12, -8, 12, 8); line(-12, 8, 12, -8); break;
    case 'dirt': circle(-6, 4, 4, '#7a5234'); circle(6, -3, 3, '#7a5234'); break;
    case 'mystery':
      poly([[-20, -8], [-8, -22], [14, -18], [22, 2], [10, 20], [-14, 18]], '#5a2d82');
      poly([[-12, -6], [-4, -16], [10, -12], [14, 0], [6, 12], [-8, 10]], '#9b59d0');
      label('?', 1, 0, '#fff3a8', 22); break;
  }
  ctx.restore();
}
const circle = (x, y, r, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
const rect = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
const line = (a, b, c, d) => { ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); };
const poly = (pts, c) => { ctx.fillStyle = c; ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fill(); };
const label = (txt, x, y, c, size = 16, weight = 800) => {
  ctx.fillStyle = c; ctx.font = `${weight} ${size}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x, y);
};
function pill(txt, x, y, bg, fg, size = 12) {
  ctx.font = `900 ${size}px system-ui, sans-serif`;
  const w = ctx.measureText(txt).width + 12, h = size + 8;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2) : ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill();
  label(txt, x, y + 1, fg, size, 900);
}

function drawGoblin(g) {
  const r = 22 + (g.size - 1) * 5;
  ctx.save(); ctx.globalAlpha = g.alpha ?? 1; ctx.translate(g.x, g.y);
  if (g.player) {                                           // the player's goblin: golden glow ring
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180);
    ctx.save(); ctx.shadowColor = '#ffd766'; ctx.shadowBlur = 14 + 10 * pulse;
    ctx.strokeStyle = '#ffd766'; ctx.lineWidth = 3 + pulse; ctx.beginPath(); ctx.arc(0, 2, r + 7, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  const art = g.size > 1 && drawImg(ctx, `goblin_${g.size}`, 0, 0, 2.6 * r, 2.6 * r) || drawImg(ctx, 'goblin', 0, 0, 2.6 * r, 2.6 * r);
  if (art) {
    if (g.power != null) { circle(0, -r - 4, 12, '#e6a21c'); label(String(g.power), 0, -r - 4, '#3a2400', 14); }
  } else {
    circle(0, 4, r, g.player ? '#6fd457' : '#5fbf4a');       // head
    poly([[-r, -2], [-r - 12, -10], [-r + 4, 8]], '#4ea33b');  // ears
    poly([[r, -2], [r + 12, -10], [r - 4, 8]], '#4ea33b');
    circle(-8, 4, 4, '#1b1b1b'); circle(8, 4, 4, '#1b1b1b');
    ctx.fillStyle = g.player ? '#ffcf3a' : '#e6a21c'; ctx.beginPath(); ctx.arc(0, -2, r, Math.PI, 0); ctx.fill();  // helmet
    circle(0, -r + 4, 6, '#fff7c2');                                                     // lamp
    if (g.power != null) label(String(g.power), 0, -10, '#3a2400', 15);
  }
  if (g.size > 1) { circle(r - 2, r - 2, 13 + g.size, '#e0334a'); label(`x${g.mult}`, r - 2, r - 2, '#fff', 12 + g.size); }
  if (g.player) {                                           // "YOU" tag with a little arrow
    const ty = -r - (art && g.power != null ? 30 : 20) + Math.sin(performance.now() / 220) * 2;
    poly([[-5, ty + 8], [5, ty + 8], [0, ty + 14]], '#ffd766');
    pill(t('you'), 0, ty, '#ffd766', '#3a2400', 12);
  }
  ctx.restore();
}

function drawColumns() {
  const idle = !busy && !document.querySelector('dialog[open]');
  if (!idle && !state.pick) return;
  const now = performance.now();
  for (let c = 0; c < TUNNELS; c++) {
    const x = c * COLW;
    if (c === hover && c !== picked) { ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(x, 0, COLW, H); }
    if (c === picked) {
      ctx.fillStyle = 'rgba(255,215,102,.10)'; ctx.fillRect(x, 0, COLW, H);
      ctx.save(); ctx.strokeStyle = '#ffd766'; ctx.lineWidth = 3; ctx.setLineDash([10, 6]); ctx.lineDashOffset = -now / 40;
      ctx.strokeRect(x + 3, 3, COLW - 6, H - 6); ctx.restore();
    }
  }
  // ghost of the player's goblin over the chosen column
  const col = hover ?? picked;
  if (!state.goblins.some(g => g.tunnel === col && g.y < TOP)) {
    const [gx] = cellCenter(col, 0);
    drawGoblin({ x: gx, y: TOP - 28 + Math.sin(now / 200) * 2, size: 1, mult: 1, player: true, alpha: 0.55 });
  }
  // hint, plus countdown during Goblin Frenzy
  ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 8;
  if (state.pick) {
    const left = Math.max(0, state.pick.ms - (now - state.pick.start));
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, 26);
    label(`${t('pickTunnel').toUpperCase()} · ${Math.ceil(left / 1000)}`, W / 2, 12, '#ffd766', 16, 900);
    rect(0, 23, W * left / state.pick.ms, 3, '#ffd766');
  } else {
    label(t('pickTunnel').toUpperCase(), W / 2, 14, '#ffd766', 16, 900);
  }
  ctx.restore();
}

function draw(dt) {
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (state.shake > 0.3) ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
  state.shake *= Math.pow(0.0025, dt / 1000);
  // sky / surface
  if (!fillImg(ctx, state.super ? 'sky_super' : state.freeSpins ? 'sky_free' : 'sky_base', 0, 0, W, TOP)) {
    const sky = ctx.createLinearGradient(0, 0, 0, TOP);
    sky.addColorStop(0, state.super ? '#6b4a00' : state.freeSpins ? '#3b1f5c' : '#2a3a52'); sky.addColorStop(1, '#6b4a2a');
    ctx.fillStyle = sky; ctx.fillRect(-20, -20, W + 40, TOP + 20);
    rect(-20, TOP - 8, W + 40, 8, '#3f7a2c');
  }
  // zones
  for (const z of ZONES) {
    if (!fillImg(ctx, z.img, 0, TOP + (z.from - 1) * ROW, W, (z.to - z.from + 1) * ROW))
      rect(-20, TOP + (z.from - 1) * ROW, W + 40, (z.to - z.from + 1) * ROW + (z.to === LAYERS ? 20 : 0), z.color);
    ctx.save(); ctx.globalAlpha = 0.35; label(z.name, W - 44, TOP + (z.from - 1) * ROW + 12, '#fff', 10, 700); ctx.restore();
  }
  // tunnels & cells
  for (let t = 0; t < TUNNELS; t++) {
    const x = t * COLW;
    if (t) for (let l = 1; l <= LAYERS; l++) {             // walls, with holes where goblins smashed through
      const y = TOP + (l - 1) * ROW;
      if (!state.smashed.has(`${t}:${l}`)) rect(x - 1, y, 2, ROW, 'rgba(0,0,0,.35)');
      else { rect(x - 1, y, 2, ROW * 0.25, 'rgba(0,0,0,.35)'); rect(x - 1, y + ROW * 0.75, 2, ROW * 0.25, 'rgba(0,0,0,.35)'); circle(x - 3, y + ROW * 0.78, 4, '#6d6661'); circle(x + 4, y + ROW * 0.8, 3, '#7d7873'); }
    }
    for (let l = 1; l <= LAYERS; l++) {
      const [cx, cy] = cellCenter(t, l);
      const open = state.dug[t] >= l;
      if (open) {
        if (!fillImg(ctx, 'cell_open', x + 8, cy - ROW / 2 + 8, COLW - 16, ROW - 16)) { ctx.fillStyle = 'rgba(0,0,0,.45)'; roundRect(x + 8, cy - ROW / 2 + 8, COLW - 16, ROW - 16, 12); }
        const sym = state.board?.[t][l - 1];
        if (sym && !state.collected?.has(`${t}:${l}`)) drawSymbol(sym === 'mystery' && state.mystery ? state.mystery : sym, cx, cy);
      } else {
        if (!fillImg(ctx, 'cell_covered', x + 8, cy - ROW / 2 + 8, COLW - 16, ROW - 16)) { ctx.fillStyle = 'rgba(255,255,255,.04)'; roundRect(x + 8, cy - ROW / 2 + 8, COLW - 16, ROW - 16, 12); }
        if (state.board?.[t][l - 1] === 'mystery') { ctx.save(); ctx.globalAlpha = .55; drawSymbol('mystery', cx, cy, .8); ctx.restore(); }
      }
    }
    // surface item
    const s = state.surface[t];
    if (s.kind === 'map' && !state.goblins.some(g => g.tunnel === t && g.y > TOP)) {
      const [mx] = cellCenter(t, 0);
      const gold = s.golden && state.goldShown;
      if (drawImg(ctx, gold ? 'map_golden' : 'map', mx, TOP - 46, 64, 52)) continue;
      if (gold) { ctx.save(); ctx.shadowColor = '#ffd766'; ctx.shadowBlur = 24; rect(mx - 26, TOP - 62, 52, 40, '#ffd766'); ctx.restore(); }
      rect(mx - 26, TOP - 62, 52, 40, gold ? '#f2c94c' : '#e9d5a1'); ctx.strokeStyle = gold ? '#fff7c2' : '#8a5a2b'; ctx.lineWidth = 2; ctx.strokeRect(mx - 26, TOP - 62, 52, 40);
      label('✕', mx + 8, TOP - 44, '#c0392b', 18); ctx.setLineDash([3, 3]); line(mx - 18, TOP - 30, mx + 4, TOP - 44); ctx.setLineDash([]);
      label(gold ? 'GOLDEN' : 'MAP', mx, TOP - 12, gold ? '#ffd766' : '#e9d5a1', 10);
    }
  }
  drawColumns();
  // smashed-wall streaks behind a merging goblin
  for (const s of state.streaks) {
    const x2 = s.g ? s.g.x : s.x2;
    ctx.save(); ctx.globalAlpha = s.a; ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 16;
    const grd = ctx.createLinearGradient(s.x1, 0, x2, 0); grd.addColorStop(0, 'rgba(255,179,71,0)'); grd.addColorStop(1, 'rgba(255,230,150,.95)');
    ctx.fillStyle = grd; ctx.fillRect(Math.min(s.x1, x2), s.y - 9, Math.abs(x2 - s.x1), 18);
    ctx.restore();
  }
  // while picking for the next Frenzy dig, the last dig's goblins step back
  for (const g of state.goblins) drawGoblin(state.pick ? { ...g, alpha: 0.35, player: false } : g);
  // particles
  for (const p of state.particles) {
    p.life -= dt; p.x += p.vx * dt / 1000; p.y += p.vy * dt / 1000; p.vy += 900 * dt / 1000;
    ctx.save(); ctx.globalAlpha = Math.max(0, p.life / p.max); circle(p.x, p.y, p.r, p.color); ctx.restore();
  }
  state.particles = state.particles.filter(p => p.life > 0);
  for (const p of state.popups) {
    ctx.save(); ctx.globalAlpha = p.a; ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
    label(p.text, p.x, p.y, p.color || '#ffd766', (p.size || 18) * (p.s ?? 1), 900); ctx.restore();
  }
  // Goblin Frenzy HUD
  if (state.freeSpins && !state.pick) {
    const hud = t(state.super ? 'hudSuper' : 'hudFree', state.freeSpins);
    ctx.save(); ctx.textAlign = 'left'; ctx.fillStyle = state.super ? '#ffd766' : '#e7c9ff'; ctx.font = '900 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle'; ctx.fillText(hud, 12, 44); ctx.restore();
    label(t('hudMine', { mult: state.mineMult }), W - 70, 44, '#ffd766', 16);
  }
  ctx.restore();
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); ctx.fill(); }

// ---------- animation helpers ----------
let speed = 1;
let last = performance.now();
function loop(now) { now = now ?? performance.now(); draw(Math.min(100, now - last)); last = now; requestAnimationFrame(loop); }
const wait = ms => new Promise(r => setTimeout(r, ms / speed));
function tween(obj, to, ms) {
  const from = Object.fromEntries(Object.keys(to).map(k => [k, obj[k]]));
  const dur = ms / speed, start = performance.now();
  return new Promise(res => {
    const step = now => {
      const k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - k, 3);
      for (const key in to) obj[key] = from[key] + (to[key] - from[key]) * e;
      k < 1 ? requestAnimationFrame(step) : res();
    };
    requestAnimationFrame(step);
  });
}
function popup(text, x, y, color, size, ms = 900) {
  const p = { text, x, y, a: 1, s: 1.7, color, size }; state.popups.push(p);
  tween(p, { s: 1 }, 180);
  tween(p, { y: y - 40, a: 0 }, ms).then(() => state.popups.splice(state.popups.indexOf(p), 1));
}
function burst(x, y, n = 14, colors = ['#ffd766', '#f2b632', '#fff7c2'], power = 260) {
  if (speed > 10) return;                       // skip while fast-forwarding a resume
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = power * (0.4 + Math.random() * 0.8), life = 500 + Math.random() * 400;
    state.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * 0.6, life, max: life, r: 2 + Math.random() * 3, color: colors[i % colors.length] });
  }
}
const shake = amount => { if (speed <= 10) state.shake = Math.max(state.shake, amount); };

// ---------- event playback ----------
let bet = 1;                                        // base bet in display units
const money = cents => formatMoney(cents / 100 * bet);   // book amounts are x100 of the bet
let roundWin = 0;
let roundIndex = 0;                                 // index of the event being played
let playOpts = {};                                  // {resume, startAt} for the round being played

async function play(events, startAt = 0, opts = {}) {
  roundWin = 0; setWin(0); state.mineMult = 1; state.freeSpins = null; state.super = false; banner();
  playOpts = { ...opts, startAt };
  // On resume, fast-forward everything before the saved point.
  const saved = speed;
  let perm = null;
  for (const raw of events) {
    roundIndex = raw.index ?? 0;
    speed = roundIndex < startAt ? 50 : saved;
    if (raw.type === 'reveal') perm = makePerm(raw, picked);
    const e = perm ? mapEvent(raw, perm) : raw;
    const fn = handlers[e.type];
    if (fn) await fn(e);
  }
  speed = saved;
  state.freeSpins = null; state.super = false;
  playMusic('music_base');
}

const goblinAt = tn => state.goblins.find(g => g.tunnel === tn);

// Goblin Frenzy: ask for a tunnel before each free dig, auto-pick on timeout.
function askPick() {
  const ms = $('turbo').checked ? PICK_MS.turbo : PICK_MS.normal;
  return new Promise(res => {
    const p = { start: performance.now(), ms };
    const timer = setTimeout(() => p.done(null), ms);
    p.done = col => {
      if (state.pick !== p) return;
      clearTimeout(timer); state.pick = null; delete canvas.dataset.picking;
      if (col != null) picked = col;
      res();
    };
    state.pick = p; canvas.dataset.picking = '1';
  });
}

const handlers = {
  async reveal(e) {
    state.board = e.board; state.surface = e.surface; state.dug = Array(TUNNELS).fill(0);
    state.collected = new Set(); state.goblins = []; state.mystery = null; state.goldShown = false;
    state.smashed = new Set(); state.streaks = [];
    if (e.mysterySpin) { sfx('mystery'); shake(10); await banner(t('mysterySpin'), 1300); }
    const drops = [];
    let k = 0;
    const order = e.surface.map((s, tn) => tn).sort((a, b) => !!e.surface[b].player - !!e.surface[a].player);
    for (const tn of order) {
      const s = e.surface[tn];
      if (s.kind !== 'goblin') continue;
      const [x] = cellCenter(tn, 0);
      const g = { tunnel: tn, x, y: -40, size: 1, mult: 1, power: s.power, haul: 0, player: !!s.player };
      state.goblins.push(g);
      drops.push(wait(k++ * 90).then(() => { sfx('drop', 0.6); return tween(g, { y: TOP - 34 }, 380); })
        .then(() => { if (g.player) burst(g.x, TOP - 10, 10, ['#ffd766', '#fff7c2'], 180); }));
    }
    await Promise.all(drops);
    const maps = e.surface.filter(s => s.kind === 'map').length;
    if (maps >= 3 && e.surface.some(s => s.golden)) state.goldShown = true;
    if (maps) { sfx('map'); setStatus(t('maps', { n: maps })); }
    await wait(250);
  },
  async digOrder() { await wait(60); },
  async dig(e) {
    const g = goblinAt(e.tunnel); if (!g) return;
    const values = new Map(e.collected.map(c => [c.layer, c.value]));
    for (let l = e.from + 1; l <= e.to; l++) {
      state.dug[e.tunnel] = l;
      const [, cy] = cellCenter(e.tunnel, l);
      const isBoulder = state.board[e.tunnel][l - 1] === 'boulder';
      g.power = Math.max(0, (g.power ?? 0) - (isBoulder ? 2 : 1));
      sfx(isBoulder ? 'boulder' : 'dig', 0.5);
      await tween(g, { y: cy }, 260);
      if (isBoulder) { shake(5); burst(g.x, cy, 8, ['#948f89', '#7d7873'], 200); }
      if (values.has(l)) {
        state.collected.add(`${e.tunnel}:${l}`);
        g.haul += values.get(l);
        sfx('collect', 0.7);
        const big = values.get(l) >= 500;
        popup(`+${money(values.get(l))}`, g.x, cy - 30, big ? '#fff3a8' : '#ffd766', big ? 26 : 20);
        burst(g.x, cy, big ? 22 : 8);
        if (big) shake(8);
        await wait(140);
      }
    }
    if (e.blockedBy) popup(t('boulder'), g.x, cellCenter(e.tunnel, e.blockedBy)[1], '#cfcfcf', 14);
    g.power = null;
    await wait(120);
  },
  async mysteryReveal(e) {
    state.mystery = e.symbol; sfx('mystery');
    await banner(t('mysteryOre', { symbol: e.symbol.toUpperCase() }), 900);
  },
  async merge(e) {
    const a = goblinAt(e.from), b = goblinAt(e.into); if (!a || !b) return;
    sfx('merge');
    // The merging goblin smashes sideways through every wall between the two tunnels.
    const dir = Math.sign(e.into - e.from), y = a.y, layer = e.depth ?? Math.round((y - TOP) / ROW + 0.5);
    const streak = { x1: a.x, g: a, y, a: 1 }; state.streaks.push(streak);
    canvas.dataset.merge = Math.abs(e.into - e.from) > 1 ? 'far' : 'near';
    for (let c = e.from; c !== e.into; c += dir) {
      const wallX = (dir > 0 ? c + 1 : c) * COLW;
      await tween(a, { x: wallX }, 120);
      if (layer >= 1) state.smashed.add(`${dir > 0 ? c + 1 : c}:${layer}`);
      sfx('boulder', 0.4); shake(6); burst(wallX, y, 12, ['#948f89', '#b8a48a', '#ffd766'], 240);
      const next = cellCenter(c + dir, 0)[0];
      await tween(a, { x: c + dir === e.into ? b.x : next }, 110);
    }
    streak.x2 = a.x; streak.g = null;
    tween(streak, { a: 0 }, 500).then(() => state.streaks.splice(state.streaks.indexOf(streak), 1));
    state.goblins.splice(state.goblins.indexOf(a), 1);
    b.player = b.player || a.player;
    b.size = e.size; b.mult = e.multiplier; b.haul = e.haul; b.power = e.bonusPower;
    delete canvas.dataset.merge;
    shake(8 + e.size * 3); burst(b.x, b.y, 18 + e.size * 6, ['#ff7a8a', '#ffd766', '#fff']);
    popup(t('merge', { mult: e.multiplier }), b.x, b.y - 40, '#ff7a8a', 24 + e.size * 3, 1100);
    await wait(380);
  },
  async mineMultiplier(e) { state.mineMult = e.value; popup(t('hudMine', { mult: e.value }), W - 70, 64, '#ffd766', 20); await wait(200); },
  async superUpgrade(e) {
    state.super = true; state.mineMult = e.mineMultiplier; sfx('super'); shake(14);
    await banner(t('goldenUpgrade', { mult: e.mineMultiplier }), 1800);
  },
  async spinWin(e) {
    sfx('win', 0.8);
    for (const g of state.goblins) g.power = null;
    for (const r of e.goblins) {
      const g = goblinAt(r.tunnel);
      if (!g) continue;
      const x = r.win * (e.mineMultiplier || 1) / 100;
      popup(money(r.win), g.x, g.y + 34, '#7dff6a', Math.min(40, 20 + x * 1.5), 1000);
      burst(g.x, g.y, Math.min(40, 10 + x * 3), ['#7dff6a', '#ffd766', '#fff']);
    }
    if (e.amount >= 1000) shake(12);
    if (e.mineMultiplier > 1) popup(`x${e.mineMultiplier}`, W / 2, H / 2, '#ffd766', 40, 1100);
    await wait(650);
  },
  async setTotalWin(e) { roundWin = e.amount; setWin(roundWin); for (const g of state.goblins) g.power = null; },
  async freeSpinTrigger(e) {
    state.freeSpins = { i: 0, n: e.totalFs }; state.super = !!e.super; state.mineMult = e.mineMultiplier ?? 1;
    sfx(e.super ? 'super' : 'trigger'); shake(14); burst(W / 2, H / 2, 40);
    if (e.super && state.goldShown) await banner(t('goldenFound'), 1200);
    await banner(e.super ? t('superDigs', { n: e.totalFs, mult: state.mineMult }) : t('freeDigs', { n: e.totalFs }), 1600);
    playMusic('music_free');
  },
  async freeSpinRetrigger(e) {
    state.freeSpins.n = e.totalFs; sfx('trigger', 0.6); shake(8);
    await banner(e.added === 1 ? t('moreDig') : t('moreDigs', { n: e.added }), 1000);
  },
  async updateFreeSpin(e) {
    state.freeSpins = { i: e.amount, n: e.total }; client.event(e.index);
    // New free dig: let the player pick a tunnel (not when resuming or fast-forwarding).
    if (!playOpts.resume && roundIndex >= (playOpts.startAt || 0)) await askPick();
  },
  async freeSpinEnd(e) { await banner(t(e.super ? 'superDigsWon' : 'freeDigsWon', { amount: money(e.amount) }), 1600); },
  async finalWin(e) {
    roundWin = e.amount; setWin(roundWin);
    const x = e.amount / 100;
    if (e.capped || x >= 20) { shake(18); burst(W / 2, H / 3, 60); }
    if (e.capped) { sfx('bigwin'); await banner(t('maxWin', { amount: money(e.amount) }), 2200); }
    else if (x >= 20) { sfx('bigwin'); await banner(t(x >= 100 ? 'megaWin' : 'bigWin', { amount: money(e.amount) }), 1800); }
  },
};

async function banner(text, ms) {
  const el = $('banner');
  if (!text) { el.hidden = true; return; }
  el.textContent = text; el.hidden = false;
  await wait(ms); el.hidden = true;
}

// ---------- UI / round flow ----------
const client = createClient();
let betLevels = [API_MULT], betIndex = 0;
let modes = { base: { cost: 1 }, ante: { cost: 1.25 }, feature: { cost: 17 }, bonus: { cost: 100 }, super: { cost: 450 } };
let paytable = null;
let spinMode = 'base';   // base | ante | feature

const micro = v => formatMoney(v / API_MULT);
function setWin(cents) { $('win').textContent = money(cents); }
function setStatus(s) { $('status').textContent = s || ''; }
function setBalance(b) { $('balance').textContent = micro(b.amount); }
function setBet() {
  bet = betLevels[betIndex] / API_MULT;
  const c = m => formatMoney(bet * (modes[m]?.cost ?? 1));
  $('bet').textContent = formatMoney(bet);
  $('spinCost').textContent = c(spinMode);
  $('buyCost').textContent = c('bonus');
  $('superCost').textContent = c('super');
  $('anteSub').textContent = t('anteSub', { cost: modes.ante?.cost });
  $('featureSub').textContent = t('featureSub', { cost: modes.feature?.cost, maps: paytable?.featureMaps ?? 2 });
}
function setSpinMode(m) {
  spinMode = spinMode === m ? 'base' : m;
  $('ante').setAttribute('aria-pressed', spinMode === 'ante');
  $('feature').setAttribute('aria-pressed', spinMode === 'feature');
  setBet();
}
function lock(on) {
  busy = on; canvas.classList.toggle('pickable', !on);
  for (const id of ['spin', 'buy', 'buySuper', 'ante', 'feature', 'betUp', 'betDown']) $(id).disabled = on;
}
function showError(err) { setStatus(t(`errors.${err.code}`) !== `errors.${err.code}` ? t(`errors.${err.code}`) : t('errors.ERR_GEN')); }

async function round(mode) {
  if (busy) return;
  lock(true); setStatus('');
  try {
    const res = await client.play(betLevels[betIndex], mode);
    setBalance(res.balance);
    await play(res.events);
    // Rounds with a payout stay active until end-round credits them.
    if (res.round?.active) setBalance((await client.endRound()).balance);
  } catch (err) {
    showError(err);
  } finally { lock(false); }
}

// A tunnel tap: answers a Goblin Frenzy pick, or starts a round when idle.
function pickTunnel(col) {
  if (col < 0 || col >= TUNNELS) return;
  if (state.pick) { state.pick.done(col); return; }
  if (busy || document.querySelector('dialog[open]')) return;
  picked = col;
  round(spinMode);
}
function columnAt(ev) {
  const r = canvas.getBoundingClientRect();
  return Math.max(0, Math.min(TUNNELS - 1, Math.floor((ev.clientX - r.left) / r.width * TUNNELS)));
}

function confirmBuy(mode) {
  if (busy) return;
  const name = t(mode === 'super' ? 'buySuper' : 'buyBonus');
  $('confirmText').textContent = t('confirmBuy', { name, amount: formatMoney(bet * modes[mode].cost) });
  const dlg = $('confirm');
  dlg.returnValue = '';
  dlg.onclose = () => { if (dlg.returnValue === 'ok') round(mode); };
  dlg.showModal();
}

function buildRules() {
  if (!paytable) return;
  const p = paytable, pct = r => `${(r * 100).toFixed(2)}%`;
  const row = (a, b) => `<tr><td>${a}</td><td>${b}</td></tr>`;
  const modeName = { base: t('dig'), ante: t('ante'), feature: t('feature'), bonus: t('buyBonus'), super: t('buySuper') };
  const list = obj => Object.entries(obj).map(([k, v]) => [k, v]);
  $('rulesBody').innerHTML = `
    <h3>How it plays</h3>
    <p>Pick one of the ${p.tunnels} tunnels: tap it, or press 1–${p.tunnels}. ${t('dig')} digs your last tunnel again.
    Your goblin (marked ${t('you')}) drops there; helper goblins may drop into the other tunnels.
    Every goblin's helmet shows its dig power. Helpers dig first, your goblin digs last.
    Each power point digs one layer and the goblin collects every treasure it passes. A boulder costs ${p.boulderCost} power;
    a goblin that can't break it stops.</p>
    <p><b>${t('fairness')}</b></p>
    <h3>Treasure values (x ${t('stake')})</h3>
    <table>${list(p.treasures).map(([k, v]) => row(`<canvas class="sym" data-sym="${k}" width="64" height="64"></canvas> ${k}`, `${v}x`)).join('')}</table>
    <h3>Merging</h3>
    <p>When a goblin stops at the same depth as any goblin already stopped in another tunnel, it smashes through the walls
    and they merge: their hauls pool, the goblin grows and digs ${p.mergeBonusPower} more layer${p.mergeBonusPower > 1 ? 's' : ''}.
    If it stops next to another goblin at its new depth, it merges again, so merges can chain.
    Each goblin pays its haul × its size multiplier.</p>
    <table>${list(p.mergeMultiplier).map(([k, v]) => row(`${k} goblin${k > 1 ? 's' : ''}`, `x${v}`)).join('')}</table>
    <h3>Mystery Ore</h3><p>Every Mystery Ore dug in a round turns into the same randomly chosen treasure.</p>
    <h3>Mystery Rumble</h3><p>At random the mine rumbles and every tunnel without a Mine Map gets a goblin.</p>
    <h3>${t('frenzy')}</h3>
    <p>Mine Maps land in the helper tunnels. ${list(p.freeSpins).map(([k, v]) => `${k} Mine Maps start ${t('frenzy')} with ${v} digs`).join('; ')}.
    Before each dig you pick a tunnel again; if you don't, your last tunnel is used.
    A Mine Multiplier starts at x${p.freeMult.start} and grows by ${p.freeMult.perMerge} with every merge.
    It multiplies every win in the feature. Mine Maps during ${t('frenzy')} award more digs:
    ${list(p.retrigger).map(([k, v]) => `${k} maps +${v}`).join(', ')}.</p>
    <h3>${t('superFrenzy')}</h3>
    <p>The Mine Multiplier starts at x${p.superMult.start} and grows by ${p.superMult.perMerge} with every merge.
    A Golden Mine Map can turn ${t('frenzy')} into ${t('superFrenzy')}, when it starts or during the feature.</p>
    <h3>Modes</h3>
    <p>${t('ante')}: more Mine Maps land. ${t('feature')}: ${p.featureMaps ?? 2} Mine Maps land on every dig.</p>
    <table>${list(p.modes).map(([k, v]) => row(modeName[k] || k, `${v.cost}x · RTP ${pct(v.rtp)}`)).join('')}</table>
    <h3>General</h3>
    <p>${t('fairness')} The tunnel you pick only changes where the round is shown.</p>
    <p>Maximum win is ${Number(p.maxWin).toLocaleString()}x the ${t('stake')}; a round ends when it is reached.
    Wins are shown in the player's currency. Malfunction voids all pays and plays.</p>`;
  for (const c of document.querySelectorAll('canvas.sym')) {
    ctxSwap(c.getContext('2d'), () => drawSymbol(c.dataset.sym, 32, 32, 0.75));
  }
}
// Draw into another canvas using the same drawing helpers.
function ctxSwap(other, fn) { const prev = ctx; ctx = other; try { fn(); } finally { ctx = prev; } }

async function init() {
  resize(); state.dug = Array(TUNNELS).fill(0);
  lock(true);
  const bar = $('loadBar');
  await loadAll(p => { bar.style.width = `${Math.round(p * 100)}%`; });
  if (img.page_bg) document.body.style.setProperty('--page-bg', `url(assets/${IMAGES.page_bg})`);
  loop();

  $('turbo').onchange = e => { speed = e.target.checked ? 3 : 1; };
  $('sound').onclick = () => { setMuted(!isMuted()); $('sound').setAttribute('aria-pressed', !isMuted()); };
  $('spin').onclick = () => round(spinMode);
  $('buy').onclick = () => confirmBuy('bonus');
  $('buySuper').onclick = () => confirmBuy('super');
  $('ante').onclick = () => setSpinMode('ante');
  $('feature').onclick = () => setSpinMode('feature');
  $('betUp').onclick = () => { betIndex = Math.min(betLevels.length - 1, betIndex + 1); setBet(); };
  $('betDown').onclick = () => { betIndex = Math.max(0, betIndex - 1); setBet(); };
  $('rulesBtn').onclick = () => $('rules').showModal();
  canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') hover = columnAt(e); });
  canvas.addEventListener('pointerleave', () => { hover = null; });
  canvas.addEventListener('click', e => pickTunnel(columnAt(e)));
  window.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]') || !$('loader').hidden) return;
    if (e.code === 'Space' && !busy) { e.preventDefault(); round(spinMode); }
    const n = Number(e.key);
    if (n >= 1 && n <= TUNNELS) pickTunnel(n - 1);
  });

  try {
    try { paytable = await (await fetch('data/paytable.json')).json(); modes = { ...modes, ...paytable.modes }; } catch {}
    const auth = await client.authenticate();
    const cfg = auth.config || {}, jur = cfg.jurisdiction || {};
    const currency = auth.balance?.currency;
    const social = !!jur.socialCasino || currency === 'XGC' || currency === 'XSC';
    setLanguage(launch.lang, social); setCurrency(currency, launch.lang);
    applyText();
    if (jur.disabledTurbo) $('turboWrap').hidden = true;
    for (const [m, v] of Object.entries(cfg.betModes || {})) if (v?.cost) modes[m] = { ...modes[m], cost: v.cost };

    betLevels = (cfg.betLevels?.length ? cfg.betLevels : [cfg.minBet || API_MULT])
      .filter(b => (!cfg.minBet || b >= cfg.minBet) && (!cfg.maxBet || b <= cfg.maxBet) && (!cfg.stepBet || b % cfg.stepBet === 0));
    if (!betLevels.length) betLevels = [cfg.minBet || API_MULT];
    betIndex = Math.max(0, betLevels.indexOf(cfg.defaultBetLevel ?? betLevels[0]));
    setBet(); setBalance(auth.balance); setWin(0); buildRules();
    if (client.local) setStatus(t('demo'));

    $('loader').classList.add('done');
    await new Promise(r => { $('loader').onclick = r; $('loader').querySelector('.tap').hidden = false; });
    $('loader').hidden = true;
    playMusic('music_base');

    // Resume an unfinished round after a disconnect: no tunnel prompts, last tunnel is used.
    if (auth.round?.active) {
      const ev = eventsOf(auth.round);
      const saved = Number(auth.round.event ?? auth.round.lastEvent ?? 0) || 0;
      if (auth.round.amount) bet = auth.round.amount / (modes[(auth.round.mode || 'base').toLowerCase()]?.cost ?? 1) / API_MULT;
      await play(ev, saved, { resume: true });
      setBalance((await client.endRound()).balance);
      setBet();
    }
    lock(false);
  } catch (err) {
    showError(err); lock(true);
    $('loader').hidden = true;
  }
}

function applyText() {
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
}

init();
