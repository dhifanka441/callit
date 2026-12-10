/**
 * Resolve the four Call It price markets ending 8 Dec 2026 16:00 UTC.
 *
 * CoinGecko prices at exactly 2026-12-08T16:00:00Z
 * (market_chart/range point 1796745600000, fetched 2026-12-08T16:20Z;
 *  spot cross-check at 16:20:36Z: SOL 58.95, BTC 46418, ETH 1414.61):
 *  - SOL/USD 58.75903107844557  -> below $70 and below $60 => NO, NO
 *  - BTC/USD 46392.849376129205 -> below $55,000           => NO
 *  - ETH/USD 1412.4663449578543 -> below $1,700            => NO
 *
 * Idempotent: a market already resolved is read and skipped, never
 * re-resolved. On confirm-timeout (devnet websocket breaks through this
 * VM's proxy) the signature is extracted and verified by polling HTTP
 * signature status + market state; the transaction is NEVER re-sent.
 *
 * Usage: node scripts/resolve-dec8-prices.cjs
 * Writes: engine/resolve-dec8-results.json
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");

const PRICES = {
  source: "CoinGecko market_chart/range, point at 2026-12-08T16:00:00Z (1796745600000), fetched 2026-12-08T16:20Z via custom.coingecko-pro",
  spotCrossCheck: { at: "2026-12-08T16:20:36Z", solUsd: 58.95, btcUsd: 46418, ethUsd: 1414.61 },
  atClose: { solUsd: 58.75903107844557, btcUsd: 46392.849376129205, ethUsd: 1412.4663449578543 },
};

const MARKETS = [
  { key: "sol-above-70", name: "Will SOL close above $70 on Dec 8?", marketPda: "F21dLrmCDvVvNHA4v5uq82wAoBzKZqzK6bZoTGNu1L7B", marketId: "166177390870482", strike: 70, price: PRICES.atClose.solUsd, winner: "no" },
  { key: "sol-above-60", name: "Will SOL close above $60 on Dec 8?", marketPda: "8r8bQfBaARxx3nH5LHyFRrU7pHeqMGU63R2cXtcFjTCi", marketId: "23249037280256", strike: 60, price: PRICES.atClose.solUsd, winner: "no" },
  { key: "btc-above-55000", name: "Will BTC close above $55,000 on Dec 8?", marketPda: "5t1nYnhMxAAQAd9Z1eyzXz1E1s3QHamZNS2PydGHaTQL", marketId: "123233584124321", strike: 55000, price: PRICES.atClose.btcUsd, winner: "no" },
  { key: "eth-above-1700", name: "Will ETH close above $1,700 on Dec 8?", marketPda: "98cKpwzxw9kqAbaSJNWMSBGQkp6p8VcNJC8avahkTotF", marketId: "80671763962821", strike: 1700, price: PRICES.atClose.ethUsd, winner: "no" },
];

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
  const out = [];
  for (const m of MARKETS) {
    // sanity: winner must follow from price vs strike
    const implied = m.price > m.strike ? "yes" : "no";
    if (implied !== m.winner) throw new Error(`${m.key}: winner ${m.winner} inconsistent with price ${m.price} vs strike ${m.strike}`);
    const pda = new PublicKey(m.marketPda);
    console.log(`\n${m.key}: ${m.name}`);
    console.log(`  close price: ${m.price} vs strike ${m.strike} | winner: ${m.winner.toUpperCase()}`);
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
      throw new Error(`${m.key}: on-chain winner (${winningSide}) does not match price winner (${m.winner})`);
    }
    out.push({ key: m.key, name: m.name, marketPda: m.marketPda, marketId: m.marketId, strike: m.strike, closePrice: m.price, winner: m.winner, winningSide, resolveTx: sig, alreadyResolved, verifiedAt: new Date().toISOString() });
    // persist progress after each market so a later failure keeps records
    const file = path.join(__dirname, "..", "resolve-dec8-results.json");
    fs.writeFileSync(file, JSON.stringify({ resolvedAt: new Date().toISOString(), operator: keypair.publicKey.toBase58(), prices: PRICES, markets: out }, null, 2));
  }
  console.log("\nALL FOUR DEC 8 PRICE MARKETS RESOLVED: NO / NO / NO / NO");
})().catch((e) => {
  console.error("resolve failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
