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
export interface ConfirmOptions {
  /** Block height after which the transaction can no longer land. */
  lastValidBlockHeight?: number;
  /** Raw transaction to re-send while waiting, in case the RPC dropped it. */
  resend?: Uint8Array;
  /** Hard upper bound, for transactions without an expiry height. */
  timeoutMs?: number;
}

/**
 * Wait for a transaction by polling its status. Avoids WebSocket
 * subscriptions, which some networks and RPC proxies drop. Keeps waiting
 * until the transaction's blockhash expires (when known), re-sending it now
 * and then, so a busy or rate-limited RPC doesn't abandon a transaction that
 * is about to land.
 */
export async function confirmByPolling(
  connection: Connection,
  sig: string,
  { lastValidBlockHeight, resend, timeoutMs = 150_000 }: ConfirmOptions = {},
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (let round = 0; Date.now() < deadline; round++) {
    const { value } = await connection
      .getSignatureStatuses([sig])
      .catch(() => ({ value: [null] }));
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
    if (round > 0 && round % 6 === 0) {
      if (resend) {
        await connection
          .sendRawTransaction(resend, { skipPreflight: true, maxRetries: 0 })
          .catch(() => undefined);
      }
      if (lastValidBlockHeight !== undefined) {
        const height = await connection.getBlockHeight().catch(() => null);
        if (height !== null && height > lastValidBlockHeight) {
          // One last look: it may have landed just before expiring.
          const last = (await connection.getSignatureStatuses([sig]).catch(() => null))?.value[0];
          if (last && !last.err && last.confirmationStatus) return sig;
          throw new Error(
            `Transaction ${sig.slice(0, 8)}… expired before the network confirmed it. Please try again.`,
          );
        }
      }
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
  let lastValidBlockHeight: number | undefined;
  if (!tx.recentBlockhash) {
    const latest = await connection.getLatestBlockhash();
    tx.recentBlockhash = latest.blockhash;
    lastValidBlockHeight = latest.lastValidBlockHeight;
  }
  tx.sign(...signers);
  const raw = tx.serialize();
  const sig = await connection.sendRawTransaction(raw, { skipPreflight: true });
  return confirmByPolling(connection, sig, { lastValidBlockHeight, resend: raw });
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
