import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";

export const loadOrCreateKeypair = (storageKey: string): Keypair => {
  const stored = window.localStorage.getItem(storageKey);
  if (stored) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(stored)));
  }
  const generated = Keypair.generate();
  window.localStorage.setItem(
    storageKey,
    JSON.stringify(Array.from(generated.secretKey)),
  );
  return generated;
};

export const walletAdapterFrom = (keypair: Keypair) => ({
  publicKey: keypair.publicKey,
  async signTransaction<T extends Transaction | VersionedTransaction>(
    transaction: T,
  ): Promise<T> {
    // @ts-ignore - Transaction and VersionedTransaction have different sign signatures
    transaction.sign(keypair);
    return transaction;
  },
  async signAllTransactions<T extends Transaction | VersionedTransaction>(
    transactions: T[],
  ): Promise<T[]> {
    // @ts-ignore
    transactions.forEach((tx) => tx.sign(keypair));
    return transactions;
  },
});

/**
 * Wait for a transaction by polling its status. Avoids WebSocket
 * subscriptions, which some networks and RPC proxies drop.
 */
export async function confirmByPolling(
  connection: Connection,
  sig: string,
  timeoutMs = 45_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { value } = await connection.getSignatureStatuses([sig]);
    const status = value[0];
    if (status?.err) {
      throw new Error(`Transaction ${sig.slice(0, 8)}… failed: ${JSON.stringify(status.err)}`);
    }
    if (
      status?.confirmationStatus === "confirmed" ||
      status?.confirmationStatus === "finalized"
    ) {
      return sig;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Transaction ${sig.slice(0, 8)}… was not confirmed in time.`);
}

/** Sign with `signers`, send without preflight, and wait by polling. */
export async function sendAndPoll(
  connection: Connection,
  tx: Transaction,
  signers: Keypair[],
): Promise<string> {
  tx.feePayer ??= signers[0].publicKey;
  tx.recentBlockhash ??= (await connection.getLatestBlockhash()).blockhash;
  tx.sign(...signers);
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: true,
  });
  return confirmByPolling(connection, sig);
}

export const shortKey = (pk: PublicKey | string, chars = 4): string => {
  const s = typeof pk === "string" ? pk : pk.toBase58();
  return `${s.slice(0, chars)}…${s.slice(-chars)}`;
};

export const getSolBalance = async (
  connection: Connection,
  pubkey: PublicKey,
): Promise<number> => (await connection.getBalance(pubkey)) / LAMPORTS_PER_SOL;

export const requestAirdrop = async (
  connection: Connection,
  pubkey: PublicKey,
  sol: number,
): Promise<void> => {
  const sig = await connection.requestAirdrop(pubkey, sol * LAMPORTS_PER_SOL);
  await confirmByPolling(connection, sig);
};

export const transferSol = async (
  connection: Connection,
  from: Keypair,
  to: PublicKey,
  sol: number,
): Promise<string> => {
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: from.publicKey,
      toPubkey: to,
      lamports: Math.round(sol * LAMPORTS_PER_SOL),
    }),
  );
  tx.feePayer = from.publicKey;
  return sendAndPoll(connection, tx, [from]);
};
