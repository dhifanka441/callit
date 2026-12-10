/**
 * Call It — prediction markets on Solana (devnet),
 * built on the Predict pm-AMM. Fully client-side: the @pm-amm/sdk runs in
 * the browser (verified by probe), reads are keyless via the public devnet
 * RPC, and trades are signed by the visitor's own wallet (extension or an
 * in-browser demo wallet). No server, no custody, no API keys.
 */
import { Connection, PublicKey, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, decodeName } from "@pm-amm/sdk";
import { marketState, quoteSwap, minOutput } from "./pmmath.js";
import { CONFIG } from "./config.js";

const PROGRAM_ID = new PublicKey(CONFIG.programId);
const MUSDC = new PublicKey(CONFIG.musdcMint);
const conn = new Connection(CONFIG.rpcUrl, "confirmed");
const readClient = PmAmmClient.readOnly(conn, PROGRAM_ID, MUSDC);

const $ = (sel, el = document) => el.querySelector(sel);
const app = () => document.getElementById("app");

const fmtUsd = (n, dp = 2) =>
  "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtPct = (p) => (p * 100).toFixed(1).replace(/\.0$/, "") + "%";
const fmtNum = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (a) => a.slice(0, 4) + "…" + a.slice(-4);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const solscanTx = (sig) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const solscanAcct = (a) => `https://solscan.io/account/${a}?cluster=devnet`;

function timeLeft(sec) {
  if (sec <= 0) return "ended";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
}
const endsAt = (ms) =>
  new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

// ---------------------------------------------------------------- state
const state = {
  markets: new Map(), // address -> view model
  wallet: null, // { kind, label, pubkey: PublicKey, client: PmAmmClient }
  walletBusy: false,
  balances: null, // { sol, musdc, pos: Map<addr, {yes, no}> }
  trade: { mode: "buyYes", amount: "" }, // per detail view
  lastPollOk: null,
};

function loadJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function loadSession(key, fallback) {
  try { return JSON.parse(sessionStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const createdLocal = () => loadJson("callit.created.v1", []);
const history = loadSession("callit.hist.v1", {}); // addr -> [{t, p}]
function saveHistory() {
  try { sessionStorage.setItem("callit.hist.v1", JSON.stringify(history)); } catch {}
}
function pushHistory(addr, price) {
  const arr = (history[addr] = history[addr] || []);
  const now = Date.now();
  if (arr.length && now - arr[arr.length - 1].t < 10000) arr[arr.length - 1] = { t: now, p: price };
  else arr.push({ t: now, p: price });
  if (arr.length > 600) arr.splice(0, arr.length - 600);
  saveHistory();
}

const listedAddresses = () => [...new Set([...CONFIG.markets, ...createdLocal()])];

// ------------------------------------------------------------ data layer
function toView(addr, acct, pool) {
  const s = marketState(acct);
  const bn = (v) => Number(v.toString());
  return {
    address: addr,
    name: decodeName(acct.name) || "Untitled market",
    price: s.price,
    pool,
    endsMs: acct.endTs.toNumber() * 1000,
    secondsLeft: s.secondsLeft,
    expired: s.expired,
    resolved: s.resolved,
    winner: s.winner,
    authority: acct.authority.toBase58(),
    totalYes: bn(acct.totalYesDistributed) / 1e6,
    totalNo: bn(acct.totalNoDistributed) / 1e6,
    yesMint: acct.yesMint.toBase58(),
    noMint: acct.noMint.toBase58(),
    acct,
  };
}

async function refreshMarkets(extra = []) {
  const addrs = [...new Set([...listedAddresses(), ...extra])];
  if (!addrs.length) return;
  const pks = addrs.map((a) => new PublicKey(a));
  const infos = await conn.getMultipleAccountsInfo(pks);
  const decoded = infos.map((info, i) => {
    if (!info) return null;
    try { return readClient.program.coder.accounts.decode("market", info.data); } catch { return null; }
  });
  const vaultPks = decoded.map((d) => (d ? d.vault : null));
  const vinfos = await conn.getMultipleAccountsInfo(vaultPks.map((v) => v || PublicKey.default));
  decoded.forEach((acct, i) => {
    if (!acct) return;
    let pool = 0;
    const vi = vinfos[i];
    if (vaultPks[i] && vi && vi.data.length >= 72) pool = Number(vi.data.readBigUInt64LE(64)) / 1e6;
    const vm = toView(addrs[i], acct, pool);
    state.markets.set(addrs[i], vm);
    if (!vm.resolved) pushHistory(addrs[i], vm.price);
  });
  state.lastPollOk = new Date();
}

async function refreshWallet() {
  if (!state.wallet) { state.balances = null; return; }
  if (!state.markets.size) { try { await refreshMarkets(); } catch { /* keep going — cash balances still load */ } }
  const owner = state.wallet.pubkey;
  const addrs = listedAddresses();
  const ataPks = [getAssociatedTokenAddressSync(MUSDC, owner)];
  for (const a of addrs) {
    const vm = state.markets.get(a);
    if (!vm) continue;
    ataPks.push(getAssociatedTokenAddressSync(new PublicKey(vm.yesMint), owner));
    ataPks.push(getAssociatedTokenAddressSync(new PublicKey(vm.noMint), owner));
  }
  const [solLamports, infos] = await Promise.all([
    conn.getBalance(owner),
    conn.getMultipleAccountsInfo(ataPks),
  ]);
  const bal = (info) => (info && info.data.length >= 72 ? Number(info.data.readBigUInt64LE(64)) / 1e6 : 0);
  const pos = new Map();
  let k = 1;
  for (const a of addrs) {
    if (!state.markets.get(a)) continue;
    pos.set(a, { yes: bal(infos[k]), no: bal(infos[k + 1]) });
    k += 2;
  }
  state.balances = { sol: solLamports / LAMPORTS_PER_SOL, musdc: bal(infos[0]), pos };
}

// ------------------------------------------------------------ wallet layer
function makeClient(walletLike) {
  const provider = new AnchorProvider(conn, walletLike, { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC);
}

function setWallet(w) {
  state.wallet = w;
  state.balances = null;
  walletPanelOpen = false;
  renderHeader();
  refreshWallet().then(() => rerender()).catch(() => {});
}

function disconnectWallet() {
  state.wallet = null;
  state.balances = null;
  walletPanelOpen = false;
  renderHeader();
  rerender();
}

async function connectExtension(provider, label) {
  const resp = await provider.connect();
  const pubkey = resp.publicKey || provider.publicKey;
  const walletLike = {
    publicKey: pubkey,
    signTransaction: (tx) => provider.signTransaction(tx),
    signAllTransactions: (txs) => provider.signAllTransactions(txs),
  };
  setWallet({ kind: "ext", label, pubkey, client: makeClient(walletLike) });
}

function connectBurner() {
  let raw = loadJson("callit.burner.v1", null);
  let kp;
  if (raw) kp = Keypair.fromSecretKey(Uint8Array.from(raw));
  else {
    kp = Keypair.generate();
    localStorage.setItem("callit.burner.v1", JSON.stringify([...kp.secretKey]));
  }
  setWallet({ kind: "burner", label: "Demo wallet", pubkey: kp.publicKey, client: makeClient(new Wallet(kp)) });
}

function detectedWallets() {
  const out = [];
  const ph = window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  if (ph) out.push({ provider: ph, label: "Phantom" });
  if (window.solflare?.isSolflare) out.push({ provider: window.solflare, label: "Solflare" });
  if (window.backpack) out.push({ provider: window.backpack, label: "Backpack" });
  return out;
}

async function claimFaucet() {
  if (!state.wallet) return;
  const r = await fetch(CONFIG.faucetUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet: state.wallet.pubkey.toBase58() }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `faucet returned ${r.status}`);
  return data;
}

// ------------------------------------------------------------ toasts
function toast(msg, link) {
  const box = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = esc(msg) + (link ? ` <a href="${link}" target="_blank" rel="noopener">View tx ↗</a>` : "");
  box.appendChild(el);
  setTimeout(() => el.classList.add("show"));
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 400); }, 9000);
}

// ------------------------------------------------------------ clipboard
let walletPanelOpen = false;
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-copy]");
  if (!el) return;
  copyText(el.dataset.copy).then((ok) =>
    toast(ok ? "Copied — the full wallet address is on your clipboard." : "Copy failed — open the wallet panel and long-press the address to copy it manually."));
});

// ------------------------------------------------------------ chart
function chartSvg(addr, w = 560, h = 150) {
  const pts = history[addr] || [];
  if (pts.length < 2) {
    return `<div class="chart-empty">Collecting price points while this page is open — the pm-AMM keeps no price history on-chain, so Call It records a snapshot on every refresh.</div>`;
  }
  const ps = pts.map((d) => d.p);
  let min = Math.min(...ps), max = Math.max(...ps);
  if (max - min < 0.02) { const mid = (max + min) / 2; min = Math.max(0, mid - 0.01); max = Math.min(1, mid + 0.01); }
  const pad = (max - min) * 0.15; min = Math.max(0, min - pad); max = Math.min(1, max + pad);
  const X = (i) => (i / (pts.length - 1)) * (w - 8) + 4;
  const Y = (p) => h - 8 - ((p - min) / (max - min)) * (h - 16);
  const line = pts.map((d, i) => `${i === 0 ? "M" : "L"}${X(i).toFixed(1)},${Y(d.p).toFixed(1)}`).join(" ");
  const area = `${line} L${X(pts.length - 1).toFixed(1)},${h - 4} L4,${h - 4} Z`;
  const last = ps[ps.length - 1];
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="YES price history">
    <path d="${area}" class="chart-area"></path><path d="${line}" class="chart-line"></path>
    <circle cx="${X(pts.length - 1)}" cy="${Y(last)}" r="3.5" class="chart-dot"></circle>
    <text x="6" y="14" class="chart-lab">${fmtPct(max)}</text>
    <text x="6" y="${h - 6}" class="chart-lab">${fmtPct(min)}</text>
  </svg>`;
}
function sparkSvg(addr) {
  const pts = history[addr] || [];
  if (pts.length < 2) return "";
  const w = 96, h = 28;
  const ps = pts.map((d) => d.p);
  let min = Math.min(...ps), max = Math.max(...ps);
  if (max - min < 0.01) { min -= 0.005; max += 0.005; }
  const line = pts.map((d, i) => `${i === 0 ? "M" : "L"}${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 3 - ((d.p - min) / (max - min)) * (h - 6)).toFixed(1)}`).join(" ");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${line}"></path></svg>`;
}

// ------------------------------------------------------------ header
function renderHeader() {
  const el = document.getElementById("walletbox");
  if (!el) return;
  if (!state.wallet) {
    el.innerHTML = `<button class="btn btn-primary" id="w-connect">Connect wallet</button>
      <div class="w-menu hidden" id="w-menu"></div>`;
    $("#w-connect").onclick = () => {
      const menu = $("#w-menu");
      const dets = detectedWallets();
      menu.innerHTML =
        dets.map((d, i) => `<button class="w-item" data-ext="${i}">${esc(d.label)}</button>`).join("") +
        `<button class="w-item" data-burner="1">⚡ Instant demo wallet <span class="w-sub">no extension needed — devnet only</span></button>` +
        (dets.length ? "" : `<div class="w-note">No wallet extension detected in this browser.</div>`);
      menu.classList.toggle("hidden");
      menu.querySelectorAll("[data-ext]").forEach((b) => (b.onclick = async () => {
        menu.classList.add("hidden");
        try { await connectExtension(dets[Number(b.dataset.ext)].provider, dets[Number(b.dataset.ext)].label); toast("Wallet connected."); }
        catch (e) { toast("Connect failed: " + e.message); }
      }));
      const bb = menu.querySelector("[data-burner]");
      if (bb) bb.onclick = () => { menu.classList.add("hidden"); connectBurner(); toast("Demo wallet ready — claim test funds to trade."); };
    };
    return;
  }
  const b = state.balances;
  const full = state.wallet.pubkey.toBase58();
  const lowSol = !!(b && b.sol < 0.01);
  el.innerHTML = `<div class="w-chip" id="w-chip" title="Wallet details — tap for the full address">
      <span class="w-dot"></span>${esc(state.wallet.label)} · <button class="w-addr" data-copy="${full}" title="Copy full address">${short(full)} ⧉</button>
      ${b ? `<span class="w-bal">${fmtUsd(b.musdc)} test USDC · ${b.sol.toFixed(3)} SOL</span>` : `<span class="w-bal">loading…</span>`}
    </div>
    <div class="w-menu ${walletPanelOpen ? "" : "hidden"}" id="w-panel">
      <div class="w-note">Your wallet address (Solana devnet) — tap it to copy:</div>
      <button class="w-fulladdr" data-copy="${full}" title="Copy full address">${full}</button>
      ${state.wallet.kind === "burner" ? `<div class="w-note">Demo wallet: this address is your identity on Call It, and it is stored only in this browser. Open Call It in a different browser and you get a different demo wallet, with its own funds and positions.</div>` : ""}
      ${lowSol ? `<div class="w-warn"><strong>This wallet holds no devnet SOL to pay transaction fees.</strong> Trades will fail until it gets a small top-up: send about 0.05 devnet SOL to the address above (from any devnet wallet or a devnet faucet), then trade. Your test USDC is separate — a top-up does not touch it.</div>` : ""}
    </div>
    <button class="btn btn-ghost" id="w-faucet">Claim test funds</button>
    <button class="btn btn-ghost" id="w-disc">Disconnect</button>`;
  $("#w-chip").onclick = (e) => {
    if (e.target.closest("[data-copy]")) return;
    walletPanelOpen = !walletPanelOpen;
    renderHeader();
  };
  $("#w-disc").onclick = disconnectWallet;
  $("#w-faucet").onclick = async (e) => {
    e.target.disabled = true;
    try {
      const d = await claimFaucet();
      const bits = [];
      if (d.usdc) bits.push(`${d.usdc} test USDC`);
      if (d.sol) bits.push(`${d.sol} SOL`);
      toast(bits.length ? `Faucet sent ${bits.join(" + ")}.` : "Faucet claim accepted.", d.signature ? solscanTx(d.signature) : null);
      setTimeout(() => refreshWallet().then(rerender).catch(() => {}), 4000);
    } catch (err) { toast("Faucet: " + err.message); }
    e.target.disabled = false;
  };
}

// ------------------------------------------------------------ home view
function marketCard(vm) {
  const mine = createdLocal().includes(vm.address);
  if (vm.resolved) {
    const won = (vm.winner || "").toUpperCase();
    return `<article class="card card-done" data-open="${vm.address}">
    <div class="card-top">
      <h3 class="card-q">${esc(vm.name)}</h3>
      <span class="outcome outcome-${vm.winner === "yes" ? "yes" : "no"}">${won} won</span>
    </div>
    <div class="card-meta"><span>Pool ${fmtUsd(vm.pool, 0)}</span><span>Ended ${endsAt(vm.endsMs)}</span>${mine ? `<span class="mine">created by you</span>` : ""}</div>
    <div class="card-actions">
      <button class="btn btn-ghost" data-open="${vm.address}">View result →</button>
    </div>
  </article>`;
  }
  const awaiting = vm.expired;
  return `<article class="card" data-open="${vm.address}">
    <div class="card-top">
      <h3 class="card-q">${esc(vm.name)}</h3>
      <div class="card-price"><span class="big-pct" data-bind="price-${vm.address}">${fmtPct(vm.price)}</span><span class="chance">chance</span></div>
    </div>
    <div class="card-spark">${sparkSvg(vm.address)}</div>
    <div class="card-meta"><span>Pool ${fmtUsd(vm.pool, 0)}</span><span>${awaiting ? "Ended — awaiting resolution" : timeLeft(vm.secondsLeft)}</span>${mine ? `<span class="mine">created by you</span>` : ""}</div>
    ${awaiting ? `<div class="card-actions"><button class="btn btn-ghost" data-open="${vm.address}">Open market →</button></div>` : `<div class="card-actions">
      <button class="btn btn-yes" data-open="${vm.address}" data-side="yes">Buy YES ${fmtPct(vm.price)}</button>
      <button class="btn btn-no" data-open="${vm.address}" data-side="no">Buy NO ${fmtPct(1 - vm.price)}</button>
    </div>`}
  </article>`;
}

function featuredCard(vm) {
  return `<section class="featured">
    <div class="feat-main">
      <div class="kicker">Biggest market right now · Pool ${fmtUsd(vm.pool, 0)}</div>
      <h2 class="feat-q">${esc(vm.name)}</h2>
      <div class="feat-stats">
        <span>Ends ${endsAt(vm.endsMs)}</span><span>${timeLeft(vm.secondsLeft)}</span>
        <span>${fmtNum(vm.totalYes + vm.totalNo)} shares issued</span>
      </div>
      <p class="feat-note">Resolved by the market's creator from the CoinGecko price at the end time — the pm-AMM has no oracle. <a href="#/market/${vm.address}">How this market works ↓</a></p>
    </div>
    <div class="feat-side">
      <div class="feat-price"><span class="feat-pct" data-bind="price-${vm.address}">${fmtPct(vm.price)}</span><span class="chance">chance of YES</span></div>
      <div class="feat-chart">${chartSvg(vm.address, 420, 110)}</div>
      <div class="card-actions">
        <button class="btn btn-yes btn-lg" data-open="${vm.address}" data-side="yes">Buy YES</button>
        <button class="btn btn-no btn-lg" data-open="${vm.address}" data-side="no">Buy NO</button>
      </div>
      <button class="btn btn-ghost btn-wide" data-open="${vm.address}">Open market →</button>
    </div>
  </section>`;
}

function renderHome() {
  const vms = listedAddresses().map((a) => state.markets.get(a)).filter(Boolean);
  const loading = !vms.length;
  const active = vms.filter((v) => !v.resolved).sort((x, y) => x.endsMs - y.endsMs);
  const resolved = vms.filter((v) => v.resolved).sort((x, y) => y.endsMs - x.endsMs);
  const feat = [...active].sort((x, y) => y.pool - x.pool)[0];
  const rest = active.filter((v) => v !== feat);
  app().innerHTML = `
    <div class="disclosure">
      <strong>Devnet demo.</strong> Every fund here is a test fund with no real value.
      Markets are <strong>resolved manually by their creator</strong> — the pm-AMM has no oracle, and Call It says so on every market.
      ${CONFIG.standins ? `<br><span class="standin">Showing live devnet markets from the pm-AMM testnet community while Call It's own launch markets are being created.</span>` : ""}
    </div>
    <div class="section-head">
      <h2 class="section-title"><span class="live-dot"></span>Active markets</h2>
      ${loading ? "" : `<span class="section-count">${active.length} open</span>`}
    </div>
    <p class="section-sub">Still trading — pick a side before the end time.</p>
    ${loading ? `<div class="loading">Loading live markets from Solana devnet…</div>` : feat ? featuredCard(feat) : `<div class="empty-note">No active markets right now.</div>`}
    ${rest.length ? `<div class="grid grid-after-feat">${rest.map(marketCard).join("")}</div>` : ""}
    ${resolved.length ? `
    <div class="section-head section-head-done">
      <h2 class="section-title">Resolved markets</h2>
      <span class="section-count">${resolved.length} finished</span>
    </div>
    <p class="section-sub">Already decided — winners can claim $1 per winning share on the market page.</p>
    <div class="grid">${resolved.map(marketCard).join("")}</div>` : ""}
    <section class="how">
      <h2 class="section-title">How Call It works</h2>
      <div class="how-grid">
        <div><h4>1 · Pick a market</h4><p>Each market is a yes/no question. The YES price is the market's probability: 37% means a YES share costs about $0.37 of test USDC.</p></div>
        <div><h4>2 · Buy YES or NO</h4><p>Trading runs on the pm-AMM, an on-chain automated market maker on Solana. If you are right, each winning share pays exactly $1.</p></div>
        <div><h4>3 · Get paid</h4><p>After the end time the market's creator resolves it (for Call It markets: from the CoinGecko price at that moment). Winners claim $1 per share, right here.</p></div>
      </div>
      <p class="fineprint">No hidden hands: resolution is centralised by design in the pm-AMM, so every market page names its resolution authority. Prices update about every ${CONFIG.pollMs / 1000} seconds from the chain.</p>
    </section>`;
  bindOpenButtons();
}

function bindOpenButtons() {
  app().querySelectorAll("[data-open]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const side = el.dataset.side;
      if (side) state.trade = { mode: side === "yes" ? "buyYes" : "buyNo", amount: "" };
      location.hash = `#/market/${el.dataset.open}`;
    });
  });
}

// ------------------------------------------------------------ detail view
const MODES = {
  buyYes: { dir: "usdcToYes", inUnit: "USDC", label: "Buy YES" },
  buyNo: { dir: "usdcToNo", inUnit: "USDC", label: "Buy NO" },
  sellYes: { dir: "yesToUsdc", inUnit: "YES", label: "Sell YES" },
  sellNo: { dir: "noToUsdc", inUnit: "NO", label: "Sell NO" },
};

function myPos(addr) {
  return state.balances?.pos.get(addr) || { yes: 0, no: 0 };
}

function tradeQuote(vm) {
  const amt = parseFloat(state.trade.amount);
  if (!amt || amt <= 0 || vm.resolved || vm.expired) return null;
  const micro = Math.round(amt * 1e6);
  try {
    const q = quoteSwap(vm.acct, MODES[state.trade.mode].dir, micro);
    return { micro, out: q.out / 1e6, fee: q.fee / 1e6, avg: q.avgPrice };
  } catch { return null; }
}

function renderMarket(addr) {
  const vm = state.markets.get(addr);
  if (!vm) {
    app().innerHTML = `<a class="back" href="#/">← All markets</a><div class="loading">Loading market from Solana devnet…</div>`;
    refreshMarkets([addr]).then(rerender).catch(() => {});
    return;
  }
  const pos = myPos(addr);
  const isAuthority = state.wallet && state.wallet.pubkey.toBase58() === vm.authority;
  const q = tradeQuote(vm);
  const mode = MODES[state.trade.mode];
  const winnerBal = vm.winner === "yes" ? pos.yes : vm.winner === "no" ? pos.no : 0;

  const statusChip = vm.resolved
    ? `<span class="chip chip-done">Resolved · ${vm.winner?.toUpperCase()} won</span>`
    : vm.expired
      ? `<span class="chip chip-warn">Ended · awaiting resolution</span>`
      : `<span class="chip chip-live">Live · ${timeLeft(vm.secondsLeft)}</span>`;

  const tradePanel = vm.resolved
    ? `<div class="panel"><h3>Market resolved</h3>
        <p class="panel-note">The creator resolved this market: <strong>${vm.winner?.toUpperCase()}</strong> won.
        Resolution in the pm-AMM is <strong>centralised</strong> — the market's creator decides the outcome; there is no oracle.</p>
        ${winnerBal > 0
          ? `<div class="claim-box"><div class="claim-amt">You hold ${fmtNum(winnerBal)} winning shares</div>
             <div class="claim-sub">Worth ${fmtUsd(winnerBal)} — $1 per winning share, paid in test USDC.</div>
             <button class="btn btn-primary btn-wide" id="t-claim">Claim ${fmtUsd(winnerBal)}</button></div>`
          : `<p class="panel-note">You hold no winning shares in this market.</p>`}
      </div>`
    : vm.expired
      ? `<div class="panel"><h3>Trading closed</h3><p class="panel-note">This market ended at ${endsAt(vm.endsMs)}. Only its creator can resolve it now.</p>
        ${isAuthority ? `<div class="claim-box"><div class="claim-amt">You are the resolution authority</div>
          <div class="claim-sub">Resolve from the CoinGecko price at the end time. This decision is final and made by you alone — there is no oracle.</div>
          <div class="row2"><button class="btn btn-yes" id="t-res-yes">Resolve: YES won</button><button class="btn btn-no" id="t-res-no">Resolve: NO won</button></div></div>` : ""}
        </div>`
      : `<div class="panel">
        <div class="tabs">${Object.entries(MODES).map(([k, m]) =>
          `<button class="tab ${state.trade.mode === k ? "on" : ""} ${k.includes("Yes") ? "tab-yes" : "tab-no"}" data-mode="${k}">${m.label}</button>`).join("")}</div>
        <label class="amt-lab">Amount <span>(${mode.inUnit === "USDC" ? "test USDC" : mode.inUnit + " shares"})</span></label>
        <div class="amt-row"><input id="t-amt" type="number" min="0" step="any" placeholder="0.0" value="${esc(state.trade.amount)}">
          <button class="btn btn-ghost" id="t-max">Max</button></div>
        <div class="quote" id="t-quote">${quoteHtml(vm, q)}</div>
        <button class="btn ${state.trade.mode.includes("Yes") ? "btn-yes" : "btn-no"} btn-wide btn-lg" id="t-go">
          ${state.wallet ? mode.label : "Connect a wallet to trade"}</button>
        <p class="fineprint">2% fee on USDC legs, charged by the pm-AMM program. Devnet test funds only — nothing here has real value.</p>
      </div>`;

  app().innerHTML = `
    <a class="back" href="#/">← All markets</a>
    <div class="detail-head">
      <h1>${esc(vm.name)}</h1>
      <div class="detail-meta">${statusChip}<span>Pool <strong>${fmtUsd(vm.pool)}</strong></span>
      <span>Ends ${endsAt(vm.endsMs)}</span><span>${fmtNum(vm.totalYes + vm.totalNo)} shares issued</span></div>
    </div>
    <div class="detail-grid">
      <div class="detail-main">
        <div class="price-row"><span class="feat-pct" data-bind="price-${vm.address}">${fmtPct(vm.price)}</span><span class="chance">chance of YES · NO is ${fmtPct(1 - vm.price)}</span></div>
        ${chartSvg(addr, 680, 190)}
        <h3 class="sub-title">Your position</h3>
        ${state.wallet
          ? `<div class="pos-box">
               <div><span class="pos-lab">YES shares</span><strong>${fmtNum(pos.yes)}</strong><span class="pos-val">≈ ${fmtUsd(pos.yes * vm.price)} now · pays ${fmtUsd(pos.yes)} if YES wins</span></div>
               <div><span class="pos-lab">NO shares</span><strong>${fmtNum(pos.no)}</strong><span class="pos-val">≈ ${fmtUsd(pos.no * (1 - vm.price))} now · pays ${fmtUsd(pos.no)} if NO wins</span></div>
               ${pos.yes > 0 && pos.no > 0 && !vm.resolved ? `<button class="btn btn-ghost" id="t-redeem">Redeem ${fmtNum(Math.min(pos.yes, pos.no))} YES+NO pairs for ${fmtUsd(Math.min(pos.yes, pos.no))}</button>` : ""}
             </div>`
          : `<p class="panel-note">Connect a wallet to see your position in this market.</p>`}
        <h3 class="sub-title">About this market</h3>
        <div class="about">
          <p><strong>Resolution — read this first.</strong> The pm-AMM has <strong>no oracle</strong>. This market is resolved manually by its creator,
          <a href="${solscanAcct(vm.authority)}" target="_blank" rel="noopener">${short(vm.authority)}</a>, after the end time.
          For Call It launch markets the rule is: the CoinGecko SOL/USD price at the end time decides. Whoever creates a market holds this power — it is centralised by design, and we label it rather than hide it.</p>
          <p class="fineprint">Market account <a href="${solscanAcct(vm.address)}" target="_blank" rel="noopener">${short(vm.address)}</a> · pm-AMM program ${short(CONFIG.programId)} · collateral: devnet mock USDC. Prices are the AMM's live implied probabilities, refreshed about every ${CONFIG.pollMs / 1000}s.</p>
        </div>
      </div>
      <aside class="detail-side">${tradePanel}</aside>
    </div>`;

  // --- wire trade panel
  const amtEl = $("#t-amt");
  if (amtEl) {
    amtEl.addEventListener("input", () => {
      state.trade.amount = amtEl.value;
      const nq = tradeQuote(state.markets.get(addr));
      const qEl = $("#t-quote");
      if (qEl) qEl.innerHTML = quoteHtml(state.markets.get(addr), nq);
    });
    $("#t-max").onclick = () => {
      if (!state.balances) return;
      const m = state.trade.mode;
      const max = m === "buyYes" || m === "buyNo" ? state.balances.musdc : m === "sellYes" ? myPos(addr).yes : myPos(addr).no;
      state.trade.amount = String(Math.floor(max * 100) / 100);
      amtEl.value = state.trade.amount;
      amtEl.dispatchEvent(new Event("input"));
    };
  }
  app().querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { state.trade.mode = b.dataset.mode; rerender(); }));
  const go = $("#t-go");
  if (go) go.onclick = () => doTrade(addr);
  const claim = $("#t-claim");
  if (claim) claim.onclick = () => doClaim(addr);
  const redeem = $("#t-redeem");
  if (redeem) redeem.onclick = () => doRedeem(addr);
  const ry = $("#t-res-yes"), rn = $("#t-res-no");
  if (ry) ry.onclick = () => doResolve(addr, "yes");
  if (rn) rn.onclick = () => doResolve(addr, "no");
}

function quoteHtml(vm, q) {
  if (vm.resolved || vm.expired) return "";
  if (!q) return `<div class="q-row"><span>Enter an amount to see the live quote from the AMM.</span></div>`;
  const mode = state.trade.mode;
  if (mode === "buyYes" || mode === "buyNo") {
    const side = mode === "buyYes" ? "YES" : "NO";
    return `<div class="q-row"><span>You receive ≈</span><strong>${fmtNum(q.out)} ${side} shares</strong></div>
      <div class="q-row"><span>Avg. price</span><span>${fmtUsd(1 / q.avg, 3)} per share</span></div>
      <div class="q-row"><span>AMM fee (2%)</span><span>${fmtUsd(q.fee)}</span></div>
      <div class="q-row"><span>If ${side} wins, you get</span><strong>${fmtUsd(q.out)}</strong></div>`;
  }
  return `<div class="q-row"><span>You receive ≈</span><strong>${fmtUsd(q.out)} test USDC</strong></div>
    <div class="q-row"><span>Avg. price</span><span>${fmtUsd(q.avg, 3)} per share</span></div>
    <div class="q-row"><span>AMM fee (2%)</span><span>${fmtUsd(q.fee)}</span></div>`;
}

// ------------------------------------------------------------ actions
function humanErr(e) {
  const msg = String((e && e.message) || e);
  if (/pay transaction fees|insufficient lamports|no record of a prior credit|Insufficient funds/i.test(msg))
    return "your wallet holds no devnet SOL to pay transaction fees. The pm-AMM faucet's SOL reserve is limited and currently dry — claim again later, or trade from a wallet that already holds devnet SOL. (Your test USDC is untouched.)";
  if (/SlippageExceeded|6007/.test(msg)) return "the price moved against the quote before the trade landed (slippage). Try again.";
  if (/resolved or expired/i.test(msg)) return "this market is no longer trading.";
  return msg;
}
function recordTrade(rec) {
  const all = loadJson("callit.trades.v1", []);
  all.unshift(rec);
  localStorage.setItem("callit.trades.v1", JSON.stringify(all.slice(0, 200)));
}

async function doTrade(addr) {
  const vm = state.markets.get(addr);
  if (!state.wallet) { toast("Connect a wallet first — or use the instant demo wallet."); return; }
  const q = tradeQuote(vm);
  if (!q) { toast("Enter an amount first."); return; }
  const btn = $("#t-go");
  if (btn) { btn.disabled = true; btn.textContent = "Sending…"; }
  try {
    const sig = await state.wallet.client.send.swap(new PublicKey(addr), MODES[state.trade.mode].dir, q.micro, minOutput(q));
    recordTrade({ sig, market: addr, name: vm.name, mode: state.trade.mode, amountIn: parseFloat(state.trade.amount), estOut: q.out, t: Date.now() });
    toast(`Trade confirmed: ${MODES[state.trade.mode].label} on “${vm.name}”.`, solscanTx(sig));
    state.trade.amount = "";
    await Promise.all([refreshMarkets(), refreshWallet()]);
  } catch (e) {
    toast("Trade failed: " + humanErr(e));
  }
  rerender();
}

async function doClaim(addr) {
  if (!state.wallet) return;
  const btn = $("#t-claim");
  if (btn) { btn.disabled = true; btn.textContent = "Claiming…"; }
  try {
    const sig = await state.wallet.client.send.claimWinnings(new PublicKey(addr));
    recordTrade({ sig, market: addr, name: state.markets.get(addr)?.name || addr, mode: "claim", amountIn: 0, estOut: 0, t: Date.now() });
    toast("Winnings claimed — $1 per winning share, paid in test USDC.", solscanTx(sig));
    await Promise.all([refreshMarkets(), refreshWallet()]);
  } catch (e) { toast("Claim failed: " + humanErr(e)); }
  rerender();
}

async function doRedeem(addr) {
  if (!state.wallet) return;
  const pos = myPos(addr);
  const pairs = Math.min(pos.yes, pos.no);
  if (pairs <= 0) return;
  try {
    const sig = await state.wallet.client.send.redeemPair(new PublicKey(addr), Math.floor(pairs * 1e6));
    toast(`Redeemed ${fmtNum(pairs)} YES+NO pairs for ${fmtUsd(pairs)}.`, solscanTx(sig));
    await Promise.all([refreshMarkets(), refreshWallet()]);
  } catch (e) { toast("Redeem failed: " + humanErr(e)); }
  rerender();
}

async function doResolve(addr, side) {
  if (!state.wallet) return;
  if (!confirm(`Resolve this market as “${side.toUpperCase()} won”? This is final, and you are the authority making this call.`)) return;
  try {
    const sig = await state.wallet.client.send.resolveMarket(new PublicKey(addr), side);
    toast(`Market resolved: ${side.toUpperCase()} won.`, solscanTx(sig));
    await refreshMarkets();
  } catch (e) { toast("Resolve failed: " + humanErr(e)); }
  rerender();
}

// ------------------------------------------------------------ create view
function renderCreate() {
  app().innerHTML = `
    <a class="back" href="#/">← All markets</a>
    <h1 class="page-title">Create a market</h1>
    <p class="page-sub">Anyone with a Solana wallet can open a pm-AMM market. You seed it with test USDC, people trade against the AMM, and after the end time <strong>you</strong> resolve it.</p>
    <div class="panel form-panel">
      <label class="amt-lab">Question <span>— a yes/no question with a checkable answer</span></label>
      <input id="c-name" type="text" maxlength="60" placeholder="Will SOL close above $80 on Dec 20?">
      <div class="form-row">
        <div><label class="amt-lab">Duration (hours)</label><input id="c-dur" type="number" min="1" max="720" value="72"></div>
        <div><label class="amt-lab">Starting YES price (%)</label><input id="c-price" type="number" min="1" max="99" value="50"></div>
        <div><label class="amt-lab">Seed deposit (test USDC)</label><input id="c-dep" type="number" min="10" step="any" value="100"></div>
      </div>
      <div class="claim-box warn">
        <div class="claim-amt">You become the resolution authority</div>
        <div class="claim-sub">The pm-AMM has no oracle: after the end time, only your wallet can resolve this market, and your decision is final. Create only questions you can settle honestly from a public source (e.g. the CoinGecko price at the end time). Creating a market costs roughly 0.05 SOL in devnet rent + fees.</div>
      </div>
      <button class="btn btn-primary btn-wide btn-lg" id="c-go">${state.wallet ? "Create market" : "Connect a wallet first"}</button>
      <p class="fineprint" id="c-note">${state.wallet && state.balances ? `Your balances: ${fmtUsd(state.balances.musdc)} test USDC · ${state.balances.sol.toFixed(3)} SOL (devnet).` : "Devnet test funds only."}</p>
    </div>`;
  $("#c-go").onclick = async () => {
    if (!state.wallet) { toast("Connect a wallet first — the instant demo wallet works."); return; }
    const name = $("#c-name").value.trim();
    const dur = Math.floor(parseFloat($("#c-dur").value) * 3600);
    const priceBps = Math.round(parseFloat($("#c-price").value) * 100);
    const dep = parseFloat($("#c-dep").value);
    if (name.length < 8) { toast("Give the market a clearer question (min. 8 characters)."); return; }
    if (!(dur >= 3600)) { toast("Duration must be at least 1 hour."); return; }
    if (!(priceBps >= 100 && priceBps <= 9900)) { toast("Starting price must be between 1% and 99%."); return; }
    if (!(dep >= 10)) { toast("Seed deposit must be at least 10 test USDC."); return; }
    const btn = $("#c-go");
    btn.disabled = true; btn.textContent = "Creating on devnet…";
    try {
      const res = await state.wallet.client.send.createMarket({ name, durationSecs: dur, initialPriceBps: priceBps, depositUsdc: dep });
      const created = createdLocal(); created.unshift(res.marketPda);
      localStorage.setItem("callit.created.v1", JSON.stringify(created.slice(0, 20)));
      toast(`Market created: “${name}”.`, solscanTx(res.signature));
      state.trade = { mode: "buyYes", amount: "" };
      location.hash = `#/market/${res.marketPda}`;
      refreshMarkets([res.marketPda]).then(rerender).catch(() => {});
    } catch (e) {
      toast("Create failed: " + humanErr(e));
      btn.disabled = false; btn.textContent = "Create market";
    }
  };
}

// ------------------------------------------------------------ my predictions
/**
 * Payouts this wallet has already claimed, as far as local evidence goes:
 * claim actions recorded on this device (exact — Call It writes them the
 * moment a claim is sent) merged with "Claimed winnings" rows from the
 * History chain scan, when a scan has run this session. Deduplicated by
 * signature. This list can be incomplete — see the Finished bounds note.
 */
function claimedRows() {
  const bySig = new Map();
  for (const r of localTradeRows()) {
    if (r.mode !== "claim") continue;
    bySig.set(r.sig, { sig: r.sig, t: r.t, name: r.name || "", detail: "", source: "this device" });
  }
  for (const r of histScan.rows || []) {
    if (r.label !== "Claimed winnings") continue;
    const name = (r.market ? state.markets.get(r.market)?.name : "") || "";
    const prev = bySig.get(r.sig);
    if (prev) {
      prev.source = "on-chain";
      if (!prev.detail) prev.detail = r.detail || "";
      if (!prev.name) prev.name = name;
    } else {
      bySig.set(r.sig, { sig: r.sig, t: r.t, name, detail: r.detail || "", source: "on-chain" });
    }
  }
  return [...bySig.values()].sort((a, b) => b.t - a.t);
}

function renderPredictions() {
  if (!state.wallet) {
    app().innerHTML = `<h1 class="page-title">My predictions</h1>
      <div class="panel"><p class="panel-note">Connect a wallet to see what you hold. The instant demo wallet needs no extension and works right here — devnet only.</p>
      <button class="btn btn-primary" id="p-burner">⚡ Create demo wallet</button></div>`;
    $("#p-burner").onclick = () => { connectBurner(); toast("Demo wallet ready — claim test funds to trade."); };
    return;
  }
  if (!state.balances) {
    app().innerHTML = `<h1 class="page-title">My predictions</h1><div class="loading">Loading your positions from devnet…</div>`;
    refreshWallet().then(rerender).catch(() => {});
    return;
  }
  const b = state.balances;
  let totalNow = 0, totalPayout = 0, openRows = "", finRows = "";
  for (const addr of listedAddresses()) {
    const vm = state.markets.get(addr);
    const pos = b.pos.get(addr);
    if (!vm || !pos || (pos.yes <= 0 && pos.no <= 0)) continue;
    const nowVal = pos.yes * vm.price + pos.no * (1 - vm.price);
    totalNow += nowVal;
    const winnerBal = vm.winner === "yes" ? pos.yes : vm.winner === "no" ? pos.no : 0;
    if (vm.resolved) {
      totalPayout += winnerBal;
      finRows += `<div class="pos-row">
        <div class="pos-main"><a href="#/market/${addr}">${esc(vm.name)}</a>
          <span class="pos-meta">Resolved · ${vm.winner?.toUpperCase()} won · ended ${endsAt(vm.endsMs)}</span></div>
        <div class="pos-nums">
          ${pos.yes > 0 ? `<span class="pos-side yes">YES ${fmtNum(pos.yes)}<span class="side-tag">${vm.winner === "yes" ? " · won" : " · lost"}</span></span>` : ""}
          ${pos.no > 0 ? `<span class="pos-side no">NO ${fmtNum(pos.no)}<span class="side-tag">${vm.winner === "no" ? " · won" : " · lost"}</span></span>` : ""}
        </div>
        ${winnerBal > 0
          ? `<span class="result won">Won · pays ${fmtUsd(winnerBal)}</span><span class="fin-status">Unclaimed</span><button class="btn btn-primary" data-claim="${addr}">Claim ${fmtUsd(winnerBal)}</button>`
          : `<span class="result lost">Lost</span><span class="fin-status">Shares now worth $0 · nothing to claim</span>`}
      </div>`;
    } else {
      totalPayout += Math.max(pos.yes, pos.no);
      openRows += `<div class="pos-row">
        <div class="pos-main"><a href="#/market/${addr}">${esc(vm.name)}</a>
          <span class="pos-meta">${vm.expired ? "Ended · awaiting resolution" : `${timeLeft(vm.secondsLeft)} · YES at ${fmtPct(vm.price)}`}</span></div>
        <div class="pos-nums">
          ${pos.yes > 0 ? `<span class="pos-side yes">YES ${fmtNum(pos.yes)} · ≈${fmtUsd(pos.yes * vm.price)}</span>` : ""}
          ${pos.no > 0 ? `<span class="pos-side no">NO ${fmtNum(pos.no)} · ≈${fmtUsd(pos.no * (1 - vm.price))}</span>` : ""}
        </div>
      </div>`;
    }
  }
  const claimed = claimedRows();
  const claimedHtml = claimed.length ? `<div class="fin-claimed"><h4>Already claimed</h4>
    ${claimed.map((r) => `<div class="hist-row">
        <div class="hist-main"><strong>Claimed winnings</strong>
          <span class="pos-meta">${esc(r.name || "")}</span></div>
        <div class="hist-det">${esc(r.detail || "")}</div>
        <div class="hist-time">${r.t ? new Date(r.t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</div>
        <span class="src">${esc(r.source)}</span>
        <a href="${solscanTx(r.sig)}" target="_blank" rel="noopener">tx ↗</a>
      </div>`).join("")}
    </div>` : "";
  app().innerHTML = `
    <h1 class="page-title">My predictions</h1>
    <p class="page-sub">Everything wallet <button class="addr-inline" data-copy="${state.wallet.pubkey.toBase58()}" title="Copy full address">${short(state.wallet.pubkey.toBase58())} ⧉</button> holds across Call It markets, valued at live AMM prices.</p>
    <div class="stat-strip">
      <div><span>Cash (test USDC)</span><strong>${fmtUsd(b.musdc)}</strong></div>
      <div><span>Positions value now</span><strong>${fmtUsd(totalNow)}</strong></div>
      <div><span>Best-case payout</span><strong>${fmtUsd(totalPayout)}</strong></div>
      <div><span>Devnet SOL</span><strong>${b.sol.toFixed(3)}</strong></div>
    </div>
    <h2 class="section-title">Open positions</h2>
    <div class="panel">${openRows || `<p class="panel-note">No open positions. Pick a market and buy YES or NO — your shares will show up here.</p>`}</div>
    <h2 class="section-title">Finished predictions</h2>
    <div class="panel">
      ${finRows || (claimedHtml ? "" : `<p class="panel-note">Nothing finished yet. When a market you hold shares in resolves, it lands here with the outcome — and a claim button if you won.</p>`)}
      ${claimedHtml}
    </div>
    <p class="fineprint">How Finished works, honestly: it is read live from the YES/NO token balances this wallet holds <strong>right now</strong> in markets that have resolved — $1 per winning share, paid by the pm-AMM program. Claiming burns your winning shares, so a claimed market leaves the list above; payouts found in this device's trade records${histScan.rows ? " or in a chain scan" : " (run the chain scan in History to search for older ones)"} are listed under “Already claimed”, and that list can be incomplete. If you sold all your shares before a market resolved, that market never appears here — no tokens remain for a keyless browser read to prove the position from. Markets outside Call It's list are not shown. Resolution is by each market's creator (centralised, no oracle).</p>
    <p class="fineprint">Open-position values use the AMM's current implied prices and move as others trade. A share pays exactly $1 if its side wins, $0 if it loses.</p>`;
  app().querySelectorAll("[data-claim]").forEach((el) => (el.onclick = () => doClaim(el.dataset.claim)));
}

// ------------------------------------------------------------ history
function localTradeRows() {
  return loadJson("callit.trades.v1", []).map((r) => ({ ...r, source: "this device" }));
}

async function scanOnchain() {
  const owner = state.wallet.pubkey;
  const sigs = await conn.getSignaturesForAddress(owner, { limit: 100 });
  const cache = loadJson("callit.hist-scan.v1", {});
  const rows = [];
  let parsed = 0;
  for (const s of sigs) {
    if (s.err) continue;
    const cached = cache[s.signature];
    if (cached) { if (!cached.skip) rows.push(cached); continue; }
    if (parsed >= 40) continue;
    parsed++;
    const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (!tx) continue;
    const keys = tx.transaction.message.staticAccountKeys.map((k) => k.toBase58());
    if (!keys.includes(CONFIG.programId)) { cache[s.signature] = { skip: 1 }; continue; }
    const deltas = new Map();
    const pre = new Map(), post = new Map();
    for (const b of tx.meta?.preTokenBalances || []) if (b.owner === owner.toBase58()) pre.set(b.mint, (pre.get(b.mint) || 0) + b.uiTokenAmount.uiAmount);
    for (const b of tx.meta?.postTokenBalances || []) if (b.owner === owner.toBase58()) post.set(b.mint, (post.get(b.mint) || 0) + (b.uiTokenAmount.uiAmount || 0));
    for (const mint of new Set([...pre.keys(), ...post.keys()])) deltas.set(mint, (post.get(mint) || 0) - (pre.get(mint) || 0));
    const musdc = deltas.get(CONFIG.musdcMint) || 0;
    let label = "pm-AMM transaction", marketAddr = null, detail = "";
    for (const addr of listedAddresses()) {
      const vm = state.markets.get(addr);
      if (!vm) continue;
      const dy = deltas.get(vm.yesMint) || 0, dn = deltas.get(vm.noMint) || 0;
      if (!dy && !dn) continue;
      marketAddr = addr;
      if (musdc < 0 && dy > 0 && !dn) { label = "Bought YES"; detail = `${fmtUsd(-musdc)} → ${fmtNum(dy)} YES`; }
      else if (musdc < 0 && dn > 0 && !dy) { label = "Bought NO"; detail = `${fmtUsd(-musdc)} → ${fmtNum(dn)} NO`; }
      else if (musdc < 0 && dy > 0 && dn > 0) { label = "Added liquidity / pair mint"; detail = `${fmtUsd(-musdc)} → ${fmtNum(dy)} YES + ${fmtNum(dn)} NO`; }
      else if (musdc > 0 && dy < 0 && dn < 0) { label = "Redeemed YES+NO pairs"; detail = `${fmtNum(-dy)} pairs → ${fmtUsd(musdc)}`; }
      else if (musdc > 0 && dy < 0) { label = vm.resolved && vm.winner === "yes" ? "Claimed winnings" : "Sold YES"; detail = `${fmtNum(-dy)} YES → ${fmtUsd(musdc)}`; }
      else if (musdc > 0 && dn < 0) { label = vm.resolved && vm.winner === "no" ? "Claimed winnings" : "Sold NO"; detail = `${fmtNum(-dn)} NO → ${fmtUsd(musdc)}`; }
      break;
    }
    if (!marketAddr && Math.abs(musdc) < 1e-9) { cache[s.signature] = { skip: 1 }; continue; }
    const row = { sig: s.signature, t: (s.blockTime || 0) * 1000, label, detail, market: marketAddr, source: "on-chain" };
    cache[s.signature] = row;
    rows.push(row);
  }
  localStorage.setItem("callit.hist-scan.v1", JSON.stringify(cache));
  return rows;
}

let histScan = { rows: null, busy: false, addr: null };
function renderHistory() {
  if (!state.wallet) {
    app().innerHTML = `<h1 class="page-title">Transaction history</h1><div class="panel"><p class="panel-note">Connect a wallet to see its history.</p></div>`;
    return;
  }
  const waddr = state.wallet.pubkey.toBase58();
  if (histScan.addr !== waddr) histScan = { rows: null, busy: false, addr: waddr };
  if (!histScan.rows && !histScan.busy) {
    histScan.busy = true;
    scanOnchain()
      .then((rows) => { histScan.rows = rows; })
      .catch(() => { histScan.rows = []; })
      .finally(() => { histScan.busy = false; if ((location.hash || "").startsWith("#/history")) rerender(); });
  }
  const local = localTradeRows();
  const onchain = histScan.rows;
  const merged = new Map();
  for (const r of local) merged.set(r.sig, { sig: r.sig, t: r.t, label: (MODES[r.mode]?.label || (r.mode === "claim" ? "Claimed winnings" : r.mode)), detail: r.mode === "claim" ? "" : `${fmtUsd(r.amountIn)} in · ≈${fmtNum(r.estOut)} out`, market: r.market, name: r.name, source: r.source });
  for (const r of onchain || []) if (!merged.has(r.sig)) merged.set(r.sig, r);
  else merged.get(r.sig).source = "on-chain";
  const rows = [...merged.values()].sort((a, b) => b.t - a.t);
  app().innerHTML = `
    <h1 class="page-title">Transaction history</h1>
    <p class="page-sub">Your trades on Call It markets, for wallet <button class="addr-inline" data-copy="${state.wallet.pubkey.toBase58()}" title="Copy full address">${short(state.wallet.pubkey.toBase58())} ⧉</button>.</p>
    <div class="panel">
      ${rows.length ? rows.map((r) => `<div class="hist-row">
          <div class="hist-main"><strong>${esc(r.label)}</strong>
            <span class="pos-meta">${esc(r.name || (r.market ? state.markets.get(r.market)?.name || "" : ""))}</span></div>
          <div class="hist-det">${esc(r.detail || "")}</div>
          <div class="hist-time">${r.t ? new Date(r.t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</div>
          <span class="src">${esc(r.source)}</span>
          <a href="${solscanTx(r.sig)}" target="_blank" rel="noopener">tx ↗</a>
        </div>`).join("")
      : `<p class="panel-note">${histScan.busy ? "Scanning the chain for this wallet's pm-AMM trades…" : "No trades found yet for this wallet."}</p>`}
      <div class="hist-foot">
        <button class="btn btn-ghost" id="h-scan" ${histScan.busy ? "disabled" : ""}>${histScan.busy ? "Scanning chain…" : onchain ? "Re-scan chain" : "Scan chain for more"}</button>
        <p class="fineprint">How this works, honestly: trades you make in Call It are recorded instantly on this device. The chain scan reconstructs trades from your wallet's recent on-chain transactions (token balance changes in pm-AMM transactions) — it covers this wallet's <strong>last 100 signatures</strong> and parses up to 40 not-yet-cached transactions per scan, so it can still miss older trades or trades made through other programs. Labels like “Sold” vs “Claimed” are inferred from balance changes and the market's current state.</p>
      </div>
    </div>`;
  const btn = $("#h-scan");
  if (btn) btn.onclick = async () => {
    histScan.busy = true; rerender();
    try { histScan.rows = await scanOnchain(); }
    catch (e) { toast("Chain scan failed: " + (e.message || e)); }
    histScan.busy = false; rerender();
  };
}

// ------------------------------------------------------------ router / init
function updateBinds() {
  document.querySelectorAll("[data-bind]").forEach((el) => {
    const idx = el.dataset.bind.indexOf("-");
    const kind = el.dataset.bind.slice(0, idx), addr = el.dataset.bind.slice(idx + 1);
    const vm = state.markets.get(addr);
    if (vm && kind === "price") el.textContent = fmtPct(vm.price);
  });
}

function rerender() {
  const a = document.activeElement;
  if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT")) { updateBinds(); return; }
  route();
}

function route() {
  renderHeader();
  const h = location.hash || "#/";
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === h.split("/").slice(0, 2).join("/") || (a.getAttribute("href") === "#/" && h === "#/")));
  const m = h.match(/^#\/market\/(.+)$/);
  if (m) renderMarket(decodeURIComponent(m[1]));
  else if (h.startsWith("#/create")) renderCreate();
  else if (h.startsWith("#/predictions")) renderPredictions();
  else if (h.startsWith("#/history")) renderHistory();
  else renderHome();
}

window.addEventListener("hashchange", route);

async function tick() {
  if (document.hidden) return;
  try {
    const h = location.hash || "";
    const m = h.match(/^#\/market\/(.+)$/);
    await refreshMarkets(m ? [decodeURIComponent(m[1])] : []);
    if (state.wallet) await refreshWallet();
    rerender();
  } catch { /* public RPC hiccup — keep last good data on screen */ }
}

renderHeader();
route();
refreshMarkets().then(() => { rerender(); renderHeader(); }).catch(() => {});
setInterval(tick, CONFIG.pollMs);
