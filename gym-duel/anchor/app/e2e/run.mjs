// Gym Duel end-to-end suite: drives the real app in phone-sized browsers
// against the program on devnet. Every scenario uses fresh wallets funded from
// the funder, and leftover SOL is swept back at the end.
//
//   node e2e/run.mjs <funder-keypair.json>
//   E2E_APP_URL=https://your-deployment node e2e/run.mjs <funder-keypair.json>
//
// With E2E_APP_URL the suite tests that deployment instead of starting the scan
// server and web app locally (no REGISTRAR_KEYPAIR or ANTHROPIC_API_KEY needed
// here: the deployment has its own). The funder should be the program's fee
// wallet, or the exact-fee check fails.
//
// Needs: a registrar keypair (REGISTRAR_KEYPAIR, the key in the program config),
// Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`),
// and about 0.6 devnet SOL in the funder (most of it comes back).
// Optional: ANTHROPIC_API_KEY to also test reading a real card photo.
// Screenshots land in e2e/results/.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";

const require = createRequire(import.meta.url);
let chromium, devices;
try {
  ({ chromium, devices } = require("playwright"));
} catch {
  console.error("Playwright is not installed. Run: npm i -g playwright && npx playwright install chromium");
  process.exit(1);
}

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const APP_PORT = 5174;
const REMOTE = process.env.E2E_APP_URL?.replace(/\/$/, "");
const APP = REMOTE ?? `http://localhost:${APP_PORT}`;
const RESULTS = new URL("./results/", import.meta.url).pathname;
const PHONE = { ...devices["iPhone 13"], deviceScaleFactor: 1 };
const STAKE = 0.01;
const PAYOUT = 0.0194; // pot of 0.02 minus the 3% fee
const FEE = 0.0006;

if (!process.argv[2]) {
  console.error("usage: node e2e/run.mjs <funder-keypair.json>");
  process.exit(1);
}
if (!REMOTE && !process.env.REGISTRAR_KEYPAIR) {
  console.error("Set REGISTRAR_KEYPAIR to the registrar key from the program config.");
  process.exit(1);
}
const funder = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(process.argv[2], "utf8"))),
);
const conn = new Connection(RPC, "confirmed");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (tag, ...a) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s] ${tag.padEnd(8)}`, ...a);
const sol = async (pk) => (await conn.getBalance(pk)) / LAMPORTS_PER_SOL;
const near = (a, b, tol = 0.00002) => Math.abs(a - b) <= tol;
const wallets = [];

// ---------- chain helpers ----------

async function sendAndPoll(tx, signers) {
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 90; i++) {
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return sig;
    await sleep(500);
  }
  throw new Error(`tx ${sig} not confirmed`);
}

// The funder is also the program's fee wallet, so anything that moves its
// balance runs one at a time and the fee check sees only the claim.
let funderQueue = Promise.resolve();
function withFunder(fn) {
  const run = funderQueue.then(fn, fn);
  funderQueue = run.catch(() => {});
  return run;
}

async function fund(kp, amount) {
  await withFunder(() => sendAndPoll(
    new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: funder.publicKey,
        toPubkey: kp.publicKey,
        lamports: Math.round(amount * LAMPORTS_PER_SOL),
      }),
    ),
    [funder],
  ));
}

async function newWallet(amount) {
  const kp = Keypair.generate();
  wallets.push(kp);
  if (amount > 0) await fund(kp, amount);
  return kp;
}

async function sweep(kp) {
  const lamports = await conn.getBalance(kp.publicKey);
  if (lamports <= 5000) return 0;
  await sendAndPoll(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: funder.publicKey, lamports: lamports - 5000 }),
    ),
    [kp],
  );
  return (lamports - 5000) / LAMPORTS_PER_SOL;
}

// ---------- browser helpers ----------

let browser;
async function openPlayer(kp, name) {
  const ctx = await browser.newContext(PHONE);
  await ctx.addInitScript((secret) => {
    try {
      localStorage.setItem("gymduel-player-keypair", secret);
    } catch {
      // the page will make its own wallet
    }
  }, JSON.stringify(Array.from(kp.secretKey)));
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") page.errors.push(m.text().slice(0, 160));
  });
  page.tag = name;
  page.shot = (label) => page.screenshot({ path: `${RESULTS}${name}-${label}.png`, fullPage: true });
  return page;
}

async function openHome(p) {
  await p.goto(APP);
  await p.getByText(/of 12 cards/).waitFor({ timeout: 45_000 });
}

async function binderCount(p) {
  const text = await p.locator(".binder .section-meta").innerText();
  return Number(text.split(" ")[0]);
}

async function takeStarters(p) {
  await p.getByRole("button", { name: "Get three starter cards" }).click();
  await p.getByText("3 of 12 cards").waitFor({ timeout: 90_000 });
}

/** Add a card from the scan sheet's name search. */
async function addBySearch(p, query, exactName) {
  const before = await binderCount(p);
  await p.getByRole("button", { name: "Scan a card" }).click();
  await p.fill("#scan-query", query);
  const row = p.locator(".scan-result").filter({ has: p.locator(".tcg-name", { hasText: new RegExp(`^${exactName}$`) }) }).first();
  await row.getByRole("button", { name: "Add to binder" }).click();
  await p.getByText(`${exactName} is in your binder.`).waitFor({ timeout: 90_000 });
  const owned = await row.getByRole("button").innerText();
  await p.getByRole("button", { name: "Close" }).click();
  await p.getByText(`${before + 1} of 12 cards`).waitFor({ timeout: 30_000 });
  return owned;
}

const binderTile = (p, name) =>
  p.locator(".binder .tcg-button").filter({ has: p.locator(".tcg-name", { hasText: new RegExp(`^${name}$`) }) }).first();

async function setTeam(p, names) {
  const selected = p.locator(".binder .tcg-selected");
  while ((await selected.count()) > 0) await selected.first().click();
  for (const n of names) await binderTile(p, n).click();
}

async function chooseStake(p, amount) {
  await p.getByRole("button", { name: amount === 0 ? "Free" : `${amount} SOL`, exact: true }).click();
}

/** Play rounds until the match is over: first unused card, one Energy. */
async function playToEnd(p, { reloadAfterRound } = {}) {
  for (let round = 1; round <= 3; round++) {
    const next = await Promise.race([
      p.locator(".lock-card").waitFor({ timeout: 180_000 }).then(() => "pick"),
      p.locator(".done-card").waitFor({ timeout: 180_000 }).then(() => "done"),
    ]);
    if (next === "done") break;
    await sleep(500);
    await p.locator(".board section").nth(1).locator(".tcg-button").first().click();
    const more = p.getByRole("button", { name: "More Energy" });
    if (await more.isEnabled()) await more.click();
    await p.getByRole("button", { name: "Lock in this pick" }).click();
    await p.waitForFunction(() => document.querySelector(".replay h3") || document.querySelector(".done-card"), null, { timeout: 180_000 });
    const verdict = await p.locator(".replay h3").first().innerText().catch(() => "");
    log(p.tag, `round ${round}: ${verdict}`);
    if (reloadAfterRound === round) {
      log(p.tag, "reloading the page mid-match");
      await p.reload();
    }
    if (await p.waitForSelector(".done-card", { timeout: 6000 }).then(() => true).catch(() => false)) break;
  }
  await p.locator(".done-card").waitFor({ timeout: 120_000 });
  // Headings are styled uppercase; compare their text case-insensitively.
  return (await p.locator(".done-card h3").innerText()).toLowerCase();
}

async function settle(p) {
  await p.locator(".done-card .btn-primary").click();
  await p.getByRole("button", { name: "Play again" }).waitFor({ timeout: 180_000 });
  return p.locator(".done-card .status-line").innerText();
}

const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

// ---------- scenarios ----------

/** Funding screen, starters, name search, team budget, free robot match. */
async function soloJourney() {
  const kp = await newWallet(0.02);
  const p = await openPlayer(kp, "solo");
  const steps = [];
  try {
    await openHome(p);
    expect((await binderCount(p)) === 0, "new wallet should start with an empty binder");
    await takeStarters(p);
    steps.push("starter cards");

    const owned = await addBySearch(p, "Charizard", "Charizard");
    expect(owned === "In binder", `owned card button reads "${owned}"`);
    await addBySearch(p, "Tapu Koko", "Tapu Koko V");
    await addBySearch(p, "Regirock", "Regirock V");
    steps.push("3 cards added by name search");

    await setTeam(p, ["Tapu Koko V", "Regirock V"]);
    await p.getByText("This team costs too much").waitFor({ timeout: 5000 });
    expect(await p.getByRole("button", { name: "Battle the Gym Leader" }).isDisabled(), "play enabled for an over-budget team");
    await p.shot("1-over-budget");
    steps.push("over-budget team blocked");

    await setTeam(p, ["Charizard", "Bulbasaur", "Squirtle"]);
    expect(await p.getByRole("button", { name: "Battle the Gym Leader" }).isEnabled(), "play disabled for a legal team");
    await chooseStake(p, 0);
    await p.getByText("Free play: no SOL at stake").waitFor({ timeout: 5000 });
    await p.getByRole("button", { name: "Battle the Gym Leader" }).click();

    await p.locator(".fund-card").waitFor({ timeout: 45_000 });
    await p.shot("2-needs-funds");
    log("solo", "funding screen shown; sending 0.12 SOL");
    await fund(kp, 0.12);
    await p.locator(".lock-card").waitFor({ timeout: 180_000 });
    steps.push("funding screen, then continued by itself");

    // Card names come from a binder lookup that may retry; give it time.
    const named = await p
      .locator(".board section")
      .nth(1)
      .locator(".tcg-name", { hasText: /^Charizard$/ })
      .waitFor({ timeout: 25_000 })
      .then(() => true)
      .catch(() => false);
    const myTeam = await p.locator(".board section").nth(1).locator(".tcg-name").allInnerTexts();
    expect(named, `team on the board is ${myTeam.join(", ")}`);
    expect((await p.locator(".pot-banner").innerText()).includes("Free play"), "free match shows a stake banner");
    await p.shot("3-pick");
    const result = await playToEnd(p);
    await p.shot("4-result");
    const settled = await settle(p);
    expect(settled.includes("settled on Solana"), `settle message: ${settled}`);
    steps.push(`free match: ${result.toLowerCase()}, settled`);
    return steps.join("; ");
  } finally {
    await p.shot("z-final").catch(() => {});
    if (p.errors.length) log("solo", "page errors:", p.errors.slice(0, 5));
  }
}

/** Staked two-player match where the guest reloads mid-match. */
async function pvpWithReload() {
  const [hostKp, guestKp] = await Promise.all([newWallet(0.1), newWallet(0.1)]);
  const host = await openPlayer(hostKp, "pvp-host");
  const guest = await openPlayer(guestKp, "pvp-guest");
  try {
    await openHome(host);
    await takeStarters(host);
    await setTeam(host, ["Bulbasaur", "Charmander", "Squirtle"]);
    await chooseStake(host, STAKE);
    await host.getByRole("button", { name: "Challenge a friend" }).click();
    await host.locator(".share-card").waitFor({ timeout: 120_000 });
    const gameId = new URL(host.url()).searchParams.get("game");
    log("pvp", `host waiting, game ${gameId}`);

    await guest.goto(`${APP}/?game=${gameId}&join=1`);
    await guest.locator(".join-card").waitFor({ timeout: 45_000 });
    expect((await guest.locator(".join-card").innerText()).includes(`Joining stakes ${STAKE} SOL`), "join card does not show the stake");
    await guest.shot("1-join");
    await guest.getByRole("button", { name: /Join and stake/ }).click();

    const [hostResult, guestResult] = await Promise.all([playToEnd(host), playToEnd(guest, { reloadAfterRound: 1 })]);
    log("pvp", `host: ${hostResult} | guest: ${guestResult}`);
    expect(hostResult.includes("won") !== guestResult.includes("won"), "both or neither won");

    const [winner, loser] = hostResult.includes("won") ? [host, guest] : [guest, host];
    const winnerKp = winner === host ? hostKp : guestKp;
    const before = await sol(winnerKp.publicKey);
    const { msg, fee } = await withFunder(async () => {
      const feeBefore = await sol(funder.publicKey);
      const msg = await settle(winner);
      return { msg, fee: (await sol(funder.publicKey)) - feeBefore };
    });
    const gained = (await sol(winnerKp.publicKey)) - before;
    await winner.shot("2-settled");
    expect(msg.includes(`${PAYOUT.toFixed(4)} SOL was paid`), `winner message: ${msg}`);
    // The fee is exact. The winner also pays transaction fees and gets back the
    // rent of the delegation records it created, so its gain is only bounded.
    expect(near(fee, FEE), `fee wallet gained ${fee}`);
    expect(gained > PAYOUT - 0.0003 && gained < PAYOUT + 0.003, `winner gained ${gained}`);
    const loserMsg = await settle(loser);
    expect(loserMsg.includes("paid to the winner"), `loser message: ${loserMsg}`);
    return `reload resumed; fee wallet +${fee.toFixed(5)} SOL; winner +${gained.toFixed(5)} SOL (payout plus delegation rent back, less tx fees)`;
  } finally {
    for (const p of [host, guest]) {
      await p.shot("z-final").catch(() => {});
      if (p.errors.length) log(p.tag, "page errors:", p.errors.slice(0, 5));
    }
  }
}

/** The guest never picks; the host claims the match after the timer. */
async function forfeit() {
  const [hostKp, guestKp] = await Promise.all([newWallet(0.1), newWallet(0.1)]);
  const host = await openPlayer(hostKp, "forfeit-host");
  const guest = await openPlayer(guestKp, "forfeit-guest");
  try {
    await openHome(host);
    await takeStarters(host);
    await setTeam(host, ["Bulbasaur", "Charmander", "Squirtle"]);
    await chooseStake(host, STAKE);
    await host.getByRole("button", { name: "Challenge a friend" }).click();
    await host.locator(".share-card").waitFor({ timeout: 120_000 });
    const gameId = new URL(host.url()).searchParams.get("game");
    await guest.goto(`${APP}/?game=${gameId}&join=1`);
    await guest.getByRole("button", { name: /Join and stake/ }).click();
    await guest.locator(".lock-card").waitFor({ timeout: 180_000 });
    log("forfeit", "guest is in and will not pick");

    await host.locator(".lock-card").waitFor({ timeout: 180_000 });
    await host.locator(".board section").nth(1).locator(".tcg-button").first().click();
    await host.getByRole("button", { name: "Lock in this pick" }).click();
    const claim = host.getByRole("button", { name: "Opponent timed out: claim the match" });
    await claim.waitFor({ timeout: 120_000 });
    log("forfeit", "claim button shown");
    await host.shot("1-claim");
    await claim.click();

    const hostResult = (await host.locator(".done-card h3").innerText({ timeout: 120_000 })).toLowerCase();
    await host.locator(".replay h3").getByText("Your opponent ran out of time").waitFor({ timeout: 10_000 });
    const guestResult = (await guest.locator(".done-card h3").innerText({ timeout: 120_000 })).toLowerCase();
    await guest.locator(".replay h3").getByText("You ran out of time").waitFor({ timeout: 10_000 });
    expect(hostResult.includes("won") && guestResult.includes("lost"), `host ${hostResult}, guest ${guestResult}`);
    await guest.shot("2-timed-out");

    const before = await sol(hostKp.publicKey);
    const { msg, fee } = await withFunder(async () => {
      const feeBefore = await sol(funder.publicKey);
      const msg = await settle(host);
      return { msg, fee: (await sol(funder.publicKey)) - feeBefore };
    });
    const gained = (await sol(hostKp.publicKey)) - before;
    expect(near(fee, FEE), `fee wallet gained ${fee}`);
    expect(gained > PAYOUT - 0.0003 && gained < PAYOUT + 0.003, `host gained ${gained}`);
    return `claim shown after the timer; host won and got +${gained.toFixed(5)} SOL (${msg})`;
  } finally {
    for (const p of [host, guest]) {
      await p.shot("z-final").catch(() => {});
      if (p.errors.length) log(p.tag, "page errors:", p.errors.slice(0, 5));
    }
  }
}

/** The host cancels before anyone joins; the link then shows it is closed. */
async function cancel() {
  const hostKp = await newWallet(0.05);
  const visitorKp = await newWallet(0);
  const host = await openPlayer(hostKp, "cancel-host");
  const visitor = await openPlayer(visitorKp, "cancel-visitor");
  try {
    await openHome(host);
    await takeStarters(host);
    await setTeam(host, ["Bulbasaur", "Charmander", "Squirtle"]);
    await chooseStake(host, STAKE);
    await host.getByRole("button", { name: "Challenge a friend" }).click();
    await host.locator(".share-card").waitFor({ timeout: 120_000 });
    const gameId = new URL(host.url()).searchParams.get("game");
    const before = await sol(hostKp.publicKey);
    await host.getByRole("button", { name: "Cancel and get your stake back" }).click();
    await host.getByRole("heading", { name: "Match cancelled" }).waitFor({ timeout: 90_000 });
    const back = (await sol(hostKp.publicKey)) - before;
    await host.shot("1-cancelled");
    expect(back > STAKE - 0.0001, `host got back ${back}`);

    await visitor.goto(`${APP}/?game=${gameId}&join=1`);
    await visitor.getByRole("heading", { name: "Match cancelled" }).waitFor({ timeout: 45_000 });
    const text = await visitor.locator(".done-card").innerText();
    expect(text.includes("host cancelled"), `visitor sees: ${text}`);
    await visitor.shot("2-link");
    return `refund +${back.toFixed(5)} SOL; invite link shows the match is closed`;
  } finally {
    for (const p of [host, visitor]) {
      await p.shot("z-final").catch(() => {});
      if (p.errors.length) log(p.tag, "page errors:", p.errors.slice(0, 5));
    }
  }
}

/** A photo of a real card: read with a key, or the search fallback without one. */
async function photoScan() {
  const res = await fetch("https://images.pokemontcg.io/base1/4_hires.png").catch(() => null);
  if (!res?.ok) return "SKIP: could not download a test card image";
  const scanEnabled = REMOTE ? true : !!process.env.ANTHROPIC_API_KEY;
  const buffer = Buffer.from(await res.arrayBuffer());
  const kp = await newWallet(0);
  const p = await openPlayer(kp, "scan");
  try {
    await openHome(p);
    await p.getByRole("button", { name: "Scan a card" }).click();
    await p.locator("#scan-photo").setInputFiles({ name: "charizard.png", mimeType: "image/png", buffer });
    await p.waitForFunction(() => document.querySelector(".scan-message, .scan-result"), null, { timeout: 90_000 });
    await p.shot("1-scan");
    if (!scanEnabled) {
      const msg = await p.locator(".scan-message").innerText();
      expect(msg.includes("Search for your card by name"), `fallback message: ${msg}`);
      return "SKIP (no ANTHROPIC_API_KEY): fallback to name search works";
    }
    const read = await p.locator(".scan-read").innerText();
    const top = await p.locator(".scan-result .tcg-name").first().innerText();
    const set = await p.locator(".scan-result .scan-set").first().innerText();
    expect(top === "Charizard" && set.includes("4/102"), `read "${read}", top match ${top} ${set}`);
    return `photo read as "${read}", top match ${top} (${set})`;
  } finally {
    await p.shot("z-final").catch(() => {});
  }
}

// ---------- runner ----------

function start(cmd, args, env, readyUrl, label) {
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  return {
    child,
    ready: (async () => {
      for (let i = 0; i < 120; i++) {
        if (await fetch(readyUrl).then((r) => r.ok).catch(() => false)) return;
        await sleep(500);
      }
      throw new Error(`${label} did not start:\n${output.slice(-2000)}`);
    })(),
  };
}

async function main() {
  mkdirSync(RESULTS, { recursive: true });
  const startBalance = await sol(funder.publicKey);
  log("setup", `funder ${funder.publicKey.toBase58()} has ${startBalance} SOL`);
  if (startBalance < 0.7) throw new Error("The funder needs at least 0.7 devnet SOL.");

  let server = null;
  let app = null;
  if (REMOTE) {
    const health = await fetch(`${REMOTE}/api/health`).then((r) => r.json());
    if (!health.registrar) throw new Error(`${REMOTE} has no registrar key configured.`);
    log("setup", `testing deployment ${REMOTE} (registrar ${health.registrar})`);
  } else {
    server = start("node", ["server/index.mjs"], { PORT: "8787" }, "http://localhost:8787/api/health", "scan server");
    app = start("npx", ["vite", "--port", String(APP_PORT), "--strictPort"], {}, APP, "web app");
    await Promise.all([server.ready, app.ready]);
    log("setup", "scan server and web app are up");
  }
  browser = await chromium.launch();

  const scenarios = [
    ["Solo journey: funds, search, budget, free match", soloJourney],
    ["Staked PvP with a mid-match reload", pvpWithReload],
    ["Timeout forfeit", forfeit],
    ["Host cancels before a join", cancel],
    ["Photo scan", photoScan],
  ];
  const results = await Promise.all(
    scenarios.map(async ([name, fn]) => {
      const started = Date.now();
      try {
        const note = await fn();
        const status = note.startsWith("SKIP") ? "SKIP" : "PASS";
        log(status, name);
        return { name, status, secs: Math.round((Date.now() - started) / 1000), note };
      } catch (e) {
        log("FAIL", name, "-", e.message.split("\n")[0]);
        return { name, status: "FAIL", secs: Math.round((Date.now() - started) / 1000), note: e.message.split("\n")[0] };
      }
    }),
  );

  await browser.close();
  server?.child.kill();
  app?.child.kill();

  let swept = 0;
  for (const kp of wallets) swept += await sweep(kp).catch(() => 0);
  const endBalance = await sol(funder.publicKey);

  console.log("\nResults");
  for (const r of results) console.log(`  ${r.status.padEnd(4)}  ${String(r.secs).padStart(4)}s  ${r.name}\n               ${r.note}`);
  console.log(`\nFunder: ${startBalance} -> ${endBalance} SOL (spent ${(startBalance - endBalance).toFixed(5)}, swept back ${swept.toFixed(5)})`);
  console.log(`Screenshots: ${RESULTS}`);
  process.exit(results.some((r) => r.status === "FAIL") ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
