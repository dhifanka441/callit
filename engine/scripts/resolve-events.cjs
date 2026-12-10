/**
 * Resolve the two Dec 4 event markets from the official figures released
 * 20:30 WIB (13:30 UTC) on 2026-12-04.
 *
 * Official figures (primary sources):
 *  - US BLS, Employment Situation — November 2026 (bls.gov, USDL-26-1747):
 *    total nonfarm payroll employment -6,000.
 *    Market: "Will US NFP on Dec 4 show +90,000 or more jobs added?"
 *    -6,000 < +90,000  =>  NO wins.
 *  - Statistics Canada, Labour Force Survey — November 2026 (statcan.gc.ca):
 *    unemployment rate 6.4% (down from 6.7%).
 *    Market: "Will Canada's unemployment rate hit 6.8% or higher Dec 4?"
 *    6.4% < 6.8%  =>  NO wins.
 *
 * Idempotent: a market already resolved is read and skipped, never
 * re-resolved. On confirm-timeout (devnet websocket breaks through this
 * VM's proxy) the signature is extracted and verified by polling HTTP
 * signature status + market state; the transaction is NEVER re-sent.
 *
 * Usage: node scripts/resolve-events.cjs
 * Writes: engine/resolve-events-results.json
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");

const MARKETS = [
  {
    key: "nfp-90k",
    name: "Will US NFP on Dec 4 show +90,000 or more jobs added?",
    marketPda: "3KJwS3n6YsbUr75NQC8A2ACz7zayZBGK9JzZ24DBaSwx",
    source: "US BLS, Employment Situation — November 2026 (bls.gov, USDL-26-1747)",
    officialFigure: "Nonfarm payroll employment -6,000",
    threshold: "+90,000 or more",
    winner: "no",
  },
  {
    key: "canada-unemp-68",
    name: "Will Canada's unemployment rate hit 6.8% or higher Dec 4?",
    marketPda: "FsgDsZWJKw3gY1pWUAoq1jbE6FsTuW84KSz3TcVPevpf",
    source: "Statistics Canada, Labour Force Survey — November 2026 (statcan.gc.ca)",
    officialFigure: "Unemployment rate 6.4% (from 6.7%)",
    threshold: "6.8% or higher",
    winner: "no",
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pollResolved(client, connection, pda, sig, label) {
  // Poll market state + signature status over HTTP until resolved/finalized.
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
  const results = { resolvedAt: new Date().toISOString(), operator: keypair.publicKey.toBase58(), markets: [] };

  for (const m of MARKETS) {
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
      throw new Error(`${m.key}: on-chain winner (${winningSide}) does not match official-figure winner (${m.winner})`);
    }
    results.markets.push({
      key: m.key,
      name: m.name,
      marketPda: m.marketPda,
      source: m.source,
      officialFigure: m.officialFigure,
      threshold: m.threshold,
      winner: m.winner,
      winningSide,
      resolveTx: sig,
      alreadyResolved,
      verifiedAt: new Date().toISOString(),
    });
  }

  const file = path.join(__dirname, "..", "resolve-events-results.json");
  fs.writeFileSync(file, JSON.stringify(results, null, 2));
  console.log("\nwrote", file);
  console.log("BOTH MARKETS RESOLVED: NFP -> NO, Canada unemployment -> NO");
})().catch((e) => {
  console.error("resolve failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
