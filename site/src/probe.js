/**
 * Bundling probe: proves the @pm-amm/sdk + anchor + web3.js stack runs in a
 * real browser — read path AND signing-side imports (AnchorProvider/Wallet/
 * Keypair + ix builders). Writes a JSON verdict into #out for the harness.
 */
import { Connection, PublicKey, Keypair } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient, decodeName } from "@pm-amm/sdk";
import { marketState, quoteSwap } from "./pmmath.js";

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const MARKET = new PublicKey("Zrr5ib2rsvMgJdHTu9i31S2Ti974smj17GkGNVhLbUP");

const out = { ok: false, steps: {} };
const render = () => {
  document.getElementById("out").textContent = JSON.stringify(out, null, 2);
};

(async () => {
  try {
    const conn = new Connection("https://api.devnet.solana.com", "confirmed");
    const client = PmAmmClient.readOnly(conn, PROGRAM_ID, MUSDC);
    out.steps.readOnlyClient = true;

    // Signing-side construction (no funds, no send): provider + client + ix build.
    const kp = Keypair.generate();
    const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
    const signClient = PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC);
    out.steps.signingClient = true;
    out.steps.walletPubkey = signClient.walletPubkey().toBase58();
    const ixNames = ["swap", "initializeMarket", "claimWinnings", "resolveMarket", "depositLiquidity", "redeemPair"]
      .filter((n) => typeof signClient.ix[n] === "function");
    out.steps.ixBuilders = ixNames;

    const acct = await client.fetchMarket(MARKET);
    if (!acct) throw new Error("market not found");
    const s = marketState(acct);
    out.steps.market = {
      name: decodeName(acct.name),
      yesPrice: Number(s.price.toFixed(4)),
      resolved: s.resolved,
      expired: s.expired,
      hoursLeft: Number((s.secondsLeft / 3600).toFixed(1)),
    };
    const q = quoteSwap(acct, "usdcToYes", 10_000_000);
    out.steps.quote10usdcToYes = { outTokens: Number((q.out / 1e6).toFixed(4)), fee: q.fee / 1e6 };
    out.ok = true;
  } catch (e) {
    out.error = String((e && e.message) || e);
  }
  render();
})();
