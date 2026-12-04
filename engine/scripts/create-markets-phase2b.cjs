/**
 * Phase 2 (continued): create the remaining three markets (ETH, NFP, Canada)
 * with confirmation-timeout recovery.
 *
 * Why: this VM's egress proxy breaks the devnet websocket endpoint, so
 * Anchor's confirmTransaction throws "not confirmed in 30s" even when the
 * transaction lands (proven by the BTC market: its create tx finalized and
 * the market is live at 35% YES). On that error we extract the signature,
 * poll HTTP signature status, and recover the market PDA from the tx's
 * account list instead of re-sending (never create a duplicate).
 *
 * The BTC entry below is seeded from verified on-chain data (create tx
 * 2StSYh..., finalized; market dumped via dump-market.cjs).
 */
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const { signingClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

const END_CRYPTO = Math.floor(Date.UTC(2026, 11, 8, 16, 0, 0) / 1000);
const END_TODAY = Math.floor(Date.UTC(2026, 11, 4, 15, 0, 0) / 1000);

const MARKETS = [
  { key: "nfp-90k", name: "Will US NFP on Dec 4 show +90,000 or more jobs added?", endTs: END_TODAY, initialPriceBps: 5500, depositUsdc: 200 },
  { key: "canada-unemp-68", name: "Will Canada's unemployment rate hit 6.8% or higher Dec 4?", endTs: END_TODAY, initialPriceBps: 2500, depositUsdc: 200 },
];

const BTC_ENTRY = {
  key: "btc-above-55000",
  name: "Will BTC close above $55,000 on Dec 8?",
  marketId: "123233584124321",
  marketPda: "5t1nYnhMxAAQAd9Z1eyzXz1E1s3QHamZNS2PydGHaTQL",
  createTx: "2StSYhGUiAZkkiW67Hnimr8Erbrucafn2tLtquE1NnDV7wFKxcLchtUXuGEdER2d89SboScstrzzghgAcaoj5nqE",
  authority: "GwB3uYC2vjqb8WcnUgWHJDkt1BFtofxDmVTEDaz9acaE",
  endTs: 1796745600,
  endIso: "2026-12-08T16:00:00.000Z",
  initialPriceBps: 3500,
  depositUsdc: 200,
  yesPriceAfterCreate: 0.35000000000000153,
  reserveYes: 199983951.2116577,
  reserveNo: 75868588.86307241,
  lEff: 322109322.89866257,
  recoveredAfterConfirmTimeout: true,
};

const ETH_ENTRY = {
  key: "eth-above-1700",
  name: "Will ETH close above $1,700 on Dec 8?",
  marketId: "80671763962821",
  marketPda: "98cKpwzxw9kqAbaSJNWMSBGQkp6p8VcNJC8avahkTotF",
  createTx: "4wNRbufpy6sLw4pCHke1TeLczrtCEx4dwndCa5SfBHyBqbZzPCgV1EBNopQ4kVZWSvBXZdptyBihKoyKUHDhdzT5",
  authority: "GwB3uYC2vjqb8WcnUgWHJDkt1BFtofxDmVTEDaz9acaE",
  endTs: 1796745600,
  endIso: "2026-12-08T16:00:00.000Z",
  initialPriceBps: 3000,
  depositUsdc: 200,
  yesPriceAfterCreate: 0.30000000000000404,
  reserveYes: 199988462.11245218,
  reserveNo: 53264885.665045574,
  lEff: 279792991.0666323,
  recoveredAfterConfirmTimeout: true,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeName(bytes) {
  const end = bytes.indexOf(0);
  return Buffer.from(bytes.slice(0, end === -1 ? bytes.length : end)).toString("utf8");
}

async function entryFromMarket(client, pda, key, depositUsdc, createTx, recovered) {
  const mkt = await client.fetchMarket(pda);
  const s = marketState(mkt);
  return {
    entry: {
      key,
      name: decodeName(mkt.name),
      marketId: mkt.marketId.toString(),
      marketPda: pda.toBase58(),
      createTx,
      authority: mkt.authority.toBase58(),
      endTs: mkt.endTs.toNumber(),
      endIso: new Date(mkt.endTs.toNumber() * 1000).toISOString(),
      initialPriceBps: mkt.initialPriceBps,
      depositUsdc,
      yesPriceAfterCreate: s.price,
      reserveYes: s.x,
      reserveNo: s.y,
      lEff: s.lEff,
      ...(recovered ? { recoveredAfterConfirmTimeout: true } : {}),
    },
    state: s,
  };
}

async function recover(client, connection, sig, expectedName) {
  // Poll signature status over HTTP until finalized or error.
  for (let i = 0; i < 40; i++) {
    const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
    if (st) {
      if (st.err) throw new Error(`create tx ${sig} failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") break;
    }
    await sleep(3000);
  }
  // Raw RPC with "json" encoding: web3.js jsonParsed chokes on this
  // program's inner instructions (undefined accounts array).
  const { RPC_URL } = require("../lib/client.cjs");
  const resp = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }] }),
  });
  const j = await resp.json();
  if (!j.result) throw new Error(`could not fetch create tx ${sig} for recovery`);
  const keys = j.result.transaction.message.accountKeys.map((k) => new PublicKey(k));
  for (const k of keys) {
    try {
      const m = await client.fetchMarket(k);
      if (decodeName(m.name) === expectedName) return k;
    } catch { /* not a market account */ }
  }
  throw new Error(`market PDA for "${expectedName}" not found among tx accounts`);
}

(async () => {
  const { client, keypair, connection } = signingClient();
  console.log("operator:", keypair.publicKey.toBase58());
  const now = Math.floor(Date.now() / 1000);
  const out = { createdAt: new Date().toISOString(), operator: keypair.publicKey.toBase58(), markets: [BTC_ENTRY, ETH_ENTRY], swaps: [] };

  for (const m of MARKETS) {
    const durationSecs = m.endTs - now;
    if (durationSecs < 300) throw new Error(`end time for ${m.key} already passed/too close`);
    console.log("\ncreating:", m.name, "| durationSecs:", durationSecs);
    try {
      const res = await client.send.createMarket({
        name: m.name,
        durationSecs,
        initialPriceBps: m.initialPriceBps,
        depositUsdc: m.depositUsdc,
      });
      console.log("  marketId:", res.marketId, "| pda:", res.marketPda, "| tx:", res.signature);
      const { entry, state } = await entryFromMarket(client, new PublicKey(res.marketPda), m.key, m.depositUsdc, res.signature, false);
      console.log("  YES price after create:", state.price.toFixed(4));
      out.markets.push(entry);
    } catch (e) {
      const match = /Check signature ([1-9A-HJ-NP-Za-km-z]{32,88})/.exec(e.message || "");
      if (!match) throw e;
      const sig = match[1];
      console.log("  confirm timed out; recovering signature:", sig);
      const pda = await recover(client, connection, sig, m.name);
      const { entry, state } = await entryFromMarket(client, pda, m.key, m.depositUsdc, sig, true);
      console.log("  recovered pda:", pda.toBase58(), "| YES price after create:", state.price.toFixed(4));
      out.markets.push(entry);
    }
  }
  const file = path.join(__dirname, "..", "phase2-results.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log("\nwrote", file);
})().catch((e) => {
  console.error("create failed:", e.message);
  if (e.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
