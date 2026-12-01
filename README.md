# Goblin Tunnels (Stake Engine burst game)

See `CLAUDE.md` for the project map, commands and agent workflow.

Dig-and-collect slot. Goblins drop into five mine tunnels, dig down and collect the
treasure they pass. Goblins that meet underground merge into bigger goblins with
bigger multipliers.

```
math/   Python math model -> Stake Engine books + lookup tables
web/    Static front end (no build step) that plays back book events
```

## Math

```bash
pip install zstandard
cd math
python tune.py 10000     # quick raw RTP / hit rate / win distribution while tuning
python run.py            # full sims, weight fitting, export
```

`run.py` writes to `library/publish_files/` in the Stake Engine layout:

- `index.json`: the five bet modes and their costs
- `books_<mode>.jsonl.zst`: one book per line, `{id, payoutMultiplier, events, ...}`
- `lookUpTable_<mode>_0.csv`: `id,weight,payoutMultiplier`

Payouts are integer hundredths of the bet (`250` = 2.5x). The simulation's raw RTP is
pulled onto `TARGET_RTP` by an exponential tilt on the lookup-table weights, so keep the
raw RTP within a few percent of target (check with `tune.py`). Run stats go to
`library/stats.json`. It also writes sample books per mode plus `modes.json` to `web/books/` for the demo.

Every number is in `math/config.py`. The values marked PLACEHOLDER were not in the
design doc and were filled in so the model runs end to end.

### Rules as implemented (burst game)

1. **Pick.** The player taps one of 5 tunnels (or presses 1–5). Their goblin drops there.
   The pick is cosmetic: every outcome is fixed when the round starts. Books always put
   the player's goblin in tunnel 0, and the front end maps it onto the tapped tunnel.
   The rules screen says so.
2. **Bury.** 5 tunnels × 6 layers. Each cell gets a multiplier coin, blank (dirt,
   rock, bones), boulder or Mystery Ore, drawn from its zone's weights. Bronze coins
   (1x/5x/10x) are common in the topsoil, silver (20x–100x) sits in the stone, and gold
   (250x–10,000x) is rare and deep.
3. **Drop.** The player's goblin always lands. Each other tunnel gets a helper goblin,
   a Mine Map, or nothing. Every goblin has dig power 1–6.
4. **Dig.** Helpers dig first in random order, and the player's goblin digs last. Each
   point of power digs one layer, and a boulder costs 2.
5. **Merge.** A goblin that stops at the same depth as *any* stopped goblin smashes
   sideways through the walls and merges with it. Hauls pool, the multiplier steps up
   (`MERGE_MULTIPLIER`), and the merged goblin digs 1 more layer. Merges can chain.
6. **Pay.** Each goblin pays its haul × its multiplier.
7. **Mystery Ore / Mystery Rumble.** Every Mystery Ore dug in a round becomes the same
   random coin. A Mystery Rumble puts a goblin in every tunnel without a map.
8. **Goblin Frenzy.** 3 or 4 Mine Maps give 8 or 12 free digs, and the player picks a
   tunnel each dig (3 s auto-pick). The Mine Multiplier grows with every merge. 2+ maps
   during the Frenzy add more digs.
9. **Super Frenzy.** The Mine Multiplier starts much higher and grows faster. A hidden
   Golden Map upgrades any Frenzy to Super, at the trigger or mid-Frenzy.
10. Max win 10000x the bet in every mode.

### Bet modes

| Mode | Player sees | Cost | Bonus chance |
|---|---|---|---|
| `base` | DIG | 1x | 1 in ~590 |
| `ante` | Ante Dig: more Mine Maps | 1.25x | 1 in ~270 |
| `feature` | Boosted Digs: 2 maps every dig | 14x | 1 in ~7 |
| `bonus` | Buy Frenzy | 100x | always |
| `super` | Buy Super Frenzy | 440x | always |

Every mode is fitted to 96.5% RTP. About 6% of Frenzies become Super through the Golden Map.
Rebalance after any rule change with `python3 math/autotune.py --write`. Targets are at
the top of that file.

### Book events

`reveal` (board, surface, `mysterySpin`), `digOrder`, `dig`, `mysteryReveal`, `merge`,
`mineMultiplier`, `spinWin`, `setTotalWin`, `freeSpinTrigger` (`super`),
`updateFreeSpin`, `freeSpinRetrigger` (`added`), `superUpgrade`, `freeSpinEnd`, `finalWin`. All amounts are hundredths of the bet.

## Front end

```bash
cd web && python3 -m http.server 8000   # open http://localhost:8000
```

Static HTML/JS with no build step and only relative paths. Without launch params it
runs in demo mode on the sample rounds in `web/books/`. Launched by Stake Engine
(`?sessionID=…&rgs_url=…&lang=…&device=…`) it uses the RGS wallet API
(`/wallet/authenticate`, `/wallet/play`, `/wallet/end-round`, `/bet/event`) and plays
back `round.state`.

What it handles:
- **Bets:** bet levels from the RGS config, filtered to `minBet`/`maxBet`/`stepBet`.
- **Currency:** formatting for ISO and crypto codes, and the social coins `XGC`/`XSC` (shown as GC/SC).
- **Social casino:** when `jurisdiction.socialCasino` is set, no "bet" or "buy" wording.
- **Jurisdiction:** turbo is hidden when `jurisdiction.disabledTurbo` is set.
- **Errors:** player-facing messages for each RGS error code.
- **Resume:** replays an active round after a reconnect.
- **Buys:** confirmation dialog before buying a bonus.
- **Screens:** rules/paytable built from `web/data/paytable.json`, including RTP per mode and max win; loading screen with progress.
- **Sound:** mute toggle.
- **Text:** all wording lives in `web/src/text.js`, ready for translations.

### Adding art

See **`web/assets/README.md`** for every image and sound slot, with file names and
sizes. Drop files into `web/assets/` and reload. Missing files fall back to the
built-in placeholders, so you can add art one piece at a time.

## Publishing

```bash
python math/run.py     # only if you changed math/config.py (~2 min)
python build.py        # validates everything, writes dist/
```

`build.py` checks every book against its lookup table, the final win against the
payout, the max win cap, uint64 weights and RTP per mode. It lists any art slots still
on placeholders and fails on errors. Then:

1. Stake Engine dashboard → your game → **Files**: upload the contents of
   `dist/math/` (5 books files, 5 lookup tables, `index.json`), then
   **Publish → Math**.
2. Upload the contents of `dist/frontend/` (`index.html` at the root), then
   **Publish → Front End**.
3. Developer page → **Start game session → Launch in New Tab** to test on the real RGS.

### Still to check before submitting

- **Stake's approval checklist:** I couldn't reach Stake's documentation site from the
  build environment. The file formats and RGS calls match the public engineio
  `math-sdk`/`web-sdk` docs, but read Stake's current approval checklist for any
  rules on mode count, ante/feature/bonus buys per jurisdiction, and required rules wording.
- **Resume:** it reads the saved position from `round.event` (sent with
  `/bet/event` each free dig). Confirm that field name on a real disconnect.
- **Mode name case:** mode names are sent lowercase, matching `index.json`. The RGS docs
  example shows `"BASE"`, so check that a play goes through on the real RGS.
- **Placeholder numbers:** the values marked PLACEHOLDER in `math/config.py` are the design numbers I filled in.
