/** Print operator SOL + mUSDC balances on devnet. */
const { LAMPORTS_PER_SOL, PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("@solana/spl-token");
const { connection, loadOperator, MUSDC_MINT } = require("../lib/client.cjs");

(async () => {
  const conn = connection();
  const kp = loadOperator();
  const sol = (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  console.log("operator:", kp.publicKey.toBase58());
  console.log("SOL:", sol);
  const ata = await getAssociatedTokenAddress(MUSDC_MINT, kp.publicKey);
  try {
    const acct = await getAccount(conn, ata);
    console.log("mUSDC:", Number(acct.amount) / 1e6, "(ATA", ata.toBase58() + ")");
  } catch (e) {
    console.log("mUSDC: no token account yet");
  }
})().catch((e) => {
  console.error("balances failed:", e.message);
  process.exit(1);
});
