import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import * as nacl from "tweetnacl";
import {
  permissionPdaFromAccount,
  getAuthToken,
  AUTHORITY_FLAG,
  TX_LOGS_FLAG,
  PERMISSION_PROGRAM_ID,
  MAGIC_PROGRAM_ID,
  type Member,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import rawIdl from "../idl/gym_duel.json";
import type { GymDuel } from "../idl/gym_duel";
import { confirmByPolling, sendAndPoll, walletAdapterFrom } from "./wallet";
import type { BattleCard, RoundOutcome } from "./cards";
import {
  API_BASE,
  BASE_ENDPOINT,
  TEE_ENDPOINT,
  TEE_WS_ENDPOINT,
  PROGRAM_ID,
  ER_VALIDATOR,
  VAULT_ID,
  VRF_EPHEMERAL_QUEUE,
  GAME_SEED,
  PLAYER_CHOICE_SEED,
  VAULT_SEED,
  CONFIG_SEED,
  CARD_SEED,
} from "./config";

/** A player's secret move for one round. */
export interface Pick {
  /** Index into the player's team, 0-2. */
  card: number;
  /** Energy attached this round, 0-3. */
  energy: number;
}

export interface GameAccount {
  gameId: BN;
  player1: PublicKey | null;
  player2: PublicKey | null;
  picks: Pick[];
  roundResult: Record<string, unknown>;
  stake: BN;
  paid: boolean;
  targetWins: number;
  player1Wins: number;
  player2Wins: number;
  round: number;
  team1: BattleCard[];
  team2: BattleCard[];
  used: number[];
  energy: number[];
  pending: boolean;
  firstChoiceAt: BN | null;
  requestedAt: BN;
  last: RoundOutcome;
}

/** A card registered on-chain in a wallet's binder. */
export interface OwnedCard {
  address: PublicKey;
  /** Card database id, for example "base1-4". */
  id: string;
  card: BattleCard;
}

export const matchWinnerKey = (game: GameAccount): PublicKey | null => {
  if (game.player1Wins >= game.targetWins) return game.player1;
  if (game.player2Wins >= game.targetWins) return game.player2;
  return null;
};

export const matchDecided = (game: GameAccount | null): boolean =>
  !!game && matchWinnerKey(game) !== null;

export const resultIsSet = (game: GameAccount | null): boolean =>
  !!game && !!game.roundResult && !("none" in game.roundResult);

export const winnerKey = (game: GameAccount): PublicKey | null => {
  if (!game.roundResult || !("winner" in game.roundResult)) return null;
  // Anchor decodes `Winner(Pubkey)` as { winner: { "0": PublicKey } }
  return (game.roundResult as { winner: Record<string, PublicKey> }).winner[
    "0"
  ];
};

const decodeCardId = (bytes: number[]): string =>
  Buffer.from(bytes).toString("utf8").replace(/\0+$/, "");

export const cardIdBytes = (id: string): Buffer => {
  const bytes = Buffer.alloc(16);
  bytes.write(id, "utf8");
  return bytes;
};

// Patch the IDL address so an env-var override takes effect everywhere.
const idl = {
  ...(rawIdl as object),
  address: PROGRAM_ID.toBase58(),
} as GymDuel;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An error from the scan server, with its machine-readable code. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("offline", "The scan server is not reachable.");
  }
  const text = await res.text();
  let json: { error?: string; message?: string } | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!res.ok || !json) {
    throw new ApiError(
      json?.error ?? "offline",
      json?.message ?? "The scan server is not reachable.",
    );
  }
  return json as T;
}

/**
 * One client per identity (host, joiner, robot): a base-layer connection plus
 * a lazily authenticated TEE/ER connection — all ER reads/writes go through
 * this identity's auth token, which is what keeps the opponent's pick hidden.
 */
export class DuelClient {
  readonly keypair: Keypair;
  readonly baseConnection: Connection;
  readonly program: Program<GymDuel>;
  private teeConnection: Connection | null = null;
  private teeTokenExpiry = 0;
  private teeTokenizedUrl: string | null = null;

  constructor(keypair: Keypair) {
    this.keypair = keypair;
    this.baseConnection = new Connection(BASE_ENDPOINT, "confirmed");
    const provider = new anchor.AnchorProvider(
      this.baseConnection,
      walletAdapterFrom(keypair) as anchor.Wallet,
      { commitment: "confirmed" },
    );
    this.program = new Program<GymDuel>(idl, provider);
  }

  get publicKey(): PublicKey {
    return this.keypair.publicKey;
  }

  // ---------- PDAs ----------

  private pda(...seeds: Buffer[]): PublicKey {
    return PublicKey.findProgramAddressSync(seeds, this.program.programId)[0];
  }

  gamePda(gameId: BN): PublicKey {
    return this.pda(Buffer.from(GAME_SEED), gameId.toArrayLike(Buffer, "le", 8));
  }

  choicePda(gameId: BN, player: PublicKey): PublicKey {
    return this.pda(
      Buffer.from(PLAYER_CHOICE_SEED),
      gameId.toArrayLike(Buffer, "le", 8),
      player.toBuffer(),
    );
  }

  vaultPda(gameId: BN): PublicKey {
    return this.pda(Buffer.from(VAULT_SEED), gameId.toArrayLike(Buffer, "le", 8));
  }

  configPda(): PublicKey {
    return this.pda(Buffer.from(CONFIG_SEED));
  }

  cardPda(owner: PublicKey, id: string): PublicKey {
    return this.pda(Buffer.from(CARD_SEED), owner.toBuffer(), cardIdBytes(id));
  }

  // ---------- TEE connection (auth token per identity) ----------

  async teeConn(): Promise<Connection> {
    if (this.teeConnection && Date.now() < this.teeTokenExpiry - 60_000) {
      return this.teeConnection;
    }
    const cacheKey = `gymduel-tee-token-${TEE_ENDPOINT}-${this.publicKey.toBase58()}`;
    let auth: { token: string; expiresAt: number } | null = null;
    try {
      const cached = window.localStorage.getItem(cacheKey);
      if (cached) auth = JSON.parse(cached);
    } catch {
      auth = null;
    }
    const expMs = (a: { expiresAt: number }) =>
      a.expiresAt > 1e12 ? a.expiresAt : a.expiresAt * 1000;
    if (!auth || expMs(auth) - Date.now() < 60_000) {
      auth = await getAuthToken(TEE_ENDPOINT, this.publicKey, (message) =>
        Promise.resolve(nacl.sign.detached(message, this.keypair.secretKey)),
      );
      window.localStorage.setItem(cacheKey, JSON.stringify(auth));
    }
    const base = TEE_ENDPOINT.replace(/\/$/, "");
    const ws = TEE_WS_ENDPOINT.replace(/\/$/, "");
    this.teeTokenizedUrl = `${base}?token=${auth.token}`;
    this.teeConnection = new Connection(this.teeTokenizedUrl, {
      wsEndpoint: `${ws}?token=${auth.token}`,
      commitment: "confirmed",
    });
    this.teeTokenExpiry = expMs(auth);
    return this.teeConnection;
  }

  /** Tokenized TEE RPC URL for explorer links — only set once authenticated. */
  get teeExplorerRpc(): string | null {
    return this.teeTokenizedUrl;
  }

  // ---------- tx helpers ----------

  private async sendBase(ixs: TransactionInstruction[]): Promise<string> {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.publicKey;
    return sendAndPoll(this.baseConnection, tx, [this.keypair]);
  }

  private async sendEr(ixs: TransactionInstruction[]): Promise<string> {
    const conn = await this.teeConn();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = this.publicKey;
    // sendAndPoll fetches the blockhash so it knows when the tx expires.
    return sendAndPoll(conn, tx, [this.keypair]);
  }

  /** Wait for a delegated PDA to show up on the ER before touching it there. */
  async waitUntilOnEr(pda: PublicKey, timeoutMs = 15_000): Promise<void> {
    const conn = await this.teeConn();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const info = await conn.getAccountInfo(pda).catch(() => null);
      if (info) return;
      await sleep(500);
    }
    throw new Error(`Account ${pda.toBase58()} not visible on the ER in time`);
  }

  // ---------- binder ----------

  /** Every card this wallet has registered, read from the base layer. */
  async fetchBinder(owner: PublicKey = this.publicKey): Promise<OwnedCard[]> {
    const records = await this.program.account.cardRecord.all([
      { memcmp: { offset: 8, bytes: owner.toBase58() } },
    ]);
    return records
      .map((r) => ({
        address: r.publicKey,
        id: decodeCardId(r.account.cardId as number[]),
        card: r.account.card as BattleCard,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Send a register transaction the scan server built and co-signed as the
   * registrar. This wallet pays the account rent.
   */
  private async sendRegistrarTx(path: string, body: object): Promise<string> {
    const { tx } = await api<{ tx: string }>(path, {
      owner: this.publicKey.toBase58(),
      ...body,
    });
    const transaction = Transaction.from(Buffer.from(tx, "base64"));
    transaction.partialSign(this.keypair);
    const sig = await this.baseConnection.sendRawTransaction(
      transaction.serialize(),
      { skipPreflight: true },
    );
    try {
      return await confirmByPolling(this.baseConnection, sig);
    } catch {
      throw new Error("The card could not be registered on-chain.");
    }
  }

  registerCard(cardId: string): Promise<string> {
    return this.sendRegistrarTx("/api/register", { cardId });
  }

  registerStarters(): Promise<string> {
    return this.sendRegistrarTx("/api/starter", {});
  }

  // ---------- game flow ----------

  private teamAccounts(cards: PublicKey[]) {
    return { card1: cards[0], card2: cards[1], card3: cards[2] };
  }

  /** Base layer: create the game (auto-join as player 1) + delegate p1's choice PDA. */
  async createGameAndDelegate(
    gameId: BN,
    stakeLamports: BN,
    team: PublicKey[],
  ): Promise<string> {
    const createIx = await this.program.methods
      .createGame(gameId, stakeLamports)
      .accountsPartial({
        game: this.gamePda(gameId),
        playerChoice: this.choicePda(gameId, this.publicKey),
        vault: this.vaultPda(gameId),
        ...this.teamAccounts(team),
        player1: this.publicKey,
      })
      .instruction();
    const delegateChoiceIx = await this.program.methods
      .delegatePda({ playerChoice: { gameId, player: this.publicKey } })
      .accountsPartial({
        payer: this.publicKey,
        validator: ER_VALIDATOR,
        pda: this.choicePda(gameId, this.publicKey),
      })
      .instruction();
    return this.sendBase([createIx, delegateChoiceIx]);
  }

  /** Base layer: join as player 2 + delegate the game PDA and p2's choice PDA. */
  async joinGameAndDelegate(gameId: BN, team: PublicKey[]): Promise<string> {
    const joinIx = await this.program.methods
      .joinGame(gameId)
      .accountsPartial({
        game: this.gamePda(gameId),
        playerChoice: this.choicePda(gameId, this.publicKey),
        vault: this.vaultPda(gameId),
        ...this.teamAccounts(team),
        player: this.publicKey,
      })
      .instruction();
    const delegateGameIx = await this.program.methods
      .delegatePda({ game: { gameId } })
      .accountsPartial({
        payer: this.publicKey,
        validator: ER_VALIDATOR,
        pda: this.gamePda(gameId),
      })
      .instruction();
    const delegateChoiceIx = await this.program.methods
      .delegatePda({ playerChoice: { gameId, player: this.publicKey } })
      .accountsPartial({
        payer: this.publicKey,
        validator: ER_VALIDATOR,
        pda: this.choicePda(gameId, this.publicKey),
      })
      .instruction();
    return this.sendBase([joinIx, delegateGameIx, delegateChoiceIx]);
  }

  private initPermissionIx(
    gameId: BN,
    target: "game" | "choice",
    members: Member[],
  ) {
    const account =
      target === "game"
        ? this.gamePda(gameId)
        : this.choicePda(gameId, this.publicKey);
    const accountType =
      target === "game"
        ? { game: { gameId } }
        : { playerChoice: { gameId, player: this.publicKey } };
    return this.program.methods
      .initPermission(accountType, members)
      .accountsPartial({
        permissionedAccount: account,
        permission: permissionPdaFromAccount(account),
        authority: this.publicKey,
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      })
      .instruction();
  }

  /** ER: make my choice PDA private to me alone — the opponent can't peek. */
  async initOwnChoicePermission(gameId: BN): Promise<string> {
    const choicePda = this.choicePda(gameId, this.publicKey);
    await this.waitUntilOnEr(choicePda);
    const ix = await this.initPermissionIx(gameId, "choice", [
      { flags: AUTHORITY_FLAG | TX_LOGS_FLAG, pubkey: this.publicKey },
    ]);
    return this.sendEr([ix]);
  }

  /** ER (player 2): game readable by both players + my choice private to me. */
  async initGameAndOwnChoicePermissions(
    gameId: BN,
    player1: PublicKey,
  ): Promise<string> {
    const choicePda = this.choicePda(gameId, this.publicKey);
    await this.waitUntilOnEr(this.gamePda(gameId));
    await this.waitUntilOnEr(choicePda);
    const gameIx = await this.initPermissionIx(gameId, "game", [
      { flags: AUTHORITY_FLAG | TX_LOGS_FLAG, pubkey: player1 },
      { flags: AUTHORITY_FLAG | TX_LOGS_FLAG, pubkey: this.publicKey },
    ]);
    const choiceIx = await this.initPermissionIx(gameId, "choice", [
      { flags: AUTHORITY_FLAG | TX_LOGS_FLAG, pubkey: this.publicKey },
    ]);
    return this.sendEr([gameIx, choiceIx]);
  }

  /** ER: lock in my pick. Runs inside the TEE — nobody else can read it. */
  async makeChoice(gameId: BN, pick: Pick): Promise<string> {
    const ix = await this.program.methods
      .makeChoice(gameId, pick)
      .accountsPartial({
        game: this.gamePda(gameId),
        playerChoice: this.choicePda(gameId, this.publicKey),
        player: this.publicKey,
      })
      .instruction();
    return this.sendEr([ix]);
  }

  // ---------- reads ----------

  private decodeGame(data: Buffer): GameAccount {
    return this.program.coder.accounts.decode("game", data) as GameAccount;
  }

  async fetchGameBase(gameId: BN): Promise<GameAccount | null> {
    const info = await this.baseConnection.getAccountInfo(this.gamePda(gameId));
    return info ? this.decodeGame(info.data) : null;
  }

  async fetchGameEr(gameId: BN): Promise<GameAccount | null> {
    const conn = await this.teeConn();
    const info = await conn.getAccountInfo(this.gamePda(gameId));
    return info ? this.decodeGame(info.data) : null;
  }

  /** Is the game back on the base layer (undelegated)? */
  async isOnBase(gameId: BN): Promise<boolean> {
    const info = await this.baseConnection
      .getAccountInfo(this.gamePda(gameId))
      .catch(() => null);
    return !!info && info.owner.equals(this.program.programId);
  }

  /** My own pick — readable only through my authenticated TEE connection. */
  async fetchMyChoiceEr(gameId: BN): Promise<Pick | null> {
    const conn = await this.teeConn();
    const info = await conn.getAccountInfo(
      this.choicePda(gameId, this.publicKey),
    );
    if (!info) return null;
    const decoded = this.program.coder.accounts.decode(
      "playerChoice",
      info.data,
    ) as { choice: Pick | null };
    return decoded.choice;
  }

  // ---------- reveal + settle ----------

  private roundAccounts(gameId: BN, player1: PublicKey, player2: PublicKey) {
    const gamePda = this.gamePda(gameId);
    const p1Choice = this.choicePda(gameId, player1);
    const p2Choice = this.choicePda(gameId, player2);
    return {
      game: gamePda,
      player1Choice: p1Choice,
      player2Choice: p2Choice,
      permissionGame: permissionPdaFromAccount(gamePda),
      permission1: permissionPdaFromAccount(p1Choice),
      permission2: permissionPdaFromAccount(p2Choice),
      payer: this.publicKey,
      permissionProgram: PERMISSION_PROGRAM_ID,
      ephemeralVault: VAULT_ID,
      magicProgram: MAGIC_PROGRAM_ID,
    };
  }

  /**
   * Publish both picks and request the round's randomness. Simulates first and
   * sends only when it would succeed (both picks in), so a waiting client
   * never spams failed reveals.
   */
  async tryReveal(
    gameId: BN,
    player1: PublicKey,
    player2: PublicKey,
  ): Promise<string | null> {
    const conn = await this.teeConn();
    const tx = await this.program.methods
      .revealRound()
      .accountsPartial({
        ...this.roundAccounts(gameId, player1, player2),
        oracleQueue: VRF_EPHEMERAL_QUEUE,
      })
      .transaction();
    tx.feePayer = this.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    const sim = await conn.simulateTransaction(tx).catch(() => null);
    if (!sim || sim.value.err) return null;
    return sendAndPoll(conn, tx, [this.keypair]);
  }

  /** ER: ask for the round's randomness again after a lost callback. */
  async retryRandomness(gameId: BN): Promise<string> {
    const ix = await this.program.methods
      .retryRandomness()
      .accountsPartial({
        game: this.gamePda(gameId),
        payer: this.publicKey,
        oracleQueue: VRF_EPHEMERAL_QUEUE,
      })
      .instruction();
    return this.sendEr([ix]);
  }

  /** ER: claim the match when the opponent let the choice timer run out. */
  async forfeitTimeout(
    gameId: BN,
    player1: PublicKey,
    player2: PublicKey,
  ): Promise<string> {
    const ix = await this.program.methods
      .forfeitTimeout()
      .accountsPartial({
        game: this.gamePda(gameId),
        player1Choice: this.choicePda(gameId, player1),
        player2Choice: this.choicePda(gameId, player2),
        payer: this.publicKey,
      })
      .instruction();
    return this.sendEr([ix]);
  }

  /** ER: clear the resolved round and re-privatize the picks for the next one. */
  async nextRound(
    gameId: BN,
    player1: PublicKey,
    player2: PublicKey,
  ): Promise<string> {
    const ix = await this.program.methods
      .nextRound()
      .accountsPartial(this.roundAccounts(gameId, player1, player2))
      .instruction();
    return this.sendEr([ix]);
  }

  /** ER: commit + undelegate game and both choices back to the base layer. */
  async undelegateAll(
    gameId: BN,
    player1: PublicKey,
    player2: PublicKey,
  ): Promise<string> {
    const ix = await this.program.methods
      .undelegateAll()
      .accountsPartial({
        payer: this.publicKey,
        game: this.gamePda(gameId),
        player1Choice: this.choicePda(gameId, player1),
        player2Choice: this.choicePda(gameId, player2),
      })
      .instruction();
    return this.sendEr([ix]);
  }

  /** Base layer (after undelegate): pay the winner and the fee. Idempotent. */
  async claimPot(
    gameId: BN,
    player1: PublicKey,
    player2: PublicKey,
  ): Promise<string> {
    const config = await this.program.account.config.fetch(this.configPda());
    const ix = await this.program.methods
      .claimPot()
      .accountsPartial({
        game: this.gamePda(gameId),
        vault: this.vaultPda(gameId),
        player1,
        player2,
        config: this.configPda(),
        feeWallet: config.feeWallet,
        payer: this.publicKey,
      })
      .instruction();
    return this.sendBase([ix]);
  }

  /** Base layer: refund the creator's stake when nobody joined. */
  async cancelGame(gameId: BN): Promise<string> {
    const ix = await this.program.methods
      .cancelGame()
      .accountsPartial({
        game: this.gamePda(gameId),
        vault: this.vaultPda(gameId),
        player1: this.publicKey,
      })
      .instruction();
    return this.sendBase([ix]);
  }
}
