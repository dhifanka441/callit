/** Probe candidate accounts from a create tx to find the market PDA. */
const { PublicKey } = require("@solana/web3.js");
const { readClient } = require("../lib/client.cjs");

const CANDIDATES = process.argv.slice(2);
(async () => {
  const { client } = readClient();
  for (const c of CANDIDATES) {
    try {
      const m = await client.fetchMarket(new PublicKey(c));
      console.log(c, "=> MARKET name:", JSON.stringify(m.name), "| authority:", m.authority.toBase58(), "| endTs:", new Date(m.endTs.toNumber() * 1000).toISOString());
    } catch (e) {
      console.log(c, "=> not a market (" + e.message.slice(0, 60) + ")");
    }
  }
})().catch((e) => { console.error("probe failed:", e.message); process.exit(1); });
