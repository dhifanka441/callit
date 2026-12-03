/**
 * Call It — front-end config.
 *
 * MARKETS: the only markets the home page lists. This is a deliberate
 * allow-list (devnet holds 5,000+ test markets; we show ours only).
 *
 * CURRENT STATE (2026-12-04): these are Call It's OWN launch markets,
 * created and seeded by the Call It operator on devnet (see repo README,
 * Phase 1 completion, and engine/phase1-results.json for the creation
 * transactions). Both resolve on Dec 8, 2026, 16:00 UTC.
 */
export const CONFIG = {
  rpcUrl: "https://api.devnet.solana.com",
  programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
  musdcMint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
  pollMs: 20000,
  standins: false,
  markets: [
    "F21dLrmCDvVvNHA4v5uq82wAoBzKZqzK6bZoTGNu1L7B", // Will SOL close above $70 on Dec 8? — seeded 36% YES
    "8r8bQfBaARxx3nH5LHyFRrU7pHeqMGU63R2cXtcFjTCi", // Will SOL close above $60 on Dec 8? — seeded 72% YES
  ],
};
