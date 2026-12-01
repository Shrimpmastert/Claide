// Asset slots. Drop files into web/assets/ with these exact names and the
// game uses them; any missing file falls back to the built-in placeholder
// drawing, so the game always runs. Sizes are recommended, not required:
// images are scaled to fit their slot, keeping their aspect ratio.
// See web/assets/README.md for the full list with sizes.

// Mine zones, top to bottom. Each has covered-tile variants and break frames.
export const ZONE_KEYS = ['topsoil', 'stone', 'deep'];
export const TILE_VARIANTS = 6, BREAK_FRAMES = 5;
function tileSlots() {
  const out = {};
  for (const z of ZONE_KEYS) {
    for (let i = 1; i <= TILE_VARIANTS; i++) out[`${z}_${i}`] = `cells/${z}_${i}.png`;
    for (let i = 1; i <= BREAK_FRAMES; i++) out[`break_${z}_${i}`] = `cells/break_${z}_${i}.png`;
  }
  return out;
}

export const IMAGES = {
  // Treasure coins (transparent PNG, square, 256x256). The key is the book
  // symbol; the value (x bet) is in the name. Tiers: bronze 1-10, silver
  // 20-100, gold 250+. Missing coins are drawn as a tier-coloured disc.
  coin_1x: 'coins/coin_1x.png',
  coin_5x: 'coins/coin_5x.png',
  coin_10x: 'coins/coin_10x.png',
  coin_20x: 'coins/coin_20x.png',
  coin_25x: 'coins/coin_25x.png',
  coin_50x: 'coins/coin_50x.png',
  coin_100x: 'coins/coin_100x.png',
  coin_250x: 'coins/coin_250x.png',
  coin_500x: 'coins/coin_500x.png',
  coin_1000x: 'coins/coin_1000x.png',
  coin_10000x: 'coins/coin_10000x.png',
  // Specials and buried blanks (transparent PNG/WebP, square, ~200x200)
  mystery: 'symbols/mystery.png',
  boulder: 'symbols/boulder.png',
  rock: 'symbols/rock.png',
  bones: 'symbols/bones.png',
  dirt: 'symbols/dirt.png',

  // Goblins (transparent, square, 480x480): full-body side view, feet at the
  // bottom edge, swinging the pickaxe to the right. goblin_left is the mirror
  // image (used while travelling left); without it `goblin` is flipped.
  // goblin_2..5 are optional bigger merged goblins; without them `goblin` is scaled up.
  goblin: 'goblins/goblin.png',
  goblin_left: 'goblins/goblin_left.png',
  goblin_2: 'goblins/goblin_2.png',
  goblin_3: 'goblins/goblin_3.png',
  goblin_4: 'goblins/goblin_4.png',
  goblin_5: 'goblins/goblin_5.png',

  // Surface scatters (transparent, ~200x160)
  map: 'surface/map.png',
  map_golden: 'surface/map_golden.png',

  // Backgrounds: the sky/surface strip above the mine (1200x220, opaque; the
  // bottom ~24px is the grass edge meeting the mine)
  sky_base: 'backgrounds/sky_base.png',
  sky_free: 'backgrounds/sky_free.png',
  sky_super: 'backgrounds/sky_super.png',
  // Surface dressing: tileable grass strip drawn along the mine's top edge
  // (~1200x60), plus bushes/rocks used only when the sky art is missing.
  grass: 'surface/grass.png',
  bush_1: 'surface/bush_1.png',
  bush_2: 'surface/bush_2.png',
  bush_3: 'surface/bush_3.png',
  surface_rock_1: 'surface/rock_1.png',
  surface_rock_2: 'surface/rock_2.png',

  // Cells (square, 200x200). Covered tiles: <zone>_1..6 (variants picked per
  // cell, reshuffled per round); break frames: break_<zone>_1..5 (cracks ->
  // scattered rubble). Open = dug-out cell behind a revealed symbol.
  ...tileSlots(),
  cell_open: 'cells/cell_open.png',

  // Dig effects: dust puffs, per-zone debris chunks, purple sparkles and a
  // purple glow streak (deep-vein breaks).
  dust_1: 'fx/dust_1.png',
  dust_2: 'fx/dust_2.png',
  dust_3: 'fx/dust_3.png',
  debris_topsoil: 'fx/debris_topsoil.png',
  debris_stone: 'fx/debris_stone.png',
  debris_deep: 'fx/debris_deep.png',
  sparkle_1: 'fx/sparkle_1.png',
  sparkle_2: 'fx/sparkle_2.png',
  streak: 'fx/streak.png',

  // Branding
  logo: 'ui/logo.png',            // <=960 wide, transparent; loading screen and top of the rules
  page_bg: 'ui/page_bg.jpg',      // optional full-page background behind everything (1920x1080)
};

// Sounds (MP3 or OGG). Optional; silent if missing.
export const SOUNDS = {
  drop: 'sounds/drop.mp3',
  dig: 'sounds/dig.mp3',
  collect: 'sounds/collect.mp3',
  boulder: 'sounds/boulder.mp3',
  merge: 'sounds/merge.mp3',
  mystery: 'sounds/mystery.mp3',
  map: 'sounds/map.mp3',
  trigger: 'sounds/trigger.mp3',
  super: 'sounds/super.mp3',
  win: 'sounds/win.mp3',
  bigwin: 'sounds/bigwin.mp3',
  music_base: 'sounds/music_base.mp3',
  music_free: 'sounds/music_free.mp3',
};

const BASE = 'assets/';
export const img = {};      // key -> HTMLImageElement (only the ones that loaded)
const snd = {};             // key -> HTMLAudioElement
let muted = false, music = null;

function loadImage(key, path) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => { img[key] = im; resolve(); };
    im.onerror = () => resolve();          // missing -> placeholder drawing
    im.src = BASE + path;
  });
}

function loadSound(key, path) {
  return new Promise(resolve => {
    const a = new Audio();
    const done = () => resolve();
    a.addEventListener('canplaythrough', () => { snd[key] = a; done(); }, { once: true });
    a.addEventListener('error', done, { once: true });
    setTimeout(done, 4000);                // never block loading on audio
    a.preload = 'auto'; a.src = BASE + path;
  });
}

export async function loadAll(onProgress) {
  const jobs = [
    ...Object.entries(IMAGES).map(([k, p]) => () => loadImage(k, p)),
    ...Object.entries(SOUNDS).map(([k, p]) => () => loadSound(k, p)),
  ];
  let n = 0;
  await Promise.all(jobs.map(j => j().then(() => onProgress?.(++n / jobs.length))));
}

/** Draw image `key` centred at (x, y) fitting inside w x h. Returns false if not loaded. */
export function drawImg(ctx, key, x, y, w, h) {
  const im = img[key];
  if (!im) return false;
  const k = Math.min(w / im.naturalWidth, h / im.naturalHeight);
  const dw = im.naturalWidth * k, dh = im.naturalHeight * k;
  ctx.drawImage(im, x - dw / 2, y - dh / 2, dw, dh);
  return true;
}

/** Fill a rectangle with image `key` stretched to cover it. */
export function fillImg(ctx, key, x, y, w, h) {
  const im = img[key];
  if (!im) return false;
  ctx.drawImage(im, x, y, w, h);
  return true;
}

export function play(key, volume = 1) {
  const a = snd[key];
  if (!a || muted) return;
  const c = a.cloneNode();
  c.volume = volume;
  c.play().catch(() => {});
}

export function playMusic(key) {
  if (music?.key === key) return;
  music?.el.pause();
  const a = snd[key];
  music = a ? { key, el: a } : null;
  if (a) { a.loop = true; a.volume = 0.35; if (!muted) a.play().catch(() => {}); }
}

export function setMuted(m) {
  muted = m;
  if (music) m ? music.el.pause() : music.el.play().catch(() => {});
}
export const isMuted = () => muted;
