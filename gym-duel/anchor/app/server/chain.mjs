// Builds register_card transactions and co-signs them as the registrar.
// The instruction is encoded by hand so the server does not depend on the IDL.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey(
  process.env.GYM_DUEL_PROGRAM_ID ?? "ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2",
);
const RPC_URL = process.env.RPC_URL ?? "https://rpc.magicblock.app/devnet";
export const MAX_CARDS_PER_WALLET = 12;

const seed = (text) => Buffer.from(text);
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const discriminator = (name) =>
  createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);

export function cardIdBytes(id) {
  const bytes = Buffer.alloc(16);
  const written = bytes.write(id, "utf8");
  if (written !== Buffer.byteLength(id, "utf8")) throw new Error(`card id too long: ${id}`);
  return bytes;
}

/** Borsh layout of the program's BattleCard. `cost` is recomputed on-chain. */
function battleCardBytes(card) {
  const b = Buffer.alloc(10);
  b.writeUInt8(card.ptype, 0);
  b.writeUInt16LE(card.hp, 1);
  b.writeUInt16LE(card.atk, 3);
  b.writeUInt8(card.flip, 5);
  b.writeUInt8(card.weak, 6);
  b.writeUInt8(card.resist, 7);
  b.writeUInt8(card.retreat, 8);
  b.writeUInt8(0, 9);
  return b;
}

export function registerCardIx(owner, registrar, card) {
  const id = cardIdBytes(card.id);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: pda(seed("config")), isSigner: false, isWritable: false },
      { pubkey: pda(seed("binder"), owner.toBuffer()), isSigner: false, isWritable: true },
      { pubkey: pda(seed("card"), owner.toBuffer(), id), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: registrar, isSigner: true, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([discriminator("register_card"), id, battleCardBytes(card)]),
  });
}

let registrar;
export function loadRegistrar() {
  if (registrar) return registrar;
  // Either a path to the keypair file, or (for hosts that only offer
  // environment variables) the file's JSON contents.
  const inline = process.env.REGISTRAR_KEYPAIR_JSON;
  const path = process.env.REGISTRAR_KEYPAIR;
  if (!inline && !path) return null;
  const raw = inline ?? readFileSync(path, "utf8");
  registrar = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  return registrar;
}

let connection;
const rpc = () => (connection ??= new Connection(RPC_URL, "confirmed"));

/**
 * A transaction registering `cards` for `owner`, already signed by the
 * registrar. The owner's wallet adds its signature and sends it.
 */
export async function buildRegisterTx(ownerAddress, cards) {
  const signer = loadRegistrar();
  if (!signer) throw new Error("REGISTRAR_KEYPAIR is not set");
  const owner = new PublicKey(ownerAddress);
  const tx = new Transaction();
  for (const card of cards) tx.add(registerCardIx(owner, signer.publicKey, card));
  tx.feePayer = owner;
  const { blockhash, lastValidBlockHeight } = await rpc().getLatestBlockhash();
  tx.recentBlockhash = blockhash;
  tx.partialSign(signer);
  return {
    tx: tx.serialize({ requireAllSignatures: false }).toString("base64"),
    lastValidBlockHeight,
  };
}
