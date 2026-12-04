/**
 * Phase 2: add four more Call It markets on devnet (BTC, ETH, NFP, Canada
 * unemployment), each seeded with 200 mUSDC, operator = resolution authority.
 *
 * Strikes/initial prices set from CoinGecko spot on 2026-12-04 (~01:12 UTC):
 * BTC $53,517 (strike $55,000 is +2.8% away → seed 35% YES), ETH $1,619.15
 * (strike $1,700 is +5.0% away → seed 30% YES). NFP: consensus near +90k for
 * today's 13:30 UTC BLS print → seed 55% YES. Canada unemployment: last print
 * 6.7%, market question is >= 6.8% → seed 25% YES.
 *
 * BTC/ETH resolve Dec 8, 2026 16:00 UTC from the CoinGecko close (same rule
 * as the SOL markets). NFP/Canada resolve from today's official prints
 * (BLS / Statistics Canada, 13:30 UTC); markets end 15:00 UTC today.
 *
 * Guards: refuses if operator SOL < 0.5 or mUSDC < 800.
 */
const fs = require("fs");
const path = require("path");
const { LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { signingClient, MUSDC_MINT } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

const END_CRYPTO = Math.floor(Date.UTC(2026, 11, 8, 16, 0, 0) / 1000); // 8 Dec 2026, 16:00 UTC
const END_TODAY = Math.floor(Date.UTC(2026, 11, 4, 15, 0, 0) / 1000); // 4 Dec 2026, 15:00 UTC

const MARKETS = [
  { key: "btc-above-55000", name: "Will BTC close above $55,000 on Dec 8?", endTs: END_CRYPTO, initialPriceBps: 3500, depositUsdc: 200 },
  { key: "eth-above-1700", name: "Will ETH close above $1,700 on Dec 8?", endTs: END_CRYPTO, initialPriceBps: 3000, depositUsdc: 200 },
  { key: "nfp-90k", name: "Will the US jobs report on Dec 4 show +90,000 or more jobs added (NFP)?", endTs: END_TODAY, initialPriceBps: 5500, depositUsdc: 200 },
  { key: "canada-unemp-68", name: "Will Canada's unemployment rate print at 6.8% or higher on Dec 4?", endTs: END_TODAY, initialPriceBps: 2500, depositUsdc: 200 },
];

(async () => {
  const { client, keypair, connection } = signingClient();
  const sol = (await connection.getBalance(keypair.publicKey)) / LAMPORTS_PER_SOL;
  console.log("operator:", keypair.publicKey.toBase58(), "| SOL:", sol);
  if (sol < 0.5) {
    console.error("ABORT: operator needs >= 0.5 devnet SOL for rent+fees.");
    process.exit(2);
  }
  const ata = await getAssociatedTokenAddress(MUSDC_MINT, keypair.publicKey);
  const acct = await getAccount(connection, ata);
  const musdc = Number(acct.amount) / 1e6;
  console.log("mUSDC:", musdc);
  if (musdc < 800) {
    console.error("ABORT: operator needs >= 800 mUSDC to seed four markets. Claim the faucet first.");
    process.exit(2);
  }
  const now = Math.floor(Date.now() / 1000);

  const out = { createdAt: new Date().toISOString(), operator: keypair.publicKey.toBase58(), markets: [], swaps: [] };
  for (const m of MARKETS) {
    const durationSecs = m.endTs - now;
    if (durationSecs < 300) throw new Error(`end time for ${m.key} already passed/too close`);
    console.log("\ncreating:", m.name, "| durationSecs:", durationSecs, "| ends:", new Date(m.endTs * 1000).toISOString());
    const res = await client.send.createMarket({
      name: m.name,
      durationSecs,
      initialPriceBps: m.initialPriceBps,
      depositUsdc: m.depositUsdc,
    });
    console.log("  marketId:", res.marketId, "| pda:", res.marketPda, "| tx:", res.signature);
    const mkt = await client.fetchMarket(res.marketPda);
    const s = marketState(mkt);
    const entry = {
      key: m.key,
      name: m.name,
      marketId: res.marketId,
      marketPda: res.marketPda,
      createTx: res.signature,
      authority: mkt.authority.toBase58(),
      endTs: mkt.endTs.toNumber(),
      endIso: new Date(mkt.endTs.toNumber() * 1000).toISOString(),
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
  const file = path.join(__dirname, "..", "phase2-results.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log("\nwrote", file);
})().catch((e) => {
  console.error("create failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
