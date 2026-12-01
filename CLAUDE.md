# Goblin Tunnels: project guide for Claude

Stake Engine **burst game**: the player taps one of 5 mine tunnels; their goblin drops
there and digs last, helper goblins dig first, goblins that stop at the same depth merge
into bigger goblins with bigger multipliers. Bonus: Mine Maps → Goblin Frenzy (free digs),
Golden Map → Super Frenzy. Five bet modes: base, ante, feature, bonus, super.

## Layout
- `math/`: Python math model. `config.py` = every tunable number (single source of truth).
  `game.py` = rules, one round → one Stake book. `tune.py` = fast raw stats.
  `autotune.py` = searches config knobs toward targets (use `--write`).
  `run.py` = full sims + weight fitting + export. `paytable.py` → `web/data/paytable.json`.
- `web/`: static front end, no build step (ES modules, canvas 2D, relative paths).
  `src/main.js` rendering + event playback + UI, `rgs.js` Stake wallet client + local demo,
  `text.js` all player text (EN + SOCIAL overrides), `assets.js` art/sound slot manifest.
  `books/` demo sample rounds (generated), `data/paytable.json` (generated).
- `tools/`: `mock_rgs.js` (mock Stake wallet + static server), `smoke.js` (Playwright
  end-to-end test of every mode, demo + RGS + social), `coin_tiers.py` (art helper).
- `art/`: full-size art masters (NOT shipped). `web/assets/`: shipped, game-sized art.
- `build.py`: validates math files and writes `dist/math` + `dist/frontend` for upload.

## Commands
```bash
pip install -r requirements.txt
cd math && python3 tune.py 40000          # raw stats per mode in seconds
cd math && python3 autotune.py [--write]  # rebalance after rule changes
cd math && python3 run.py                 # full export (~2 min), regenerates books/paytable
python3 build.py                          # validate + package (must show no ERRORS)
NODE_PATH=$(npm root -g) node tools/smoke.js   # front-end end-to-end test
cd web && python3 -m http.server 8000     # play locally (demo mode)
```

## Invariants: don't break these
- Book contract (`math/game.py` ↔ `web/src/main.js`): events `reveal` (board, surface,
  `mysterySpin`), `digOrder`, `dig`, `mysteryReveal`, `merge`, `mineMultiplier`, `spinWin`,
  `setTotalWin`, `freeSpinTrigger`, `updateFreeSpin`, `freeSpinRetrigger`, `superUpgrade`,
  `freeSpinEnd`, `finalWin`. Amounts are integer hundredths of the bet. Book tunnel 0 is
  always the player's goblin; the front end remaps it to the tapped tunnel (cosmetic only).
- Every mode must land at `TARGET_RTP` (96.5%) after `run.py`. Keep raw RTP within about ±2%
  (check `tune.py`) so the weight tilt stays small. `build.py` enforces the final numbers.
- Max win 10000x (`WIN_CAP`). Lookup weights are uint64.
- Player text: no "spin" wording (burst game); social mode (jurisdiction.socialCasino or
  XGC/XSC) must not show "bet"/"buy". Add strings to `text.js`, never inline.
- After any math change: `run.py` then `build.py`. After any front-end change: `tools/smoke.js`.
- `library/publish_files/` and `dist/` are generated and git-ignored.

## Working fast
Use the project agents in `.claude/agents/` and run independent ones in parallel:
`math-tuner` (math/ only), `frontend-dev` (web/src, web/index.html, tools/),
`art-pipeline` (art/, web/assets/), `qa-tester` (read-only: runs build + smoke, reports).
Give math and front-end work to separate agents. They don't share files; the parent
commits. Branch: `claude/elegant-sagan-vnep0x`.

## Open items
- Stake docs site was unreachable from the cloud env; confirm on the real RGS: mode-name
  case ("base" vs "BASE"), the `round.event` field used for resume, approval checklist.
- `math/config.py` values marked PLACEHOLDER are invented (design doc was only partly shared).
