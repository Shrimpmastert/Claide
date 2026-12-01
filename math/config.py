"""Goblin Tunnels: all tunable numbers live here.

Values marked PLACEHOLDER were not in the design doc and were filled in
so the model runs end to end. Tune them, re-run `python run.py`, and
check the printed RTP / hit rate / max win.
"""

GAME_ID = "goblin_tunnels"
TUNNELS = 5
LAYERS = 6                      # layers 1..6 below the surface row (layer 0)
# Burst play: the player taps a tunnel and their goblin drops there. Books use
# tunnel PLAYER for it; the front end maps it onto the tapped tunnel. The tap
# is cosmetic: the outcome is fixed when the round starts.
PLAYER = 0
TARGET_RTP = 0.965              # PLACEHOLDER
WIN_CAP = 10000.0               # PLACEHOLDER: max win in x bet (all modes)

# Zones from the design doc: layer -> zone name
ZONE_OF_LAYER = {1: "topsoil", 2: "topsoil", 3: "stone", 4: "stone", 5: "deep", 6: "deep"}

# Buried multiplier coins: value in x bet, collected exactly like the old
# treasures (haul x merge multiplier, x Mine Multiplier in Frenzy). The front
# end draws web/assets/coins/<symbol>.png. A 10000x coin simply caps the round.
COIN_VALUES = {
    "coin_1x": 1.0, "coin_5x": 5.0, "coin_10x": 10.0,                          # bronze
    "coin_20x": 20.0, "coin_25x": 25.0, "coin_50x": 50.0, "coin_100x": 100.0,  # silver
    "coin_250x": 250.0, "coin_500x": 500.0, "coin_1000x": 1000.0,              # gold
    "coin_10000x": 10000.0,                                                    # gold jackpot
}
COIN_TIER_OF = {s: ("bronze" if v < 20 else "silver" if v < 250 else "gold")
                for s, v in COIN_VALUES.items()}
BLANKS = ("dirt", "rock", "bones")
BOULDER = "boulder"
MYSTERY = "mystery"              # Mystery Ore: turns into the spin's mystery coin when dug
BOULDER_COST = 2                # dig power needed to break a boulder. PLACEHOLDER

# Per-zone symbol weights. "Deeper = better odds of high values". PLACEHOLDER
SYMBOL_WEIGHTS = {
    "basegame": {
        "topsoil": {"dirt": 95, "rock": 26, "bones": 18, "coin_1x": 15, "coin_5x": 0.5, "coin_10x": 0.1},
        "stone":   {"dirt": 30, "rock": 25, "bones": 12, "boulder": 14, "coin_1x": 1.5, "coin_5x": 0.4, "coin_10x": 0.2,
                    "coin_20x": 0.0872, "coin_25x": 0.0581, "coin_50x": 0.0232, "coin_100x": 0.00581, "coin_250x": 0.000872, "mystery": 0.232},
        "deep":    {"dirt": 20, "rock": 25, "bones": 15, "boulder": 12, "coin_5x": 0.3, "coin_10x": 0.2,
                    "coin_20x": 0.146, "coin_25x": 0.116, "coin_50x": 0.0727, "coin_100x": 0.0291, "coin_250x": 0.00581,
                    "coin_500x": 0.00232, "coin_1000x": 0.000872, "coin_10000x": 0.0000581, "mystery": 0.349},
    },
    "freegame": {
        "topsoil": {"dirt": 50, "rock": 15, "bones": 10, "coin_1x": 2.54, "coin_5x": 0.508, "coin_10x": 0.127},
        "stone":   {"dirt": 25, "rock": 20, "bones": 10, "boulder": 12, "coin_1x": 0.952, "coin_5x": 0.634, "coin_10x": 0.381,
                    "coin_20x": 0.19, "coin_25x": 0.127, "coin_50x": 0.0508, "coin_100x": 0.0127, "coin_250x": 0.0019, "mystery": 0.634},
        "deep":    {"dirt": 18, "rock": 22, "bones": 14, "boulder": 10, "coin_5x": 0.508, "coin_10x": 0.508,
                    "coin_20x": 0.317, "coin_25x": 0.254, "coin_50x": 0.159, "coin_100x": 0.0634, "coin_250x": 0.0127,
                    "coin_500x": 0.00508, "coin_1000x": 0.0019, "coin_10000x": 0.000317, "mystery": 0.761},
    },
}

# Surface row: each tunnel independently gets a goblin, a Mine Map, or nothing.
# At most one item per tunnel (doc: "at most one per tunnel"). PLACEHOLDER
# "ante" is the base game under Ante Dig: more maps, about 2x the bonus chance.
SURFACE_WEIGHTS = {
    "basegame": {"goblin": 14, "map": 7.8, "empty": 78.2},
    "ante":     {"goblin": 16.8, "map": 9.9, "empty": 73.3},
    "freegame": {"goblin": 28, "map": 5, "empty": 67},
}

# Helmet dig power 1..6 (doc). PLACEHOLDER weights
DIG_POWER_WEIGHTS = {
    "basegame": {1: 26, 2: 26, 3: 20, 4: 13, 5: 9, 6: 6},
    "freegame": {1: 12, 2: 18, 3: 22, 4: 20, 5: 15, 6: 13},
}

# Merging. PLACEHOLDER rules:
# When a goblin stops at the same depth as the goblin in the tunnel to its
# left, they break through the wall and merge. The merged goblin pools both
# hauls, takes the multiplier for its new size, and gets MERGE_BONUS_POWER
# extra dig power to keep going down.
MERGE_MULTIPLIER = {1: 1, 2: 2, 3: 3, 4: 5, 5: 10}   # size -> multiplier
MERGE_BONUS_POWER = 1

# ---- Mystery Ore -------------------------------------------------------
# Every spin picks ONE mystery coin; every Mystery Ore dug that spin
# becomes it. PLACEHOLDER
MYSTERY_REVEAL = {   # basegame: bronze/silver only; freegame can reveal gold
    "basegame": {"coin_1x": 30, "coin_5x": 30, "coin_10x": 20, "coin_20x": 10, "coin_25x": 6, "coin_50x": 3, "coin_100x": 1},
    "freegame": {"coin_1x": 20, "coin_5x": 30, "coin_10x": 25, "coin_20x": 12, "coin_25x": 7, "coin_50x": 4,
                 "coin_100x": 1.5, "coin_250x": 0.4, "coin_500x": 0.1},
}

# ---- Mystery Spin (base game / Ante Dig / Feature Spins only) ------------
# Randomly, the mine rumbles before the drop: every tunnel without a map
# gets a goblin. PLACEHOLDER
MYSTERY_SPIN_CHANCE = 0.02

# ---- Mine Maps -> Free Digs ----------------------------------------------
FREE_SPINS_FOR_MAPS = {3: 8, 4: 12}   # maps only land in the 4 helper tunnels
# Spins in spins: maps landing during free digs add more digs. PLACEHOLDER
RETRIGGER_SPINS = {2: 1, 3: 3, 4: 4}

# Regular free digs: persistent Mine Multiplier starts at x1 and grows per merge.
FREE_SPIN_START_MULT = 1
FREE_SPIN_MULT_PER_MERGE = 1

# ---- Super Free Digs -----------------------------------------------------
# Bigger start and faster-growing Mine Multiplier. PLACEHOLDER
SUPER_START_MULT = 10
SUPER_MULT_PER_MERGE = 4

# ---- Hidden bonus: Golden Map ---------------------------------------------
# Each Mine Map has this chance to be golden. Not shown in the paytable.
# A trigger that includes a golden map starts Super Free Digs instead.
# 3+ maps with a golden one during regular free digs upgrades to Super mid-bonus.
GOLDEN_MAP_CHANCE = 0.02

# ---- Bet modes for Stake Engine -------------------------------------------
# kind: "spin" = normal paid spin, "buy" = straight into the bonus.
# forced_maps: maps placed on every spin before the rest of the surface lands.
BET_MODES = {
    "base":    {"cost": 1.0,   "sims": 500_000, "kind": "spin", "surface": "basegame"},
    "ante":    {"cost": 1.25,  "sims": 500_000, "kind": "spin", "surface": "ante"},
    "feature": {"cost": 14.0,  "sims": 200_000, "kind": "spin", "surface": "basegame", "forced_maps": 2},
    "bonus":   {"cost": 100.0, "sims": 50_000,  "kind": "buy",  "super": False},
    "super":   {"cost": 440.0, "sims": 50_000,  "kind": "buy",  "super": True},
}
