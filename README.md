# Token Radar (radar-4, evidence-first)

A token launch radar that shows its work: all 758 snapshot protocols are
accounted for (token-record vs pre-token, CEX / versioned / exchange-named /
wrapped-staked-bridge exclusions, watchlist vs early, null-field counts), and
implied value is a Huber-robust power law `log10(mcap/adj) = a + b·log10(TVL)`
fitted live on token-record protocols, validated on later listings against the
retired radar-2 formula, then refitted on all dated rows.

Radar-4 adds a cross-validated token-odds model: a regularised logistic
regression for "records a token" on generic snapshot features only (log TVL
and its square, age, chain count, capped 7d growth, missing-field flags,
category-word and chain indicators; never a protocol name). Scored out of
fold three ways on the sealed snapshot: 5-fold CV over all 758 protocols
(deterministic slug-hash folds) AUC 0.780, Brier 0.190 vs base-rate 0.249,
log-loss 0.564, calibration quintiles predicted 0.182/0.379/0.557/0.718/0.895
vs observed 0.199/0.388/0.570/0.711/0.875; expanding walk-forward over listing
dates AUC 0.667, Brier 0.219 vs 0.292; ablations without category words AUC
0.730 and without age AUC 0.729; label-shuffled placebos AUC 0.482 (chance).
Every board row carries its token odds, an odds band and an odds-weighted
sensitivity value beside the conditional implied value — odds never move the
ranking, which stays "what a token would be worth if one existed".

Every board row also carries a costed farm/watch/skip verdict (capital tier +
gas + time at $15/hr + 4.5%/yr T-bill hurdle = break-even airdrop, with
$0/$15/$30-per-hour wage sensitivity in the detail view) and a rank range
from a deterministic perturbation grid.

Run: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json`

Built for the [make.fun token-radar-01 bounty](https://make.fun/bounty/token-radar-01).

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/RenaLarsy/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/RenaLarsy/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
