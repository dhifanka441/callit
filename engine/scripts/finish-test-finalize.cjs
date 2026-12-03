/**
 * Finalizer for the Finished-view verification fixture. Idempotent:
 * reads current state of market 7uPgR4…wrYc, waits for expiry if needed,
 * resolves YES as the operator (send errors caught + verified on-chain),
 * and writes engine/finish-test-results.json with the full evidence.
 */
const fs = require("fs");
const path = require("path");
const { Keypair, PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { signingClient, connection, MUSDC_MINT } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

const PDA = new PublicKey("7uPgR4svF2pg5JAiuesfXghUk6ehp53cMUJa7V93wrYc");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tokenBalance(conn, mint, owner) {
  try {
    const ata = await getAssociatedTokenAddress(mint, owner);
    return Number((await getAccount(conn, ata)).amount) / 1e6;
  } catch { return 0; }
}

(async () => {
  const conn = connection();
  const { client, keypair } = signingClient();
  const probe = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", ".keys", "probe.json"), "utf8"))));
  const yesMint = client.yesMint(PDA), noMint = client.noMint(PDA);
  const snap = async (label) => {
    const acct = await client.fetchMarket(PDA);
    const s = marketState(acct);
    const st = {
      label, resolved: acct.resolved, winningSide: acct.winningSide, winner: s.winner,
      endIso: new Date(acct.endTs.toNumber() * 1000).toISOString(),
      probeYes: await tokenBalance(conn, yesMint, probe.publicKey),
      probeNo: await tokenBalance(conn, noMint, probe.publicKey),
      probeMusdc: await tokenBalance(conn, MUSDC_MINT, probe.publicKey),
      probeSol: (await conn.getBalance(probe.publicKey)) / 1e9,
    };
    console.log(JSON.stringify(st));
    return st;
  };

  let st = await snap("before");
  const waitMs = new Date(st.endIso).getTime() - Date.now() + 5000;
  if (!st.resolved && waitMs > 0) { console.log(`waiting ${Math.round(waitMs / 1000)}s for expiry…`); await sleep(waitMs); }

  let resolveSig = null, resolveErr = null;
  if (!st.resolved) {
    try { resolveSig = await client.send.resolveMarket(PDA, "yes"); }
    catch (e) {
      resolveErr = e.message;
      const m = /signature ([1-9A-HJ-NP-Za-km-z]{32,})/.exec(e.message || "");
      if (m) resolveSig = m[1];
    }
    for (let i = 0; i < 40; i++) {
      const a = await client.fetchMarket(PDA);
      if (a && a.resolved) break;
      await sleep(3000);
    }
  }
  st = await snap("after");
  const results = {
    marketPda: PDA.toBase58(),
    name: "Call It verification market — resolves YES",
    authority: keypair.publicKey.toBase58(),
    createSig: "5KAt2XVdbUTHokmbTWcvrN95AiJ3W98ff4ZR4GJ5CVLwmTJ2Z7fYGsYQTgWyVmPUzWSkFTSXcmarz8GMy8ddcRjo",
    probeWallet: probe.publicKey.toBase58(),
    probeBuys: "25 mUSDC -> YES, 5 mUSDC -> NO (verified via token balances; probe spent exactly 30 mUSDC)",
    resolveSig, resolveErr,
    final: st,
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(__dirname, "..", "finish-test-results.json"), JSON.stringify(results, null, 2));
  console.log("resolved:", st.resolved, "| winner:", st.winner, "| probe YES:", st.probeYes, "| NO:", st.probeNo);
  if (!st.resolved) { console.error("STILL UNRESOLVED"); process.exit(1); }
  console.log("DONE");
})().catch((e) => { console.error("finalize failed:", e.message); process.exit(1); });
