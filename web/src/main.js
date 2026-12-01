// Goblin Tunnels front end: draws the mine and plays back book events.
import { createClient, eventsOf, API_MULT, launch } from './rgs.js';
import { t, setLanguage, setCurrency, formatMoney } from './text.js';
import { loadAll, drawImg, fillImg, img, IMAGES, TILE_VARIANTS, BREAK_FRAMES, play as sfx, playMusic, setMuted, isMuted } from './assets.js';

const TUNNELS = 5, LAYERS = 6;
const W = 600, TOP = 110, ROW = 100, H = TOP + 6 * ROW, COLW = W / TUNNELS;
// Mine zones. gap = dark colour between tiles; fill/light/dark/edge = drawn tile
// fallback; debris = chunk colours when the debris sprite is missing.
const ZONES = [
  { key: 'topsoil', from: 1, to: 2, gap: '#1e1009', fill: '#b5672c', light: '#d98a45', dark: '#7a4019', edge: '#3a1d0b',
    debris: ['#a8622c', '#7a4019', '#d98a45', '#4a2810'] },
  { key: 'stone', from: 3, to: 4, gap: '#121214', fill: '#77736f', light: '#9a958f', dark: '#504c49', edge: '#222022',
    debris: ['#8a857f', '#5d5955', '#b0aaa2', '#3a3836'] },
  { key: 'deep', from: 5, to: 6, gap: '#0d0816', fill: '#4b2f6e', light: '#6c4796', dark: '#2e1a47', edge: '#140a22', crack: '#d58cff',
    debris: ['#4b2f6e', '#2e1a47', '#8a5cc0', '#d58cff'] },
];
const zoneOf = layer => ZONES.find(z => layer >= z.from && layer <= z.to) || ZONES[ZONES.length - 1];
const GAP = 3;                                     // half the dark gap between tiles
const BREAK_MS = 70;                               // per break frame (divided by turbo speed)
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
  flyers: [],             // collected coins popping out {sym, x, y, s, a}
  particles: [],          // {x, y, vx, vy, life, max, color, r}
  streaks: [],            // smashed-wall streaks {x1, g, y, a}
  glows: [],              // deep-vein break streaks {x, y, w, h, rot, a}
  breaks: new Map(),      // `${tunnel}:${layer}` -> {start, ms} cell breaking right now
  tileSeed: (Math.random() * 2 ** 32) >>> 0,   // tile variant shuffle, new every round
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

// ---------- treasure coins ----------
// Symbols coin_<N>x pay N x bet. Tier comes from paytable.coinTiers, or from the value.
const TIER_COLOR = { bronze: '#b8692e', silver: '#b9bcc0', gold: '#f2b632' };
const TIER_TEXT = { bronze: '#ffc08a', silver: '#f4f6f8', gold: '#ffe58a' };
const coinX = sym => { const m = /^coin_(\d+)x$/.exec(sym || ''); return m ? Number(m[1]) : null; };
const tierOf = x => (x >= 250 ? 'gold' : x >= 20 ? 'silver' : 'bronze');
function coinTier(sym, x = coinX(sym) ?? paytable?.treasures?.[sym] ?? 0) { return paytable?.coinTiers?.[sym] || tierOf(x); }
const fmtX = x => Number(x).toLocaleString('en', { maximumFractionDigits: 2 });

function drawCoinFallback(sym) {
  const x = coinX(sym), tier = coinTier(sym, x), c = TIER_COLOR[tier];
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 6; circle(0, 0, 32, c); ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
  circle(-9, -11, 7, 'rgba(255,255,255,.25)');
  const txt = `${x}x`;
  label(txt, 0, 1, '#2a1800', txt.length > 4 ? 13 : 17, 900);
}

function drawSymbol(sym, x, y, s = 1) {
  if (drawImg(ctx, sym, x, y, 76 * s, 76 * s)) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  if (coinX(sym) != null) { drawCoinFallback(sym); ctx.restore(); return; }
  switch (sym) {
    // old-format books (coin/ring/gem/crown/hoard): drawn only, no art slots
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
// Canvas text uses the bundled display font (style.css @font-face); it has one weight,
// so the weight argument is kept for the system fallback only.
const FONT = '"Lilita One", "Arial Rounded MT Bold", system-ui, sans-serif';
let fontReady = false;
const fontOf = (size, weight) => (fontReady ? `${size}px ${FONT}` : `${weight} ${size}px ${FONT}`);
const INK = '#1d1410';
const label = (txt, x, y, c, size = 16, weight = 800, outline = 0) => {
  ctx.font = fontOf(size, weight); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (outline) { ctx.save(); ctx.shadowColor = 'transparent'; ctx.lineJoin = 'round'; ctx.lineWidth = outline; ctx.strokeStyle = INK; ctx.strokeText(txt, x, y); ctx.restore(); }
  ctx.fillStyle = c; ctx.fillText(txt, x, y);
};
function pill(txt, x, y, bg, fg, size = 12) {
  ctx.font = fontOf(size, 900);
  const w = ctx.measureText(txt).width + 12, h = size + 8;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2) : ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill();
  label(txt, x, y + 1, fg, size, 900);
}

// Goblins are full-body side-view miners. g.y is the centre of the cell they are in;
// the feet stand on that cell's floor (FEET below). On the surface they stand on the grass.
// goblin.png is a 480x480 square: boots end 17px above the bottom edge, helmet top at y=96.
const FEET = 40, SURFACE_Y = TOP - 8 - FEET;
const ART_FOOT = 17 / 480, ART_TOP = (463 - 96) / 480;     // as fractions of the sprite size
const gobH = size => 96 * (1 + 0.14 * (size - 1));         // sprite square size per goblin size

// Built-in goblin when goblin.png is missing: facing right, feet at (0,0), h tall.
function drawGoblinFallback(h, player) {
  const k = h * ART_TOP / 70;                                 // match the art's visible height
  ctx.save(); ctx.scale(k, k);
  rect(-10, -16, 7, 16, '#3b2a1c'); rect(3, -16, 7, 16, '#3b2a1c');                 // legs
  rect(-13, -3, 10, 4, '#24180f'); rect(2, -3, 12, 4, '#24180f');                   // boots
  ctx.fillStyle = '#7a4f2a'; roundRect(-14, -42, 28, 28, 8);                         // tunic
  rect(-14, -22, 28, 4, '#4a2f18');                                                  // belt
  ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 4; ctx.lineCap = 'round'; line(6, -30, 26, -62);   // pickaxe handle
  ctx.strokeStyle = '#a7a9ad'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(26, -50, 14, -2.2, -0.6); ctx.stroke(); // pick head
  circle(8, -30, 5, player ? '#6fd457' : '#5fbf4a');                                 // hand
  circle(0, -54, 15, player ? '#6fd457' : '#5fbf4a');                                // head
  poly([[-12, -56], [-26, -64], [-10, -48]], '#4ea33b');                             // ear
  circle(8, -54, 3, '#1b1b1b'); poly([[13, -52], [20, -48], [13, -46]], '#4ea33b');  // eye, nose
  ctx.fillStyle = player ? '#ffb03a' : '#e07a1c'; ctx.beginPath(); ctx.arc(0, -58, 16, Math.PI, 0); ctx.fill();  // helmet
  rect(-17, -59, 34, 4, player ? '#ffb03a' : '#e07a1c');
  circle(13, -64, 5, '#fff7c2');                                                     // lamp
  ctx.restore();
}

function drawGoblin(g) {
  const h = gobH(g.size), now = performance.now(), left = g.face < 0;
  ctx.save(); ctx.globalAlpha = g.alpha ?? 1; ctx.translate(g.x, g.y + FEET);
  if (g.player) {                                           // the player's goblin: golden glow ring on the floor
    const pulse = 0.5 + 0.5 * Math.sin(now / 180);
    ctx.save(); ctx.shadowColor = '#ffd766'; ctx.shadowBlur = 12 + 10 * pulse;
    ctx.strokeStyle = '#ffd766'; ctx.lineWidth = 3 + pulse;
    ctx.beginPath(); ctx.ellipse(0, -2, h * 0.42, h * 0.1, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  // body, swinging around a pivot at the feet
  ctx.save(); ctx.rotate((g.rot || 0) * (left ? -1 : 1));
  let key = g.size > 1 && img[`goblin_${g.size}`] ? `goblin_${g.size}` : 'goblin';
  if (left && key === 'goblin' && img.goblin_left) key = 'goblin_left';
  else if (left) ctx.scale(-1, 1);
  if (!drawImg(ctx, key, 0, -h / 2 + h * ART_FOOT, h, h)) drawGoblinFallback(h, g.player);
  ctx.restore();
  // badges sit on the goblin's back side, away from the pickaxe
  const top = h * ART_TOP, bx = -h * 0.36 * (left ? -1 : 1);
  if (g.power != null) {
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 4; circle(bx, -top * 0.88, 13, '#e6a21c'); ctx.restore();
    ctx.strokeStyle = '#3a2400'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(bx, -top * 0.88, 13, 0, Math.PI * 2); ctx.stroke();
    label(String(g.power), bx, -top * 0.88 + 1, '#3a2400', 15);
  }
  if (g.size > 1) {
    const r = 13 + g.size;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 4; circle(bx, -top * 0.4, r, '#e0334a'); ctx.restore();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(bx, -top * 0.4, r, 0, Math.PI * 2); ctx.stroke();
    label(`x${g.mult}`, bx, -top * 0.4 + 1, '#fff', 12 + g.size);
  }
  if (g.player && g.tag !== false) {                        // "YOU" tag with a little arrow, above the helmet
    const ty = -top - 12 + Math.sin(now / 220) * 2;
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
    drawGoblin({ x: gx, y: SURFACE_Y + Math.sin(now / 200) * 2, size: 1, mult: 1, player: true, tag: false, alpha: 0.55 });
  }
  // hint, plus countdown during Goblin Frenzy
  ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 8;
  if (state.pick) {
    const left = Math.max(0, state.pick.ms - (now - state.pick.start));
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, W, 26);
    label(`${t('pickTunnel').toUpperCase()} · ${Math.ceil(left / 1000)}`, W / 2, 13, '#ffd766', 17, 900, 4);
    rect(0, 23, W * left / state.pick.ms, 3, '#ffd766');
  } else {
    label(t('pickTunnel').toUpperCase(), W / 2, 16, '#ffd766', 19, 900, 4.5);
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
    // without sky art, dress the surface with loose bushes/rocks if they exist
    for (const [k, x, w, h] of SURFACE_PROPS) drawImg(ctx, k, x, TOP - 8 - h / 2, w, h);
  }
  // mine: dark gaps per zone behind the tiles
  for (const z of ZONES) rect(-20, TOP + (z.from - 1) * ROW, W + 40, (z.to - z.from + 1) * ROW + (z.to === LAYERS ? 20 : 0), z.gap);
  const now = performance.now();
  // tunnels & cells
  for (let t = 0; t < TUNNELS; t++) {
    const x = t * COLW;
    for (let l = 1; l <= LAYERS; l++) {
      const [cx, cy] = cellCenter(t, l), key = `${t}:${l}`;
      const raw = state.board?.[t][l - 1];
      if (state.dug[t] >= l) {
        drawOpen(t, l);
        const sym = raw === 'mystery' && state.mystery ? state.mystery : raw;
        if (sym && !state.collected?.has(key)) {
          const gold = coinX(sym) != null && coinTier(sym) === 'gold';
          if (gold) drawGoldGlow(cx, cy, t * 7 + l);
          drawSymbol(sym, cx, cy);
          if (gold) drawSparkles(cx, cy, t * 7 + l);
        }
      } else if (state.breaks.has(key)) {
        drawBreak(t, l, state.breaks.get(key), now);
      } else {
        drawTile(t, l);
        if (raw === 'mystery') drawMysteryHint(cx, cy, t * 7 + l, now);
      }
    }
    if (t) for (let l = 1; l <= LAYERS; l++) {             // walls, with holes where goblins smashed through
      const y = TOP + (l - 1) * ROW;
      if (!state.smashed.has(`${t}:${l}`)) rect(x - 1, y, 2, ROW, 'rgba(0,0,0,.35)');
      else { rect(x - 1, y, 2, ROW * 0.25, 'rgba(0,0,0,.35)'); rect(x - 1, y + ROW * 0.75, 2, ROW * 0.25, 'rgba(0,0,0,.35)'); circle(x - 3, y + ROW * 0.78, 4, '#6d6661'); circle(x + 4, y + ROW * 0.8, 3, '#7d7873'); }
    }
  }
  if (!tileArt()) for (const z of ZONES) { ctx.save(); ctx.globalAlpha = 0.35; label(t(`zone.${z.key}`), W - 44, TOP + (z.from - 1) * ROW + 14, '#fff', 10, 700); ctx.restore(); }
  // grass strip over the seam between the surface and the mine
  if (img.grass) { const gh = W * img.grass.naturalHeight / img.grass.naturalWidth; ctx.drawImage(img.grass, 0, TOP - gh * 0.72, W, gh); }
  for (let t = 0; t < TUNNELS; t++) {
    // surface item
    const s = state.surface[t];
    if (s.kind === 'map' && !state.goblins.some(g => g.tunnel === t && g.y > TOP)) {
      const [mx] = cellCenter(t, 0);
      drawMap(mx, TOP - 46, s.golden && state.goldShown);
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
  // collected coins popping out of the ground
  for (const f of state.flyers) { ctx.save(); ctx.globalAlpha = Math.max(0, f.a); drawSymbol(f.sym, f.x, f.y, f.s); ctx.restore(); }
  // deep-vein break streaks
  for (const gl of state.glows) {
    ctx.save(); ctx.globalAlpha = Math.max(0, gl.a); ctx.globalCompositeOperation = 'lighter';
    ctx.translate(gl.x, gl.y); ctx.rotate(gl.rot);
    if (img.streak) { const sh = gl.w * img.streak.naturalHeight / img.streak.naturalWidth; ctx.drawImage(img.streak, -gl.w / 2, -sh / 2, gl.w, sh); }
    else {
      const grd = ctx.createLinearGradient(-gl.w / 2, 0, gl.w / 2, 0);
      grd.addColorStop(0, 'rgba(160,80,255,0)'); grd.addColorStop(0.5, 'rgba(230,170,255,.9)'); grd.addColorStop(1, 'rgba(160,80,255,0)');
      ctx.fillStyle = grd; ctx.fillRect(-gl.w / 2, -gl.h / 4, gl.w, gl.h / 2);
    }
    ctx.restore();
  }
  // particles
  for (const p of state.particles) {
    p.life -= dt; p.x += p.vx * dt / 1000; p.y += p.vy * dt / 1000; p.vy += (p.grav ?? 900) * dt / 1000;
    if (p.vr) p.rot += p.vr * dt / 1000;
    const k = Math.max(0, p.life / p.max);
    ctx.save(); ctx.globalAlpha = k;
    if (p.puff) {
      const r = p.r * (1 + 0.8 * (1 - k));
      ctx.globalAlpha = k * 0.6;
      if (p.puff === 'dust_fallback') circle(p.x, p.y, r * 0.6, 'rgba(190,170,145,.28)');
      else { ctx.translate(p.x, p.y); ctx.rotate(p.rot); drawImg(ctx, p.puff, 0, 0, r * 2, r * 2); }
    } else if (p.sprite) { ctx.translate(p.x, p.y); ctx.rotate(p.rot); drawImg(ctx, p.sprite, 0, 0, p.r * 2, p.r * 2); }
    else if (p.star) drawStar(p.x, p.y, p.r * 2, p.color, p.tone, p.i);
    else circle(p.x, p.y, p.r, p.color);
    ctx.restore();
  }
  state.particles = state.particles.filter(p => p.life > 0);
  for (const p of state.popups) {
    const sz = (p.size || 18) * (p.s ?? 1);
    ctx.save(); ctx.globalAlpha = p.a; ctx.shadowColor = INK; ctx.shadowOffsetY = Math.max(2, sz * 0.1);
    label(p.text, p.x, p.y, p.color || '#ffd766', sz, 900, Math.max(3, sz * 0.24)); ctx.restore();
  }
  // Goblin Frenzy HUD
  if (state.freeSpins && !state.pick) {
    const hud = t(state.super ? 'hudSuper' : 'hudFree', state.freeSpins);
    ctx.save(); ctx.textAlign = 'left'; ctx.font = fontOf(17, 900); ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.strokeText(hud, 12, 44);
    ctx.fillStyle = state.super ? '#ffd766' : '#e7c9ff'; ctx.fillText(hud, 12, 44); ctx.restore();
    label(t('hudMine', { mult: state.mineMult }), W - 70, 44, '#ffd766', 18, 900, 4);
  }
  ctx.restore();
}
// Mine Map scatter centred at (mx, my): surface/map(_golden).png, else a drawn map.
function drawMap(mx, my, gold = false) {
  if (drawImg(ctx, gold ? 'map_golden' : 'map', mx, my, 64, 52)) return;
  const y = my - 16;
  if (gold) { ctx.save(); ctx.shadowColor = '#ffd766'; ctx.shadowBlur = 24; rect(mx - 26, y, 52, 40, '#ffd766'); ctx.restore(); }
  rect(mx - 26, y, 52, 40, gold ? '#f2c94c' : '#e9d5a1'); ctx.strokeStyle = gold ? '#fff7c2' : '#8a5a2b'; ctx.lineWidth = 2; ctx.strokeRect(mx - 26, y, 52, 40);
  label('✕', mx + 8, y + 18, '#c0392b', 18); ctx.setLineDash([3, 3]); line(mx - 18, y + 32, mx + 4, y + 18); ctx.setLineDash([]);
  label(gold ? 'GOLDEN' : 'MAP', mx, my + 34, gold ? '#ffd766' : '#e9d5a1', 10);
}
// Four-point twinkle star.
function star(x, y, r, c) {
  poly([[x, y - r], [x + r * 0.22, y - r * 0.22], [x + r, y], [x + r * 0.22, y + r * 0.22], [x, y + r], [x - r * 0.22, y + r * 0.22], [x - r, y], [x - r * 0.22, y - r * 0.22]], c);
}
// Twinkle star: the fx sparkle sprite when loaded (tinted gold for gold coins), else drawn.
const tinted = {};
function sparkleSprite(tone = 'gold', i = 0) {
  const key = img[`sparkle_${1 + (i & 1)}`] ? `sparkle_${1 + (i & 1)}` : img.sparkle_1 ? 'sparkle_1' : img.sparkle_2 ? 'sparkle_2' : null;
  if (!key) return null;
  if (tone !== 'gold') return img[key];
  if (!tinted[key]) {
    const im = img[key], c = document.createElement('canvas');
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    x.globalCompositeOperation = 'source-atop'; x.fillStyle = 'rgba(255,214,90,.8)'; x.fillRect(0, 0, c.width, c.height);
    tinted[key] = c;
  }
  return tinted[key];
}
function drawStar(x, y, r, color, tone = 'gold', i = 0) {
  const sp = sparkleSprite(tone, i);
  if (sp) ctx.drawImage(sp, x - r * 1.6, y - r * 1.6, r * 3.2, r * 3.2);
  else star(x, y, r, color);
}

// ---------- mine tiles ----------
// Covered cells show one of the zone's tile variants, picked by a hash of the cell
// and the round's seed (stable within a round, reshuffled every round).
const tileKeys = {}, breakKeys = {};              // zone -> loaded variant / break-frame keys
const tileArt = () => ZONES.some(z => tileKeys[z.key]?.length);
function indexArt() {
  for (const z of ZONES) {
    tileKeys[z.key] = Array.from({ length: TILE_VARIANTS }, (_, i) => `${z.key}_${i + 1}`).filter(k => img[k]);
    const frames = Array.from({ length: BREAK_FRAMES }, (_, i) => `break_${z.key}_${i + 1}`);
    breakKeys[z.key] = frames.every(k => img[k]) ? frames : [];
  }
  canvas.dataset.tiles = ZONES.reduce((n, z) => n + tileKeys[z.key].length, 0);
  canvas.dataset.breakFrames = ZONES.reduce((n, z) => n + breakKeys[z.key].length, 0);
}
function cellHash(t, l) {
  let h = (state.tileSeed ^ Math.imul(t + 1, 0x9e3779b1) ^ Math.imul(l + 7, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d); h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
const tileRect = (t, l) => [t * COLW + GAP, TOP + (l - 1) * ROW + GAP, COLW - 2 * GAP, ROW - 2 * GAP];
function drawTile(t, l) {
  const z = zoneOf(l), h = cellHash(t, l), [x, y, w, ht] = tileRect(t, l), keys = tileKeys[z.key] || [];
  if (keys.length) ctx.drawImage(img[keys[h % keys.length]], x, y, w, ht);
  else drawTileFallback(z, h, x, y, w, ht);
}
function drawTileFallback(z, h, x, y, w, ht) {
  ctx.fillStyle = z.edge; roundRect(x, y, w, ht, 12);
  ctx.fillStyle = z.fill; roundRect(x + 3, y + 3, w - 6, ht - 6, 10);
  ctx.fillStyle = z.light; roundRect(x + 8, y + 6, w - 16 - (h & 15), 7, 4);
  ctx.fillStyle = z.dark; roundRect(x + 8 + ((h >> 4) & 15), y + ht - 13, w - 24, 7, 4);
  for (let i = 0; i < 3; i++) {
    const r = (h >>> (i * 9 + 3)) & 511;
    circle(x + 18 + (r % 9) / 8 * (w - 36), y + 24 + ((r >> 4) % 6) / 5 * (ht - 48), 3 + (r & 3), i % 2 ? z.dark : z.light);
  }
  if (z.crack) {
    const s = h & 1 ? 1 : -1;
    ctx.save(); ctx.strokeStyle = z.crack; ctx.shadowColor = z.crack; ctx.shadowBlur = 8; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(x + w * 0.2, y + ht * (0.5 - 0.2 * s)); ctx.lineTo(x + w * 0.42, y + ht * 0.5);
    ctx.lineTo(x + w * 0.58, y + ht * (0.5 + 0.12 * s)); ctx.lineTo(x + w * 0.8, y + ht * (0.5 + 0.25 * s)); ctx.stroke(); ctx.restore();
  }
}
function drawOpen(t, l) {
  const z = zoneOf(l), [x, y, w, ht] = tileRect(t, l);
  if (fillImg(ctx, 'cell_open', x, y, w, ht)) return;
  const g = ctx.createRadialGradient(x + w / 2, y + ht / 2, 8, x + w / 2, y + ht / 2, w * 0.62);
  g.addColorStop(0, z.dark); g.addColorStop(1, z.edge);
  ctx.fillStyle = g; roundRect(x, y, w, ht, 12);
}
// One break frame over the open hole; drawn cracks/rubble when the frames are missing.
function drawBreak(t, l, b, now) {
  const z = zoneOf(l), [x, y, w, ht] = tileRect(t, l), f = Math.min(BREAK_FRAMES - 1, Math.floor((now - b.start) / b.ms));
  drawOpen(t, l);
  const keys = breakKeys[z.key] || [];
  if (keys.length) { ctx.drawImage(img[keys[f]], x, y, w, ht); return; }
  const h = cellHash(t, l);
  if (f < 2) {
    drawTile(t, l);
    ctx.save(); ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    for (let i = 0; i <= f + 1; i++) {
      const a = (h >>> (i * 5)) % 628 / 100;
      ctx.beginPath(); ctx.moveTo(x + w / 2, y + ht / 2);
      ctx.lineTo(x + w / 2 + Math.cos(a) * w * 0.22, y + ht / 2 + Math.sin(a) * ht * 0.2);
      ctx.lineTo(x + w / 2 + Math.cos(a + 0.4) * w * 0.42, y + ht / 2 + Math.sin(a + 0.4) * ht * 0.42); ctx.stroke();
    }
    ctx.restore();
  } else {                                           // crumbling -> rubble -> scattered rubble
    const k = (f - 2) / (BREAK_FRAMES - 3 || 1), n = 7 - Math.round(k * 3);
    for (let i = 0; i < n; i++) {
      const r = (h >>> (i * 4)) & 255, s = (16 - k * 7) * (0.7 + (r & 7) / 14);
      const px = x + 12 + (r % 11) / 10 * (w - 24), py = y + ht - 14 - k * 4 - ((r >> 4) & 7) / 7 * (ht * 0.5) * (1 - k);
      ctx.save(); ctx.translate(px, py); ctx.rotate(r);
      rect(-s / 2, -s / 2, s, s, z.edge); rect(-s / 2 + 2, -s / 2 + 2, s - 4, s - 4, i % 2 ? z.fill : z.dark); ctx.restore();
    }
  }
}
// Covered Mystery Ore: a faint pulsing purple glow and "?" through the tile.
function drawMysteryHint(x, y, seed, now) {
  const pulse = 0.5 + 0.5 * Math.sin(now / 320 + seed);
  const g = ctx.createRadialGradient(x, y, 6, x, y, 46);
  g.addColorStop(0, `rgba(190,110,255,${0.35 + 0.25 * pulse})`); g.addColorStop(1, 'rgba(190,110,255,0)');
  ctx.fillStyle = g; ctx.fillRect(x - 50, y - 46, 100, 92);
  ctx.save(); ctx.globalAlpha = 0.5 + 0.15 * pulse; drawSymbol('mystery', x, y, 0.8); ctx.restore();
  const ph = (now / 900 + seed * 0.37) % 1;
  ctx.save(); ctx.globalAlpha = Math.sin(ph * Math.PI);
  drawStar(x + 30 * Math.cos(seed), y - 22 + 8 * Math.sin(seed), 5, '#f3dcff', 'purple', seed);
  ctx.restore();
}
const SURFACE_PROPS = [['bush_1', 40, 70, 46], ['surface_rock_1', 150, 44, 28], ['bush_2', 330, 64, 42], ['surface_rock_2', 455, 40, 26], ['bush_3', 560, 66, 44]];

// Gold coins glow and twinkle while they sit revealed in the ground.
function drawGoldGlow(x, y, seed) {
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 260 + seed);
  const g = ctx.createRadialGradient(x, y, 10, x, y, 50);
  g.addColorStop(0, `rgba(255,215,102,${0.55 + 0.3 * pulse})`); g.addColorStop(1, 'rgba(255,215,102,0)');
  ctx.fillStyle = g; ctx.fillRect(x - 52, y - 44, 104, 88);
}
function drawSparkles(x, y, seed) {
  const now = performance.now();
  for (let i = 0; i < 3; i++) {
    const ph = (now / 700 + i / 3 + seed * 0.13) % 1, a = Math.sin(ph * Math.PI);
    const ang = seed * 2.1 + i * 2.1, d = 22 + 10 * ((i * 37 + seed * 11) % 7) / 7;
    ctx.save(); ctx.globalAlpha = a; ctx.shadowColor = '#fff7c2'; ctx.shadowBlur = 8;
    drawStar(x + Math.cos(ang) * d * 1.2, y + Math.sin(ang) * d * 0.9, 4 + 5 * a, '#fffbe0', 'gold', i); ctx.restore();
  }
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
  x = Math.max(90, Math.min(W - 90, x));             // keep wide text on the board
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
function sparkle(x, y, n = 12, tone = 'gold') {
  if (speed > 10) return;
  const colors = tone === 'gold' ? ['#ffd766', '#fffbe0'] : ['#d58cff', '#f3dcff'];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 120, life = 500 + Math.random() * 500;
    state.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 220, life, max: life, r: 2 + Math.random() * 2.5, color: colors[i % 2], star: true, tone, i });
  }
}
// Pickaxe swing: lean back, strike forward, dirt flies from the strike point.
async function swing(g, ms = 210, onStrike = null) {
  g.rot = g.rot || 0;
  await tween(g, { rot: -0.2 }, ms * 0.45);
  await tween(g, { rot: 0.16 }, ms * 0.25);
  const dir = g.face < 0 ? -1 : 1;
  if (onStrike) onStrike();
  else burst(g.x + dir * gobH(g.size) * 0.3, g.y + FEET - 2, 7, ['#7a5234', '#5b3a22', '#a87b4f', '#3f2a1a'], 150);
  await tween(g, { rot: 0 }, ms * 0.3);
}
// A goblin breaks into a cell: the zone's break frames play over the open hole,
// debris chunks fly and dust puffs; deep-vein cells add purple sparkles and a glow
// streak. Resolves when the last frame has shown (the cell is then drawn open).
function breakCell(t, l) {
  if (speed > 10) return Promise.resolve();             // fast-forwarding a resume
  const key = `${t}:${l}`, z = zoneOf(l), [cx, cy] = cellCenter(t, l);
  const b = { start: performance.now(), ms: BREAK_MS / speed };
  state.breaks.set(key, b); canvas.dataset.breaking = z.key;
  debris(cx, cy, z); dust(cx, cy + 28);
  if (z.key === 'deep') {
    sparkle(cx, cy, 10, 'purple');
    const gl = { x: cx, y: cy, w: COLW * 1.5, h: 34, rot: (Math.random() - 0.5) * 0.7, a: 1 }; state.glows.push(gl);
    tween(gl, { a: 0 }, BREAK_MS * BREAK_FRAMES + 250).then(() => state.glows.splice(state.glows.indexOf(gl), 1));
  }
  return new Promise(res => setTimeout(() => {
    state.breaks.delete(key);
    if (!state.breaks.size) delete canvas.dataset.breaking;
    res();
  }, b.ms * BREAK_FRAMES));
}
function debris(x, y, z) {
  const sprite = img[`debris_${z.key}`] ? `debris_${z.key}` : null;
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, v = 180 + Math.random() * 220, life = 450 + Math.random() * 350;
    state.particles.push({ x: x + (Math.random() - 0.5) * 50, y: y + (Math.random() - 0.5) * 30, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life, max: life, r: sprite ? 6 + Math.random() * 6 : 2.5 + Math.random() * 3.5, color: z.debris[i % z.debris.length],
      sprite, rot: Math.random() * 6.3, vr: (Math.random() - 0.5) * 14 });
  }
}
function dust(x, y) {
  for (let i = 0; i < 3; i++) {
    const life = 520 + Math.random() * 260, key = `dust_${1 + i}`;
    state.particles.push({ x: x + (i - 1) * 26, y: y + Math.random() * 10, vx: (i - 1) * 30, vy: -25 - Math.random() * 20, grav: 0,
      life, max: life, r: 14 + Math.random() * 6, puff: img[key] ? key : 'dust_fallback', rot: Math.random() * 6.3 });
  }
}
// Collected coin pops out of its cell, grows and fades.
function flyCoin(sym, x, y) {
  if (speed > 10) return;
  const f = { sym, x, y, s: 1, a: 1 }; state.flyers.push(f);
  tween(f, { y: y - 46, s: 1.35, a: 0 }, 650).then(() => state.flyers.splice(state.flyers.indexOf(f), 1));
}
// The 10000x coin: the whole mine celebrates.
async function legendCoin(x, y, value) {
  sfx('bigwin'); shake(24);
  burst(x, y, 50, ['#ffd766', '#f2b632', '#fff7c2', '#fff'], 420);
  for (let i = 0; i < 6; i++) sparkle(W * (i + 0.5) / 6, TOP + Math.random() * ROW * 3, 14);
  await banner(t('legendCoin', { x: fmtX(value) }), 2000);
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
    state.smashed = new Set(); state.streaks = []; state.glows = []; state.breaks = new Map();
    state.tileSeed = (Math.random() * 2 ** 32) >>> 0;           // new tile look every round
    if (e.mysterySpin) { sfx('mystery'); shake(10); await banner(t('mysterySpin'), 1300); }
    const drops = [];
    let k = 0;
    const order = e.surface.map((s, tn) => tn).sort((a, b) => !!e.surface[b].player - !!e.surface[a].player);
    for (const tn of order) {
      const s = e.surface[tn];
      if (s.kind !== 'goblin') continue;
      const [x] = cellCenter(tn, 0);
      const g = { tunnel: tn, x, y: -140, size: 1, mult: 1, power: s.power, haul: 0, player: !!s.player, rot: 0, face: 1 };
      state.goblins.push(g);
      drops.push(wait(k++ * 90).then(() => { sfx('drop', 0.6); return tween(g, { y: SURFACE_Y }, 380); })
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
      const [, cy] = cellCenter(e.tunnel, l);
      const raw = state.board[e.tunnel][l - 1], sym = raw === 'mystery' && state.mystery ? state.mystery : raw;
      const isBoulder = raw === 'boulder';
      sfx(isBoulder ? 'boulder' : 'dig', 0.5);
      let broken = null;                                   // strike breaks the cell below
      await swing(g, isBoulder ? 300 : 210, () => { broken = breakCell(e.tunnel, l); });
      await broken;
      state.dug[e.tunnel] = l;
      g.power = Math.max(0, (g.power ?? 0) - (isBoulder ? 2 : 1));
      const gold = values.has(l) && coinX(sym) != null && coinTier(sym) === 'gold';
      if (gold) { sparkle(g.x, cy, 14); await wait(160); }  // let a gold coin shine before it is grabbed
      await tween(g, { y: cy }, 200);
      if (isBoulder) { shake(5); burst(g.x, cy, 8, ['#948f89', '#7d7873'], 200); }
      if (values.has(l)) {
        const v = values.get(l), x = v / 100, tier = coinX(sym) != null ? coinTier(sym) : tierOf(x);
        state.collected.add(`${e.tunnel}:${l}`);
        g.haul += v;
        sfx('collect', 0.7);
        flyCoin(sym, g.x, cy);
        const big = x >= 250;
        popup(t('coinCollect', { x: fmtX(x) }), g.x, cy - 34, TIER_TEXT[tier], big ? 28 : 22);
        popup(`+${money(v)}`, g.x, cy - 8, '#fff', 13, 1000);
        burst(g.x, cy, big ? 22 : 8, tier === 'gold' ? ['#ffd766', '#f2b632', '#fff7c2'] : tier === 'silver' ? ['#e6e9ee', '#b9bcc0', '#fff'] : ['#e09a5f', '#b8692e', '#ffd0a0']);
        if (big) shake(8);
        if (x >= 10000) await legendCoin(g.x, cy, x);
        await wait(140);
      }
    }
    if (e.blockedBy) popup(t('boulder'), g.x, cellCenter(e.tunnel, e.blockedBy)[1], '#cfcfcf', 14);
    g.power = null;
    await wait(120);
  },
  async mysteryReveal(e) {
    state.mystery = e.symbol; sfx('mystery');
    for (let tn = 0; tn < TUNNELS; tn++) for (let l = 1; l <= (state.dug[tn] || 0); l++)
      if (state.board?.[tn][l - 1] === 'mystery') sparkle(...cellCenter(tn, l), 10, 'purple');
    const x = coinX(e.symbol);
    await banner(t('mysteryOre', { symbol: x != null ? t('coinName', { x: fmtX(x) }) : e.symbol.toUpperCase() }), 900);
  },
  async merge(e) {
    const a = goblinAt(e.from), b = goblinAt(e.into); if (!a || !b) return;
    sfx('merge');
    // The merging goblin smashes sideways through every wall between the two tunnels.
    const dir = Math.sign(e.into - e.from), y = a.y, layer = e.depth ?? Math.round((y - TOP) / ROW + 0.5);
    const streak = { x1: a.x, g: a, y, a: 1 }; state.streaks.push(streak);
    a.face = dir;                                     // goblin_left.png while travelling left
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
    shake(8 + e.size * 3); burst(b.x, b.y, 18 + e.size * 6, ['#ff7a8a', '#ffd766', '#fff']); sparkle(b.x, b.y, 8 + e.size * 2, 'purple');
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
function setWin(cents) { $('win').textContent = money(cents); $('winPill').classList.toggle('zero', !cents); }
function setStatus(s) { $('status').textContent = s || ''; }
function setBalance(b) { $('balance').textContent = micro(b.amount); }
function setBet() {
  bet = betLevels[betIndex] / API_MULT;
  const c = m => formatMoney(bet * (modes[m]?.cost ?? 1));
  $('bet').textContent = formatMoney(bet);
  $('betLevel').style.width = `${betLevels.length > 1 ? 8 + 92 * betIndex / (betLevels.length - 1) : 100}%`;
  $('spinCost').textContent = c(spinMode);
  for (const m of Object.keys(FEATURES)) { const el = $(`${m}Price`); if (el) el.textContent = c(m); }
  const active = spinMode !== 'base';
  $('featBadge').hidden = !active;
  $('digBadge').hidden = !active;
  if (active) $('digBadge').textContent = t(`modeTag.${spinMode}`, { cost: fmtX(modes[spinMode]?.cost ?? 1) });
  for (const m of ['ante', 'feature']) {
    const b = $(m); if (!b) continue;
    const on = spinMode === m;
    b.setAttribute('aria-pressed', on); b.textContent = t(on ? 'active' : 'activate');
    b.closest('.card').classList.toggle('on', on);
    b.closest('.card').querySelector('.badge').hidden = !on;
  }
}
function setSpinMode(m) {
  spinMode = spinMode === m ? 'base' : m;
  setBet();
}
function lock(on) {
  busy = on; canvas.classList.toggle('pickable', !on);
  for (const id of ['spin', 'featuresBtn', 'buy', 'buySuper', 'ante', 'feature', 'betUp', 'betDown']) if ($(id)) $(id).disabled = on;
  if (on && $('features').open) $('features').close();
}

// ---------- Features menu ----------
// Volatility pips (1-5) shown on each card; one place to change them.
const VOLATILITY = { ante: 2, feature: 3, bonus: 4, super: 5 };
// Card per mode: action button id, illustration, kind (toggle = Ante/Boosted spinMode, buy = bonus buy).
const FEATURES = {
  ante: { id: 'ante', kind: 'toggle', title: () => t('ante'), desc: () => t('anteDesc') },
  feature: { id: 'feature', kind: 'toggle', title: () => t('feature'), desc: () => t('featureDesc', { maps: paytable?.featureMaps ?? 2 }) },
  bonus: { id: 'buy', kind: 'buy', title: () => t('frenzy'),
    desc: () => t('bonusDesc', { n: Math.min(...Object.values(paytable?.freeSpins || { 3: 8 })) }) },
  super: { id: 'buySuper', kind: 'buy', title: () => t('superFrenzy'),
    desc: () => t('superDesc', { start: paytable?.superMult?.start ?? 10, perMerge: paytable?.superMult?.perMerge ?? 4 }) },
};
function buildFeatures() {
  $('featureCards').innerHTML = Object.entries(FEATURES).map(([m, f]) => `
    <section class="card ${m}" data-mode="${m}">
      ${f.kind === 'toggle' ? `<span class="badge" hidden>${t('active')}</span>` : ''}
      <canvas class="art" data-art="${m}" width="168" height="168"></canvas>
      <h3 class="stroke">${f.title()}</h3>
      <div class="vol"><span>${t('volatility')}</span><span class="pips">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= VOLATILITY[m] ? 'f' : ''}"></i>`).join('')}</span></div>
      <p class="desc">${f.desc()}</p>
      <span class="price" id="${m}Price"></span>
      <button id="${f.id}" class="chunky act"${f.kind === 'toggle' ? ' aria-pressed="false"' : ''}>${f.kind === 'toggle' ? t('activate') : t('buy')}</button>
    </section>`).join('');
  for (const c of document.querySelectorAll('#featureCards canvas.art')) ctxSwap(c.getContext('2d'), () => drawFeatureArt(c.dataset.art, c.width, c.height));
  for (const [m, f] of Object.entries(FEATURES)) {
    $(f.id).onclick = () => {
      if (busy) return;
      $('features').close();
      if (f.kind === 'toggle') setSpinMode(m); else confirmBuy(m);
    };
  }
}
// Card illustrations through the art slots (drawn fallbacks when the art is missing).
function drawFeatureArt(m, w, h) {
  ctx.clearRect(0, 0, w, h);
  const k = w / 120;
  ctx.save(); ctx.scale(k, k);
  if (m === 'ante') drawGoblin({ x: 60, y: 112 - FEET, size: 1, mult: 1, tag: false });
  else if (m === 'feature') {
    const n = Math.max(1, Math.min(3, paytable?.featureMaps ?? 2));
    for (let i = 0; i < n; i++) {
      ctx.save(); ctx.translate(60 + (i - (n - 1) / 2) * 34, 50 + (i % 2) * 8); ctx.rotate((i - (n - 1) / 2) * 0.3); ctx.scale(1.25, 1.25);
      drawMap(0, 0); ctx.restore();
    }
  } else drawSymbol(m === 'super' ? 'coin_10000x' : 'coin_100x', 60, 60, 1.45);
  ctx.restore();
}
// Small HUD icons: the Features button gem/coin and the balance coin.
function paintIcons() {
  ctxSwap($('featIcon').getContext('2d'), () => drawSymbol('coin_250x', 48, 48, 1.2));
  ctxSwap($('coinIcon').getContext('2d'), () => drawSymbol('coin_1x', 36, 36, 0.9));
}
function setToggleState() {
  $('sound').setAttribute('aria-pressed', !isMuted());
  $('sound').querySelector('.state').textContent = t(isMuted() ? 'off' : 'on');
  $('turboWrap').querySelector('.state').textContent = t($('turbo').checked ? 'on' : 'off');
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
  $('rulesBody').innerHTML = `${img.logo ? `<img class="rulesLogo" src="assets/${IMAGES.logo}" alt="">` : ''}
    <h3>How it plays</h3>
    <p>Pick one of the ${p.tunnels} tunnels: tap it, or press 1–${p.tunnels}. ${t('dig')} digs your last tunnel again.
    Your goblin (marked ${t('you')}) drops there; helper goblins may drop into the other tunnels.
    Every goblin's helmet shows its dig power. Helpers dig first, your goblin digs last.
    Each power point digs one layer and the goblin collects every treasure it passes. A boulder costs ${p.boulderCost} power;
    a goblin that can't break it stops.</p>
    <p><b>${t('fairness')}</b></p>
    <h3>${t('rulesCoins', { stake: t('stake') })}</h3>
    <p>${t('rulesCoinsText')}</p>
    ${coinTable(p)}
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
    ctxSwap(c.getContext('2d'), () => drawSymbol(c.dataset.sym, c.width / 2, c.height / 2, c.width / 80));
  }
}
// Treasure coins grouped by tier (Bronze / Silver / Gold), lowest value first.
function coinTable(p) {
  const tiers = { bronze: [], silver: [], gold: [] };
  for (const [sym, v] of Object.entries(p.treasures || {}).sort((a, b) => a[1] - b[1])) (tiers[coinTier(sym, v)] ?? tiers.bronze).push([sym, v]);
  return Object.entries(tiers).filter(([, list]) => list.length).map(([tier, list]) => `
    <h4 class="tier ${tier}">${t(`tier.${tier}`)}</h4>
    <div class="coins">${list.map(([sym, v]) => `<figure class="coin" data-sym="${sym}">
      <canvas class="sym" data-sym="${sym}" width="104" height="104"></canvas>
      <figcaption>${t('coinValue', { x: fmtX(v) })}</figcaption></figure>`).join('')}</div>`).join('');
}
// Draw into another canvas using the same drawing helpers.
function ctxSwap(other, fn) { const prev = ctx; ctx = other; try { fn(); } finally { ctx = prev; } }

async function init() {
  resize(); state.dug = Array(TUNNELS).fill(0);
  lock(true);
  const bar = $('loadBar');
  const font = document.fonts?.load(`20px ${FONT}`).then(f => { fontReady = f.length > 0; }, () => {});
  await loadAll(p => { bar.style.width = `${Math.round(p * 100)}%`; });
  await font;
  indexArt(); paintIcons();
  if (img.page_bg) document.body.style.setProperty('--page-bg', `url(assets/${IMAGES.page_bg})`);
  loop();

  $('turbo').onchange = e => { speed = e.target.checked ? 3 : 1; setToggleState(); };
  $('sound').onclick = () => { setMuted(!isMuted()); setToggleState(); };
  $('spin').onclick = () => round(spinMode);
  $('betUp').onclick = () => { betIndex = Math.min(betLevels.length - 1, betIndex + 1); setBet(); };
  $('betDown').onclick = () => { betIndex = Math.max(0, betIndex - 1); setBet(); };
  $('menuBtn').onclick = () => $('menu').showModal();
  $('featuresBtn').onclick = () => { if (!busy) $('features').showModal(); };
  $('rulesBtn').onclick = () => { $('menu').close(); $('rules').showModal(); };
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
    setToggleState();
    for (const [m, v] of Object.entries(cfg.betModes || {})) if (v?.cost) modes[m] = { ...modes[m], cost: v.cost };

    betLevels = (cfg.betLevels?.length ? cfg.betLevels : [cfg.minBet || API_MULT])
      .filter(b => (!cfg.minBet || b >= cfg.minBet) && (!cfg.maxBet || b <= cfg.maxBet) && (!cfg.stepBet || b % cfg.stepBet === 0));
    if (!betLevels.length) betLevels = [cfg.minBet || API_MULT];
    betIndex = Math.max(0, betLevels.indexOf(cfg.defaultBetLevel ?? betLevels[0]));
    buildFeatures(); setBet(); setBalance(auth.balance); setWin(0); buildRules();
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
  for (const el of document.querySelectorAll('[data-aria]')) el.setAttribute('aria-label', t(el.dataset.aria));
}

init();
