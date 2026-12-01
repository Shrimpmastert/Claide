#!/usr/bin/env node
// End-to-end smoke test of the web front end in headless Chromium.
//
//   NODE_PATH=$(npm root -g) node tools/smoke.js [--out tools/out] [--books web/books]
//                                                 [--root web] [--port 8790] [--headed 1]
//
// Starts tools/mock_rgs.js itself (ports PORT..PORT+2) and runs:
//   1. demo mode (no launch params, local sample books from <root>/books)
//   2. RGS mode (?sessionID&rgs_url) on --books: tunnel picks, every mode, buys,
//      Goblin Frenzy picks, a cross-tunnel merge, rules, insufficient balance
//   3. social mode (SOCIAL=1 CUR=XSC): no bet/buy/spin wording anywhere visible
//   4. resume of an interrupted round (RESUME=bonus): no tunnel prompt
//   5. no art: every image under assets/ 404s, the drawn fallbacks must carry the game
//   6. desktop 1280x800: layout and Features menu
// UI flows go through the bottom bar: MENU sheet (rules/sound/turbo) and the FEATURES
// menu (Ante / Boosted toggles, Frenzy / Super Frenzy buys -> confirm dialog).
// Layout checks: no horizontal overflow at 390px; 4 feature cards priced bet x cost.
// Fails (exit 1) on any page error, unexpected console error or failed request
// (404s under assets/ and the deliberate 400 for insufficient balance are fine).
// Screenshots (390x844 @2x) go to --out.
'use strict';
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { start } = require('./mock_rgs.js');

const a = {};
process.argv.slice(2).forEach((v, i, l) => { if (v.startsWith('--')) a[v.slice(2)] = l[i + 1]; });
const ROOT = path.resolve(a.root || path.join(__dirname, '..', 'web'));
const BOOKS = path.resolve(a.books || path.join(ROOT, 'books'));
const OUT = path.resolve(a.out || path.join(__dirname, 'out'));
const PORT = Number(a.port || 8790);
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const fails = [];
const check = (ok, what) => { results.push(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

async function openPage(browser, url, label, { noArt = false, viewport = { width: 390, height: 844 }, scale = 2 } = {}) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: scale });
  if (noArt) await p.route(/\/assets\/.*\.(png|jpe?g|webp)$/, r => r.fulfill({ status: 404, body: '' }));
  p.errors = []; p.allow400 = false;
  p.on('pageerror', e => p.errors.push(`[${label}] pageerror: ${e.message}`));
  p.on('console', m => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/.test(m.text())) return;   // judged by the response listener below
    p.errors.push(`[${label}] console: ${m.text()}`);
  });
  p.on('response', r => {
    const s = r.status(), u = r.url();
    if (s === 404 && u.includes('/assets/')) return;          // art/sound not added yet
    if (s === 400 && p.allow400) return;                      // deliberate insufficient balance
    if (s >= 400) p.errors.push(`[${label}] HTTP ${s} ${u}`);
  });
  p.on('requestfailed', r => { if (!r.url().includes('/assets/')) p.errors.push(`[${label}] request failed ${r.url()}`); });
  await p.goto(url);
  await p.waitForSelector('#loader .tap:not([hidden])', { timeout: 30000 });
  return p;
}
async function enter(p, { turbo = true } = {}) {
  await p.click('#loader');
  await p.waitForSelector('#loader', { state: 'hidden' });
  if (turbo) await setTurbo(p, true);
}
// MENU sheet: turbo toggle (skipped when the jurisdiction hides it).
async function setTurbo(p, on) {
  await p.click('#menuBtn'); await p.waitForSelector('#menu[open]');
  if (await p.isVisible('#turboWrap') && (await p.isChecked('#turbo')) !== on) await p.click('#turboWrap');
  await p.click('#menu .close'); await p.waitForSelector('#menu', { state: 'hidden' });
}
// FEATURES menu: toggle Ante Dig / Boosted Digs (the menu closes itself).
async function openFeatures(p) { await p.click('#featuresBtn'); await p.waitForSelector('#features[open]'); }
async function toggleMode(p, mode) {
  await openFeatures(p);
  await p.click(`#${mode}`);
  await p.waitForSelector('#features', { state: 'hidden' });
}
const num = s => Number(String(s).replace(/[^0-9.]/g, ''));
// No horizontal scrolling (390px phones must fit the whole bar).
const noOverflow = p => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
// Features menu: 4 cards, each price = bet x the mode's cost.
async function featureCards(p, label) {
  await openFeatures(p);
  const cards = await p.evaluate(() => [...document.querySelectorAll('#featureCards .card')].map(c => [c.dataset.mode, c.querySelector('.price').textContent]));
  const bet = num(await p.textContent('#bet'));
  const modes = JSON.parse(fs_paytable()).modes;
  const bad = cards.filter(([m, price]) => Math.abs(num(price) - bet * modes[m].cost) > 0.006);
  check(cards.length === 4 && !bad.length, `${label}: Features menu shows ${cards.length} cards priced bet x cost${bad.length ? ` (wrong: ${bad.map(b => b.join(' ')).join(', ')})` : ''}`);
  check(await noOverflow(p), `${label}: no horizontal overflow with the Features menu open`);
  await shot(p, `${label}_features`);
  await p.keyboard.press('Escape');
  await p.waitForSelector('#features', { state: 'hidden' });
}
const shot = (p, name) => p.screenshot({ path: path.join(OUT, `${name}.png`) });
const isIdle = p => p.evaluate(() => !document.getElementById('spin').disabled && !document.getElementById('board').dataset.picking);
async function clickCol(p, col) {
  const b = await p.locator('#board').boundingBox();
  await p.mouse.click(b.x + b.width * (col + 0.5) / 5, b.y + b.height * 0.45);
}
// Wait for the round to finish, answering Goblin Frenzy pick prompts on the way.
async function finish(p, { picks = [], countdownShot = null, timeout = 240000 } = {}) {
  const t0 = Date.now(); let n = 0, shotTaken = false, prompts = 0;
  await p.waitForTimeout(150);
  while (!(await isIdle(p))) {
    if (Date.now() - t0 > timeout) throw new Error('round did not finish');
    if (await p.evaluate(() => !!document.getElementById('board').dataset.picking)) {
      prompts++;
      if (countdownShot && !shotTaken) { await shot(p, countdownShot); shotTaken = true; }
      if (n < picks.length) await clickCol(p, picks[n++]);
      // otherwise leave it: the countdown auto-picks the last tunnel
      await p.waitForFunction(() => !document.getElementById('board').dataset.picking, null, { timeout: 10000 });
    }
    await p.waitForTimeout(100);
  }
  return { prompts };
}
const visibleText = p => p.evaluate(() => [document.querySelector('main').innerText,
  document.getElementById('rulesBody').innerText, document.getElementById('confirmText').innerText,
  document.getElementById('features').textContent, document.getElementById('menu').textContent,
  ...[...document.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label'))].join('\n'));

async function rules(p, label) {
  await p.click('#menuBtn'); await p.waitForSelector('#menu[open]');
  await p.click('#rulesBtn');
  const open = await p.evaluate(() => document.getElementById('rules').open);
  const txt = await p.evaluate(() => document.getElementById('rulesBody').innerText);
  check(open && /tunnel choice doesn.t change the result/i.test(txt), `${label}: rules dialog opens with fairness line`);
  const coins = await p.evaluate(() => [...document.querySelectorAll('#rulesBody figure.coin')].map(f => f.dataset.sym));
  const tiers = await p.evaluate(() => [...document.querySelectorAll('#rulesBody h4.tier')].map(h => h.textContent));
  const treasures = Object.keys(JSON.parse(fs_paytable()).treasures || {});
  check(coins.length === treasures.length && tiers.length > 0,
    `${label}: rules show ${coins.length}/${treasures.length} treasure coins in tiers [${tiers.join(', ')}]`);
  await shot(p, `${label}_rules`);
  await p.click('#rules .close');
}
// Tile art on disk vs. what the page loaded (canvas data-tiles / data-break-frames).
const ZONES = ['topsoil', 'stone', 'deep'];
const onDisk = names => names.filter(n => fs.existsSync(path.join(ROOT, 'assets', 'cells', `${n}.png`))).length;
const tilesOnDisk = () => onDisk(ZONES.flatMap(z => [1, 2, 3, 4, 5, 6].map(i => `${z}_${i}`)));
const breaksOnDisk = () => ZONES.filter(z => onDisk([1, 2, 3, 4, 5].map(i => `break_${z}_${i}`)) === 5).length * 5;
const artCounts = p => p.evaluate(() => { const d = document.getElementById('board').dataset; return [Number(d.tiles), Number(d.breakFrames)]; });
const fs_paytable = () => fs.readFileSync(path.join(ROOT, 'data', 'paytable.json'), 'utf8');
// Sym of every coin collected in a book (any format).
const collectedSyms = b => b.events.flatMap(e => (e.type === 'dig' ? e.collected.map(c => c.symbol) : []));

async function buy(p, which, opts) {
  await openFeatures(p);
  await p.click(which === 'super' ? '#buySuper' : '#buy');
  await p.waitForSelector('#confirm[open]');
  await p.click('#confirm button[value=ok]');
  return finish(p, opts);
}

async function demo(browser, base) {
  const p = await openPage(browser, `${base}/`, 'demo');
  await shot(p, 'demo_loader');
  const logo = await p.evaluate(() => { const i = document.querySelector('#loader img.logo'); return i ? [i.naturalWidth, Math.round(i.getBoundingClientRect().width)] : null; });
  check(true, `demo: loader logo ${logo ? `${logo[0]}px art shown ${logo[1]}px wide` : 'missing, text title shown'}`);
  await enter(p);
  await shot(p, 'demo_idle');
  check(await noOverflow(p), 'demo: no horizontal overflow at 390px');
  await featureCards(p, 'demo');
  await p.click('#menuBtn'); await p.waitForSelector('#menu[open]');
  await shot(p, 'demo_menu');
  await p.click('#sound');
  const muted = await p.getAttribute('#sound', 'aria-pressed');
  await p.click('#sound');
  check(muted === 'false' && await p.getAttribute('#sound', 'aria-pressed') === 'true', 'demo: menu sheet sound toggle');
  await p.keyboard.press('Escape'); await p.waitForSelector('#menu', { state: 'hidden' });
  for (const c of [0, 4, 1]) { await clickCol(p, c); await finish(p); }
  check(true, 'demo: picked tunnels 1, 5, 2 and played');
  await p.click('#spin'); await finish(p);
  await p.keyboard.press('4'); await finish(p);
  check(true, 'demo: DIG button and key 4');
  await toggleMode(p, 'ante');
  const badge = await p.evaluate(() => [!document.getElementById('featBadge').hidden, document.getElementById('digBadge').textContent]);
  check(badge[0] && /ante/i.test(badge[1]), `demo: ante active badge on FEATURES and DIG ("${badge[1]}")`);
  await shot(p, 'demo_ante_active');
  await clickCol(p, 2); await finish(p); await toggleMode(p, 'ante');
  check(await p.isHidden('#featBadge'), 'demo: ante toggles off again');
  await toggleMode(p, 'feature'); await clickCol(p, 3); await finish(p); await clickCol(p, 0); await finish(p); await toggleMode(p, 'feature');
  check(true, 'demo: ante and boosted digs');
  const r = await buy(p, 'bonus', { picks: [1, 3] });
  check(r.prompts > 0, `demo: frenzy buy showed ${r.prompts} tunnel prompts`);
  await buy(p, 'super', {});
  check(true, 'demo: super frenzy buy');
  await rules(p, 'demo');
  const txt = await visibleText(p);
  check(!/spin/i.test(txt), 'demo: no "spin" in visible text');
  await p.close();
  return p.errors;
}

async function rgs(browser, base) {
  const p = await openPage(browser, `${base}/?sessionID=x&rgs_url=${base}`, 'rgs');
  await enter(p);
  await shot(p, 'rgs_idle');
  const [tiles, frames] = await artCounts(p), [tDisk, fDisk] = [tilesOnDisk(), breaksOnDisk()];
  check(tiles === tDisk && frames === fDisk, `rgs: tile variants loaded ${tiles}/${tDisk} on disk, break frames ${frames}/${fDisk}`);
  for (const c of [3, 0, 4, 2]) { await clickCol(p, c); await finish(p); }
  check(true, 'rgs: picked tunnels 4, 1, 5, 3 and played');
  await shot(p, 'rgs_after_round');
  await featureCards(p, 'rgs');
  await toggleMode(p, 'ante'); await clickCol(p, 1); await finish(p); await toggleMode(p, 'ante');
  await toggleMode(p, 'feature'); await clickCol(p, 4); await finish(p); await toggleMode(p, 'feature');
  check(true, 'rgs: ante and boosted digs');

  // Mid-dig shot at normal speed: goblins standing on the tunnel floors, coins being revealed.
  const list0 = JSON.parse(fs.readFileSync(path.join(BOOKS, 'base.json')));
  const coinBook = list0.find(b => collectedSyms(b).length >= 3) || list0[0];
  await setTurbo(p, false);
  await p.evaluate(([u, id]) => fetch(`${u}/mock/queue`, { method: 'POST', body: JSON.stringify({ mode: 'base', id }) }), [base, coinBook.id]);
  await clickCol(p, 2);
  const winShot = p.waitForSelector('#winPill:not(.zero)', { timeout: 60000 }).then(() => shot(p, 'rgs_midround_win'), () => {});
  const brk = await p.waitForSelector('#board[data-breaking]', { timeout: 15000 }).then(() => true, () => false);
  if (brk) { await p.waitForTimeout(90); await shot(p, 'rgs_break'); }
  check(brk, 'rgs: cell break animation seen');
  await p.waitForTimeout(1200); await shot(p, 'rgs_digging');
  await p.waitForTimeout(900); await shot(p, 'rgs_digging2');
  await finish(p); await winShot;
  // Deep-vein break: a book whose goblin digs into layer 5 or 6.
  const deepBook = list0.find(b => b.events.some(e => e.type === 'dig' && e.to >= 5));
  if (deepBook) {
    await p.evaluate(([u, id]) => fetch(`${u}/mock/queue`, { method: 'POST', body: JSON.stringify({ mode: 'base', id }) }), [base, deepBook.id]);
    await clickCol(p, 1);
    const deep = await p.waitForSelector('#board[data-breaking=deep]', { timeout: 60000 }).then(() => true, () => false);
    if (deep) { await p.waitForTimeout(110); await shot(p, 'rgs_break_deep'); }
    check(deep, `rgs: deep-vein break seen (book ${deepBook.id})`);
    await finish(p);
  } else check(true, 'rgs: deep-vein break skipped (no base book digs that deep)');
  await setTurbo(p, true);

  // The 10000x coin celebration, if any sample book collects one.
  let legend = null;
  for (const m of ['base', 'ante', 'feature', 'bonus', 'super']) {
    const f = path.join(BOOKS, `${m}.json`);
    if (!fs.existsSync(f)) continue;
    const b = JSON.parse(fs.readFileSync(f)).find(b => collectedSyms(b).includes('coin_10000x'));
    if (b) { legend = { mode: m, id: b.id }; break; }
  }
  if (legend && ['base', 'ante', 'feature'].includes(legend.mode)) {
    await p.evaluate(([u, q]) => fetch(`${u}/mock/queue`, { method: 'POST', body: JSON.stringify(q) }), [base, legend]);
    if (legend.mode !== 'base') await toggleMode(p, legend.mode);
    await clickCol(p, 0);
    const seen = await p.waitForFunction(() => { const b = document.getElementById('banner'); return !b.hidden && /10,000x COIN/i.test(b.textContent); },
      null, { timeout: 60000, polling: 50 }).then(() => true, () => false);
    if (seen) await shot(p, 'rgs_legend_coin');
    await finish(p);
    if (legend.mode !== 'base') await toggleMode(p, legend.mode);
    check(seen, `rgs: 10000x coin celebration banner (${legend.mode} book ${legend.id})`);
  } else check(true, `rgs: 10000x coin celebration skipped (${legend ? `only in ${legend.mode} books` : 'no sample book collects one'})`);

  // Cross-tunnel merge: queue a base book with a merge until the display mapping
  // puts the two goblins at least two tunnels apart. Normal speed for the shot.
  const list = JSON.parse(fs.readFileSync(path.join(BOOKS, 'base.json')));
  const mergeBooks = list.filter(b => b.events.some(e => e.type === 'merge'));
  let far = false;
  if (mergeBooks.length) {
    await setTurbo(p, false);
    for (let i = 0; i < 8 && !far; i++) {
      const b = mergeBooks[i % mergeBooks.length];
      await p.evaluate(([u, id]) => fetch(`${u}/mock/queue`, { method: 'POST', body: JSON.stringify({ mode: 'base', id }) }), [base, b.id]);
      await clickCol(p, i % 5);
      const got = await p.waitForSelector('#board[data-merge=far]', { timeout: 15000 }).then(() => true, () => false);
      if (got) { await p.waitForTimeout(120); await shot(p, 'rgs_merge_far'); far = true; await p.waitForTimeout(500); await shot(p, 'rgs_merge_after'); }
      await finish(p);
    }
    await setTurbo(p, true);
  }
  // Old-format books (no digOrder) only merge with the left neighbour, so a far merge can't happen there.
  const newFormat = list.some(b => b.events.some(e => e.type === 'digOrder'));
  check(far || !mergeBooks.length || !newFormat,
    `rgs: cross-tunnel merge ${!mergeBooks.length ? 'skipped (no merge books)' : far ? 'captured' : newFormat ? 'NOT seen' : 'not expected (old-format books)'}`);

  const r = await buy(p, 'bonus', { picks: [0, 4, 2], countdownShot: 'rgs_frenzy_pick' });
  check(r.prompts > 0, `rgs: frenzy buy showed ${r.prompts} tunnel prompts`);
  await shot(p, 'rgs_after_frenzy');
  await buy(p, 'super', {});
  check(true, 'rgs: super frenzy buy');
  await rules(p, 'rgs');
  const txt = await visibleText(p);
  check(!/spin/i.test(txt), 'rgs: no "spin" in visible text');

  // Too expensive: max bet + super buy -> ERR_IPB from the RGS, shown in the status line.
  for (let i = 0; i < 8; i++) await p.click('#betUp');
  p.allow400 = true;
  await openFeatures(p); await p.click('#buySuper'); await p.waitForSelector('#confirm[open]'); await p.click('#confirm button[value=ok]');
  await p.waitForTimeout(800);
  const status = await p.textContent('#status');
  check(/not enough/i.test(status), `rgs: insufficient balance message ("${status}")`);
  p.allow400 = false;
  await p.close();
  return p.errors;
}

async function social(browser, base) {
  const p = await openPage(browser, `${base}/?sessionID=x&rgs_url=${base}`, 'social');
  await enter(p);
  await clickCol(p, 1); await finish(p);
  await openFeatures(p); await shot(p, 'social_features');
  await p.click('#buy'); await p.waitForSelector('#confirm[open]');
  const confirmText = await p.textContent('#confirmText');
  await p.click('#confirm button[value=cancel]');
  await rules(p, 'social');
  await shot(p, 'social_main');
  const txt = await visibleText(p) + '\n' + confirmText;
  const bad = txt.match(/\bbets?\b|\bbuy|spin/gi);
  check(!bad, `social: no bet/buy/spin wording${bad ? ` (found: ${[...new Set(bad)].join(', ')})` : ''}`);
  check(/SC /.test(await p.textContent('#balance')), 'social: XSC balance shown as SC');
  await p.close();
  return p.errors;
}

async function noArt(browser, base) {
  const p = await openPage(browser, `${base}/?sessionID=x&rgs_url=${base}`, 'noart', { noArt: true });
  await enter(p, { turbo: false });
  await shot(p, 'noart_idle');
  const [tiles, frames] = await artCounts(p);
  check(tiles === 0 && frames === 0, `noart: drawn tiles used (${tiles} tile / ${frames} break images loaded)`);
  const list = JSON.parse(fs.readFileSync(path.join(BOOKS, 'base.json')));
  const b = list.find(b => b.events.some(e => e.type === 'merge')) || list[0];
  await p.evaluate(([u, id]) => fetch(`${u}/mock/queue`, { method: 'POST', body: JSON.stringify({ mode: 'base', id }) }), [base, b.id]);
  await clickCol(p, 1);
  if (await p.waitForSelector('#board[data-breaking]', { timeout: 15000 }).then(() => true, () => false)) {
    await p.waitForTimeout(120); await shot(p, 'noart_break');
  }
  await p.waitForTimeout(1200); await shot(p, 'noart_digging');
  await finish(p);
  await setTurbo(p, true);
  await clickCol(p, 3); await finish(p);
  await featureCards(p, 'noart');
  await rules(p, 'noart');
  const loaded = await p.evaluate(() => [...document.images].filter(i => i.complete && i.naturalWidth).length);
  check(true, `noart: played with drawn fallbacks (${loaded} <img> loaded)`);
  await p.close();
  return p.errors;
}

async function desktop(browser, base) {
  const p = await openPage(browser, `${base}/?sessionID=x&rgs_url=${base}`, 'desktop', { viewport: { width: 1280, height: 800 }, scale: 1 });
  await enter(p);
  await shot(p, 'desktop_idle');
  const fits = await p.evaluate(() => { const r = document.querySelector('footer.bar').getBoundingClientRect(); return r.bottom <= window.innerHeight; });
  check(fits && await noOverflow(p), 'desktop: bar fits in a 1280x800 window without scrolling');
  await clickCol(p, 2); await finish(p);
  await featureCards(p, 'desktop');
  await p.close();
  return p.errors;
}

async function resume(browser, base) {
  const p = await openPage(browser, `${base}/?sessionID=x&rgs_url=${base}`, 'resume');
  await p.evaluate(() => {
    window.__prompts = 0;
    new MutationObserver(() => { if (document.getElementById('board').dataset.picking) window.__prompts++; })
      .observe(document.getElementById('board'), { attributes: true });
  });
  await enter(p);
  await finish(p);
  const prompts = await p.evaluate(() => window.__prompts);
  check(prompts === 0, `resume: interrupted frenzy replayed with ${prompts} tunnel prompts`);
  await p.close();
  return p.errors;
}

(async () => {
  const servers = [
    await start({ root: ROOT, books: BOOKS, port: PORT, env: {} }),
    await start({ root: ROOT, books: BOOKS, port: PORT + 1, env: { SOCIAL: '1', CUR: 'XSC' } }),
    await start({ root: ROOT, books: BOOKS, port: PORT + 2, env: { RESUME: 'bonus' } }),
  ];
  const browser = await chromium.launch({ headless: !a.headed });
  const errors = [];
  const t0 = Date.now();
  for (const [name, fn, port] of [['demo', demo, PORT], ['rgs', rgs, PORT], ['social', social, PORT + 1], ['resume', resume, PORT + 2], ['noart', noArt, PORT], ['desktop', desktop, PORT]]) {
    try { errors.push(...await fn(browser, `http://localhost:${port}`)); }
    catch (e) { check(false, `${name}: ${e.message.split('\n')[0]}`); }
  }
  await browser.close();
  servers.forEach(s => s.close());
  for (const e of errors) check(false, e);
  console.log(results.join('\n'));
  console.log(`\nbooks: ${BOOKS}\nscreenshots: ${OUT}\n${fails.length ? `FAIL (${fails.length})` : 'PASS'} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  process.exit(fails.length ? 1 : 0);
})();
