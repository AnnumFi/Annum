# annum-mcp

An MCP server for Annum on Robinhood Chain: Morpho's real USDG rates, the rate curve, quotes to lock a loan's rate,
earn a fixed rate or buy a rate cap, Principal and Yield series, positions, vaults and the burn log, and unsigned transactions for the user's
wallet to sign. It holds no key and sends nothing.

```json
{ "mcpServers": { "annum": { "command": "npx", "args": ["-y", "annum-mcp"] } } }
```

Tools: `rate_board`, `market_history`, `rate_curve`, `lookback`, `wallet_loans`, `quote_lock`, `quote_earn`,
`quote_cap`, `prepare_lock`, `prepare_fixed_loan`, `prepare_earn`, `prepare_cap`, `positions`, `position`, `prepare_close`,
`prepare_settings`, `list_series`, `implied_rate`, `quote_split`, `series_positions`, `prepare_split`,
`prepare_recombine`, `prepare_redeem`, `prepare_claim_interest`, `vaults`, `burns`, `engine_status`. Amounts go in as decimal text (USDG, percent a year). It reads from the public engine at https://annumfi.fun/api/engine;
set `ANNUM_ENGINE_URL` to use your own. Full reference: https://annumfi.fun/docs/mcp.

Robinhood Chain only. MIT. Using Annum is at your own risk; nothing here is advice or a promise of any return.
