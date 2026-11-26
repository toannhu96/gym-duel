// End-to-end match on devnet: two fresh players register starter cards, play a
// staked match on the private rollup with VRF coin flips, settle and claim.
//
//   REGISTRAR_KEYPAIR=<registrar.json> node scripts/smoke-devnet.mjs <funder-keypair.json>
//
// The funder pays each player 0.08 SOL; leftovers go back to it at the end.
import { readFileSync } from "node:fs";
import anchor from "@coral-xyz/anchor";
const { BN } = anchor;
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import nacl from "tweetnacl";
import {
  AUTHORITY_FLAG,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  TX_LOGS_FLAG,
  getAuthToken,
  permissionPdaFromAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { buildRegisterTx } from "../server/chain.mjs";

const BASE = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const TEE = "https://devnet-tee.magicblock.app";
const VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const VAULT_ID = new PublicKey("MagicVau1t999999999999999999999999999999999");
const VRF_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const STAKE = new BN(0.01 * LAMPORTS_PER_SOL);
const FUND = 0.08 * LAMPORTS_PER_SOL;

const idl = JSON.parse(readFileSync(new URL("../src/idl/gym_duel.json", import.meta.url), "utf8"));
const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.argv[2], "utf8"))));
const base = new Connection(BASE, "confirmed");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const links = {};

const program = new anchor.Program(
  idl,
  new anchor.AnchorProvider(base, { publicKey: funder.publicKey, signTransaction: async (t) => t, signAllTransactions: async (t) => t }, {}),
);
const pid = program.programId;
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, pid)[0];
const le8 = (n) => n.toArrayLike(Buffer, "le", 8);

/** Send and wait by polling (this sandbox has no WebSockets). */
async function send(conn, ixs, signers, label) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 60; i++) {
    const { value } = await conn.getSignatureStatuses([sig]);
    const st = value[0];
    if (st?.err) {
      const info = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      throw new Error(`${label} failed: ${JSON.stringify(st.err)}\n${(info?.meta?.logMessages ?? []).join("\n")}`);
    }
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      log(`ok  ${label}  ${sig.slice(0, 16)}…`);
      return sig;
    }
    await sleep(500);
  }
  throw new Error(`${label}: not confirmed in 30s (${sig})`);
}

async function teeConn(kp) {
  const auth = await getAuthToken(TEE, kp.publicKey, async (m) => nacl.sign.detached(m, kp.secretKey));
  return new Connection(`${TEE}?token=${auth.token}`, "confirmed");
}

async function waitFor(fn, label, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(700);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const players = [Keypair.generate(), Keypair.generate()];
const gameId = new BN(Date.now());
const game = pda(Buffer.from("game"), le8(gameId));
const vault = pda(Buffer.from("vault"), le8(gameId));
const choice = (kp) => pda(Buffer.from("player_choice"), le8(gameId), kp.publicKey.toBuffer());
const card = (kp, id) => {
  const b = Buffer.alloc(16);
  b.write(id);
  return pda(Buffer.from("card"), kp.publicKey.toBuffer(), b);
};
const STARTERS = ["base1-46", "base1-63", "base1-44"];
const decodeGame = (data) => program.coder.accounts.decode("game", data);

async function main() {
  log(`program ${pid.toBase58()}, game ${gameId.toString()}`);
  log(`funder balance ${(await base.getBalance(funder.publicKey)) / LAMPORTS_PER_SOL} SOL`);

  // 1. fund and register starter cards (through the scan server's tx builder)
  await send(
    base,
    players.map((p) => SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: p.publicKey, lamports: FUND })),
    [funder],
    "fund both players",
  );
  for (const [i, p] of players.entries()) {
    const { tx } = await buildRegisterTx(p.publicKey.toBase58(), STARTERS.map((id) => ({ ...cardData[id] })));
    const t = Transaction.from(Buffer.from(tx, "base64"));
    t.partialSign(p);
    const sig = await base.sendRawTransaction(t.serialize(), { skipPreflight: true });
    await waitFor(async () => {
      const { value } = await base.getSignatureStatuses([sig]);
      if (value[0]?.err) throw new Error(`register failed ${JSON.stringify(value[0].err)}`);
      return value[0]?.confirmationStatus === "confirmed" || value[0]?.confirmationStatus === "finalized";
    }, "card registration");
    log(`ok  player ${i + 1} registered 3 starter cards`);
  }

  const [p1, p2] = players;
  const team = (kp) => ({ card1: card(kp, STARTERS[0]), card2: card(kp, STARTERS[1]), card3: card(kp, STARTERS[2]) });
  const delegateIx = (kp, accountType, target) =>
    program.methods.delegatePda(accountType).accountsPartial({ payer: kp.publicKey, validator: VALIDATOR, pda: target }).instruction();
  const permIx = (kp, accountType, target, members) =>
    program.methods
      .initPermission(accountType, members)
      .accountsPartial({
        permissionedAccount: target,
        permission: permissionPdaFromAccount(target),
        authority: kp.publicKey,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      })
      .instruction();
  const member = (kp) => ({ flags: AUTHORITY_FLAG | TX_LOGS_FLAG, pubkey: kp.publicKey });

  // 2. create + join, delegate to the private rollup
  links.create = await send(
    base,
    [
      await program.methods.createGame(gameId, STAKE).accountsPartial({ game, playerChoice: choice(p1), vault, ...team(p1), player1: p1.publicKey }).instruction(),
      await delegateIx(p1, { playerChoice: { gameId, player: p1.publicKey } }, choice(p1)),
    ],
    [p1],
    "p1 creates match (0.01 SOL stake) + delegates its pick account",
  );
  const er1 = await teeConn(p1);
  const er2 = await teeConn(p2);
  await waitFor(() => er1.getAccountInfo(choice(p1)), "p1 pick account on rollup");
  await send(er1, [await permIx(p1, { playerChoice: { gameId, player: p1.publicKey } }, choice(p1), [member(p1)])], [p1], "p1 pick private to p1");

  links.join = await send(
    base,
    [
      await program.methods.joinGame(gameId).accountsPartial({ game, playerChoice: choice(p2), vault, ...team(p2), player: p2.publicKey }).instruction(),
      await delegateIx(p2, { game: { gameId } }, game),
      await delegateIx(p2, { playerChoice: { gameId, player: p2.publicKey } }, choice(p2)),
    ],
    [p2],
    "p2 joins (stakes 0.01) + delegates game and its pick",
  );
  links.delegate = links.join;
  await waitFor(() => er2.getAccountInfo(game), "game on rollup");
  await waitFor(() => er2.getAccountInfo(choice(p2)), "p2 pick account on rollup");
  await send(
    er2,
    [
      await permIx(p2, { game: { gameId } }, game, [member(p1), member(p2)]),
      await permIx(p2, { playerChoice: { gameId, player: p2.publicKey } }, choice(p2), [member(p2)]),
    ],
    [p2],
    "game shared, p2 pick private",
  );

  // Privacy check: p2 must not be able to read p1's pick account.
  const peek = await er2.getAccountInfo(choice(p1)).catch(() => null);
  log(peek ? "WARNING: p2 can read p1's pick account" : "ok  p2 cannot read p1's pick account");

  const roundAccounts = (payer) => ({
    game,
    player1Choice: choice(p1),
    player2Choice: choice(p2),
    permissionGame: permissionPdaFromAccount(game),
    permission1: permissionPdaFromAccount(choice(p1)),
    permission2: permissionPdaFromAccount(choice(p2)),
    payer: payer.publicKey,
    permissionProgram: PERMISSION_PROGRAM_ID,
    ephemeralVault: VAULT_ID,
    magicProgram: MAGIC_PROGRAM_ID,
  });

  // 3. rounds until someone has two Prizes
  const plan = [
    [{ card: 0, energy: 2 }, { card: 2, energy: 1 }],
    [{ card: 1, energy: 1 }, { card: 0, energy: 2 }],
    [{ card: 2, energy: 2 }, { card: 1, energy: 2 }],
  ];
  let g;
  for (const [r, [pick1, pick2]] of plan.entries()) {
    await send(er1, [await program.methods.makeChoice(gameId, pick1).accountsPartial({ game, playerChoice: choice(p1), player: p1.publicKey }).instruction()], [p1], `round ${r + 1}: p1 locks a hidden pick`);
    await send(er2, [await program.methods.makeChoice(gameId, pick2).accountsPartial({ game, playerChoice: choice(p2), player: p2.publicKey }).instruction()], [p2], `round ${r + 1}: p2 locks a hidden pick`);
    const sig = await send(
      er1,
      [await program.methods.revealRound().accountsPartial({ ...roundAccounts(p1), oracleQueue: VRF_QUEUE }).instruction()],
      [p1],
      `round ${r + 1}: reveal + request VRF`,
    );
    links.vrfRequest ??= sig;
    const before = Date.now();
    g = await waitFor(async () => {
      const info = await er1.getAccountInfo(game);
      const d = info && decodeGame(info.data);
      return d && !d.pending && !("none" in d.roundResult) ? d : null;
    }, `VRF callback for round ${r + 1}`, 45_000);
    const o = g.last;
    log(
      `ok  round ${r + 1} resolved by VRF in ${((Date.now() - before) / 1000).toFixed(1)}s: side ${o.winner + 1} wins after ${o.attacks} attacks ` +
        `(first: side ${o.first + 1}, flips ${o.flips.toString(2)}, knockout ${o.knockout}, hp left ${o.hpLeft.join("/")}) — prizes ${g.player1Wins}:${g.player2Wins}`,
    );
    if (g.player1Wins >= 2 || g.player2Wins >= 2) break;
    await send(er2, [await program.methods.nextRound().accountsPartial(roundAccounts(p2)).instruction()], [p2], "next round");
    await waitFor(async () => {
      const d = decodeGame((await er1.getAccountInfo(game)).data);
      return "none" in d.roundResult;
    }, "round reset");
  }

  // 4. settle: undelegate, then claim on Solana
  links.undelegate = await send(
    er1,
    [await program.methods.undelegateAll().accountsPartial({ payer: p1.publicKey, game, player1Choice: choice(p1), player2Choice: choice(p2) }).instruction()],
    [p1],
    "commit + undelegate to Solana",
  );
  await waitFor(async () => (await base.getAccountInfo(game))?.owner.equals(pid), "game back on Solana", 90_000);
  const winner = g.player1Wins >= 2 ? p1 : p2;
  const before = await base.getBalance(winner.publicKey);
  const config = await program.account.config.fetch(pda(Buffer.from("config")));
  links.claim = await send(
    base,
    [
      await program.methods
        .claimPot()
        .accountsPartial({ game, vault, player1: p1.publicKey, player2: p2.publicKey, config: pda(Buffer.from("config")), feeWallet: config.feeWallet, payer: funder.publicKey })
        .instruction(),
    ],
    [funder],
    "claim pot",
  );
  const gained = ((await base.getBalance(winner.publicKey)) - before) / LAMPORTS_PER_SOL;
  log(`ok  winner (player ${winner === p1 ? 1 : 2}) received ${gained} SOL (expected 0.0194)`);

  // 5. sweep leftovers back to the funder
  for (const p of players) {
    const bal = await base.getBalance(p.publicKey);
    if (bal > 5000) await send(base, [SystemProgram.transfer({ fromPubkey: p.publicKey, toPubkey: funder.publicKey, lamports: bal - 5000 })], [p], "return leftover SOL");
  }

  console.log("\nExplorer links (devnet):");
  for (const k of ["create", "join", "claim"]) console.log(`  ${k}: https://explorer.solana.com/tx/${links[k]}?cluster=devnet`);
  console.log(`  program: https://explorer.solana.com/address/${pid.toBase58()}?cluster=devnet`);
  console.log(`  game: ${gameId.toString()}`);
}

const cardData = Object.fromEntries(
  JSON.parse(readFileSync(new URL("../src/data/cards.json", import.meta.url), "utf8")).map((c) => [c.id, c]),
);
main().catch((e) => {
  console.error("\nSMOKE TEST FAILED:", e.message);
  process.exit(1);
});
