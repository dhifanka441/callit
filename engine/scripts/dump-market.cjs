/** Dump full state of one market PDA, including raw account fields. */
const { PublicKey } = require("@solana/web3.js");
const { readClient } = require("../lib/client.cjs");
const { marketState } = require("../lib/pmmath.cjs");

(async () => {
  const pda = new PublicKey(process.argv[2]);
  const { client } = readClient();
  const m = await client.fetchMarket(pda);
  const s = marketState(m);
  console.log("keys:", Object.keys(m).join(", "));
  for (const k of Object.keys(m)) {
    const v = m[k];
    if (v && typeof v === "object" && typeof v.toString === "function" && v.constructor && v.constructor.name === "BN") {
      console.log(k, "=", v.toString());
    } else if (v && v.toBase58) {
      console.log(k, "=", v.toBase58());
    } else if (Array.isArray(v)) {
      console.log(k, "= [array len", v.length + "]");
    } else {
      console.log(k, "=", JSON.stringify(v));
    }
  }
  console.log("state: price", s.price, "| x", s.x, "| y", s.y, "| lEff", s.lEff);
})().catch((e) => { console.error("dump failed:", e.message); process.exit(1); });
