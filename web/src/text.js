// All player-facing text in one place, ready for translation.
// Stake passes ?lang=xx; add a block per language (falls back to English).
// SOCIAL overrides apply when the RGS reports jurisdiction.socialCasino
// (stake.us style sweepstakes): no betting/buying/cash language.

const EN = {
  balance: 'Balance', win: 'Win', bet: 'Bet', stake: 'bet', dig: 'DIG',
  ante: 'Ante Dig', anteSub: 'more Mine Maps · {cost}x',
  feature: 'Boosted Digs', featureSub: '{maps} maps every dig · {cost}x',
  buyBonus: 'Buy Frenzy', buySuper: 'Buy Super Frenzy',
  frenzy: 'Goblin Frenzy', superFrenzy: 'Super Frenzy',
  pickTunnel: 'Pick a tunnel', you: 'YOU',
  fairness: "Your tunnel choice doesn't change the result — every round's outcome is decided when it starts.",
  turbo: 'Turbo', sound: 'Sound', rules: 'Rules', close: 'Close',
  // bottom bar, menu sheet and Features menu
  menu: 'Menu', features: 'Features', raise: 'Raise', lower: 'Lower', on: 'On', off: 'Off',
  active: 'Active', activate: 'Activate', buy: 'Buy', volatility: 'Volatility',
  modeTag: { ante: 'Ante {cost}x', feature: 'Boosted {cost}x' },
  anteDesc: 'More Mine Maps land, so Goblin Frenzy triggers more often.',
  featureDesc: 'Every dig starts with {maps} Mine Maps on the surface.',
  bonusDesc: '{n}+ Frenzy digs with a growing Mine Multiplier.',
  superDesc: 'Mine Multiplier starts at x{start} and grows +{perMerge} per merge.',
  loading: 'Loading the mine…', tapToStart: 'Tap to start',
  demo: 'Demo mode: replaying sample rounds. Launch from Stake Engine for real play.',
  confirmBuy: '{name} for {amount}?', confirm: 'Confirm', cancel: 'Cancel',
  mysterySpin: 'MYSTERY RUMBLE! A goblin in every tunnel',
  mysteryOre: 'MYSTERY ORE → {symbol}',
  goldenUpgrade: 'GOLDEN MAP! SUPER FRENZY · MINE x{mult}',
  goldenFound: 'GOLDEN MAP FOUND!',
  freeDigs: 'GOBLIN FRENZY! {n} DIGS', superDigs: 'SUPER FRENZY! {n} DIGS · MINE x{mult}',
  moreDigs: '+{n} FRENZY DIGS', moreDig: '+1 FRENZY DIG',
  freeDigsWon: 'GOBLIN FRENZY WON {amount}', superDigsWon: 'SUPER FRENZY WON {amount}',
  hudFree: 'FRENZY {i}/{n}', hudSuper: 'SUPER FRENZY {i}/{n}', hudMine: 'MINE x{mult}',
  maxWin: 'MAX WIN! {amount}', bigWin: 'BIG WIN {amount}', megaWin: 'MEGA WIN {amount}',
  maps: '{n} Mine Maps', boulder: 'BOULDER!', merge: 'MERGE x{mult}',
  // treasure coins
  coinValue: '{x}x', coinCollect: '+{x}x', coinName: '{x}x COIN',
  legendCoin: 'THE {x}x COIN! LEGENDARY HAUL!',
  rulesCoins: 'Treasure coins (x {stake})',
  rulesCoinsText: 'Every coin a goblin digs up adds its value to that goblin\'s haul. Mystery Ore turns into one of these coins.',
  tier: { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' },
  zone: { topsoil: 'TOPSOIL', stone: 'STONE', deep: 'DEEP VEIN' },
  errors: {
    ERR_IPB: 'Not enough balance for this play.',
    ERR_IS: 'Your session has expired. Please reload the game.',
    ERR_ATE: 'Authentication failed. Please reload the game.',
    ERR_GLE: 'Gambling limit reached.',
    ERR_LOC: 'This game is not available in your location.',
    ERR_VAL: 'Invalid request. Please reload the game.',
    ERR_MAINTENANCE: 'The game is under maintenance. Please try again later.',
    ERR_GEN: 'Something went wrong. Please try again.',
    network: 'Connection problem. Please check your connection and try again.',
  },
};

const SOCIAL = {
  bet: 'Play', stake: 'play amount', buyBonus: 'Get Frenzy', buySuper: 'Get Super Frenzy', buy: 'Get',
  confirmBuy: '{name} for {amount}?',
  demo: 'Demo mode.',
  errors: { ERR_IPB: 'Not enough coins for this play.', ERR_GLE: 'Play limit reached.' },
};

const LANGS = { en: EN };

let dict = EN;
export function setLanguage(lang, social) {
  const base = LANGS[(lang || 'en').slice(0, 2).toLowerCase()] || EN;
  dict = social ? { ...base, ...SOCIAL, errors: { ...base.errors, ...SOCIAL.errors } } : base;
}

export function t(key, vars = {}) {
  const s = key.split('.').reduce((o, k) => o?.[k], dict) ?? key.split('.').reduce((o, k) => o?.[k], EN) ?? key;
  return String(s).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

// ---- money formatting ----
const SOCIAL_CURRENCIES = { XGC: 'GC', XSC: 'SC' };
let currency = 'USD', lang = 'en';
export function setCurrency(c, l) { currency = c || 'USD'; lang = l || 'en'; }

/** Format a value in display units (e.g. 1.5 = 1.50 of the currency). */
export function formatMoney(v) {
  if (SOCIAL_CURRENCIES[currency]) return `${SOCIAL_CURRENCIES[currency]} ${v.toFixed(2)}`;
  try {
    return new Intl.NumberFormat(lang, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  } catch {
    // Crypto / non-ISO codes: plain number plus code.
    return `${v.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 8 })} ${currency}`;
  }
}
