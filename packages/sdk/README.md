# annum-sdk

Typed client for Annum on Robinhood Chain: Morpho's real USDG rates, the rate curve, quotes to lock a rate, earn a
fixed rate or buy a rate cap, Principal and Yield series with their implied fixed rate, positions, and unsigned
transactions for every action. Exact integer arithmetic that
matches the contracts. One dependency: viem.

```ts
import { Annum, formatRate } from "annum-sdk";

// reads from the public engine at https://annumfi.fun/api/engine; pass { engineUrl } to use your own
const annum = new Annum();
const { rows } = await annum.board();
console.log(rows.map((r) => `${r.collateral.symbol} ${formatRate(BigInt(r.borrowApr))}`));

// read a market's rate straight from the chain, no engine
const rate = await annum.readRate(rows[0].id as `0x${string}`);

// Principal and Yield: split a deposit, then claim, recombine, or redeem at maturity
const { series } = await annum.series();
const txs = await annum.prepareSplit({ series: series[0].address, amount: 10_000_000_000n, wallet: "0x..." });
```

Full reference: https://annumfi.fun/docs/sdk. Robinhood Chain only (chain id 4663). MIT. Using Annum is at your own
risk; nothing here is advice or a promise of any return.
