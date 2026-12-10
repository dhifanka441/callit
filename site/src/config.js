/**
 * Call It — front-end config.
 *
 * MARKETS: the only markets the home page lists. This is a deliberate
 * allow-list (devnet holds 5,000+ test markets; we show ours only).
 *
 * CURRENT STATE (2026-12-10): phase 4 added five markets (SOL/BTC Dec 17
 * closes, gold Dec 18, Man City vs Chelsea and Liverpool vs Leeds Dec 12;
 * see engine/phase4-results.json). Earlier batches:
 * (2026-12-04): these are Call It's OWN markets, created and
 * seeded by the Call It operator on devnet (see repo README and
 * engine/phase1-results.json + engine/phase2-results.json +
 * engine/phase3-results.json for the creation transactions). The two SOL
 * markets and the BTC/ETH markets resolve on Dec 8, 2026, 16:00 UTC; the
 * NFP and Canada unemployment markets resolve from the official Dec 4,
 * 2026 prints (BLS / Statistics Canada, 13:30 UTC) and end Dec 4, 2026,
 * 15:00 UTC. Phase 3 added three event markets: the Abu Dhabi F1 finale
 * (ends Dec 6, 2026, 16:00 UTC), the Dec 9 FOMC decision (ends at the
 * 19:00 UTC statement) and the November US CPI print (ends at the
 * Dec 10, 2026, 13:30 UTC release).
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
    "EE8wGiwLNjZzKjSBsEpMSYTV7QthzuYmLWjfJV1FFtXf", // Will Kimi Antonelli win the Abu Dhabi Grand Prix? — seeded 40% YES, ends Dec 6 16:00 UTC
    "2Dt96jN8eKR3p8RQgoCTygNAaAfQ42vSng7yQ5T17BbV", // Will the Fed raise rates at the Dec 9 FOMC meeting? — seeded 88% YES, ends Dec 9 19:00 UTC
    "GDYFqE43EoypZToEvGWpm4atcLLqnaCPzqFVcDdhyQWS", // Will US CPI be 3.8% or higher year over year in Nov? — seeded 45% YES, ends Dec 10 13:30 UTC
    "HGqMYLHxsBFZvJ2YdwkrH3wKePMz7rWYxMV4KxG4jF9P", // Will SOL close above $65 on Dec 17? — seeded 40% YES, ends Dec 17 16:00 UTC
    "E5ZBRBarYoBqeua9zSofEcnaQC4KRi6J4WuVvAN8pZRG", // Will BTC close above $50,000 on Dec 17? — seeded 45% YES, ends Dec 17 16:00 UTC
    "HpB1jC8phkX8FAqiqwsojuKUtgZxywtN4LvkjnB65gUo", // Will gold close above $3,900 on Dec 18? — seeded 45% YES, ends Dec 18 16:00 UTC
    "AwrtoLwA23WQTa5ffnu8BstrizvbMsu9VxRjMby3JHYn", // Will Manchester City beat Chelsea on Dec 12? — seeded 60% YES, ends Dec 12 19:30 UTC
    "5C569u39ccPWPk7Fsnmjc3MnFaMGyv6gdKn4kttAW3mL", // Will Liverpool beat Leeds United on Dec 12? — seeded 55% YES, ends Dec 12 17:00 UTC
  ],
};
