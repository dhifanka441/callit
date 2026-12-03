/**
 * Phase 1: create the two Call It launch markets on devnet and seed them.
 *
 * Resolution rule (disclosed in the UI later): the operator resolves each
 * market from the CoinGecko SOL/USD price at endTs. Strikes/initial prices
 * were set from CoinGecko spot on 2026-12-03 (~$66.36): $70 is +5.5% away
 * (seed 36% YES), $60 is -9.6% away (seed 72% YES) — neither is a 1%/99%
 * formality market.
 *
 * Guard: refuses to send anything if the operator holds < 0.3 SOL
 * (two market creations cost roughly 0.05 SOL each in rent + fees).
 */
const fs = require("fs");
const path = require("path");
const { LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

const END_TS = Math.floor(Date.UTC(2026, 11, 8, 16, 0, 0) / 1000); // 8 Dec 2026, 16:00 UTC
const MARKETS = [
  { key: "sol-above-70", name: "Will SOL close above $70 on Dec 8?", initialPriceBps: 3600, depositUsdc: 200 },
  { key: "sol-above-60", name: "Will SOL close above $60 on Dec 8?", initialPriceBps: 7200, depositUsdc: 200 },
];

(async () => {
  const { client, keypair, connection } = signingClient();
  const sol = (await connection.getBalance(keypair.publicKey)) / LAMPORTS_PER_SOL;
  console.log("operator:", keypair.publicKey.toBase58(), "| SOL:", sol);
  if (sol < 0.3) {
    console.error("ABORT: operator needs >= 0.3 devnet SOL for rent+fees. Fund it first (see README Phase 1 status).");
    process.exit(2);
  }
  const now = Math.floor(Date.now() / 1000);
  const durationSecs = END_TS - now;
  if (durationSecs < 300) throw new Error("end time already passed/too close");
  console.log("durationSecs:", durationSecs, "| ends:", new Date(END_TS * 1000).toISOString());

  const out = { createdAt: new Date().toISOString(), operator: keypair.publicKey.toBase58(), markets: [] };
  for (const m of MARKETS) {
    console.log("\ncreating:", m.name);
    const res = await client.send.createMarket({
      name: m.name,
      durationSecs,
      initialPriceBps: m.initialPriceBps,
      depositUsdc: m.depositUsdc,
    });
    console.log("  marketId:", res.marketId, "| pda:", res.marketPda, "| tx:", res.signature);
    const acct = await client.fetchMarket(res.marketPda);
    const s = marketState(acct);
    const entry = {
      key: m.key,
      name: m.name,
      marketId: res.marketId,
      marketPda: res.marketPda,
      createTx: res.signature,
      authority: acct.authority.toBase58(),
      endTs: acct.endTs.toNumber(),
      endIso: new Date(acct.endTs.toNumber() * 1000).toISOString(),
      initialPriceBps: m.initialPriceBps,
      depositUsdc: m.depositUsdc,
      yesPriceAfterCreate: s.price,
      reserveYes: s.x,
      reserveNo: s.y,
      lEff: s.lEff,
    };
    console.log("  YES price after create:", s.price.toFixed(4), "| reserves YES/NO:", s.x.toFixed(0), "/", s.y.toFixed(0));
    out.markets.push(entry);
  }
  const file = path.join(__dirname, "..", "phase1-results.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log("\nwrote", file);
})().catch((e) => {
  console.error("create failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
