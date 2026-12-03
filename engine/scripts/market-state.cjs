/**
 * Dump one market's decoded state + verify the Phase 2 surface:
 *  - send.resolveMarket / send.claimWinnings exist on the SDK client
 *  - who the resolution authority is (must be disclosed in the UI: the
 *    market creator resolves manually; pm-AMM has NO oracle)
 * Usage: node scripts/market-state.cjs [marketPda]  (default: first market
 * in phase1-results.json)
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { signingClient, MUSDC_MINT } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

(async () => {
  let pdaStr = process.argv[2];
  if (!pdaStr) {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "phase1-results.json"), "utf8"));
    pdaStr = data.markets[0].marketPda;
  }
  const pda = new PublicKey(pdaStr);
  const { client, keypair, connection } = signingClient();

  console.log("SDK surface check:");
  for (const fn of ["createMarket", "swap", "depositLiquidity", "resolveMarket", "claimWinnings", "redeemPair"]) {
    console.log("  client.send." + fn + ":", typeof client.send[fn]);
  }

  const acct = await client.fetchMarket(pda);
  if (!acct) throw new Error("market not found: " + pdaStr);
  const s = marketState(acct);
  console.log("\nmarket:", pdaStr);
  console.log("name (raw bytes len):", acct.name.length);
  console.log("authority:", acct.authority.toBase58());
  console.log("operator:", keypair.publicKey.toBase58());
  console.log("authority == operator:", acct.authority.equals(keypair.publicKey));
  console.log("=> resolution authority is the market creator (the operator key). Centralised, manual, no oracle — UI must disclose this.");
  console.log("endTs:", acct.endTs.toNumber(), new Date(acct.endTs.toNumber() * 1000).toISOString());
  console.log("resolved:", acct.resolved, "| winningSide:", acct.winningSide, "(0=unresolved, 1=YES, 2=NO)");
  console.log("YES price (accrual-adjusted):", s.price.toFixed(4));
  console.log("reserves YES/NO (raw):", s.x.toFixed(0), "/", s.y.toFixed(0), "| lEff:", s.lEff.toFixed(0));
  console.log("totalLpShares set:", acct.totalLpShares != null);
  const vault = client.marketVault(pda);
  try {
    const vAta = await getAssociatedTokenAddress(MUSDC_MINT, vault, true);
    const vAcct = await getAccount(connection, vAta);
    console.log("vault mUSDC balance:", Number(vAcct.amount) / 1e6);
  } catch {
    console.log("vault mUSDC balance: (could not read vault ATA)");
  }
  console.log("\nresolve path: after endTs, authority calls client.send.resolveMarket(market, 'yes'|'no');");
  console.log("winners then call client.send.claimWinnings(market) -> 1 mUSDC per winning token.");
})().catch((e) => {
  console.error("state failed:", e.message);
  process.exit(1);
});
