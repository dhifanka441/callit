/**
 * Recover a market entry from a create tx signature whose confirmation
 * timed out in the SDK (websocket broken through this VM's proxy).
 * Usage: node recover-market.cjs <signature> <key> <depositUsdc>
 * Prints the phase-results entry JSON for the market created by that tx.
 */
const { PublicKey } = require("@solana/web3.js");
const { readClient, RPC_URL } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

function decodeName(bytes) {
  const end = bytes.indexOf(0);
  return Buffer.from(bytes.slice(0, end === -1 ? bytes.length : end)).toString("utf8");
}

(async () => {
  const [sig, key, depositUsdc] = process.argv.slice(2);
  const { client } = readClient();
  const resp = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }] }),
  });
  const j = await resp.json();
  if (!j.result) throw new Error("tx not found: " + sig);
  const keys = j.result.transaction.message.accountKeys;
  for (const k of keys) {
    try {
      const m = await client.fetchMarket(new PublicKey(k));
      const s = marketState(m);
      const entry = {
        key,
        name: decodeName(m.name),
        marketId: m.marketId.toString(),
        marketPda: k,
        createTx: sig,
        authority: m.authority.toBase58(),
        endTs: m.endTs.toNumber(),
        endIso: new Date(m.endTs.toNumber() * 1000).toISOString(),
        initialPriceBps: m.initialPriceBps,
        depositUsdc: Number(depositUsdc),
        yesPriceAfterCreate: s.price,
        reserveYes: s.x,
        reserveNo: s.y,
        lEff: s.lEff,
        recoveredAfterConfirmTimeout: true,
      };
      console.log(JSON.stringify(entry, null, 2));
      return;
    } catch { /* not a market account */ }
  }
  throw new Error("no market account among tx accounts");
})().catch((e) => { console.error("recover failed:", e.message); process.exit(1); });
