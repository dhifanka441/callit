/**
 * Resolve the Call It CPI market after the BLS November 2026 CPI release.
 *
 * Official source: BLS Consumer Price Index - November 2026, USDL-26-1764,
 * released Dec 10, 2026 08:30 ET
 * (https://www.bls.gov/news.release/archives/cpi_12102026.htm):
 * "Over the last 12 months, the all items index increased 3.7 percent
 *  before seasonal adjustment." Index level 336.040.
 * 3.7% < 3.8% threshold => NO wins.
 *
 * Idempotent: a market already resolved is read and skipped, never
 * re-resolved. On confirm-timeout (devnet websocket breaks through this
 * VM's proxy) the signature is extracted and verified by polling HTTP
 * signature status + market state; the transaction is NEVER re-sent.
 *
 * Usage: node scripts/resolve-cpi.cjs
 * Writes: engine/resolve-cpi-results.json
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");

const MARKET = {
  key: "cpi-nov-38",
  name: "Will US CPI be 3.8% or higher year over year in Nov?",
  marketPda: "GDYFqE43EoypZToEvGWpm4atcLLqnaCPzqFVcDdhyQWS",
  marketId: "134155124881555",
  source: "BLS Consumer Price Index - November 2026, USDL-26-1764, Dec 10, 2026 (bls.gov/news.release/archives/cpi_12102026.htm)",
  officialFigure: "CPI-U all items increased 3.7 percent over the last 12 months before seasonal adjustment (index level 336.040)",
  threshold: "3.8%",
  winner: "no",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pollResolved(client, connection, pda, sig, label) {
  for (let i = 0; i < 60; i++) {
    try {
      const acct = await client.fetchMarket(pda);
      if (acct && acct.resolved) return acct;
    } catch { /* transient read failure; keep polling */ }
    if (sig) {
      try {
        const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
        if (st && st.err) throw new Error(`${label}: resolve tx ${sig} failed on-chain: ${JSON.stringify(st.err)}`);
      } catch (e) {
        if (e.message.startsWith(label)) throw e;
      }
    }
    await sleep(3000);
  }
  throw new Error(`${label}: market not resolved after ~3 min of polling (sig ${sig || "none"})`);
}

(async () => {
  const { client, keypair, connection } = signingClient();
  console.log("operator:", keypair.publicKey.toBase58());
  const m = MARKET;
  const pda = new PublicKey(m.marketPda);
  console.log(`\n${m.key}: ${m.name}`);
  console.log(`  official: ${m.officialFigure} | threshold: ${m.threshold} | winner: ${m.winner.toUpperCase()}`);
  const before = await client.fetchMarket(pda);
  if (!before) throw new Error(`market not found: ${m.marketPda}`);
  console.log(`  before: resolved=${before.resolved} winningSide=${before.winningSide} endTs=${new Date(before.endTs.toNumber() * 1000).toISOString()}`);
  if (before.authority && !before.authority.equals(keypair.publicKey)) {
    throw new Error(`${m.key}: operator is not the resolution authority`);
  }

  let sig = null;
  let alreadyResolved = false;
  if (before.resolved) {
    alreadyResolved = true;
    console.log("  already resolved on-chain; skipping send.");
  } else {
    try {
      sig = await client.send.resolveMarket(pda, m.winner);
      console.log("  resolveMarket returned sig:", sig);
    } catch (e) {
      const match = /signature ([1-9A-HJ-NP-Za-km-z]{32,88})/.exec(e.message || "");
      if (match) {
        sig = match[1];
        console.log("  confirm timed out; tx signature recovered:", sig);
      } else {
        throw new Error(`${m.key}: resolveMarket failed with no recoverable signature: ${e.message}`);
      }
    }
  }

  const after = await pollResolved(client, connection, pda, sig, m.key);
  const winningSide = after.winningSide; // 1=YES, 2=NO
  const expectedSide = m.winner === "yes" ? 1 : 2;
  console.log(`  after: resolved=${after.resolved} winningSide=${winningSide} (${winningSide === 1 ? "YES" : "NO"})`);
  if (winningSide !== expectedSide) {
    throw new Error(`${m.key}: on-chain winner (${winningSide}) does not match BLS winner (${m.winner})`);
  }

  const results = {
    resolvedAt: new Date().toISOString(),
    operator: keypair.publicKey.toBase58(),
    markets: [{
      key: m.key,
      name: m.name,
      marketPda: m.marketPda,
      marketId: m.marketId,
      source: m.source,
      officialFigure: m.officialFigure,
      threshold: m.threshold,
      winner: m.winner,
      winningSide,
      resolveTx: sig,
      alreadyResolved,
      verifiedAt: new Date().toISOString(),
    }],
  };
  const file = path.join(__dirname, "..", "resolve-cpi-results.json");
  fs.writeFileSync(file, JSON.stringify(results, null, 2));
  console.log("\nwrote", file);
  console.log("CPI MARKET RESOLVED: NO (3.7% < 3.8%)");
})().catch((e) => {
  console.error("resolve failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
