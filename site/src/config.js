/**
 * Call It — front-end config.
 *
 * MARKETS: the only markets the home page lists. This is a deliberate
 * allow-list (devnet holds 5,000+ test markets; we show ours only).
 *
 * CURRENT STATE (2026-12-04): these are Call It's OWN markets, created and
 * seeded by the Call It operator on devnet (see repo README and
 * engine/phase1-results.json + engine/phase2-results.json for the creation
 * transactions). The two SOL markets and the BTC/ETH markets resolve on
 * Dec 8, 2026, 16:00 UTC; the NFP and Canada unemployment markets resolve
 * from the official Dec 4, 2026 prints (BLS / Statistics Canada, 13:30 UTC)
 * and end Dec 4, 2026, 15:00 UTC.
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
    "5t1nYnhMxAAQAd9Z1eyzXz1E1s3QHamZNS2PydGHaTQL", // Will BTC close above $55,000 on Dec 8? — seeded 35% YES
    "98cKpwzxw9kqAbaSJNWMSBGQkp6p8VcNJC8avahkTotF", // Will ETH close above $1,700 on Dec 8? — seeded 30% YES
    "3KJwS3n6YsbUr75NQC8A2ACz7zayZBGK9JzZ24DBaSwx", // Will US NFP on Dec 4 show +90,000 or more jobs added? — seeded 55% YES, ends Dec 4 15:00 UTC
    "FsgDsZWJKw3gY1pWUAoq1jbE6FsTuW84KSz3TcVPevpf", // Will Canada's unemployment rate hit 6.8% or higher Dec 4? — seeded 25% YES, ends Dec 4 15:00 UTC
  ],
};
