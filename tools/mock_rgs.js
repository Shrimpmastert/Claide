#!/usr/bin/env node
// Mock Stake RGS + static file server, for testing the front end locally.
//
//   node tools/mock_rgs.js --root web --books web/books --port 8790
//   open http://localhost:8790/?sessionID=x&rgs_url=http://localhost:8790
//
// Serves --root as static files and mocks the wallet API from --books/<mode>.json
// (a JSON list of books, as written to web/books by math/run.py).
//   POST /wallet/authenticate, /wallet/play, /wallet/end-round, /bet/event
// Test helpers (not part of the RGS):
//   POST /mock/queue {mode, id}   force the next play of `mode` to use book `id`
//
// Env: SOCIAL=1 (jurisdiction.socialCasino), CUR=XSC (currency, default USD),
//      NOTURBO=1 (jurisdiction.disabledTurbo),
//      RESUME=<mode> (authenticate returns an active round of that mode, saved mid-way),
//      BALANCE=<display units> (default 1000).
// Mode costs come from <root>/data/paytable.json.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1];
  return out;
}

function start({ root, books, port = 8790, env = process.env } = {}) {
  root = path.resolve(root || path.join(__dirname, '..', 'web'));
  books = path.resolve(books || path.join(root, 'books'));
  const currency = env.CUR || 'USD';
  const costs = Object.fromEntries(Object.entries(
    JSON.parse(fs.readFileSync(path.join(root, 'data', 'paytable.json'))).modes).map(([m, v]) => [m, v.cost]));
  const cache = {}, queue = {};
  const booksOf = m => (cache[m] ??= JSON.parse(fs.readFileSync(path.join(books, `${m}.json`))));
  const pickBook = m => {
    const list = booksOf(m);
    if (queue[m] != null) { const id = queue[m]; delete queue[m]; const b = list.find(x => x.id === id); if (b) return b; }
    return list[Math.floor(Math.random() * list.length)];
  };
  let balance = Math.round(Number(env.BALANCE || 1000) * 1e6), pending = 0, active = null;
  const bal = () => ({ amount: balance, currency });

  if (env.RESUME) {   // pretend the player disconnected half-way through a round
    const list = booksOf(env.RESUME);
    const b = list.find(x => x.events.some(e => e.type === 'updateFreeSpin')) || list[0];
    const upd = b.events.filter(e => e.type === 'updateFreeSpin');
    const saved = upd.length ? upd[Math.floor(upd.length / 2)].index : 0;
    const amount = 1e6 * (costs[env.RESUME] ?? 1);
    pending = Math.round(1e6 * b.payoutMultiplier / 100);
    active = { mode: env.RESUME, amount, payoutMultiplier: b.payoutMultiplier / 100, active: true, state: b.events, event: String(saved) };
  }

  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
                  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };
  const server = http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    const send = (code, obj) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
        let q = {}; try { q = JSON.parse(body || '{}'); } catch {}
        switch (req.url) {
          case '/wallet/authenticate':
            return send(200, { balance: bal(), round: active, config: {
              minBet: 100000, maxBet: 100000000, stepBet: 100000, defaultBetLevel: 1000000,
              betLevels: [100000, 200000, 1000000, 5000000, 10000000, 100000000, 333333],
              betModes: Object.fromEntries(Object.entries(costs).map(([m, c]) => [m, { cost: c }])),
              jurisdiction: { socialCasino: env.SOCIAL === '1', disabledTurbo: env.NOTURBO === '1' } } });
          case '/wallet/play': {
            const cost = costs[q.mode];
            if (cost == null) return send(400, { code: 'ERR_VAL', message: `unknown mode ${q.mode}` });
            if (q.amount * cost > balance) return send(400, { code: 'ERR_IPB', message: 'insufficient balance' });
            balance -= q.amount * cost;
            const b = pickBook(q.mode);
            pending = Math.round(q.amount * b.payoutMultiplier / 100);
            active = { mode: q.mode, amount: q.amount * cost, payoutMultiplier: b.payoutMultiplier / 100, active: pending > 0, state: b.events };
            return send(200, { balance: bal(), round: active });
          }
          case '/wallet/end-round':
            balance += pending; pending = 0; active = null;
            return send(200, { balance: bal() });
          case '/bet/event':
            if (active) active.event = q.event;
            return send(200, { event: q.event });
          case '/mock/queue':
            queue[q.mode] = q.id;
            return send(200, { ok: true });
          default: return send(404, { code: 'ERR_VAL', message: 'not found' });
        }
      });
      return;
    }
    let rel = decodeURIComponent(req.url.split('?')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const f = path.join(root, path.normalize(rel));
    if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, d) => {
      if (e) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d);
    });
  });
  return new Promise(resolve => server.listen(Number(port), () => resolve(server)));
}

module.exports = { start };

if (require.main === module) {
  const a = args(process.argv.slice(2));
  start(a).then(() => console.log(`mock RGS listening on http://localhost:${a.port || 8790} (root ${a.root || 'web'}, books ${a.books || '<root>/books'})`));
}
