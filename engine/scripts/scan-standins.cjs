/**
 * Scan live devnet pm-AMM markets and rank by vault (pool) size, to pick
 * stand-in markets for front-end development/screenshots while Call It's
 * own markets wait on the devnet SOL unblock. Read-only.
 */
const { decodeName } = require("@pm-amm/sdk");
const { readClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

(async () => {
  const { client, connection } = readClient();
  const markets = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const live = markets.filter(({ account }) => {
    const s = marketState(account, now);
    return !s.resolved && !s.expired;
  });
  console.log("live markets:", live.length);

  // Batch-read vault token-account balances (amount = u64 LE at offset 64).
  const rows = [];
  for (let i = 0; i < live.length; i += 100) {
    const chunk = live.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(chunk.map((m) => m.account.vault));
    chunk.forEach(({ publicKey, account }, j) => {
      const info = infos[j];
      let pool = 0;
      if (info && info.data.length >= 72) pool = Number(info.data.readBigUInt64LE(64)) / 1e6;
      const s = marketState(account, now);
      rows.push({
        address: publicKey.toBase58(),
        name: decodeName(account.name),
        price: s.price,
        pool,
        endsIso: new Date(account.endTs.toNumber() * 1000).toISOString(),
        hoursLeft: (account.endTs.toNumber() - now) / 3600,
        authority: account.authority.toBase58(),
        totalYes: Number(account.totalYesDistributed?.toString?.() ?? account.totalYesDistributed) / 1e6,
        totalNo: Number(account.totalNoDistributed?.toString?.() ?? account.totalNoDistributed) / 1e6,
      });
    });
  }
  rows.sort((a, b) => b.pool - a.pool);
  for (const r of rows.slice(0, 25)) {
    console.log(
      `${r.address} | pool $${r.pool.toFixed(2)} | YES ${(r.price * 100).toFixed(1)}% | ends ${r.endsIso} (${r.hoursLeft.toFixed(1)}h) | ${JSON.stringify(r.name)}`,
    );
  }
  const fs = require("fs");
  fs.writeFileSync(__dirname + "/standins-scan.json", JSON.stringify(rows.slice(0, 50), null, 2));
  console.log("wrote standins-scan.json (top 50)");
})().catch((e) => {
  console.error("scan failed:", e.message);
  process.exit(1);
});
