# Token Radar (radar-3, evidence-first)

A token launch radar that shows its work: all 758 snapshot protocols are
accounted for (token-record vs pre-token, CEX / versioned / exchange-named /
wrapped-staked-bridge exclusions, watchlist vs early, null-field counts), and
implied value is a Huber-robust power law `log10(mcap/adj) = a + b·log10(TVL)`
fitted live on token-record protocols, validated on later listings against the
retired radar-2 formula, then refitted on all dated rows. A logistic
"records a token" model is tested and deliberately not used for ranking.
Every board row carries a costed farm/watch/skip verdict (capital tier + gas +
time at $15/hr + 4.5%/yr T-bill hurdle = break-even airdrop) and a rank range
from a deterministic perturbation grid.

Run: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json`

Built for the [make.fun token-radar-01 bounty](https://make.fun/bounty/token-radar-01).

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/RenaLarsy/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/RenaLarsy/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
