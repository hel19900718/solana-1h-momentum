# Filtered momentum bot — Solana 1H Bar Paper Sprint (Dec 25 Wave 2)

Entry for make.fun competition `u-bryanphan-solana-1h-bar-paper-e74995a9`
(Solana 1H Bar Paper Sprint (Dec 25 Wave 2): Free Entry, Top 10 Paid).

## Strategy

Cross-sectional momentum, rebalanced every 12 hourly bars: hold the top 3
symbols by trailing 12-bar return, long only. A symbol is only bought when
both its 12-bar return and its 3-bar return are positive, so the bot does
not chase a symbol that rallied half a day ago but is already falling; when
no symbol passes both filters it holds cash. Fully deterministic — no clock,
no environment reads, no randomness.

Local dev-window grade (Wave 2 kit `grade-local --driver process`):
net PnL +$20.06 USDC, compliant, trades OK. The final grading window is a
different 72h forward window, so this is only a rough guide, not a promise.

## Files

- `main.ts` — the bot (runs as `node main.ts` on Node 22+)
- `vendor/makefun-bars.ts` — the kit's `agent-fun/bars-replay/v1` shim,
  byte-identical to `sdk/makefun-bars.ts` in the competition kit
- `.makefun/owner.json` — the payout wallet on the entrant's make.fun account
- `LICENSE` — MIT

## Local grading

From the unpacked competition kit:

```
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```
