/**
 * Phase 1: one real test swap each way (buy YES, buy NO) per market, from
 * the operator wallet, with market state read back after each swap.
 * Uses the official quote math (lib/pmmath.cjs) for minOutput — hand-rolled
 * quotes against stored reserves fail with SlippageExceeded (6007).
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { signingClient } = require("../lib/client.cjs");
const { marketState, quoteSwap, minOutput } = require("../lib/pmmath.cjs");

const AMOUNT_MICRO = 10_000_000; // 10 mUSDC per swap

async function tokenBalance(conn, mint, owner) {
  try {
    const ata = await getAssociatedTokenAddress(mint, owner);
    const acct = await getAccount(conn, ata);
    return Number(acct.amount) / 1e6;
  } catch {
    return 0;
  }
}

(async () => {
  const file = path.join(__dirname, "..", "phase1-results.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const { client, keypair, connection } = signingClient();
  data.swaps = data.swaps || [];

  for (const m of data.markets) {
    const pda = new PublicKey(m.marketPda);
    console.log("\n== ", m.name, "==");
    for (const direction of ["usdcToYes", "usdcToNo"]) {
      const before = await client.fetchMarket(pda);
      const sBefore = marketState(before);
      const quote = quoteSwap(before, direction, AMOUNT_MICRO);
      const minOut = minOutput(quote);
      console.log(
        ` ${direction}: YES price before ${sBefore.price.toFixed(4)} | quote out ${(quote.out / 1e6).toFixed(4)} tokens, fee ${(quote.fee / 1e6).toFixed(4)} mUSDC, minOut ${(minOut / 1e6).toFixed(4)}`,
      );
      const sig = await client.send.swap(pda, direction, AMOUNT_MICRO, minOut);
      const after = await client.fetchMarket(pda);
      const sAfter = marketState(after);
      console.log(`   tx: ${sig}`);
      console.log(`   YES price after ${sAfter.price.toFixed(4)} | reserves YES/NO: ${sAfter.x.toFixed(0)} / ${sAfter.y.toFixed(0)}`);
      data.swaps.push({
        market: m.key,
        marketPda: m.marketPda,
        direction,
        amountInMicro: AMOUNT_MICRO,
        quotedOutMicro: quote.out,
        minOutMicro: minOut,
        tx: sig,
        yesPriceBefore: sBefore.price,
        yesPriceAfter: sAfter.price,
      });
    }
    const yesMint = client.yesMint(pda);
    const noMint = client.noMint(pda);
    const yesBal = await tokenBalance(connection, yesMint, keypair.publicKey);
    const noBal = await tokenBalance(connection, noMint, keypair.publicKey);
    console.log(` operator balances after swaps: YES ${yesBal.toFixed(4)} | NO ${noBal.toFixed(4)}`);
    m.operatorYesBalance = yesBal;
    m.operatorNoBalance = noBal;
  }
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  console.log("\nupdated", file);
})().catch((e) => {
  console.error("swap test failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
