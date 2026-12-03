/** Read-path proof: list pm-AMM markets on devnet via fetchAllMarkets(443). */
const { decodeName } = require("@pm-amm/sdk");
const { readClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

(async () => {
  const { client } = readClient();
  const markets = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  let live = 0;
  console.log("total current-layout markets on devnet:", markets.length);
  for (const { publicKey, account } of markets) {
    const s = marketState(account, now);
    if (!s.resolved && !s.expired) live++;
  }
  console.log("live (unresolved, unexpired):", live);
  for (const { publicKey, account } of markets.slice(0, 5)) {
    const s = marketState(account, now);
    console.log(
      "-",
      publicKey.toBase58(),
      JSON.stringify(decodeName(account.name)),
      "YES price:",
      s.price.toFixed(4),
      "ends:",
      new Date(account.endTs.toNumber() * 1000).toISOString(),
    );
  }
})().catch((e) => {
  console.error("list failed:", e.message);
  process.exit(1);
});
