/**
 * Verification fixture for the Phase 2 "Finished predictions" view.
 *
 * Creates a short-lived market (operator = authority), funds the probe
 * wallet (.keys/probe.json — the wallet the browser demo-wallet will use)
 * with fee SOL, has the probe buy YES + a little NO, waits for expiry,
 * then resolves YES with the operator key. End state: the probe wallet
 * holds winning YES shares (unclaimed) and losing NO shares in a RESOLVED
 * market — exactly what the Finished view must render, with a live Claim
 * button. Results land in engine/finish-test-results.json.
 *
 * Sends are verified against on-chain state after each step (this VM's
 * websocket confirmations are unreliable — see README Phase 1 note).
 */
const fs = require("fs");
const path = require("path");
const {
  Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { signingClient, connection, PROGRAM_ID, MUSDC_MINT } = require("../lib/client.cjs");
const { marketState, quoteSwap, minOutput } = require("../lib/pmmath.cjs");

const DURATION_SECS = 360;
const NAME = "Call It verification market — resolves YES";
const out = { startedAt: new Date().toISOString(), steps: {} };
const record = (k, v) => { out.steps[k] = v; console.log(k + ":", JSON.stringify(v)); };

async function tokenBalance(conn, mint, owner) {
  try {
    const ata = await getAssociatedTokenAddress(mint, owner);
    const acct = await getAccount(conn, ata);
    return Number(acct.amount) / 1e6;
  } catch { return 0; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pollSig(conn, sig, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const st = await conn.getSignatureStatuses([sig]);
    const s = st.value[0];
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) {
      if (s.err) throw new Error("tx failed on-chain: " + JSON.stringify(s.err));
      return true;
    }
    await sleep(2000);
  }
  throw new Error("tx not confirmed in time: " + sig);
}

(async () => {
  const conn = connection();
  const { client: opClient, keypair: operator } = signingClient();
  const probe = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", ".keys", "probe.json"), "utf8"))));
  const probeClient = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(probe), { commitment: "confirmed" }), PROGRAM_ID, MUSDC_MINT);
  record("probe", probe.publicKey.toBase58());
  record("probeMusdcBefore", await tokenBalance(conn, MUSDC_MINT, probe.publicKey));

  // 1) fund probe with fee SOL
  const probeSol = (await conn.getBalance(probe.publicKey)) / LAMPORTS_PER_SOL;
  if (probeSol < 0.02) {
    const tx = new Transaction().add(SystemProgram.transfer({
      fromPubkey: operator.publicKey, toPubkey: probe.publicKey, lamports: Math.floor(0.05 * LAMPORTS_PER_SOL),
    }));
    const sig = await conn.sendTransaction(tx, [operator]);
    await pollSig(conn, sig);
    record("solTransfer", { sig, amount: 0.05 });
  } else record("solTransfer", { skipped: "probe already funded", sol: probeSol });

  // 2) create the short market (operator is authority)
  const res = await opClient.send.createMarket({
    name: NAME, durationSecs: DURATION_SECS, initialPriceBps: 5000, depositUsdc: 50,
  });
  const pda = new PublicKey(res.marketPda);
  record("create", { marketPda: res.marketPda, marketId: res.marketId, sig: res.signature });
  let acct = await opClient.fetchMarket(pda);
  record("endTs", { endTs: acct.endTs.toNumber(), endIso: new Date(acct.endTs.toNumber() * 1000).toISOString() });

  // 3) probe buys YES 25 mUSDC and NO 5 mUSDC
  for (const [direction, micro] of [["usdcToYes", 25_000_000], ["usdcToNo", 5_000_000]]) {
    const before = await probeClient.fetchMarket(pda);
    const q = quoteSwap(before, direction, micro);
    const sig = await probeClient.send.swap(pda, direction, micro, minOutput(q));
    record("buy-" + direction, { sig, quotedOut: q.out / 1e6 });
  }
  const yesMint = probeClient.yesMint(pda);
  const noMint = probeClient.noMint(pda);
  record("probePositions", {
    yes: await tokenBalance(conn, yesMint, probe.publicKey),
    no: await tokenBalance(conn, noMint, probe.publicKey),
  });

  // 4) wait for expiry
  const waitMs = acct.endTs.toNumber() * 1000 - Date.now() + 6000;
  console.log(`waiting ${Math.round(waitMs / 1000)}s for expiry…`);
  if (waitMs > 0) await sleep(waitMs);

  // 5) operator resolves YES
  const sig = await opClient.send.resolveMarket(pda, "yes");
  record("resolve", { sig });
  acct = await opClient.fetchMarket(pda);
  const s = marketState(acct);
  record("finalMarket", { resolved: acct.resolved, winningSide: acct.winningSide, winner: s.winner });
  record("probePositionsFinal", {
    yes: await tokenBalance(conn, yesMint, probe.publicKey),
    no: await tokenBalance(conn, noMint, probe.publicKey),
    musdc: await tokenBalance(conn, MUSDC_MINT, probe.publicKey),
  });
  out.marketPda = res.marketPda;
  out.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(__dirname, "..", "finish-test-results.json"), JSON.stringify(out, null, 2));
  console.log("DONE — wrote engine/finish-test-results.json");
})().catch((e) => {
  console.error("finish-test failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  try { fs.writeFileSync(path.join(__dirname, "..", "finish-test-results.json"), JSON.stringify(out, null, 2)); } catch {}
  process.exit(1);
});
