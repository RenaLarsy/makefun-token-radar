// Token Radar model, version radar-4: an evidence-first implied-value model.
//
// What changed from radar-2, and why: radar-2 asserted implied = 0.22 x TVL x multipliers.
// Radar-3 instead FITS the relationship on the snapshot's own token-record protocols and
// publishes how well that fit does on data it never saw:
//
//   adj(p)  = bounded multiplier in [0.50, 1.60] from capped 7d growth (falls weigh double),
//             square-root maturity, capped chain count and generic category words
//   log10(mcap / adj) = a + b x log10(TVL)      Huber-robust linear fit (IRLS), fitted live
//   implied(p) = adj(p) x 10^(a + b x log10(tvl_usd))
//
// Validation is a time split, never a shuffle: token-record protocols with a recorded market
// cap and a listing date are split at their median listed_at; the model is fitted on the
// earlier half and scored on the later half (median |log10 error|, share within 2x / 5x),
// beside the same scores for the retired radar-2 formula. The published a and b are then
// refitted on every such protocol.
//
// Radar-4 adds a cross-validated token-odds model (see tokenOddsCheck): a regularised
// logistic regression for "records a token" on generic snapshot features only (log TVL and
// its square, age, chain count, capped 7d growth, missing-field flags, category-word and
// chain indicators; never a protocol name). It is scored out of fold three ways: 5-fold CV
// over all 758 protocols (deterministic slug-hash folds), an expanding walk-forward over
// listing dates as a harder stress test, and label-shuffled placebos that must score at
// chance. Ablations drop the category words and the age terms. The odds never move the
// ranking (implied value stays conditional on a token existing, as the bounty asks); each
// row carries its odds and an odds-weighted sensitivity value beside the conditional one.
//
// The board is accounting, not cherry-picking: every watchlist slug (the floor) plus EVERY
// rankable pre-token protocol below the floor. Rankable excludes, in waterfall order, CEX,
// versioned pools, exchange-named products and wrapped/staked/bridge categories. Above-floor
// pre-token protocols the house watchlist leaves out (its parent-protocol record is not a
// snapshot field) are counted and set aside rather than silently ranked or silently dropped.
// Protocols whose token already trades are never ranked; they sit in the Live view as facts.
//
// Every farm plan is costed: capital tier + gas + your time at a stated $/hour + a T-bill
// hurdle on the capital for the hold. Break-even airdrop = that total; verdict farm/watch/skip
// follows stated thresholds on implied value, break-even share and 7d change. Rank uncertainty
// comes from a deterministic 27-point perturbation grid over slope, growth weight and maturity.

import { createHash } from 'node:crypto';

export interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: SnapshotProtocol[]; watchlist: string[];
}
export interface ModelConstants {
  intercept_a: number; slope_b: number;
  growth_cap: number; growth_weight_up: number; growth_weight_down: number;
  maturity_floor: number; maturity_range: number; maturity_days: number;
  unknown_age_days: number; chain_step: number; chain_max_extra: number;
  category_core: number; category_wrapper: number;
  tbill_rate: number; time_value_per_hour: number;
}
/** Constants before the live fit fills intercept_a / slope_b. */
export const MODEL_BASE: ModelConstants = {
  intercept_a: 0, slope_b: 0,
  growth_cap: 30, growth_weight_up: 0.25, growth_weight_down: 0.5,
  maturity_floor: 0.7, maturity_range: 0.3, maturity_days: 1460,
  unknown_age_days: 270, chain_step: 0.02, chain_max_extra: 5,
  category_core: 1.05, category_wrapper: 0.92,
  tbill_rate: 0.045, time_value_per_hour: 15,
};
export const MODEL_VERSION = 'radar-4';
export const LIVE_ROWS = 30;

export interface FarmStep { text: string; cost: string; time: string }
export type Verdict = 'farm' | 'watch' | 'skip';
export interface FarmEconomics {
  capital_usd: number; gas_usd: number; hold_days: number; hours: number;
  hurdle_usd: number; time_cost_usd: number; break_even_usd: number;
  break_even_pct_of_implied: number; verdict: Verdict; verdict_reason: string;
}
export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
  token_status: 'pre-token'; age_days: number | null; implied_value_usd: number;
  token_odds: number; odds_band: string; odds_weighted_value_usd: number;
  rank_range: [number, number]; farm: FarmEconomics;
  model: { intercept_a: number; slope_b: number; adj: number; growth_multiplier: number;
    maturity_multiplier: number; chain_multiplier: number; category_multiplier: number };
  farm_steps: string[];
}
export interface RadarRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; listed_at: string | null;
  age_days: number | null; implied_value_usd: number; adj: number;
  token_odds: number; odds_band: string; odds_weighted_value_usd: number;
  growth_multiplier: number; maturity_multiplier: number;
  chain_multiplier: number; category_multiplier: number;
  rank_lo: number; rank_hi: number; verdict: Verdict; verdict_reason: string;
  capital_usd: number; gas_usd: number; hold_days: number; hours: number;
  break_even_usd: number; break_even_pct: number;
}
export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null;
}
export interface FitMetrics { n: number; median_abs_log10: number; within_2x_pct: number; within_5x_pct: number }
export interface Evidence {
  accounting: Record<string, number>;
  fit: { train_n: number; test_n: number; cut_date: string; final_n: number;
    intercept_a: number; slope_b: number; radar3_test: FitMetrics; radar2_test: FitMetrics };
  odds: { n: number; base_rate: number; cv_auc: number; fold_aucs: number[];
    cv_brier: number; base_brier: number; cv_logloss: number;
    walk_n: number; walk_auc: number; walk_brier: number; walk_base_brier: number;
    ablation_no_category_auc: number; ablation_no_age_auc: number;
    placebo_auc_mean: number; placebo_brier_mean: number;
    quintiles: { n: number; predicted: number; observed: number }[] };
}
export interface RadarData {
  as_of: string; source: string; floor_usd: number; model: ModelConstants;
  model_version: string; watchlist: string[]; watchlist_size: number;
  board_size: number; early_size: number; live_size: number;
  evidence: Evidence; rows: RadarRow[]; live: LiveRow[];
}
export class SnapshotError extends Error {
  constructor(message: string) { super(message); this.name = 'SnapshotError'; }
}

const DAY_MS = 86_400_000;
const round = (n: number, d: number): number => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** Category durability from generic category words only; no name is ever special-cased. */
export function categoryFactor(category: string | null, model: ModelConstants): number {
  const c = (category ?? '').toLowerCase();
  if (/lend|dex|cdp|derivative|perpetual|options|prediction|yield/.test(c)) return model.category_core;
  if (/bridge|staking|restak|wrapper|anchor/.test(c)) return model.category_wrapper;
  return 1;
}

/** The bounded adjustment adj(p) and its parts. growthScale/maturityFloor serve the rank grid. */
export function adjustment(p: SnapshotProtocol, asOf: string, model: ModelConstants,
  growthScale = 1, maturityFloor = model.maturity_floor):
  { adj: number; growth: number; maturity: number; chains: number; category: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const pct = clamp(p.change_7d ?? 0, -model.growth_cap, model.growth_cap);
  const growth = 1 + (pct / 100) * (pct >= 0 ? model.growth_weight_up : model.growth_weight_down) * growthScale;
  const days = age ?? model.unknown_age_days;
  const maturity = maturityFloor + (1 - maturityFloor) *
    Math.sqrt(clamp(days, 0, model.maturity_days) / model.maturity_days);
  const chains = 1 + model.chain_step * clamp(p.chains.length - 1, 0, model.chain_max_extra);
  const category = categoryFactor(p.category, model);
  return { adj: clamp(growth * maturity * chains * category, 0.5, 1.6), growth, maturity, chains, category, age };
}

export function impliedWith(p: SnapshotProtocol, asOf: string, model: ModelConstants,
  a = model.intercept_a, b = model.slope_b, growthScale = 1, maturityFloor = model.maturity_floor): number {
  const { adj } = adjustment(p, asOf, model, growthScale, maturityFloor);
  return Math.max(1, Math.round(adj * 10 ** (a + b * Math.log10(Math.max(p.tvl_usd, 1)))));
}

/** Huber-robust straight line y = a + b*x by iteratively reweighted least squares. */
export function huberFit(points: { x: number; y: number }[]): { a: number; b: number } {
  let a = 0; let b = 1;
  for (let iter = 0; iter < 60; iter++) {
    const res = points.map((pt) => pt.y - (a + b * pt.x));
    const abs = res.map(Math.abs).sort((u, v) => u - v);
    const mad = abs[Math.floor(abs.length / 2)] ?? 0.1;
    const k = 1.345 * Math.max(mad * 1.4826, 0.05);
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    points.forEach((pt, i) => {
      const w = Math.min(1, k / Math.max(Math.abs(res[i]!), 1e-9));
      sw += w; sx += w * pt.x; sy += w * pt.y; sxx += w * pt.x * pt.x; sxy += w * pt.x * pt.y;
    });
    const den = sw * sxx - sx * sx;
    if (den === 0) break;
    const nb = (sw * sxy - sx * sy) / den;
    const na = (sy - nb * sx) / sw;
    if (Math.abs(na - a) + Math.abs(nb - b) < 1e-12) { a = na; b = nb; break; }
    a = na; b = nb;
  }
  return { a, b };
}

function fitPoints(list: SnapshotProtocol[], snapshot: Snapshot, model: ModelConstants) {
  return list.map((p) => ({
    x: Math.log10(p.tvl_usd),
    y: Math.log10((p.mcap_usd ?? 1) / adjustment(p, snapshot.as_of, model).adj),
  }));
}
function metrics(list: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): FitMetrics {
  const errs = list.map((p) => Math.abs(Math.log10(predict(p) / (p.mcap_usd ?? 1)))).sort((u, v) => u - v);
  const share = (lim: number): number => round(100 * errs.filter((e) => e <= lim).length / Math.max(errs.length, 1), 1);
  return { n: list.length, median_abs_log10: round(errs[Math.floor(errs.length / 2)] ?? 0, 3),
    within_2x_pct: share(Math.log10(2)), within_5x_pct: share(Math.log10(5)) };
}
/** The retired radar-2 formula, kept only so the dashboard can score it honestly beside radar-3. */
export function radar2Implied(p: SnapshotProtocol, asOf: string): number {
  const scale = Math.min(1, Math.log10(Math.max(p.tvl_usd, 1)) / 8);
  const pct = clamp(p.change_7d ?? 0, -80, 150);
  const growth = 1 + (pct / 100) * (pct >= 0 ? 0.4 : 0.8);
  const age = ageDays(asOf, p.listed_at) ?? 270;
  const maturity = 0.55 + 0.45 * Math.sqrt(clamp(age, 0, 1460) / 1460);
  const chains = 1 + 0.04 * clamp(p.chains.length - 1, 0, 5);
  const cat = categoryFactor(p.category, { ...MODEL_BASE, category_core: 1.05, category_wrapper: 0.92 });
  return Math.max(1, Math.round(p.tvl_usd * 0.22 * scale * growth * maturity * chains * cat));
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const WRAPPED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'Stablecoin Wrapper', 'Anchor BTC', 'Decentralized BTC']);

/** No token on record: no market cap, no CoinGecko id, no symbol. Say "records no token". */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}
/** Waterfall exclusion reason for a pre-token protocol, or null when it is rankable. */
export function exclusion(p: SnapshotProtocol): string | null {
  if (p.category === 'CEX') return 'cex';
  if (VERSIONED.test(p.name)) return 'versioned';
  if (EXCHANGE_NAME.test(p.name)) return 'exchange_named';
  if ((p.category !== null && WRAPPED_CATS.has(p.category)) || WRAPPED_WORD.test(p.name)) return 'wrapped_staked_bridge';
  return null;
}
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusion(p) === null;
}

/** Full-universe accounting: every one of the snapshot's protocols lands in exactly one bucket. */
export function accounting(snapshot: Snapshot, board: BoardRow[]): Record<string, number> {
  const P = snapshot.protocols;
  const watch = new Set(snapshot.watchlist);
  const pre = P.filter(isPreToken);
  const count = (f: (p: SnapshotProtocol) => boolean): number => P.filter(f).length;
  const excl = (reason: string): number => pre.filter((p) => exclusion(p) === reason).length;
  return {
    total: P.length,
    token_record: P.length - pre.length,
    token_record_with_mcap: count((p) => !isPreToken(p) && (p.mcap_usd ?? 0) > 0),
    token_record_mcap_null: count((p) => !isPreToken(p) && p.mcap_usd === null),
    token_record_mcap_nonpositive: count((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd <= 0),
    pre_token: pre.length,
    excl_cex: excl('cex'), excl_versioned: excl('versioned'),
    excl_exchange_named: excl('exchange_named'), excl_wrapped_staked_bridge: excl('wrapped_staked_bridge'),
    rankable: pre.filter((p) => exclusion(p) === null).length,
    rankable_above_floor_not_watchlist: count((p) => isRankable(p) && p.tvl_usd >= snapshot.floor_usd && !watch.has(p.slug)),
    watchlist: snapshot.watchlist.length,
    board_rows: board.length,
    board_watchlist: board.filter((r) => watch.has(r.slug)).length,
    board_early: board.filter((r) => !watch.has(r.slug)).length,
    null_category: count((p) => p.category === null),
    null_change_7d: count((p) => p.change_7d === null),
    null_listed_at: count((p) => p.listed_at === null),
    null_mcap: count((p) => p.mcap_usd === null),
    null_gecko_id: count((p) => p.gecko_id === null),
    null_symbol: count((p) => p.symbol === null),
  };
}

/**
 * Cross-validated token-odds model: can snapshot figures predict "records a token"?
 * Regularised logistic regression on generic features only — log TVL and its square, age
 * (sqrt and linear, missing-date flag), chain count, capped 7d growth and its size,
 * missing-change flag, TVL-by-age interaction, 24 category-word indicators and 8 chain
 * indicators. No protocol name is ever a feature. Scored out of fold by 5-fold CV over
 * every protocol (fold = sha256(slug) mod 5, so folds are fixed before any fitting), by an
 * expanding walk-forward over listing dates, by two ablations, and by label-shuffled
 * placebos. The final weights refit on all protocols and give each board row its odds.
 * Odds never move the ranking: implied value stays conditional on a token existing.
 */
const ODDS_CATEGORY_WORDS = ['dex', 'lend', 'curator', 'allocator', 'yield', 'rwa', 'bridge',
  'liquid staking', 'restak', 'staking', 'cex', 'deriv', 'cdp', 'stable', 'farm', 'liquidity',
  'chain', 'launchpad', 'locker', 'insurance', 'prediction', 'options', 'basis', 'synthetic', 'privacy'];
const ODDS_CHAINS = ['ethereum', 'base', 'arbitrum', 'solana', 'bsc', 'polygon', 'avalanche', 'tron'];
type OddsMode = 'full' | 'nocat' | 'noage';

export function tokenOddsFeatures(p: SnapshotProtocol, asOf: string, mode: OddsMode = 'full'): number[] {
  const lt = Math.log10(Math.max(p.tvl_usd, 1)) - 8;
  const ageYears = Math.min(ageDays(asOf, p.listed_at) ?? 270, 2920) / 365;
  const growth = clamp(p.change_7d ?? 0, -30, 30) / 100;
  const category = (p.category ?? '').toLowerCase();
  const chains = p.chains.map((c) => c.toLowerCase());
  const base = [1, lt, lt * lt, Math.sqrt(ageYears), ageYears,
    Math.log1p(Math.min(p.chains.length, 8)), growth, Math.abs(growth),
    p.change_7d === null ? 1 : 0, p.listed_at === null ? 1 : 0, lt * Math.sqrt(ageYears)];
  const cat = ODDS_CATEGORY_WORDS.map((word) => (category.includes(word) ? 1 : 0));
  const chainFlags = ODDS_CHAINS.map((name) => (chains.includes(name) ? 1 : 0));
  if (mode === 'nocat') return [...base, ...chainFlags];
  if (mode === 'noage') return [base[0]!, base[1]!, base[2]!, base[5]!, base[6]!, base[7]!, base[8]!, base[9]!, ...cat, ...chainFlags];
  return [...base, ...cat, ...chainFlags];
}

function oddsTrain(X: number[][], y: number[]): number[] {
  const w = new Array<number>(X[0]!.length).fill(0);
  for (let epoch = 0; epoch < 600; epoch++) {
    const grad = new Array<number>(w.length).fill(0);
    for (let i = 0; i < X.length; i++) {
      const x = X[i]!;
      let z = 0;
      for (let j = 0; j < w.length; j++) z += x[j]! * w[j]!;
      const err = 1 / (1 + Math.exp(-clamp(z, -30, 30))) - y[i]!;
      for (let j = 0; j < w.length; j++) grad[j]! += err * x[j]!;
    }
    for (let j = 0; j < w.length; j++) w[j]! -= 0.5 * (grad[j]! / X.length + (j === 0 ? 0 : 0.001 * w[j]!));
  }
  return w;
}
function oddsProb(w: number[], x: number[]): number {
  let z = 0;
  for (let j = 0; j < w.length; j++) z += x[j]! * w[j]!;
  return 1 / (1 + Math.exp(-clamp(z, -30, 30)));
}
/** Rank AUC with tie-averaged ranks. */
function aucOf(pred: number[], y: number[]): number {
  const order = pred.map((v, i) => ({ v, i })).sort((u, v) => u.v - v.v);
  const ranks = new Array<number>(pred.length).fill(0);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.v === order[i]!.v) j++;
    for (let k = i; k <= j; k++) ranks[order[k]!.i] = (i + j) / 2 + 1;
    i = j + 1;
  }
  let posRank = 0; let pos = 0;
  y.forEach((label, i) => { if (label === 1) { posRank += ranks[i]!; pos++; } });
  const neg = y.length - pos;
  return pos === 0 || neg === 0 ? 0.5 : (posRank - pos * (pos + 1) / 2) / (pos * neg);
}
const brierOf = (pred: number[], y: number[]): number =>
  pred.reduce((s, v, i) => s + (v - y[i]!) ** 2, 0) / Math.max(pred.length, 1);
/** Deterministic PRNG for placebo label shuffles; same seeds, same shuffles, every run. */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function tokenOddsCheck(snapshot: Snapshot):
  { evidence: Evidence['odds']; oddsBySlug: Map<string, number> } {
  const rows = [...snapshot.protocols].sort((u, v) => (u.slug < v.slug ? -1 : 1));
  const label = rows.map((p) => (isPreToken(p) ? 0 : 1));
  const foldOf = rows.map((p) => parseInt(createHash('sha256').update(p.slug).digest('hex').slice(0, 8), 16) % 5);

  // Out-of-fold predictions for one feature mode; placeboSeed shuffles train labels first.
  const crossValidate = (mode: OddsMode, placeboSeed: number | null = null):
    { pred: number[]; base: number[]; foldAucs: number[] } => {
    const X = rows.map((p) => tokenOddsFeatures(p, snapshot.as_of, mode));
    const pred = new Array<number>(rows.length).fill(0);
    const base = new Array<number>(rows.length).fill(0);
    const foldAucs: number[] = [];
    const rng = placeboSeed === null ? null : mulberry32(placeboSeed);
    for (let fold = 0; fold < 5; fold++) {
      const trainIdx = rows.map((_, i) => i).filter((i) => foldOf[i] !== fold);
      const testIdx = rows.map((_, i) => i).filter((i) => foldOf[i] === fold);
      let yTrain = trainIdx.map((i) => label[i]!);
      if (rng !== null) {
        yTrain = [...yTrain];
        for (let i = yTrain.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [yTrain[i], yTrain[j]] = [yTrain[j]!, yTrain[i]!];
        }
      }
      const w = oddsTrain(trainIdx.map((i) => X[i]!), yTrain);
      const baseRate = trainIdx.reduce((s, i) => s + label[i]!, 0) / trainIdx.length;
      for (const i of testIdx) { pred[i] = oddsProb(w, X[i]!); base[i] = baseRate; }
      foldAucs.push(round(aucOf(testIdx.map((i) => pred[i]!), testIdx.map((i) => label[i]!)), 3));
    }
    return { pred, base, foldAucs };
  };

  const cv = crossValidate('full');
  const noCat = crossValidate('nocat');
  const noAge = crossValidate('noage');
  const placebos = [1, 2, 3, 4, 5].map((seed) => crossValidate('full', seed));

  // Walk-forward stress test: expanding train window over listing dates, five test blocks.
  const listed = rows.filter((p) => p.listed_at !== null)
    .sort((u, v) => (u.listed_at! < v.listed_at! ? -1 : u.listed_at! > v.listed_at! ? 1 : u.slug < v.slug ? -1 : 1));
  const listedX = listed.map((p) => tokenOddsFeatures(p, snapshot.as_of));
  const listedY = listed.map((p) => (isPreToken(p) ? 0 : 1));
  const bounds = [0.4, 0.52, 0.64, 0.76, 0.88, 1].map((f) => Math.floor(listed.length * f));
  const walkPred: number[] = []; const walkY: number[] = []; const walkBase: number[] = [];
  for (let block = 0; block < 5; block++) {
    const trainEnd = bounds[block]!; const testEnd = bounds[block + 1]!;
    const w = oddsTrain(listedX.slice(0, trainEnd), listedY.slice(0, trainEnd));
    const baseRate = listedY.slice(0, trainEnd).reduce((s, v) => s + v, 0) / trainEnd;
    for (let i = trainEnd; i < testEnd; i++) {
      walkPred.push(oddsProb(w, listedX[i]!)); walkY.push(listedY[i]!); walkBase.push(baseRate);
    }
  }

  // Calibration quintiles of the out-of-fold predictions: predicted vs observed rate.
  const byPred = rows.map((_, i) => i).sort((u, v) => cv.pred[u]! - cv.pred[v]!);
  const quintiles = [0, 1, 2, 3, 4].map((q) => {
    const slice = byPred.slice(Math.floor(rows.length * q / 5), Math.floor(rows.length * (q + 1) / 5));
    return { n: slice.length,
      predicted: round(slice.reduce((s, i) => s + cv.pred[i]!, 0) / slice.length, 3),
      observed: round(slice.reduce((s, i) => s + label[i]!, 0) / slice.length, 3) };
  });

  const finalW = oddsTrain(rows.map((p) => tokenOddsFeatures(p, snapshot.as_of)), label);
  const oddsBySlug = new Map(rows.map((p) => [p.slug, oddsProb(finalW, tokenOddsFeatures(p, snapshot.as_of))]));
  const mean = (xs: number[]): number => xs.reduce((s, v) => s + v, 0) / xs.length;
  return {
    oddsBySlug,
    evidence: {
      n: rows.length, base_rate: round(mean(label), 3),
      cv_auc: round(aucOf(cv.pred, label), 3), fold_aucs: cv.foldAucs,
      cv_brier: round(brierOf(cv.pred, label), 3), base_brier: round(brierOf(cv.base, label), 3),
      cv_logloss: round(-mean(cv.pred.map((v, i) =>
        label[i]! * Math.log(Math.max(v, 1e-9)) + (1 - label[i]!) * Math.log(Math.max(1 - v, 1e-9)))), 3),
      walk_n: walkY.length, walk_auc: round(aucOf(walkPred, walkY), 3),
      walk_brier: round(brierOf(walkPred, walkY), 3), walk_base_brier: round(brierOf(walkBase, walkY), 3),
      ablation_no_category_auc: round(aucOf(noCat.pred, label), 3),
      ablation_no_age_auc: round(aucOf(noAge.pred, label), 3),
      placebo_auc_mean: round(mean(placebos.map((r) => aucOf(r.pred, label))), 3),
      placebo_brier_mean: round(mean(placebos.map((r) => brierOf(r.pred, label))), 3),
      quintiles,
    },
  };
}

/** Plain-language odds band shown beside the number, so a reader need not parse decimals. */
export function oddsBand(odds: number): string {
  if (odds >= 0.75) return 'high';
  if (odds >= 0.55) return 'leaning yes';
  if (odds >= 0.4) return 'coin-flip';
  if (odds >= 0.25) return 'leaning no';
  return 'low';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5e9) return 500;
  if (p.tvl_usd >= 1e9) return 300;
  if (p.tvl_usd >= 1e8) return 150;
  if (p.tvl_usd >= 25e6) return 75;
  return 40;
}
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 75;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** Costed farm verdict. Assumptions stated on the dashboard: T-bill hurdle, $/hour for your time. */
export function farmEconomics(p: SnapshotProtocol, age: number | null, implied: number,
  model: ModelConstants): FarmEconomics {
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const gas = 3 + (capital >= 150 ? 8 : 4) + 1 + 2 * weeks;
  const hours = round(35 / 60 + weeks * (20 / 60), 2);
  const hurdle = round(capital * model.tbill_rate * hold / 365, 2);
  const timeCost = round(hours * model.time_value_per_hour, 2);
  const breakEven = round(gas + hurdle + timeCost, 2);
  const pct = round(100 * breakEven / Math.max(implied, 1), 4);
  const change = p.change_7d ?? 0;
  let verdict: Verdict; let reason: string;
  if (change <= -20) { verdict = 'skip'; reason = `TVL fell ${Math.abs(change).toFixed(1)}% in 7d: wait for the bleed to stop`; }
  else if (implied < 4_000_000) { verdict = 'skip'; reason = 'implied value under $4M, bottom of this board: even a generous airdrop share rarely covers the work'; }
  else if (pct > 0.05) { verdict = 'skip'; reason = `break-even is ${pct}% of implied value: too much work for the prize`; }
  else if (implied >= 15_000_000 && pct <= 0.005 && change > -5) {
    verdict = 'farm'; reason = `break-even $${breakEven} is only ${pct}% of implied value and TVL is not in freefall`;
  } else { verdict = 'watch'; reason = 'worth a wallet and weekly touches, not yet worth sizing up'; }
  return { capital_usd: capital, gas_usd: gas, hold_days: hold, hours, hurdle_usd: hurdle,
    time_cost_usd: timeCost, break_even_usd: breakEven, break_even_pct_of_implied: pct, verdict, verdict_reason: reason };
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Keep the position open and re-check the protocol weekly.`;
  return s;
}
function qualifyingAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (/lend|cdp|collateral/.test(c)) return `Supply $${capital} of USDC to ${name} on ${chain}, borrow a small amount against it once, and leave both legs open.`;
  if (/dex|yield|leveraged farm|liquidity/.test(c)) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain}, stake the LP position if it offers staking, and keep it in place.`;
  if (/bridge/.test(c)) return `Bridge $${capital} of USDC through ${name} to ${chain}, then make one onward transaction in its app so both legs of the route are recorded.`;
  if (/staking|restak/.test(c)) return `Stake $${capital} of the chain's native asset through ${name} on ${chain} and hold the receipt token in the same wallet.`;
  if (/perpetual|derivative|options|basis/.test(c)) return `Deposit $${capital} of USDC as margin on ${name} and open one small delta-neutral hedge, then leave the margin in place.`;
  if (/prediction/.test(c)) return `Fund $${capital} on ${name} and take one small position in a liquid market, sized so a total loss would not matter.`;
  if (/curator|allocator|indexes/.test(c)) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares in the farming wallet.`;
  if (/stable/.test(c)) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it rather than swapping out.`;
  if (/rwa/.test(c)) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it through at least one yield distribution.`;
  if (/insurance/.test(c)) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for its full term.`;
  if (/launchpad/.test(c)) return `Register the farming wallet on ${name}, complete its identity checks if it asks, and take part in one small sale.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`;
}

/** Eight concrete steps; the last is the costed verdict, so board.json and the page agree. */
export function farmSteps(p: SnapshotProtocol, age: number | null, farm: FarmEconomics): FarmStep[] {
  const chain = p.chains[0] ?? 'its main chain';
  const { capital_usd: capital, hold_days: hold } = farm;
  const multi = p.chains.length > 1;
  return [
    { text: `Create a fresh wallet used only for ${p.name}, fund it with $${capital} plus gas, and write the seed phrase on paper stored offline.`, cost: 'under $3 of gas for the first transaction', time: '10 minutes' },
    { text: qualifyingAction(p, capital, chain), cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: `Verify the contract address you interacted with against the one ${p.name} publishes on its own site, and revoke any unlimited token approval you granted.`, cost: 'about $1 of gas for the revoke', time: '5 minutes' },
    multi
      ? { text: `Repeat a small qualifying action on a second chain ${p.name} runs on, such as ${p.chains[1]}, so the wallet is recorded on more than one deployment.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
      : { text: `Make one qualifying action every week on ${chain}, such as a deposit, a borrow, a swap or a vote, so the wallet stays active between snapshots.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days without withdrawing, so the activity is counted in more than one snapshot and survives a single bad week.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Check ${p.name}'s own points or rewards page weekly and claim only through links it publishes itself; a real claim never asks you to pay or to reveal a seed phrase.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes a week' },
    { text: 'Log the wallet, dates, amounts and transaction hashes in a farm log, and note the exit route (which pool or vault to withdraw from) before you ever need it.', cost: 'nothing but the log', time: '5 minutes' },
    { text: `Verdict ${farm.verdict.toUpperCase()}: break-even airdrop is $${farm.break_even_usd} (${farm.break_even_pct_of_implied}% of implied value) counting $${farm.gas_usd} gas, a $${farm.hurdle_usd} T-bill hurdle at 4.5%/yr on $${capital} for ${hold} days, and ${farm.hours} hours of your time at $15/hour. ${farm.verdict_reason}.`,
      cost: `$${farm.break_even_usd} all-in break-even`, time: `${farm.hours} hours over ${hold} days` },
  ];
}

/** Fit radar-3, validate it on the later half, refit on all, then rank the accounted board. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const base = { ...MODEL_BASE };
  const dated = snapshot.protocols
    .filter((p) => (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0 && p.listed_at !== null)
    .sort((u, v) => (u.listed_at! < v.listed_at! ? -1 : u.listed_at! > v.listed_at! ? 1 : u.slug < v.slug ? -1 : 1));
  const cut = dated[Math.floor(dated.length / 2)]!.listed_at!;
  const train = dated.filter((p) => p.listed_at! < cut);
  const test = dated.filter((p) => p.listed_at! >= cut);
  const trainFit = huberFit(fitPoints(train, snapshot, base));
  const finalFit = huberFit(fitPoints(dated, snapshot, base));
  const model: ModelConstants = { ...base, intercept_a: round(finalFit.a, 6), slope_b: round(finalFit.b, 6) };

  const watch = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) { const p = index.get(slug); if (p) chosen.set(slug, p); }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) chosen.set(p.slug, p);
  }
  const members = [...chosen.values()];
  const score = (p: SnapshotProtocol, b = model.slope_b, gs = 1, mf = model.maturity_floor): number =>
    impliedWith(p, snapshot.as_of, model, model.intercept_a, b, gs, mf);
  const ranked = members.map((p) => ({ p, implied: score(p) }))
    .sort((u, v) => v.implied - u.implied || (u.p.slug < v.p.slug ? -1 : 1));

  // Rank uncertainty: deterministic grid, slope x growth weight x maturity floor.
  const lo = new Map<string, number>(); const hi = new Map<string, number>();
  for (const db of [-0.03, 0, 0.03]) for (const gs of [0.5, 1, 1.5]) for (const mf of [0.6, 0.7, 0.8]) {
    const order = members.map((p) => ({ slug: p.slug, v: score(p, model.slope_b + db, gs, mf) }))
      .sort((u, v) => v.v - u.v || (u.slug < v.slug ? -1 : 1));
    order.forEach((o, i) => {
      lo.set(o.slug, Math.min(lo.get(o.slug) ?? i + 1, i + 1));
      hi.set(o.slug, Math.max(hi.get(o.slug) ?? i + 1, i + 1));
    });
  }

  const odds = tokenOddsCheck(snapshot);
  const board: BoardRow[] = ranked.map(({ p, implied }, i) => {
    const adj = adjustment(p, snapshot.as_of, model);
    const farm = farmEconomics(p, adj.age, implied, model);
    const tokenOdds = odds.oddsBySlug.get(p.slug) ?? 0;
    return {
      rank: i + 1, slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd, listed_at: p.listed_at,
      gecko_id: p.gecko_id, symbol: p.symbol, token_status: 'pre-token', age_days: adj.age,
      implied_value_usd: implied, token_odds: round(tokenOdds, 4), odds_band: oddsBand(tokenOdds),
      odds_weighted_value_usd: Math.max(1, Math.round(implied * tokenOdds)),
      rank_range: [lo.get(p.slug)!, hi.get(p.slug)!], farm,
      model: { intercept_a: model.intercept_a, slope_b: model.slope_b, adj: round(adj.adj, 4),
        growth_multiplier: round(adj.growth, 4), maturity_multiplier: round(adj.maturity, 4),
        chain_multiplier: round(adj.chains, 4), category_multiplier: round(adj.category, 4) },
      farm_steps: farmSteps(p, adj.age, farm).map(stepText),
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((u, v) => (v.mcap_usd ?? 0) - (u.mcap_usd ?? 0) || v.tvl_usd - u.tvl_usd || (u.slug < v.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));

  const evidence: Evidence = {
    accounting: accounting(snapshot, board),
    fit: { train_n: train.length, test_n: test.length, cut_date: cut, final_n: dated.length,
      intercept_a: model.intercept_a, slope_b: model.slope_b,
      radar3_test: metrics(test, (p) => impliedWith(p, snapshot.as_of, model, trainFit.a, trainFit.b)),
      radar2_test: metrics(test, (p) => radar2Implied(p, snapshot.as_of)) },
    odds: odds.evidence,
  };
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, model,
    model_version: MODEL_VERSION, watchlist: snapshot.watchlist,
    watchlist_size: snapshot.watchlist.length, board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length, live_size: live.length,
    evidence,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, listed_at: r.listed_at, age_days: r.age_days,
      implied_value_usd: r.implied_value_usd, adj: r.model.adj,
      token_odds: r.token_odds, odds_band: r.odds_band, odds_weighted_value_usd: r.odds_weighted_value_usd,
      growth_multiplier: r.model.growth_multiplier, maturity_multiplier: r.model.maturity_multiplier,
      chain_multiplier: r.model.chain_multiplier, category_multiplier: r.model.category_multiplier,
      rank_lo: r.rank_range[0], rank_hi: r.rank_range[1], verdict: r.farm.verdict,
      verdict_reason: r.farm.verdict_reason, capital_usd: r.farm.capital_usd, gas_usd: r.farm.gas_usd,
      hold_days: r.farm.hold_days, hours: r.farm.hours, break_even_usd: r.farm.break_even_usd,
      break_even_pct: r.farm.break_even_pct_of_implied,
    })),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Gate-shaped self-check: coverage, ranks 1..N, non-increasing implied value, farm step shape. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share the same implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
