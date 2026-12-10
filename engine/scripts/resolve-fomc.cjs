/**
 * Resolve the Call It FOMC market after the Dec 9, 2026 FOMC announcement.
 *
 * Official source: Federal Reserve FOMC statement, Dec 9, 2026
 * (https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm):
 * "The Committee decided to raise the target range for the federal funds
 *  rate by 1/4 percentage point to 4 to 4-1/4 percent" (12-0 vote).
 * Previous range 3.75-4.00% -> new range 4.00-4.25% is higher => YES wins.
 *
 * Idempotent: a market already resolved is read and skipped, never
 * re-resolved. On confirm-timeout (devnet websocket breaks through this
 * VM's proxy) the signature is extracted and verified by polling HTTP
 * signature status + market state; the transaction is NEVER re-sent.
 *
 * Usage: node scripts/resolve-fomc.cjs
 * Writes: engine/resolve-fomc-results.json
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");

const MARKET = {
  key: "fomc-hike-dec9",
  name: "Will the Fed raise rates at the Dec 9 FOMC meeting?",
  marketPda: "2Dt96jN8eKR3p8RQgoCTygNAaAfQ42vSng7yQ5T17BbV",
  marketId: "25068229388965",
  source: "Federal Reserve FOMC statement, Dec 9, 2026 (federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm)",
  officialFigure: "Raised target range by 1/4 percentage point to 4 to 4-1/4 percent (12-0 vote)",
  previousRange: "3.75-4.00%",
  newRange: "4.00-4.25%",
  winner: "yes",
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
  console.log(`  official: ${m.officialFigure} | ${m.previousRange} -> ${m.newRange} | winner: ${m.winner.toUpperCase()}`);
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
    throw new Error(`${m.key}: on-chain winner (${winningSide}) does not match statement winner (${m.winner})`);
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
      previousRange: m.previousRange,
      newRange: m.newRange,
      winner: m.winner,
      winningSide,
      resolveTx: sig,
      alreadyResolved,
      verifiedAt: new Date().toISOString(),
    }],
  };
  const file = path.join(__dirname, "..", "resolve-fomc-results.json");
  fs.writeFileSync(file, JSON.stringify(results, null, 2));
  console.log("\nwrote", file);
  console.log("FOMC MARKET RESOLVED: YES (4.00-4.25%)");
})().catch((e) => {
  console.error("resolve failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
