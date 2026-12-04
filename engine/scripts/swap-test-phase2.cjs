/**
 * Phase 2: one real test swap (10 mUSDC -> YES) on the new BTC market to
 * prove trading works on the phase-2 markets. Uses the official quote math
 * (lib/pmmath.cjs) for minOutput. Handles the devnet websocket confirm
 * timeout the same way as the create scripts: recover via HTTP status poll.
 * Appends the swap to phase2-results.json.
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");
const { marketState, quoteSwap, minOutput } = require("../lib/pmmath.cjs");

const AMOUNT_MICRO = 10_000_000; // 10 mUSDC
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const file = path.join(__dirname, "..", "phase2-results.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const m = data.markets.find((x) => x.key === "btc-above-55000");
  if (!m) throw new Error("btc market not found in phase2-results.json");
  const { client, connection } = signingClient();
  const pda = new PublicKey(m.marketPda);

  const before = await client.fetchMarket(pda);
  const sBefore = marketState(before);
  const quote = quoteSwap(before, "usdcToYes", AMOUNT_MICRO);
  const minOut = minOutput(quote);
  console.log(`usdcToYes on ${m.name}: YES price before ${sBefore.price.toFixed(4)} | quote out ${(quote.out / 1e6).toFixed(4)} YES, fee ${(quote.fee / 1e6).toFixed(4)} mUSDC, minOut ${(minOut / 1e6).toFixed(4)}`);

  let sig;
  try {
    sig = await client.send.swap(pda, "usdcToYes", AMOUNT_MICRO, minOut);
  } catch (e) {
    const match = /Check signature ([1-9A-HJ-NP-Za-km-z]{32,88})/.exec(e.message || "");
    if (!match) throw e;
    sig = match[1];
    console.log("swap confirm timed out; recovering signature:", sig);
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) {
      const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
      if (st) {
        if (st.err) throw new Error(`swap tx failed on-chain: ${JSON.stringify(st.err)}`);
        ok = st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized";
      }
      if (!ok) await sleep(3000);
    }
    if (!ok) throw new Error("swap tx not confirmed after polling");
  }
  const after = await client.fetchMarket(pda);
  const sAfter = marketState(after);
  console.log("tx:", sig);
  console.log(`YES price after ${sAfter.price.toFixed(4)} | reserves YES/NO: ${sAfter.x.toFixed(0)} / ${sAfter.y.toFixed(0)}`);

  data.swaps = data.swaps || [];
  data.swaps.push({
    market: m.key,
    marketPda: m.marketPda,
    direction: "usdcToYes",
    amountInMicro: AMOUNT_MICRO,
    quotedOutMicro: quote.out,
    minOutMicro: minOut,
    tx: sig,
    yesPriceBefore: sBefore.price,
    yesPriceAfter: sAfter.price,
  });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  console.log("updated", file);
  process.exit(0);
})().catch((e) => {
  console.error("swap test failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
