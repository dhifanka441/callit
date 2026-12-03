/**
 * Resume of finish-test.cjs: the create tx landed (sig
 * 5KAt2X…dcRjo, finalized) even though the SDK threw "not confirmed"
 * (this VM's websocket quirk). Market:
 * 7uPgR4svF2pg5JAiuesfXghUk6ehp53cMUJa7V93wrYc, ends 2026-12-03T20:45:16Z.
 * This script: probe buys YES/NO (send errors are caught and verified
 * against on-chain state), waits for expiry, operator resolves YES,
 * writes engine/finish-test-results.json.
 */
const fs = require("fs");
const path = require("path");
const { Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { signingClient, connection, PROGRAM_ID, MUSDC_MINT } = require("../lib/client.cjs");
const { marketState, quoteSwap, minOutput } = require("../lib/pmmath.cjs");

const PDA = new PublicKey("7uPgR4svF2pg5JAiuesfXghUk6ehp53cMUJa7V93wrYc");
const out = { marketPda: PDA.toBase58(), resumedAt: new Date().toISOString(), steps: {
  create: { marketPda: PDA.toBase58(), sig: "5KAt2XVdbUTHokmbTWcvrN95AiJ3W98ff4ZR4GJ5CVLwmTJ2Z7fYGsYQTgWyVmPUzWSkFTSXcmarz8GMy8ddcRjo", note: "landed + finalized; SDK threw 'not confirmed' (VM websocket quirk)" },
} };
const record = (k, v) => { out.steps[k] = v; console.log(k + ":", JSON.stringify(v)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tokenBalance(conn, mint, owner) {
  try {
    const ata = await getAssociatedTokenAddress(mint, owner);
    const acct = await getAccount(conn, ata);
    return Number(acct.amount) / 1e6;
  } catch { return 0; }
}

async function sendVerified(label, sendFn, verifyFn) {
  let sig = null, errMsg = null;
  try { sig = await sendFn(); } catch (e) {
    errMsg = e.message;
    const m = /signature ([1-9A-HJ-NP-Za-km-z]{32,})/.exec(e.message || "");
    if (m) sig = m[1];
  }
  for (let i = 0; i < 30; i++) {
    if (await verifyFn()) return { sig, errMsg, verified: true };
    await sleep(3000);
  }
  return { sig, errMsg, verified: false };
}

(async () => {
  const conn = connection();
  const { client: opClient } = signingClient();
  const probe = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", ".keys", "probe.json"), "utf8"))));
  const probeClient = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(probe), { commitment: "confirmed" }), PROGRAM_ID, MUSDC_MINT);
  const yesMint = probeClient.yesMint(PDA);
  const noMint = probeClient.noMint(PDA);
  record("probe", probe.publicKey.toBase58());

  for (const [direction, micro, mint] of [["usdcToYes", 25_000_000, yesMint], ["usdcToNo", 5_000_000, noMint]]) {
    const balBefore = await tokenBalance(conn, mint, probe.publicKey);
    const acctNow = await probeClient.fetchMarket(PDA);
    const q = quoteSwap(acctNow, direction, micro);
    const r = await sendVerified(direction,
      () => probeClient.send.swap(PDA, direction, micro, minOutput(q)),
      async () => (await tokenBalance(conn, mint, probe.publicKey)) > balBefore + 0.001);
    record("buy-" + direction, { ...r, quotedOut: q.out / 1e6, balanceAfter: await tokenBalance(conn, mint, probe.publicKey) });
    if (!r.verified) throw new Error(direction + " could not be verified on-chain");
  }
  record("probePositions", {
    yes: await tokenBalance(conn, yesMint, probe.publicKey),
    no: await tokenBalance(conn, noMint, probe.publicKey),
  });

  let acct = await opClient.fetchMarket(PDA);
  const waitMs = acct.endTs.toNumber() * 1000 - Date.now() + 6000;
  console.log(`waiting ${Math.round(waitMs / 1000)}s for expiry…`);
  if (waitMs > 0) await sleep(waitMs);

  const r = await sendVerified("resolve",
    () => opClient.send.resolveMarket(PDA, "yes"),
    async () => { const a = await opClient.fetchMarket(PDA); return a && a.resolved; });
  record("resolve", r);
  if (!r.verified) throw new Error("resolve could not be verified on-chain");

  acct = await opClient.fetchMarket(PDA);
  const s = marketState(acct);
  record("finalMarket", { resolved: acct.resolved, winningSide: acct.winningSide, winner: s.winner, endIso: new Date(acct.endTs.toNumber() * 1000).toISOString() });
  record("probePositionsFinal", {
    yes: await tokenBalance(conn, yesMint, probe.publicKey),
    no: await tokenBalance(conn, noMint, probe.publicKey),
    musdc: await tokenBalance(conn, MUSDC_MINT, probe.publicKey),
  });
  out.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(__dirname, "..", "finish-test-results.json"), JSON.stringify(out, null, 2));
  console.log("DONE — wrote engine/finish-test-results.json");
})().catch((e) => {
  console.error("resume failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  try { fs.writeFileSync(path.join(__dirname, "..", "finish-test-results.json"), JSON.stringify(out, null, 2)); } catch {}
  process.exit(1);
});
