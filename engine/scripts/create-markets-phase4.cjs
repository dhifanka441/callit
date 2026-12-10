/**
 * Phase 4: fresh batch ordered by Kaka on 2026-12-10 ("Tambahin lg market
 * call it" + "Tambahkan jg Event olahraga"). Same confirmation-timeout
 * recovery as phase 3 (VM proxy breaks devnet websocket confirms; a create
 * that lands is recovered from its signature, never re-sent).
 *
 * Design (researched 2026-12-10, sources in phase4-results.json):
 * - CoinGecko Pro live 2026-12-10 14:35 UTC: SOL $60.34, BTC $48,277.
 *   Lines for Dec 17 16:00 UTC close: SOL > $65 seeded 40% YES,
 *   BTC > $50,000 seeded 45% YES.
 * - Gold spot ~$3,773-3,790 on Dec 10 after the Fed hike; line > $3,900
 *   at Dec 18 16:00 UTC seeded 45% YES.
 * - Premier League Matchweek 15: Man City vs Chelsea Dec 12 17:30 GMT
 *   (market win prob ~62%, seeded 60% YES, ends 19:30 UTC);
 *   Liverpool vs Leeds Dec 12 15:00 GMT (win prob ~53%, seeded 55% YES,
 *   ends 17:00 UTC).
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

const MARKETS = [
  { key: "sol-above-65-dec17", name: "Will SOL close above $65 on Dec 17?", endTs: Math.floor(Date.UTC(2026, 11, 17, 16, 0, 0) / 1000), initialPriceBps: 4000, depositUsdc: 200,
    resolutionSource: "CoinGecko SOL/USD price at Dec 17, 2026 16:00 UTC (pro-api.coingecko.com simple/price)",
    resolutionCriterion: "YES if CoinGecko SOL/USD is above $65 at Dec 17, 2026 16:00 UTC; NO otherwise.",
    designNote: "CoinGecko live Dec 10 14:35 UTC: SOL $60.34 (-2.8% 24h); $65 line is +7.7% in one week, seeded 40% YES." },
  { key: "btc-above-50000-dec17", name: "Will BTC close above $50,000 on Dec 17?", endTs: Math.floor(Date.UTC(2026, 11, 17, 16, 0, 0) / 1000), initialPriceBps: 4500, depositUsdc: 200,
    resolutionSource: "CoinGecko BTC/USD price at Dec 17, 2026 16:00 UTC (pro-api.coingecko.com simple/price)",
    resolutionCriterion: "YES if CoinGecko BTC/USD is above $50,000 at Dec 17, 2026 16:00 UTC; NO otherwise.",
    designNote: "CoinGecko live Dec 10 14:35 UTC: BTC $48,277 (-2.9% 24h); $50k line is +3.6% in one week, seeded 45% YES." },
  { key: "gold-above-3900-dec18", name: "Will gold close above $3,900 on Dec 18?", endTs: Math.floor(Date.UTC(2026, 11, 18, 16, 0, 0) / 1000), initialPriceBps: 4500, depositUsdc: 200,
    resolutionSource: "Spot gold XAU/USD price at Dec 18, 2026 16:00 UTC (Kitco spot gold quote)",
    resolutionCriterion: "YES if spot gold XAU/USD is above $3,900/oz at Dec 18, 2026 16:00 UTC; NO otherwise.",
    designNote: "Spot gold ~$3,773-3,790 on Dec 10 after the Fed hike to 4.00-4.25%; $3,900 line is about +3.2% in 8 days, seeded 45% YES. Sources: 1trader.com gold price Dec 10 (Kitco $3,773), economies.com ($3,790 futures 09:00 GMT)." },
  { key: "mancity-beat-chelsea-dec12", name: "Will Manchester City beat Chelsea on Dec 12?", endTs: Math.floor(Date.UTC(2026, 11, 12, 19, 30, 0) / 1000), initialPriceBps: 6000, depositUsdc: 200,
    resolutionSource: "Official Premier League result, Manchester City vs Chelsea, Dec 12, 2026 17:30 GMT at Etihad Stadium (premierleague.com)",
    resolutionCriterion: "YES if Manchester City win the match in regular time; NO if draw or Chelsea win.",
    designNote: "Matchweek 15 fixture Dec 12 17:30 GMT; market win probabilities City 62% / draw 21% / Chelsea 18% (og.com, Dec 8); seeded 60% YES. Fixture verified sportgate.org.uk and og.com." },
  { key: "liverpool-beat-leeds-dec12", name: "Will Liverpool beat Leeds United on Dec 12?", endTs: Math.floor(Date.UTC(2026, 11, 12, 17, 0, 0) / 1000), initialPriceBps: 5500, depositUsdc: 200,
    resolutionSource: "Official Premier League result, Liverpool vs Leeds United, Dec 12, 2026 15:00 GMT at Anfield (premierleague.com)",
    resolutionCriterion: "YES if Liverpool win the match in regular time; NO if draw or Leeds win.",
    designNote: "Matchweek 15 fixture Dec 12 15:00 GMT, 3rd vs 5th; market win probabilities Liverpool 53% / draw 25% / Leeds 22% (og.com, Dec 8); seeded 55% YES. Fixture verified sportgate.org.uk and og.com." },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeName(bytes) {
  const end = bytes.indexOf(0);
  return Buffer.from(bytes.slice(0, end === -1 ? bytes.length : end)).toString("utf8");
}

async function entryFromMarket(client, pda, key, depositUsdc, createTx, recovered, extra = {}) {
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
      ...extra,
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
      const { entry, state } = await entryFromMarket(client, new PublicKey(res.marketPda), m.key, m.depositUsdc, res.signature, false, { resolutionSource: m.resolutionSource, resolutionCriterion: m.resolutionCriterion, designNote: m.designNote });
      console.log("  YES price after create:", state.price.toFixed(4));
      out.markets.push(entry);
    } catch (e) {
      const match = /Check signature ([1-9A-HJ-NP-Za-km-z]{32,88})/.exec(e.message || "");
      if (!match) throw e;
      const sig = match[1];
      console.log("  confirm timed out; recovering signature:", sig);
      const pda = await recover(client, connection, sig, m.name);
      const { entry, state } = await entryFromMarket(client, pda, m.key, m.depositUsdc, sig, true, { resolutionSource: m.resolutionSource, resolutionCriterion: m.resolutionCriterion, designNote: m.designNote });
      console.log("  recovered pda:", pda.toBase58(), "| YES price after create:", state.price.toFixed(4));
      out.markets.push(entry);
    }
    // Write incrementally so a later failure never loses a created market.
    const file = path.join(__dirname, "..", "phase4-results.json");
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
  }
  console.log("\nwrote", path.join(__dirname, "..", "phase4-results.json"));
})().catch((e) => {
  console.error("create failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
