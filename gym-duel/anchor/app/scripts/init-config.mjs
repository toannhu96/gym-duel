// One-time program setup: who may attest card stats, and where the fee goes.
// Usage: node scripts/init-config.mjs <admin-keypair.json> <registrar-address> <fee-wallet-address>
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

const [adminPath, registrarArg, feeWalletArg] = process.argv.slice(2);
if (!adminPath || !registrarArg || !feeWalletArg) {
  console.error("usage: node scripts/init-config.mjs <admin-keypair.json> <registrar> <fee-wallet>");
  process.exit(1);
}

const idl = JSON.parse(readFileSync(new URL("../src/idl/gym_duel.json", import.meta.url), "utf8"));
const programId = new PublicKey(process.env.GYM_DUEL_PROGRAM_ID ?? idl.address);
const connection = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(adminPath, "utf8"))));
const registrar = new PublicKey(registrarArg);
const feeWallet = new PublicKey(feeWalletArg);
const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);

if (await connection.getAccountInfo(config)) {
  console.log(`Config ${config.toBase58()} already exists; nothing to do.`);
  process.exit(0);
}

const ix = new TransactionInstruction({
  programId,
  keys: [
    { pubkey: config, isSigner: false, isWritable: true },
    { pubkey: admin.publicKey, isSigner: true, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data: Buffer.concat([
    createHash("sha256").update("global:init_config").digest().subarray(0, 8),
    registrar.toBuffer(),
    feeWallet.toBuffer(),
  ]),
});
const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [admin]);
console.log(`Config created: registrar ${registrar.toBase58()}, fee wallet ${feeWallet.toBase58()}`);
console.log(`tx ${sig}`);
