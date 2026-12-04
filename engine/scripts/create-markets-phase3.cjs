/**
 * Phase 3: three event markets ordered by Kaka on 2026-12-04 — FOMC,
 * US CPI, and the F1 Abu Dhabi finale. Same confirmation-timeout recovery
 * as phase 2b (this VM's proxy breaks devnet websocket confirms; a create
 * that lands is recovered from its signature, never re-sent).
 *
 * Market design (researched 2026-12-04, sources in phase3-results.json):
 * - FOMC: current target range 3.75-4.00%. CME FedWatch (Dec 3-4) prices
 *   ~94% a 25bp HIKE and ~6% a larger hike, 0% hold/cut; a "will they cut"
 *   market would be a ~1% formality, so the live binary is hike vs not.
 *   Seeded 88% YES (futures ~100% hike vs model-based estimates ~81%).
 *   Ends at the statement: Dec 9, 2026, 14:00 ET = 19:00 UTC.
 * - CPI: November YoY consensus clusters at 3.7-3.8% (Street 3.8%,
 *   Cleveland Fed nowcast 3.73%, Nowflation 3.72%); October's release had
 *   no 12-month figure (Oct 2025 survey data missing), but Nov 2025 index
 *   data exists, so the November 12-month change is computable by BLS.
 *   Line set at the consensus: 3.8%, seeded 45% YES.
 *   Ends at the release: Dec 10, 2026, 08:30 ET = 13:30 UTC.
 * - F1: the drivers' title is already decided (Antonelli 427 pts vs
 *   Verstappen 316, max 25 left), so the market is on the Abu Dhabi race
 *   win for the champion and form driver (10 wins in 23 rounds, won the
 *   last race in Qatar). Seeded 40% YES.
 *   Race: Sun Dec 6, 2026, 13:00 UTC; market ends 16:00 UTC (post-race).
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

const MARKETS = [
  { key: "fomc-hike-dec9", name: "Will the Fed raise rates at the Dec 9 FOMC meeting?", endTs: Math.floor(Date.UTC(2026, 11, 9, 19, 0, 0) / 1000), initialPriceBps: 8800, depositUsdc: 200 },
  { key: "cpi-nov-38", name: "Will US CPI be 3.8% or higher year over year in Nov?", endTs: Math.floor(Date.UTC(2026, 11, 10, 13, 30, 0) / 1000), initialPriceBps: 4500, depositUsdc: 200 },
  { key: "f1-antonelli-abudhabi", name: "Will Kimi Antonelli win the Abu Dhabi Grand Prix?", endTs: Math.floor(Date.UTC(2026, 11, 6, 16, 0, 0) / 1000), initialPriceBps: 4000, depositUsdc: 200 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeName(bytes) {
  const end = bytes.indexOf(0);
  return Buffer.from(bytes.slice(0, end === -1 ? bytes.length : end)).toString("utf8");
}

async function entryFromMarket(client, pda, key, depositUsdc, createTx, recovered) {
  const mkt = await client.fetchMarket(pda);
  const s = marketState(mkt);
  return {
    entry: {
      key,
      name: decodeName(mkt.name),
      marketId: mkt.marketId.toString(),
      marketPda: pda.toBase58(),
      createTx,
      authority: mkt.authority.toBase58(),
      endTs: mkt.endTs.toNumber(),
      endIso: new Date(mkt.endTs.toNumber() * 1000).toISOString(),
      initialPriceBps: mkt.initialPriceBps,
      depositUsdc,
      yesPriceAfterCreate: s.price,
      reserveYes: s.x,
      reserveNo: s.y,
      lEff: s.lEff,
      ...(recovered ? { recoveredAfterConfirmTimeout: true } : {}),
    },
    state: s,
  };
}

async function recover(client, connection, sig, expectedName) {
  for (let i = 0; i < 40; i++) {
    const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
    if (st) {
      if (st.err) throw new Error(`create tx ${sig} failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") break;
    }
    await sleep(3000);
  }
  const { RPC_URL } = require("../lib/client.cjs");
  const resp = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }] }),
  });
  const j = await resp.json();
  if (!j.result) throw new Error(`could not fetch create tx ${sig} for recovery`);
  const keys = j.result.transaction.message.accountKeys.map((k) => new PublicKey(k));
  for (const k of keys) {
    try {
      const m = await client.fetchMarket(k);
      if (decodeName(m.name) === expectedName) return k;
    } catch { /* not a market account */ }
  }
  throw new Error(`market PDA for "${expectedName}" not found among tx accounts`);
}

(async () => {
  const { client, keypair, connection } = signingClient();
  console.log("operator:", keypair.publicKey.toBase58());
  const now = Math.floor(Date.now() / 1000);
  const out = { createdAt: new Date().toISOString(), operator: keypair.publicKey.toBase58(), markets: [], swaps: [] };

  for (const m of MARKETS) {
    const durationSecs = m.endTs - now;
    if (durationSecs < 300) throw new Error(`end time for ${m.key} already passed/too close`);
    console.log("\ncreating:", m.name, "| durationSecs:", durationSecs, "| ends:", new Date(m.endTs * 1000).toISOString());
    try {
      const res = await client.send.createMarket({
        name: m.name,
        durationSecs,
        initialPriceBps: m.initialPriceBps,
        depositUsdc: m.depositUsdc,
      });
      console.log("  marketId:", res.marketId, "| pda:", res.marketPda, "| tx:", res.signature);
      const { entry, state } = await entryFromMarket(client, new PublicKey(res.marketPda), m.key, m.depositUsdc, res.signature, false);
      console.log("  YES price after create:", state.price.toFixed(4));
      out.markets.push(entry);
    } catch (e) {
      const match = /Check signature ([1-9A-HJ-NP-Za-km-z]{32,88})/.exec(e.message || "");
      if (!match) throw e;
      const sig = match[1];
      console.log("  confirm timed out; recovering signature:", sig);
      const pda = await recover(client, connection, sig, m.name);
      const { entry, state } = await entryFromMarket(client, pda, m.key, m.depositUsdc, sig, true);
      console.log("  recovered pda:", pda.toBase58(), "| YES price after create:", state.price.toFixed(4));
      out.markets.push(entry);
    }
    // Write incrementally so a later failure never loses a created market.
    const file = path.join(__dirname, "..", "phase3-results.json");
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
  }
  console.log("\nwrote", path.join(__dirname, "..", "phase3-results.json"));
})().catch((e) => {
  console.error("create failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
