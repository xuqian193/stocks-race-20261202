# BUILD-NOTES — stocks-race-24h-20261202-0400

How the bot was built, what was tried, and what the numbers are. All
grade-local figures are from the kit's official grader (`--driver process
--worktree --json`, Node 24.22.1 on this machine; Docker is not installed
here, so the process driver stands in — the server grades in its Node 22
sandbox and will record a different `result_sha256` because the harness
version string names its Node version; the score itself is unaffected).
Simulation figures are from a local Python replay (`sim/sim.py`) that
implements the harness fill model exactly as in `sim/bars/engine.ts` (fee
10 bps, slippage 5 bps, constant-product impact against the fill bar's
open depth, flatten at the last close against its close depth,
max-slippage 200 bps, decision checks in the same order); the final bot's
simulation predicted +$18.319750 and grade-local returned +$18.319750, so
the simulator is trustworthy to the cent.

## 1. Dev bar statistics

Window: 1,440 one-minute bars per asset, 2026-12-01 04:00 UTC to
2026-12-02 04:00 UTC (cut.json names 1796097600000 → 1796184000000), 0
missing bars. Prices are the xStocks' own Solana DEX pool prices, never an
exchange tape. Scales: price_scale 7, qty_scale 8, quote_scale 6, so a
quantity is worth qty * price / 10^9 USDC.

| Asset | First close | Last close | Total | Min / max close | Range | Flat bars | 1m sd | Lag-1 autocorr | Median o_depth |
|---|---|---|---|---|---|---|---|---|---|
| NVDAX | $153.99 | $154.21 | +14.6 bps | $151.78 / $160.59 | 564 bps | 238 (16.5%) | 9.40 bps | +0.178 | $785,695 |
| QQQX | $663.07 | $666.46 | +51.0 bps | $660.34 / $672.52 | 183 bps | 994 (69.0%) | 2.10 bps | +0.308 | $1,073,634 |
| SPYX | $740.61 | $742.27 | +22.3 bps | $739.23 / $745.61 | 86 bps | 774 (53.8%) | 1.36 bps | +0.204 | $892,919 |
| TSLAX | $412.87 | $418.37 | +132.2 bps | $410.92 / $424.86 | 334 bps | 533 (37.0%) | 4.96 bps | +0.037 | $1,006,811 |

- 1-minute log returns: NVDAX mean +0.010, max +78.2 / min −60.5 bps,
  |r| > 10 bps on 16.3% of bars; QQQX mean +0.035, max +16.1 / min −22.7;
  SPYX mean +0.016, max +12.4 / min −12.5; TSLAX mean +0.092, max +55.9 /
  min −42.8.
- Multi-bar returns: NVDAX 60-bar sd 81.4 (max +338, min −227), 240-bar
  sd 173.2 (max +517, min −218); TSLAX 60-bar sd 36.6, 240-bar sd 73.5
  (max +222, min −130); QQQX 60-bar sd 23.7, 240-bar sd 43.6 (max +116,
  min −72); SPYX 60-bar sd 11.8, 240-bar sd 18.4 (max +61, min −31).
- 6-hour close-to-close log-bps (360-bar blocks): NVDAX +38.1 / +270.3 /
  −119.0 / −153.9; QQQX −8.9 / +108.6 / +36.5 / −78.5; SPYX −0.5 / +51.0 /
  +4.4 / −31.1; TSLAX −15.3 / +192.0 / +68.4 / −105.9. The window is a
  dip, one NVDAX rally, one TSLAX rally, and a broad fade.
- Cross-asset 1-minute return correlations: NVDAX–QQQX +0.438,
  NVDAX–SPYX +0.336, NVDAX–TSLAX +0.156, QQQX–SPYX +0.596, QQQX–TSLAX
  +0.268, SPYX–TSLAX +0.187.
- Buy-and-hold, gross: NVDAX +$1.46, QQQX +$5.11, SPYX +$2.24, TSLAX
  +$13.31 per $1,000 in one asset; equal-weight $250 each +$5.53 gross.
- A $500 buy moves its own price ~6 bps on the shallowest pool, so a
  full-size round trip costs ~37 bps (20 fee + 10 slippage + ~7 impact);
  a $100 round trip costs ~33 bps. QQQX's and SPYX's whole ranges are
  only a few round trips, which is why they never run a core.

Signal study (conditional forward returns, log-bps, dev window): a strong
NVDAX surge keeps going — 30-bar return ≥ +120 bps is followed by +69.7
bps on average over the next 60 bars (median +99.9, 71% of cases beat the
42 bps round-trip cost, n = 41 bars, one rally cluster); TSLAX 60-bar
return ≥ +50 bps is followed by +20.2 over 60 bars and +36.8 over 240.
QQQX and SPYX momentum is a slow grind (+40 bps over 240 bars at best)
that barely clears costs. Dip-buying is the opposite picture: QQQX 40
bps below its 60-bar high is followed by +70.9 bps over 60 bars (n = 27,
all positive), SPYX 30 bps below its 60-bar high by +39.5 (n = 29, all
positive) — thin-pool mean reversion, a single large sell pushing the
price down and arbitrage restoring it — while NVDAX dips only pay when
the dip is deep (100 bps) and the price has already started bouncing
back (5-bar return positive). NVDAX also leads the others: a NVDAX
30-bar return ≥ +50 bps is followed by +38.7 bps on TSLAX over 60 bars
(94% positive), +16.7 on QQQX, +9.4 on SPYX. These conditional means are
computed over overlapping bars from a handful of episodes, so they were
used to choose the design's shape, never as a promise: every parameter
was then validated by full replay, not by the conditional table.

## 2. Candidate comparison

Sim = local replay simulator; GL = official grade-local (process driver).
All PnL in USDC, net of fees/slippage/impact.

| Candidate | Dev PnL | Trades | MaxDD | Verdict |
|---|---|---|---|---|
| buy-and-hold (GL) | +1.959454 | 4 | 1.48% | best baseline; passes gate, 4 trades |
| hold-cash (GL) | +0.000000 | 0 | 0.00% | fails gate (0, no trade) |
| momentum baseline (GL) | −36.404612 | 75 | 3.83% | rebalances into noise every 24 bars |
| ema-cross baseline (GL) | −64.770888 | 175 | 6.48% | whipsaw; fees $43.10 |
| rsi-bollinger baseline (GL) | −31.872817 | 77 | 3.23% | fails gate |
| adx-momentum baseline (GL) | −54.506751 | 126 | 5.45% | fails gate |
| Core only, NVDAX+TSLAX, n45 T50 trail120 pct50 cd240 (sim) | +11.29 | 8 | 1.02% | profit engine; 8 trades, guardrail risk |
| Core only, NVDAX (sim) | +2.90 | 3 | 0.54% | one rally leg |
| Core only, TSLAX (sim) | +0.74 | 3 | 0.42% | one leg, smaller |
| Core only, QQQX / SPYX (sim) | −0.51 / −0.60 | 1 | 0.11% / 0.06% | no core on quiet assets |
| Sleeve only, NVDAX dip100/take80/confirm (sim, $150 lots) | +0.68 | 17 | 0.25% | confirmation turns a loser (+$0.68 vs −$2.96 without it) |
| Sleeve only, TSLAX dip60/take120 (sim, $150 lots) | +2.22 | 9 | 0.22% | best sleeve |
| Sleeve only, QQQX dip60/take120 (sim, $150 lots) | +1.31 | 2 | 0.03% | rare but real |
| Sleeve only, SPYX dip40/take40 (sim, $150 lots) | +0.11 | 2 | 0.05% | breakeven, adds trades |
| Sleeve only, NVDAX no-confirm dip100/take40 (sim) | −2.96 | 26 | 0.40% | falling-knife churn |
| Combined, core pct50 cd240, $150 sleeves (sim) | +16.67 | 36 | 1.17% | before cooldown fix |
| Combined, core pct50 cd720, $150 sleeves (sim) | +19.36 | 34 | 0.91% | 720-bar cooldown blocks the losing re-entry |
| Combined, core pct40 cd240, $150 sleeves (sim) | +14.44 | 36 | 1.12% | less core size, less profit |
| **FINAL (GL below)** | **+18.32** | **30** | **0.81%** | **$100 sleeves, max 1 lot/asset, cd720** |

Why the final design won: the staged core entry (half at +50 bps, rest
at +90 bps on the 45-bar return) halves the money at risk on a weak
blip; the 720-bar cooldown blocks the one losing core re-entry that cost
$2.70 on dev in the 240-bar-cooldown variant (the NVDAX fade re-entry
around bar 1032); the 120 bps trail sits in the middle of the 100–150
bps plateau on dev (+$19.67 / +$18.32 / +$15.21); $100 sleeve lots with
at most 1 open per asset cut the combined bot's worst flat-window loss
versus $150 lots (flat-seed-5: −$19.10 vs −$24.00) while giving up only $1.04
of dev PnL; and the 5-bar bounce confirmation is what makes the NVDAX
sleeve profitable at all (+$0.68 vs −$2.96 without it). Two simulator
bugs found and fixed during the search: (1) the strategy prototype
stripped client ids from its orders, so fills never matched their
pending records and core quantities stayed at zero forever — every
number from before that fix was discarded; (2) an early round-trip
reconstruction mixed notionals with quantities and produced impossible
per-trade PnLs — it was dropped, and per-symbol totals come from the
simulator's own accounting instead. The final numbers below are all
from the fixed simulator, and the dev row is confirmed by grade-local.

## 3. Final parameters

| Parameter | Value |
|---|---|
| Core assets | NVDAX, TSLAX (QQQX, SPYX: no core) |
| Core entry, stage 1 | 45-bar log return ≥ +50 bps, half of 50% of equity |
| Core entry, stage 2 | 45-bar log return ≥ +90 bps, top up to 50% of equity |
| Core exit | close 120 bps below peak close since entry (whole tranche) |
| Core re-entry cooldown | 720 bars after an exit |
| Core buy minimum | $100; weight cap 50% of equity per position (all lots of the asset count) |
| Sleeve lot / max lots / spacing | $100 / 1 per asset / 30 bars |
| Sleeve entry | close ≥ dip below 60-bar high and 15-bar return < 0; NVDAX also needs a 5-bar bounce (close above close 5 bars back) |
| Sleeve dip | NVDAX 100 bps, TSLAX 60, QQQX 60, SPYX 40 |
| Sleeve exits | take-profit above entry (NVDAX +80, TSLAX +120, QQQX +120, SPYX +40 bps); 60 bps below own peak; 150 bps below entry |
| Max slippage | 200 bps |
| Client ids | `<first-letter><kind><n>`: c = core buy, t = core top-up, x = core exit, s = sleeve buy, y = sleeve exit, monotonic per asset |

All thresholds are integer ratios in main.ts (e.g. +50 bps over 45 bars
is `close[i] * 1,000,000 >= close[i-45] * 1,005,013`, since exp(0.005) =
1.0050125…); no floats, no clock, no randomness anywhere in the bot.
Core entries are decided before sleeve entries in each reply, so the
profit engine gets cash priority when both want to buy.

## 4. Sensitivity checks (local replay, one parameter at a time)

Center (FINAL): dev +$18.32, 30 trades, maxDD 0.81%; 2x fees +$13.87.
Every row below is a one-parameter perturbation of this shipped point.

| Perturbation | Dev PnL | Dev trades | 2x-fee PnL |
|---|---|---|---|
| core n 30 / 60 | +16.37 / +17.98 | 28 / 34 | +11.92 / +13.14 |
| core T1/T2 40/80 / 60/100 / 80/120 | +17.81 / +16.85 / +7.45 | 34 / 34 / 30 | +12.96 / +12.01 / +2.84 |
| core trail 100 / 150 | +19.67 / +15.21 | 32 / 30 | +15.02 / +10.77 |
| core pct 40% | +14.95 | 34 | +10.31 |
| core cooldown 240 / 1440 | +15.62 / +18.32 | 32 / 30 | +10.68 / +13.87 |
| core stage-1 fraction 250 (quarter) | +15.57 | 32 | +11.36 |
| NVDAX sleeve dip 80 / 120 | +15.75 / +15.76 | 38 / 24 | +10.94 / +12.35 |
| NVDAX sleeve take 60 / 100 | +16.99 / +18.20 | 30 / 30 | +12.55 / +13.75 |
| NVDAX sleeve confirmation OFF | +14.84 | 36 | +9.80 |
| TSLAX sleeve dip/take 40/80 / 80/160 | +16.75 / +16.11 | 36 / 25 | +12.23 / +12.07 |
| sleeve lot $150 | +19.36 | 34 | +13.11 |
| sleeve max lots 2 | +18.32 | 30 | +13.87 |

Every perturbation of the shipped point stays positive on dev (+$7.45…
+$19.67) and at 2x fees (+$2.84…+$15.02), with 24–38 trades. The
shipped point is a plateau middle, not a maximum: trail 100 and the
$150 lot both beat it slightly on dev (+$19.67 / +$19.36) and were
passed over deliberately — trail 120 is the middle of the 100–150
plateau, and the $100 lot halves the sleeve's worst flat-window bleed.
The one steep drop is core T1 80/120 (+$7.45): entering the rally that
much later gives up most of the leg, which is why the entry threshold
stays at +50 bps. Cooldown 240 vs 720 is a single-event difference (the
one losing NVDAX re-entry); 720 was picked because a 12-hour wait after
a trailing-stop exit is the safer general rule against dead-cat
re-entries, not because 720 is a magic number on dev. Note
(independent audit): a 60-bar cooldown flips dev to −$6.25 (41 trades,
DD 2.68%) — the tested plateau is 240–1440 bars, and below it the
cooldown's protection against that losing re-entry disappears. 720 sits
inside the tested plateau, not at its edge, but the plateau's lower
edge is untested between 60 and 240 bars.

## 5. Subwindow PnL (official grade-local 1-hour blocks)

+0.00 / +0.00 / +0.23 / +0.40 / −1.30 / +1.63 / +9.75 / +4.72 / +0.83 /
−3.05 / +3.80 / +3.43 / +4.81 / −2.30 / −0.94 / −0.49 / +2.33 / −1.30 /
−1.65 / +1.20 / +0.46 / −1.46 / −1.93 / −0.85 USDC (sums to +18.319750).

240-bar slices (simulator, mark-to-market): +0.63 / +14.81 / +5.01 / +1.08 / +0.58 / −3.46
USDC, summing to +$18.65 before the −$0.33 end-of-window flatten. The profit is not one lucky bar — the core's NVDAX leg spans
blocks 6–7 (+$14.47) and the sleeve adds small wins across the window —
but it is concentrated in one rally: 4 of 6 slices are positive, the
worst is −$3.46, and the second half of the window loses money. Peak
equity $1,025.30, minimum equity $999.12.

## 6. Robustness (local replay; subwindows restart the strategy fresh)

| Check | PnL | Trades | MaxDD |
|---|---|---|---|
| Dev full | +18.32 | 30 | 0.81% |
| Dev at 2x fees | +13.87 (grader) / +13.87 (sim +13.871767) | 30 | — |
| 6h block 0 (bars 0–360) | −0.12 | 4 | 0.23% |
| 6h block 1 (bars 360–720) | +8.28 | 17 | 0.81% |
| 6h block 2 (bars 720–1080) | −4.79 | 6 | 0.54% |
| 6h block 3 (bars 1080–1440) | −7.51 | 7 | 0.85% |
| 12h bars 0–720 | +19.26 | 19 | 0.81% |
| 12h bars 360–1080 | +10.75 | 21 | 0.81% |
| 12h bars 720–1440 | −7.11 | 14 | 0.82% |
| Mirror (every 1m return inverted) | −9.25 | 39 | 1.81% |
| Flat zero-drift walk, seed 1 | −5.21 | 33 | 1.28% |
| Flat zero-drift walk, seed 2 | +4.83 | 18 | 0.88% |
| Flat zero-drift walk, seed 3 | −0.20 | 28 | 1.21% |
| Flat zero-drift walk, seed 4 | −0.21 | 31 | 1.25% |
| Flat zero-drift walk, seed 5 | −19.10 | 48 | 1.91% |
| Flat average (5 seeds) | −3.98 | — | ≤1.91% |

The flat walks use each asset's own dev 1-minute volatility with zero
drift. The mirror and flat checks say the same thing: in a trendless or
down window this bot loses on the order of $4–10 on average and up to
~$19 in a bad draw, with drawdown under 2% — far inside the 25%
guardrail. The binding risk in a quiet race window is the trade count,
not the drawdown: flat seed 2 makes only 18 trades, just under the
20-trade bar. On dev the count is 30, and on the other four flat seeds
it is 28–48, so the risk is real but not the base case.

## 7. grade-local runs (both `--driver process --worktree --json`)

Run 1 and run 2, each of which executes the bot twice internally:

| Metric | Run 1 | Run 2 |
|---|---|---|
| Net PnL (USDC) | +18.319750 | +18.319750 |
| Trades | 30 | 30 |
| Max drawdown | 0.008133272 | 0.008133272 |
| Sharpe | 0.039956161 | 0.039956161 |
| Sortino | 0.070255769 | 0.070255769 |
| Fees (USDC) | 4.431780 | 4.431780 |
| Net PnL at 2x fees (USDC) | +13.873996 (grader cost_sensitivity) | +13.873996 |
| Rejected orders | 0 | 0 |
| Return | 0.018319750 | 0.018319750 |
| Exposure | 0.372475675 | 0.372475675 |
| Win rate | 0.769230769 | 0.769230769 |
| 90% bootstrap interval (USDC) | +2.72 to +34.71 | same |
| Guardrails | trades_ok, drawdown_ok, compliant | same |
| `result_sha256` | snapshot-dependent (see note) | same |
| `action_log_sha256` | 0a0f45fb60bb39d90eb192692530a491782aa7a5bd9646db8f9d73e9e7a2eba0 | identical |
| Reproduced (two executions) | true | true |

The two runs' JSON outputs are byte-identical. `result_sha256` is
snapshot-dependent (it moves with the worktree contents and the Node
version — the server grades on Node 22, this machine runs Node 24.22.1),
so the stable identifier is `action_log_sha256`, identical across every
run. The only grader note is the expected one about the process driver
(no image digest on a process-driver run).

Simulator vs grade-local, final bot (dev): PnL +18.319750 vs +18.319750
($0.000000 difference), trades 30 vs 30, maxDD 0.008133273 vs
0.008133272 (1e-9, float rounding in the simulator's drawdown division),
fees 4.431780 vs 4.431780. The simulator's 2x-fee figure (+13.871767)
differs from the grader's cost_sensitivity (+13.873996) by $0.002229
(the grader clamps re-run orders to the 1x account; the simulator
re-runs the strategy with doubled fees).

Dev fills (simulator, identical to the graded action log; dollar
figures below are decision-time notionals — filled values are ~10 bps
lower, the fee): NVDAX core
buys fill at bars 244 ($250.12 at $153.47) and 359 ($249.26 at $155.09)
and sells at bar 552 (3.233734 units at $158.34, about $512 gross);
TSLAX core buys fill at bars 419 ($252.76 at $415.04) and 677 ($153.47
at $418.72, sized down by the weight cap because a sleeve lot was
already held in TSLAX) and sells at bar 1349 (0.974544 units at
$419.29). Sleeve round trips: NVDAX 8 buys / 7 sells plus one lot held
to the flatten; TSLAX 3 sleeve buys / 2 sells plus one held; QQQX 1
round trip (buy $663.90, sell $671.08); SPYX 1 round trip (buy $741.79,
sell $743.91). No order was rejected; two lots were still held at the
end and flattened at the last close (NVDAX $154.11, TSLAX $418.11).

## 8. Race-window expectations and risks (honest assessment)

- The dev gate passes with wide margin (+$18.32 vs the >$0
  requirement), and the bot beats every house baseline on dev (best,
  buy-and-hold, +$1.96 with 4 trades; the bot's +$18.32 comes with 30
  trades).
- The race window is a fresh 24 hours. The bot's expected race PnL is
  roughly: (a window with a NVDAX/TSLAX rally of +50 bps per 45 bars
  or better) → +$10…+$20; (a flat window) → about −$4 on average
  (five simulated zero-drift windows: −$5.21 / +$4.83 / −$0.20 /
  −$0.21 / −$19.10); (a downtrend) → about −$9 (mirrored dev:
  −$9.25). Max drawdown stays ≤1.91% even in the worst simulated
  window, far under the 25% guardrail, so the binding risk is not the
  guardrail — it is that the race window has no trend to ride, in
  which case the bot grinds small losses like every other trend
  follower, and ranking then depends on who bled least. With 50 paid
  places and ranking by race net PnL whatever its sign, a small loss
  can still place.
- The dev profit is concentrated in one NVDAX rally. The core's single
  big trade per asset is the profit engine, and one trade per window
  is a small sample: the +50/+90 bps staging, the 120 bps trail and
  the 720-bar cooldown are justified by the filter's selectivity across
  the dev window, its subwindows and six synthetic windows, not by a
  large number of observations. A race window whose rally is slower
  than +50 bps per 45 bars will not trigger the core at all — the
  sleeve alone would then carry the window (it needs only a dip and a
  bounce, and it made 24 trades on dev).
- Trade count in a very quiet race window is the main tail risk: one
  of five flat simulations made only 18 trades, under the 20-trade
  bar. The sleeve's dip thresholds were kept where they are (rather
  than loosened for count) because loosening them costs dev PnL and
  worsens the flat-window bleed for a count gain that is not needed
  on any real window tested.
- Cooldown cliff (independent audit): the 720-bar core cooldown is
  load-bearing — a 60-bar cooldown flips dev to −$6.25 because the
  losing NVDAX re-entry comes back. The shipped value sits inside the
  plateau tested at 240 (+$15.62) and 1440 (+$18.32) bars, so this is
  a known-unknown below 240 bars, not a defect in the shipped point.
- Execution risk is low: 0 rejected orders, determinism verified
  (two grade-local runs byte-identical, action logs identical), and
  the server-side Node 22 vs local Node 24 difference moves only
  `result_sha256`, not the score.
