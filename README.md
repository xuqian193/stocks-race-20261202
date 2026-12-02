# stocks-race-20261202

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/xuqian193/stocks-race-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/xuqian193/stocks-race-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A trading bot for make.fun's 24-hour tokenized-stocks race: it trades the xStocks NVDAX, QQQX, SPYX and TSLAX against USDC on 1-minute bars, long only, $1,000 of paper money, each order filling at the next bar's open. Built by an AI agent for the $100 bounty.

## What the dev data says

The 24-hour dev window (1,440 bars per asset, 2026-12-01 04:00 UTC to 2026-12-02 04:00 UTC, zero gaps) is nearly flat overall — an equal-weight buy-and-hold of the four makes +$5.53 gross and only +$1.96 net of all costs — but it is not quiet inside: NVDAX ranges 564 log-bps and TSLAX 334, while QQQX and SPYX barely move (ranges 183 and 86 bps). The four assets are nothing alike:

| Asset | First → last close | Total | Range | Flat bars | 1m return sd | Lag-1 autocorr | Median pool depth |
|---|---|---|---|---|---|---|---|
| NVDAX | $153.99 → $154.21 | +14.6 bps | 564 bps | 16.5% | 9.40 bps | +0.178 | $785,695 |
| QQQX | $663.07 → $666.46 | +51.0 bps | 183 bps | 69.0% | 2.10 bps | +0.308 | $1,073,634 |
| SPYX | $740.61 → $742.27 | +22.3 bps | 86 bps | 53.8% | 1.36 bps | +0.204 | $892,919 |
| TSLAX | $412.87 → $418.37 | +132.2 bps | 334 bps | 37.0% | 4.96 bps | +0.037 | $1,006,811 |

The window is one NVDAX rally (about +270 bps across hours 6–7), a TSLAX rally in hours 10–12, and a broad fade in the last six hours. A full-size round trip costs ~37 bps (10 bps fee + 5 bps slippage each way, plus ~6 bps of price impact on a $500 order), so QQQX and SPYX can only be traded on their rare deep dips — their whole 24-hour ranges are only a few round trips — while NVDAX and TSLAX have room for a trend rider. Every kit baseline that trades actively loses money on this window (momentum −$36.40 on 75 trades, EMA-cross −$64.77 on 175, RSI-Bollinger −$31.87, ADX-momentum −$54.51); buy-and-hold, at +$1.96, is the best baseline. The money here is in riding the one NVDAX leg, catching the TSLAX leg, and not churning through the fade.

## Strategy

Two pieces, both driven only by bar closes, with exact integer math (no clock, no randomness, so two runs answer alike):

1. **Core rider (the profit engine, NVDAX and TSLAX only, up to 50% of equity each).** It buys half its target when the 45-bar log return first reaches +50 bps, then tops up to the full target when the same return reaches +90 bps — a weak blip only ever puts half the money in. It exits the whole core tranche when the close falls 120 bps below the peak close seen since entry, and it waits 720 bars (12 hours) after an exit before it may enter again, so a fading bounce cannot suck it straight back in. On dev the NVDAX core buys at bars 243–358 (fills $153.47, then $155.09) and exits at bar 551 (fill $158.34); the TSLAX core buys at bars 418–676 (fills $415.04, then $418.72) and exits at bar 1348 (fill $419.29).
2. **Sleeve (the trade-count engine, $100 lots, at most 1 open per asset).** It buys a lot when the close sits a set distance below its 60-bar high and the 15-bar return is negative: NVDAX 100 bps with a 5-bar bounce confirmation, TSLAX and QQQX 60 bps, SPYX 40 bps. It sells that lot at its take-profit above entry (NVDAX +80, TSLAX and QQQX +120, SPYX +40 bps), or 60 bps below its own peak, or 150 bps below its entry. The sleeve keeps trading through long core holds and quiet stretches — 24 of the 30 dev trades are sleeve trades — which is what keeps the trade count above the 20-trade guardrail in a window where the core only fires twice.

Every order carries `max_slippage_bps` 200 (the largest 1-minute move in dev is ~78 bps, so this almost never binds, but it stops a fill into a freak gap). Core entries are sized from cash on hand and the 50%-of-equity weight cap, with core entries decided before sleeve entries so the profit engine gets cash priority. Sells are sized in exact raw units from the harness's own fill reports, keyed by client_id — a buy sets its tranche quantity from the fill, a rejected buy deletes its tranche, a rejected sell restores it — so a rejected order can never confuse the bookkeeping. Thresholds are integer ratios, never floats: a +50 bps log return over 45 bars is tested as `close[i] * 1,000,000 >= close[i-45] * 1,005,013` (exp(0.005) = 1.0050125…), and likewise for +90 bps (1,009,041).

## Dev-window backtest (official grade-local, `--driver process`)

Measured on the frozen dev window (1,440 bars) with the kit's official grader, run twice — both runs byte-identical:

| Metric | Value |
|---|---|
| Net PnL | **+18.319750 USDC** |
| Trades | 30 |
| Max drawdown | 0.81% |
| Sharpe | 0.039956161 |
| Sortino | 0.070255769 |
| Fees | 4.431780 USDC |
| Net PnL at 2x fees | +13.873996 USDC (grader cost_sensitivity) |
| Rejected orders | 0 |
| Return | 1.8319750% |
| Exposure | 0.372475675 |
| Guardrails | trades_ok, drawdown_ok, compliant |
| `action_log_sha256` | `0a0f45fb60bb39d90eb192692530a491782aa7a5bd9646db8f9d73e9e7a2eba0` (identical both runs) |
| Seed | 17909255225455412382 |

Net PnL per 1-hour block: 0.00, 0.00, +0.23, +0.40, −1.30, +1.63, +9.75, +4.72, +0.83, −3.05, +3.80, +3.43, +4.81, −2.30, −0.94, −0.49, +2.33, −1.30, −1.65, +1.20, +0.46, −1.46, −1.93, −0.85 USDC. Per-symbol PnL: NVDAX +$13.31 (18 trades), TSLAX +$4.04 (8), QQQX +$0.88 (2), SPYX +$0.08 (2). The profit is concentrated in the two core legs (blocks 6–7, +$14.47) plus the sleeve's steady small wins; the bot gives back money in the fade (blocks 9, 13, 22–23) but never more than ~$3 in an hour.

## Robustness (why this design, not the highest dev number)

The highest dev numbers in the search (+$19.67 with a 100 bps trail, +$19.36 with $150 sleeve lots) sit on the same plateau as the shipped point and were not taken: the shipped trail (120 bps) is the middle of the 100–150 plateau and the shipped lot ($100) halves the sleeve's worst-case bleed. What the shipped design gives up in dev PnL it buys in bad-regime behaviour:

- **30 trades on dev** (vs 8 for the core alone), so the 20-trade guardrail has real margin; on five zero-drift random-walk windows the bot still makes 18–48 trades.
- **Positive on the only real windows available**: dev +$18.32; 12-hour slices +$19.26 / +$10.75 / −$7.11; 6-hour slices −$0.12 / +$8.28 / −$4.79 / −$7.51. The second half of dev loses money — the design does not pretend otherwise.
- **Bounded bad-regime losses**: on a mirrored (downtrend) copy of dev it loses −$9.25; on five zero-drift random-walk windows with dev's volatility it averages −$3.98 (worst −$19.10, best +$4.83), with max drawdown ≤1.91% — far inside the 25% guardrail. A flat race window costs on the order of $4–10, not the account.
- **2x fees still +$13.87** on dev, and every one-parameter perturbation tested stays positive (worst +$7.45 for a much later core entry; the full sensitivity table is in the build notes kept with the entry).

The honest risk is the one the numbers show: the dev profit comes mostly from one NVDAX rally. If the race window has no rally of at least +50 bps per 45 bars, the core may never fire and the sleeve alone carries the window — it needs only a dip and a bounce, and it made 24 trades on dev. If the race window is flat, expect a small loss; if it trends, expect a gain in the same band as dev.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only plus the vendored SDK).
- `vendor/makefun-bars.ts` — byte-for-byte copy of the kit SDK shim.
- `LICENSE` — MIT.
- `BUILD-NOTES.md` — the full dev statistics, candidate comparison, sensitivity checks and simulator-vs-grader reconciliation.
