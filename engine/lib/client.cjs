/**
 * Shared client construction for Call It engine scripts.
 *
 * Canonical pattern from the pm-AMM hackathon kit (predict-pm-amm.dev):
 * CJS + AnchorProvider + Wallet + PmAmmClient.fromProvider.
 *
 * DEVNET ONLY. The operator keypair is a throwaway devnet key stored in
 * .keys/operator.json (gitignored, mode 600). Never point this at mainnet:
 * the same program ID exists there with REAL USDC.
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC_URL = process.env.DEVNET_RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"); // devnet + mainnet (same ID)
const MUSDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mock USDC, 6dp
const KEY_PATH =
  process.env.OPERATOR_KEY_PATH || path.join(__dirname, "..", "..", ".keys", "operator.json");

function loadOperator() {
  const raw = JSON.parse(fs.readFileSync(KEY_PATH, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function connection() {
  return new Connection(RPC_URL, "confirmed");
}

function signingClient() {
  const conn = connection();
  const kp = loadOperator();
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  return { client: PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC_MINT), keypair: kp, connection: conn };
}

function readClient() {
  const conn = connection();
  return { client: PmAmmClient.readOnly(conn, PROGRAM_ID, MUSDC_MINT), connection: conn };
}

module.exports = { RPC_URL, PROGRAM_ID, MUSDC_MINT, KEY_PATH, loadOperator, connection, signingClient, readClient };
