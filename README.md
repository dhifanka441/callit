# Call It (working name)

A prediction market on Solana, built on the Predict
**pm-AMM** program — markets list, YES/NO prices shown as probabilities,
buy/sell outcome tokens, market pages with price history, create → trade →
resolve → claim, end to end.

Built for the Solana Foundation **"Perps and Prediction Markets"**
hackathon (hackathons.solana.com), main track. Build window 1–8 Dec 2026;
submissions close **8 Dec 2026, 16:00 ET (9 Dec 04:00 WIB)**. Everything in
this repo was built during the hackathon window.

## How it works

- **Engine:** the open pm-AMM program (Paradigm pm-AMM, Moallemi &
  Robinson 2024) — program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`,
  driven through the official TypeScript SDK `@pm-amm/sdk`.
- **Collateral:** mock USDC (mUSDC) on **devnet** —
  mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`, 6 decimals.
  Devnet funds have no real value; the app labels them as test funds.
- **Prices for market design & resolution:** CoinGecko (SOL/USD).
- **Resolution (disclosed, centralised):** pm-AMM has no oracle. Whoever
  creates a market is its resolution authority and resolves it manually
  after expiry. For Call It markets the authority is the operator key
  below, resolving from the CoinGecko SOL/USD price at the market's end
  time. The UI states this plainly — no hidden hands.

## Repo layout

- `engine/` — Node (CJS) scripts that operate the markets on devnet.
  - `lib/client.cjs` — signing/read client construction (canonical
    hackathon-kit pattern).
  - `lib/pmmath.cjs` — port of the official `pm-amm-helpers.ts`
    (`marketState` / `quoteSwap` / `minOutput`). Required for correct
    quotes: stored reserves are stale by `lastAccrualTs`, and naive quotes
    fail on-chain with `SlippageExceeded (6007)`.
  - `scripts/balances.cjs`, `list-markets.cjs`, `create-markets.cjs`,
    `swap-test.cjs`, `market-state.cjs`.
- `site/` — the front end (Phase 2, below). `src/` is bundled by esbuild
  into `assets/app.js`; everything else is static.
- `.keys/` — the **devnet-only throwaway** operator keypair (gitignored,
  mode 600, never committed). Devnet only: the same program ID exists on
  mainnet with real USDC — never reuse this key there.

## Phase 1 — technical proof (2026-12-03)

Goal: prove the full loop on devnet before any front end exists.

### Proven ✅

- **SDK surface read from the installed package** (`@pm-amm/sdk@0.2.0`:
  `llms.txt` + dist typings), not assumed. All Phase 1/2 functions exist on
  the live client object: `send.createMarket`, `send.swap`,
  `send.depositLiquidity`, `send.resolveMarket`, `send.claimWinnings`,
  `send.redeemPair`, plus the `ix.*` builders.
- **Operator wallet created** (devnet throwaway):
  `GwB3uYC2vjqb8WcnUgWHJDkt1BFtofxDmVTEDaz9acaE`
- **mUSDC funded:** 1,000 mUSDC via the official faucet API
  (`POST pm-amm-devnet.vercel.app/api/faucet`), tx
  `2Af52H29rvNTCsrgyrg1Pouq8GjWwQ4nESkQhuuQiq1LDhVXCHznMFQ6v7YN6Yb46GkniRHnGB11Me5AVV2x6Qgc`,
  balance verified on-chain (ATA `HQfLGP6CtadEtX7QZNYoASzRR3FM829TDnf8BB7CaTBt`).
- **Read path live:** `fetchAllMarkets(443)` decodes 5,110 current-layout
  markets on devnet; accrual-adjusted YES prices computed with the official
  math (e.g. "MSFTx above $500 at Dec 4 21:00 UTC?" → 0.7952).

### Launch markets — created, seeded, traded ✅ (2026-12-03)

Strikes/initial prices set from CoinGecko spot on 2026-12-03
(SOL **$66.36**, BTC $51,627). Both end **8 Dec 2026, 16:00 UTC**;
resolution = CoinGecko SOL/USD at end time. Seed: 200 mUSDC each.

| Market | Question | Seed YES price | Rationale |
|---|---|---|---|
| A | Will SOL close above **$70** on Dec 8? | 36% | strike +5.5% above spot |
| B | Will SOL close above **$60** on Dec 8? | 72% | strike −9.6% below spot |

Neither is a 1%/99% formality market. Full machine-readable record:
`engine/phase1-results.json`.

**Funding unblock:** the operator started at 0 SOL (cluster RPC faucet
closed — HTTP 410; pm-AMM faucet SOL drip dry). Kaka funded it manually
via the faucet.solana.com web faucet → **10 devnet SOL** landed
(2026-12-03 ~20:20 UTC), and the loop below ran immediately.

**Market A — "Will SOL close above $70 on Dec 8?"**
- Market PDA `F21dLrmCDvVvNHA4v5uq82wAoBzKZqzK6bZoTGNu1L7B`
  (id `166177390870482`), authority = operator.
- Create+seed tx (finalized, slot 529142220):
  `gFqofKNcDjmuhGbMweSoMMemvhSZsuBr65tDqYFfP1yRCxacZR7SoLb8CF3oXetMTSJedMC6oKFiyvACQcXNxXr`
- YES price after create: **0.3600** (exactly the 36% seed).

**Market B — "Will SOL close above $60 on Dec 8?"**
- Market PDA `8r8bQfBaARxx3nH5LHyFRrU7pHeqMGU63R2cXtcFjTCi`
  (id `23249037280256`), authority = operator.
- Create+seed tx (finalized):
  `5Yu9EiiGShPN1hEhZtvoXZHSvpGGqbE1t3XjiSNh13ZDz5cqhVerirCXc4eHQSSD4jWwSAT9oqyEQBJ16iEL7mbc`
- YES price after create: **0.7200** (exactly the 72% seed).

**Test swaps — one real 10 mUSDC buy each way per market** (official
quote math for min-output; every tx finalized, `err: null`):

| Market | Direction | YES price before → after | Tx |
|---|---|---|---|
| A | buy YES | 0.3600 → 0.3899 | `51fUbXTF5xfdc5YADCheu6YQE6AYjwe9kLAjLrpX2os4EtuPyGaJZV7EAa6keRsnFgahddmUHchaUSmJCNWuzFY4` |
| A | buy NO | 0.3899 → 0.3717 | `uDA5XpnRJMracDjggNyQYQ2cjqCFq4NykMM1t79vbfRKe2K9bUymf7Tm1ruAJUkJWBdSKny6gWnvmjYmxS7pr1B` |
| B | buy YES | 0.7200 → 0.7369 | `4SGj6HVjVoo87dHg8ig16PbRRc1g9oXBHuHrDx7qQ2a6zSD6RczTuaPiKMiyW4iR21zCk5DzozdXhPAPyk89wBt4` |
| B | buy NO | 0.7369 → 0.6927 | `2eAwHJAUR7uTfN8fS8XFvqQ5FXRoddoLQTDYzskidDuqFBNRMNj4ifp6G1DwRbNk4wrc8FaK8r6DuRqax1mbZqUE` |

Operator outcome-token balances after the swaps — A: YES 26.1405 /
NO 15.8267; B: YES 13.4527 / NO 34.3949 (received amounts match the
pre-trade quotes to 4 dp). Read-back via `scripts/market-state.cjs`:
both markets unresolved, `winningSide 0`, authority == operator,
endTs 2026-12-08T16:00:00Z. Operator wallet after Phase 1:
**9.9414 SOL / 560.4 mUSDC**.

**Environment note (Phase 2 engine work on this VM):** websocket
confirmations fail through the VM's egress proxy (TLS interception —
`ws error: write EPROTO … wrong version number`), so SDK `send.*` calls
throw "not confirmed in 30.00 seconds" **even though the transactions
land and finalize**. The Phase 1 loop was completed by confirming every
send via HTTP `getSignatureStatuses` polling instead; on-chain state was
verified after each step (`getSignaturesForAddress` shows exactly one
create tx per market — no duplicates from the retries).

### Market expansion — four more markets ✅ (2026-12-04)

Four more operator-created markets, seeded 200 mUSDC each, added so the
home grid covers crypto prices and today's macro prints. Strikes/initial
prices set from CoinGecko spot on 2026-12-04 ~01:12 UTC (BTC **$53,517**,
ETH **$1,619.15**). Full machine-readable record:
`engine/phase2-results.json`.

| Market | Question (on-chain name) | Seed YES | Ends |
|---|---|---|---|
| C | Will BTC close above **$55,000** on Dec 8? | 35% | 8 Dec 2026, 16:00 UTC |
| D | Will ETH close above **$1,700** on Dec 8? | 30% | 8 Dec 2026, 16:00 UTC |
| E | Will US NFP on Dec 4 show **+90,000** or more jobs added? | 55% | 4 Dec 2026, 15:00 UTC |
| F | Will Canada's unemployment rate hit **6.8%** or higher Dec 4? | 25% | 4 Dec 2026, 15:00 UTC |

On-chain names for E and F are shortened: the program caps market names
at 64 bytes. E/F resolve from the official prints (BLS Employment
Situation / Statistics Canada LFS, both 4 Dec 13:30 UTC); C/D resolve
like A/B, from the CoinGecko close at end time.

- **C** — PDA `5t1nYnhMxAAQAd9Z1eyzXz1E1s3QHamZNS2PydGHaTQL`
  (id `123233584124321`), create+seed tx
  `2StSYhGUiAZkkiW67Hnimr8Erbrucafn2tLtquE1NnDV7wFKxcLchtUXuGEdER2d89SboScstrzzghgAcaoj5nqE`,
  YES after create **0.3500**. Test swap: 10 mUSDC → YES, price
  0.3500 → 0.3813, tx
  `3co77YUUESrx7fvK4NodMUVZU5o7TypirMCr5ddpY7tVEebeaTdQZizP1Yayk8t3ZiCTSurfuUuruhZDQd3Aha91`.
- **D** — PDA `98cKpwzxw9kqAbaSJNWMSBGQkp6p8VcNJC8avahkTotF`
  (id `80671763962821`), create+seed tx
  `4wNRbufpy6sLw4pCHke1TeLczrtCEx4dwndCa5SfBHyBqbZzPCgV1EBNopQ4kVZWSvBXZdptyBihKoyKUHDhdzT5`,
  YES after create **0.3000**.
- **E** — PDA `3KJwS3n6YsbUr75NQC8A2ACz7zayZBGK9JzZ24DBaSwx`
  (id `58859560415476`), create+seed tx
  `btN75Ku6QKrrd5w5mzinwjojtDrP7iJcpGam3eBEHSib33ixRtRChKVScTtomCJTK4u7giSL6GHXDkLGzojT2b5`,
  YES after create **0.5500**.
- **F** — PDA `FsgDsZWJKw3gY1pWUAoq1jbE6FsTuW84KSz3TcVPevpf`
  (id `132795850900487`), create+seed tx
  `5iX9WgqV3dyjdZRLLY3Ta8rtjzk9bEQAUE4WiiH27pa7wC9P6Dts3pBzLaPKkQDEpHw1k1McKBoGJu4YgFeWWnnG`,
  YES after create **0.2500**.

All four creations hit the same websocket-confirm timeout described
below and were recovered/verified via HTTP status polling — exactly one
create tx per market, no duplicates. The operator first claimed
1,000 mUSDC from the pm-AMM faucet (tx
`61SFV9eY3a9cd879y2MW64nM9HwepVHStdgbwnpLEjq5Cg8AdHPtXj36VKCaGtsZxUAGgVkvBxPMSvx6R8bMNs38`)
to cover the 800 mUSDC of new seed.

### Event markets — FOMC, CPI, F1 ✅ (2026-12-04)

Three more operator-created markets, seeded 200 mUSDC each, on the
macro/sport events of the coming week. Full machine-readable record:
`engine/phase3-results.json`.

| Market | Question (on-chain name) | Seed YES | Ends |
|---|---|---|---|
| G | Will **Kimi Antonelli** win the Abu Dhabi Grand Prix? | 40% | 6 Dec 2026, 16:00 UTC |
| H | Will the **Fed raise rates** at the Dec 9 FOMC meeting? | 88% | 9 Dec 2026, 19:00 UTC |
| I | Will US **CPI** be **3.8%** or higher year over year in Nov? | 45% | 10 Dec 2026, 13:30 UTC |

Design notes (researched 2026-12-04):

- **G** — the 2026 drivers' title was already decided before the finale
  (Antonelli 427 pts vs Verstappen 316, with max 25 left), so the market
  is on the Abu Dhabi race win. Antonelli won 10 of 23 rounds, including
  the last race in Qatar. Resolves from the official Formula 1 race
  results (Dec 6, race start 13:00 UTC).
- **H** — the current target range is 3.75–4.00%, and CME FedWatch
  (Dec 3–4) priced ~94% a 25bp **hike** and ~6% a larger hike, with 0%
  on hold/cut — so the live binary is hike vs no-hike, not cut vs hold.
  Resolves from the FOMC statement (federalreserve.gov, Dec 9, 14:00 ET):
  YES if the target range is raised above 3.75–4.00%.
- **I** — November YoY consensus clustered at 3.7–3.8% (Street 3.8%,
  Cleveland Fed nowcast 3.73%, Nowflation 3.72%), so the line sits at the
  consensus. Resolves from the BLS CPI release (Dec 10, 08:30 ET): YES
  if the 12-month CPI-U change for November 2026 is 3.8% or higher.

- **G** — PDA `EE8wGiwLNjZzKjSBsEpMSYTV7QthzuYmLWjfJV1FFtXf`
  (id `154466301014147`), create+seed tx
  `4ZKV9G3XSNmYZb7x1r9ArYWqBErAb5AcGT1mmxtV8pGwy9URiJoP9KnNNQTv5NZJBk11NtTKuXjoZCJURa8bqnir`,
  YES after create **0.4000**.
- **H** — PDA `2Dt96jN8eKR3p8RQgoCTygNAaAfQ42vSng7yQ5T17BbV`
  (id `25068229388965`), create+seed tx
  `2C4nkmocBb6eoCLh9k6QXXKUcxaeSZnDN1r25yK7z1FpopwCEy3pKpzKoNTrMUBWzfaepPP3wR1V1ptBwWNJ7KPj`,
  YES after create **0.8800**. Test swap: 10 mUSDC → YES, price
  0.8800 → 0.8931, tx
  `5u3eL7dNFeKPuZFwFrYsEJkWugKTaB2yWQD2SK1KZJKyS54XYZUc3Kmk3pib7oFxiXSFwsU3Q9EtbczRxiRe8oLP`.
- **I** — PDA `GDYFqE43EoypZToEvGWpm4atcLLqnaCPzqFVcDdhyQWS`
  (id `134155124881555`), create+seed tx
  `4gUcAwMYmawfRoBH21nW85TSpoWV7eUtYckQ6EHKR6KbzhNoyh6hjA3Enum5TohXkyL6ZsuuVknnbs58CEwKytiv`,
  YES after create **0.4500**.

All three creations hit the same websocket-confirm timeout and were
recovered/verified via HTTP status polling — exactly one create tx per
market, no duplicates. The operator first claimed another 1,000 mUSDC
from the pm-AMM faucet (tx
`61SxNideSEbmYCvoZgCgNffV5QyWoqjJDUKRYbPRWsAccrU5bbMN5JiVirA21FjascQeShyuvKgMUHBGntNaeone`)
to cover the 600 mUSDC of new seed plus the test swap.

### Resolve + claim (Phase 2 surface, verified by inspection)

- `client.send.resolveMarket(market, "yes" | "no")` — **authority-only**,
  callable only after `endTs`. The authority is the market creator: for
  Call It markets, the operator key above. Centralised and manual — the
  UI must (and will) disclose this.
- `client.send.claimWinnings(market)` — after resolution, each winning
  token redeems 1 mUSDC. `market.winningSide`: 0 unresolved, 1 YES, 2 NO.
- `engine/scripts/market-state.cjs` re-checks all of this against a live
  market account (authority == operator, decoded reserves, vault balance)
  as soon as the first market exists.

## Phase 2 — front end (built 2026-12-04)

`site/` is a fully client-side app (no server, no custody, no API keys),
styled after Kaka's reference in Call It's own identity: paper background,
deep-green featured panel for the single biggest market on top, a
grid of market cards below, plus market pages, a trade panel, create /
resolve / claim surfaces, **My predictions** (positions) and a
**History** view.

### Architecture verdict (tested first, per Kaka's rule)

**The SDK runs entirely in the browser — no signing service needed.**
`site/src/probe.js` is the bundling probe: esbuild bundles
`@pm-amm/sdk` + `@anchor-lang/core` + web3.js (with a Buffer inject and
`process`/`fs` aliases for anchor's Node-only `NodeWallet.local`), and in
headless Chromium the bundle constructed both the read-only client and a
signing client (`PmAmmClient.fromProvider`, the SDK's documented
wallet-adapter route), fetched a live market, and quoted a swap matching
the Node engine exactly (10 mUSDC → 36.58 YES, 2% fee). Rebuild the probe
with `npm run build:probe` in `site/`.

- **Reads:** keyless from the deployed page — one batched
  `getMultipleAccountsInfo` per poll (market accounts decoded locally via
  the SDK coder, verified byte-identical to `fetchMarket`), vault
  balances parsed from the same batch. Poll every 20 s (Phase 1 found the
  public devnet RPC rate-limits hard).
- **Signing:** the visitor's own wallet — Phantom / Solflare / Backpack
  via an AnchorProvider-shaped adapter, or an **instant demo wallet**
  (in-browser keypair, localStorage) that claims 1,000 test USDC from the
  pm-AMM faucet API (CORS-open, verified live from the page). The SDK's
  `send.*` builds ATA-creation instructions itself.
- **Price history:** the pm-AMM stores none, so the app snapshots the
  live price on every poll (sessionStorage) and charts the snapshots;
  the chart says so.
- **History view:** trades made in Call It are recorded on-device
  instantly; a chain scan additionally reconstructs the wallet's recent
  pm-AMM trades from token-balance deltas — bounded to the wallet's last
  25 signatures, cached, and labelled with exactly those limits in the UI.
- **Claim:** a first-class surface — when a market resolves, holders of
  winning shares get a Claim action (market page + My predictions) paying
  $1 per share, with the centralised-resolution disclosure beside it.
- **Finished predictions:** My predictions is split into *Open positions*
  and *Finished predictions*. Finished lists every resolved market where
  the connected wallet still holds YES/NO tokens — question, both sides
  with share counts and won/lost tags, the outcome, the payout (winning
  shares × $1), claim status, and a working Claim button when unclaimed
  (the same `claimWinnings` pipeline). Claiming burns the shares, so
  claimed markets move to an *Already claimed* list sourced from
  on-device claim records merged with the History chain scan. The bounds
  are stated in the UI, same as History: a position sold out before
  resolution leaves no tokens and cannot be shown, and the
  already-claimed list can be incomplete. Verified end-to-end in
  Chromium against a purpose-built resolved devnet market
  (`engine/finish-test-results.json`, screenshots
  `previews/finished-predictions.png` and
  `previews/finished-predictions-after-claim.png`): the demo wallet held
  42.75 YES (won) + 12.97 NO (lost) in a market resolved YES, clicked
  Claim inside the Finished view, and received exactly 42.749778 mUSDC
  on-chain (tx `3HQY2nYo…fmLVCGtCR`); its YES and NO balances both went
  to zero and the market moved to Already claimed.

### Current state

- Home / detail / create / predictions / history all render live devnet
  data today (screenshots in `previews/`). The trade pipeline is proven
  end-to-end up to fee payment: a funded demo wallet's swap was built,
  signed in-browser, and rejected by chain simulation **only** for lack
  of fee SOL — the same dry-faucet blocker as Phase 1.
- **Config:** `site/src/config.js` lists markets by address. It currently
  points at 6 stand-in markets (live devnet markets by other pm-AMM
  testers, flagged `standins: true` and disclosed on the home page).
  When the operator's SOL lands and `engine/scripts/create-markets.cjs`
  runs, swap the list to the Call It market addresses and set
  `standins: false` — nothing else changes.
- Build: `cd site && npm install && npm run build` → `assets/app.js`
  (728 KB minified), served statically like our other projects.
