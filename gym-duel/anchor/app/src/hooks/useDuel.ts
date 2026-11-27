import { useCallback, useEffect, useRef, useState } from "react";
import { BN } from "@coral-xyz/anchor";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  DuelClient,
  resultIsSet,
  winnerKey,
  matchDecided,
  type GameAccount,
  type OwnedCard,
  type Pick,
} from "../lib/duel";
import {
  cardInfo,
  isLegalTeam,
  replayRound,
  type AttackStep,
  type BattleCard,
  type CardInfo,
} from "../lib/cards";
import {
  loadOrCreateKeypair,
  getSolBalance,
  requestAirdrop,
  transferSol,
} from "../lib/wallet";
import {
  PLAYER_STORAGE_KEY,
  GUEST_STORAGE_KEY,
  BOT_STORAGE_KEY,
  TEAM_STORAGE_KEY,
  MIN_PLAY_SOL,
  AIRDROP_SOL,
  BOT_FUND_SOL,
  POLL_INTERVAL_MS,
  TEAM_SIZE,
  MAX_ENERGY_PER_ROUND,
  CHOICE_TIMEOUT_SECS,
  VRF_RETRY_SECS,
  erExplorerTxUrl,
} from "../lib/config";

export type GameMode =
  | { kind: "solo"; stakeSol: number; team: string[] }
  | { kind: "host"; stakeSol: number; team: string[] }
  | { kind: "url"; gameId: string; join: boolean };

export type Phase =
  | "loading"
  | "needs-funds"
  | "confirm-join"
  | "setting-up"
  | "waiting-opponent"
  | "cancelled"
  | "pick"
  | "submitting"
  | "waiting"
  | "revealing"
  | "round-over"
  | "done"
  | "error";

export type LogLayer = "base" | "tee" | "settle";

export interface LogEntry {
  id: number;
  text: string;
  status: "pending" | "ok" | "err";
  layer: LogLayer;
  sig?: string;
}

export type Role = "solo" | "host" | "joiner";

/** One resolved round, from this player's point of view. */
export interface ResultView {
  won: boolean;
  /** The opponent ran out the choice timer; no battle was fought. */
  forfeit: boolean;
  myPick: Pick;
  theirPick: Pick;
  /** 0 if I am player 1, 1 if I am player 2 (matches AttackStep.attacker). */
  mySide: number;
  steps: AttackStep[];
  knockout: boolean;
}

/** How long each attack of the replay stays on screen. */
export const ATTACK_STEP_MS = 1100;
const REVEAL_LEAD_MS = 1200;
const ROUND_INTERLUDE_MS = 2600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Cancelled {
  cancelled: boolean;
}

const sideOf = (game: GameAccount, me: PublicKey) =>
  game.player1?.equals(me) ? 0 : 1;

/** Load the team the player saved on the home screen. */
export const loadSavedTeam = (): string[] => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(TEAM_STORAGE_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/**
 * Turn wanted card ids into three owned cards that form a legal team. Falls
 * back to the cheapest legal trio in the binder when the wanted team is not
 * (or no longer) valid.
 */
export function chooseTeam(binder: OwnedCard[], wanted: string[]): OwnedCard[] | null {
  const byId = new Map(binder.map((c) => [c.id, c]));
  const picked = wanted.map((id) => byId.get(id)).filter((c): c is OwnedCard => !!c);
  const legal = (cards: OwnedCard[]) =>
    isLegalTeam(cards.map((c) => ({ id: c.id, cost: c.card.cost })));
  if (legal(picked)) return picked;
  const cheapest = [...binder].sort((a, b) => a.card.cost - b.card.cost).slice(0, TEAM_SIZE);
  return legal(cheapest) ? cheapest : null;
}

export function useDuel(mode: GameMode) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [role, setRole] = useState<Role>(
    mode.kind === "solo" ? "solo" : mode.kind === "host" ? "host" : "joiner",
  );
  const [log, setLog] = useState<LogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [myAddress, setMyAddress] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [gameIdStr, setGameIdStr] = useState<string | null>(null);
  const [opponent, setOpponent] = useState<PublicKey | null>(null);
  const [opponentLocked, setOpponentLocked] = useState(false);
  const [myPick, setMyPick] = useState<Pick | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  const [settled, setSettled] = useState(false);
  const [stakeSol, setStakeSol] = useState(0);
  const [fundNeededSol, setFundNeededSol] = useState(0);
  const [game, setGame] = useState<GameAccount | null>(null);
  const [mySide, setMySide] = useState(0);
  /** Database entries for both teams' cards (index 0 = player 1), for names and art. */
  const [teamInfo, setTeamInfo] = useState<(CardInfo | undefined)[][] | null>(null);
  const [matchOver, setMatchOver] = useState(false);
  const [wonMatch, setWonMatch] = useState(false);
  /** Seconds since my pick landed with no answer; drives the forfeit button. */
  const [waitedSecs, setWaitedSecs] = useState(0);

  const clientRef = useRef<DuelClient | null>(null);
  const gameIdRef = useRef<BN | null>(null);
  const playersRef = useRef<{ p1: PublicKey; p2: PublicKey } | null>(null);
  const botRef = useRef<DuelClient | null>(null);
  const tokenRef = useRef<Cancelled>({ cancelled: false });
  const logIdRef = useRef(0);
  const myPickRef = useRef<Pick | null>(null);
  const joinGateRef = useRef<(() => void) | null>(null);
  /** Set when the host cancels while waiting, to stop the join watcher. */
  const hostCancelledRef = useRef(false);

  const stakeLamports = (sol: number) =>
    new BN(Math.round(sol * LAMPORTS_PER_SOL));

  // ----- log helpers -----
  const pushLog = useCallback((text: string, layer: LogLayer): number => {
    const id = ++logIdRef.current;
    setLog((l) => [...l, { id, text, layer, status: "pending" }]);
    return id;
  }, []);

  const settleLog = useCallback(
    (id: number, status: "ok" | "err", sig?: string) => {
      setLog((l) => l.map((e) => (e.id === id ? { ...e, status, sig } : e)));
    },
    [],
  );

  const step = useCallback(
    async (text: string, layer: LogLayer, fn: () => Promise<string | void>) => {
      const id = pushLog(text, layer);
      try {
        const sig = await fn();
        settleLog(id, "ok", sig ?? undefined);
        return sig;
      } catch (e) {
        settleLog(id, "err");
        throw e;
      }
    },
    [pushLog, settleLog],
  );

  // ----- funding -----
  const ensureFunds = useCallback(
    async (client: DuelClient, token: Cancelled, minSol: number) => {
      setFundNeededSol(minSol);
      let bal = await getSolBalance(client.baseConnection, client.publicKey);
      setBalance(bal);
      if (bal >= minSol) return;
      setPhase("needs-funds");
      // best-effort devnet airdrop, then wait until funded (manually or otherwise)
      requestAirdrop(
        client.baseConnection,
        client.publicKey,
        AIRDROP_SOL,
      ).catch(() => undefined);
      while (!token.cancelled) {
        await sleep(3000);
        bal = await getSolBalance(
          client.baseConnection,
          client.publicKey,
        ).catch(() => 0);
        setBalance(bal);
        if (bal >= minSol) return;
      }
      throw new Error("cancelled");
    },
    [],
  );

  /** The binder, with three starter cards registered first if it is empty. */
  const ensureBinder = useCallback(
    async (client: DuelClient, label: string): Promise<OwnedCard[]> => {
      let binder = await client.fetchBinder();
      if (binder.length >= TEAM_SIZE) return binder;
      await step(label, "base", () => client.registerStarters());
      binder = await client.fetchBinder();
      return binder;
    },
    [step],
  );

  // ER explorer link via the player's tokenized TEE RPC (auth required).
  const erExplorerUrl = useCallback((sig: string): string | null => {
    const rpc = clientRef.current?.teeExplorerRpc;
    return rpc ? erExplorerTxUrl(sig, rpc) : null;
  }, []);

  const airdrop = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    await requestAirdrop(client.baseConnection, client.publicKey, AIRDROP_SOL);
    setBalance(await getSolBalance(client.baseConnection, client.publicKey));
  }, []);

  // Cash out: move SOL from the active burner back to the player's real wallet.
  const withdraw = useCallback(
    async (to: PublicKey, sol: number): Promise<string> => {
      const client = clientRef.current;
      if (!client) throw new Error("No active wallet");
      const sig = await transferSol(
        client.baseConnection,
        client.keypair,
        to,
        sol,
      );
      setBalance(
        await getSolBalance(client.baseConnection, client.publicKey).catch(
          () => null,
        ),
      );
      return sig;
    },
    [],
  );

  // The robot secretly picks a random legal card and Energy for this round.
  const botPick = useCallback(
    async (gameId: BN) => {
      const bot = botRef.current;
      if (!bot) return;
      setOpponentLocked(false);
      await sleep(700);
      const g = await bot.fetchGameEr(gameId);
      if (!g) throw new Error("The Gym Leader cannot see the game.");
      const side = sideOf(g, bot.publicKey);
      const free = [0, 1, 2].filter((i) => (g.used[side] & (1 << i)) === 0);
      const card = free[Math.floor(Math.random() * free.length)];
      const energy = Math.min(
        g.energy[side],
        Math.floor(Math.random() * (MAX_ENERGY_PER_ROUND + 1)),
      );
      await step("Gym Leader locked a secret pick", "tee", () =>
        bot.makeChoice(gameId, { card, energy }),
      );
      setOpponentLocked(true);
    },
    [step],
  );

  // Between rounds of an undecided match: clear the round on-chain (which
  // re-privatizes the picks) and return to the picker. Both clients call this;
  // whoever lands it first wins and the other's call no-ops.
  const advanceRound = useCallback(
    async (client: DuelClient, gameId: BN, token: Cancelled) => {
      const players = playersRef.current;
      if (!players) return;
      await sleep(ROUND_INTERLUDE_MS);
      if (token.cancelled) return;
      await client.nextRound(gameId, players.p1, players.p2).catch(() => {});
      for (let i = 0; i < 30 && !token.cancelled; i++) {
        const g = await client.fetchGameEr(gameId).catch(() => null);
        if (g && !resultIsSet(g)) {
          setGame(g);
          break;
        }
        await sleep(800);
      }
      if (token.cancelled) return;
      myPickRef.current = null;
      setMyPick(null);
      setResult(null);
      setWaitedSecs(0);
      setPhase("pick");
      if (botRef.current) botPick(gameId).catch(() => undefined);
    },
    [botPick],
  );

  // ----- finish / reveal -----
  const finish = useCallback(
    (
      client: DuelClient,
      g: GameAccount,
      source: "tee" | "base",
      token: Cancelled,
    ) => {
      const side = sideOf(g, client.publicKey);
      const other = 1 - side;
      const decided = matchDecided(g);
      const won = !!winnerKey(g)?.equals(client.publicKey);
      // A forfeit awards the match without fighting a round, so `picks` and
      // `last` still describe an earlier one. It shows as more Prizes than
      // rounds fought (each fought round marks one card used per side).
      const roundsFought = [0, 1, 2].filter((i) => g.used[0] & (1 << i)).length;
      const forfeit = decided && g.player1Wins + g.player2Wins !== roundsFought;

      const steps = forfeit
        ? []
        : replayRound(
            g.team1[g.picks[0].card],
            g.team2[g.picks[1].card],
            g.picks[0].energy,
            g.picks[1].energy,
            g.last,
          );
      setResult({
        won,
        forfeit,
        myPick: g.picks[side],
        theirPick: g.picks[other],
        mySide: side,
        steps,
        knockout: g.last.knockout,
      });
      setGame(g);
      setMySide(side);
      if (g.player1 && g.player2) {
        playersRef.current = { p1: g.player1, p2: g.player2 };
      }

      setMatchOver(decided);
      setWonMatch(decided && won);
      // A decided match found on base is already settled.
      setSettled(decided && source === "base");
      setPhase("revealing");
      const replayMs = REVEAL_LEAD_MS + steps.length * ATTACK_STEP_MS + 900;
      window.setTimeout(() => {
        if (token.cancelled) return;
        if (decided) {
          setPhase("done");
        } else {
          setPhase("round-over");
          advanceRound(client, gameIdRef.current!, token).catch(
            () => undefined,
          );
        }
      }, replayMs);
    },
    [advanceRound],
  );

  const revealLoop = useCallback(
    async (client: DuelClient, gameId: BN, token: Cancelled) => {
      setPhase("waiting");
      const startedAt = Date.now();
      let revealLogged = false;
      let lastRetry = 0;
      while (!token.cancelled) {
        const erGame = await client.fetchGameEr(gameId).catch(() => null);
        if (resultIsSet(erGame)) return finish(client, erGame!, "tee", token);
        const baseGame = await client.fetchGameBase(gameId).catch(() => null);
        if (resultIsSet(baseGame))
          return finish(client, baseGame!, "base", token);

        if (erGame?.player1 && erGame?.player2) {
          setGame(erGame);
          setOpponent(
            erGame.player1.equals(client.publicKey)
              ? erGame.player2
              : erGame.player1,
          );
          if (erGame.pending) {
            // Randomness requested; nudge the oracle if the callback is late.
            const waited = Date.now() / 1000 - erGame.requestedAt.toNumber();
            if (waited > VRF_RETRY_SECS && Date.now() - lastRetry > VRF_RETRY_SECS * 1000) {
              lastRetry = Date.now();
              await client.retryRandomness(gameId).catch(() => undefined);
            }
          } else {
            setWaitedSecs(Math.floor((Date.now() - startedAt) / 1000));
            const sig = await client
              .tryReveal(gameId, erGame.player1, erGame.player2)
              .catch(() => null);
            if (sig && !revealLogged) {
              revealLogged = true;
              const id = pushLog("Both picks in: coin flips requested from VRF", "tee");
              settleLog(id, "ok", sig);
            }
          }
        }
        await sleep(erGame?.pending ? 700 : POLL_INTERVAL_MS);
      }
    },
    [finish, pushLog, settleLog],
  );

  // ----- pick -----
  const pick = useCallback(
    async (choice: Pick) => {
      const client = clientRef.current;
      const gameId = gameIdRef.current;
      const token = tokenRef.current;
      if (!client || !gameId || phase !== "pick") return;
      setPhase("submitting");
      myPickRef.current = choice;
      setMyPick(choice);
      try {
        await step("Lock in your secret pick", "tee", () =>
          client.makeChoice(gameId, choice),
        );
        await revealLoop(client, gameId, token);
      } catch (e) {
        if (token.cancelled) return;
        setError(errMsg(e));
        setPhase("error");
      }
    },
    [phase, revealLoop, step],
  );

  // Claim the match when the opponent let the choice timer run out.
  const claimForfeit = useCallback(async () => {
    const client = clientRef.current;
    const gameId = gameIdRef.current;
    const players = playersRef.current;
    if (!client || !gameId || !players) return;
    try {
      await step("Opponent timed out: claim the match", "tee", () =>
        client.forfeitTimeout(gameId, players.p1, players.p2),
      );
    } catch (e) {
      setError(errMsg(e));
    }
  }, [step]);

  // While I am choosing, watch for the match being decided without me (I ran
  // out the timer and the opponent claimed the forfeit).
  useEffect(() => {
    if (phase !== "pick") return;
    const token = tokenRef.current;
    const t = window.setInterval(async () => {
      const client = clientRef.current;
      const gameId = gameIdRef.current;
      if (!client || !gameId || token.cancelled) return;
      const g = await client.fetchGameEr(gameId).catch(() => null);
      if (g && matchDecided(g) && resultIsSet(g)) {
        window.clearInterval(t);
        finish(client, g, "tee", token);
      }
    }, POLL_INTERVAL_MS * 2);
    return () => window.clearInterval(t);
  }, [phase, finish]);

  const settle = useCallback(async () => {
    const client = clientRef.current;
    const gameId = gameIdRef.current;
    const players = playersRef.current;
    const token = tokenRef.current;
    if (!client || !gameId || !players || settled) return;
    try {
      // 1. commit + undelegate back to base (no-op if the other player did it)
      if (!(await client.isOnBase(gameId))) {
        await step("Commit and undelegate to Solana", "settle", () =>
          client.undelegateAll(gameId, players.p1, players.p2),
        );
      }
      // 2. wait for the game (with its result) to land on base
      for (let i = 0; i < 30 && !(await client.isOnBase(gameId)); i++) {
        await sleep(1000);
      }
      // 3. pay out the pot — idempotent on-chain
      const g = await client.fetchGameBase(gameId).catch(() => null);
      const hasStake = !!g && g.stake.gtn(0);
      if (hasStake && !g!.paid) {
        await step("Pay out the pot", "base", () =>
          client.claimPot(gameId, players.p1, players.p2),
        );
      }
      // 4. solo: sweep the robot's burner back to you
      if (role === "solo" && botRef.current) {
        const bot = botRef.current;
        const botBal = await getSolBalance(bot.baseConnection, bot.publicKey);
        const reserve = 0.001;
        if (botBal > reserve) {
          await step("Return the Gym Leader's balance to you", "base", () =>
            transferSol(
              bot.baseConnection,
              bot.keypair,
              client.publicKey,
              botBal - reserve,
            ),
          );
        }
      }
      if (!token.cancelled) {
        setSettled(true);
        setBalance(
          await getSolBalance(client.baseConnection, client.publicKey).catch(() => null),
        );
      }
    } catch (e) {
      // the other player may have already settled and claimed
      const g = await client.fetchGameBase(gameId).catch(() => null);
      if (g?.paid || (g && g.stake.isZero() && resultIsSet(g))) {
        setSettled(true);
      } else if (!token.cancelled) {
        setError(errMsg(e));
      }
    }
  }, [settled, role, step]);

  /** Once the game is on the rollup with both players, open the picker. */
  const openPicker = useCallback(
    async (client: DuelClient, gameId: BN, token: Cancelled) => {
      for (let i = 0; i < 60 && !token.cancelled; i++) {
        const g = await client.fetchGameEr(gameId).catch(() => null);
        if (g?.player1 && g.player2) {
          playersRef.current = { p1: g.player1, p2: g.player2 };
          setGame(g);
          setMySide(sideOf(g, client.publicKey));
          setOpponent(g.player1.equals(client.publicKey) ? g.player2 : g.player1);
          setPhase("pick");
          return;
        }
        await sleep(1000);
      }
      if (!token.cancelled) throw new Error("The match did not reach the rollup in time.");
    },
    [],
  );

  // ----- flows -----
  const runSolo = useCallback(
    async (token: Cancelled, stake: number, wanted: string[]) => {
      setRole("solo");
      setStakeSol(stake);
      const player = new DuelClient(loadOrCreateKeypair(PLAYER_STORAGE_KEY));
      clientRef.current = player;
      setMyAddress(player.publicKey.toBase58());
      // You front both stakes in solo (yours + the robot's), plus play costs.
      await ensureFunds(player, token, MIN_PLAY_SOL + BOT_FUND_SOL + stake * 2);
      if (token.cancelled) return;

      setPhase("setting-up");
      const team = chooseTeam(
        await ensureBinder(player, "Add three starter cards to your binder"),
        wanted,
      );
      if (!team) throw new Error("Your binder has no legal team of three cards.");

      const gameId = new BN(Date.now());
      gameIdRef.current = gameId;
      setGameIdStr(gameId.toString());

      await step(
        stake > 0
          ? `Create match, stake ${stake} SOL, delegate to the TEE`
          : "Create match and delegate to the TEE",
        "base",
        () =>
          player.createGameAndDelegate(
            gameId,
            stakeLamports(stake),
            team.map((c) => c.address),
          ),
      );
      await step("Make your pick readable by you alone", "tee", () =>
        player.initOwnChoicePermission(gameId),
      );
      if (token.cancelled) return;

      // Robot opponent: fund it, give it starter cards, join, then pick.
      const bot = new DuelClient(loadOrCreateKeypair(BOT_STORAGE_KEY));
      botRef.current = bot;
      setOpponent(bot.publicKey);
      const botNeeds = BOT_FUND_SOL + stake;
      const botBal = await getSolBalance(bot.baseConnection, bot.publicKey);
      if (botBal < botNeeds) {
        await step("Fund the Gym Leader", "base", () =>
          transferSol(
            player.baseConnection,
            player.keypair,
            bot.publicKey,
            botNeeds - botBal,
          ),
        );
      }
      const botTeam = chooseTeam(
        await ensureBinder(bot, "Give the Gym Leader three starter cards"),
        [],
      );
      if (!botTeam) throw new Error("The Gym Leader has no legal team.");
      await step("Gym Leader joins and delegates the match", "base", () =>
        bot.joinGameAndDelegate(
          gameId,
          botTeam.map((c) => c.address),
        ),
      );
      await step("Match shared by both, Gym Leader's pick private", "tee", () =>
        bot.initGameAndOwnChoicePermissions(gameId, player.publicKey),
      );
      if (token.cancelled) return;
      await openPicker(player, gameId, token);
      botPick(gameId).catch((e) => {
        if (token.cancelled) return;
        setError(`The Gym Leader ran into a problem: ${errMsg(e)}`);
        setPhase("error");
      });
    },
    [ensureFunds, ensureBinder, step, openPicker, botPick],
  );

  const runHost = useCallback(
    async (token: Cancelled, stake: number, wanted: string[]) => {
      setRole("host");
      setStakeSol(stake);
      const player = new DuelClient(loadOrCreateKeypair(PLAYER_STORAGE_KEY));
      clientRef.current = player;
      setMyAddress(player.publicKey.toBase58());
      await ensureFunds(player, token, MIN_PLAY_SOL + stake);
      if (token.cancelled) return;

      setPhase("setting-up");
      const team = chooseTeam(
        await ensureBinder(player, "Add three starter cards to your binder"),
        wanted,
      );
      if (!team) throw new Error("Your binder has no legal team of three cards.");

      const gameId = new BN(Date.now());
      gameIdRef.current = gameId;
      setGameIdStr(gameId.toString());

      await step(
        stake > 0
          ? `Create match, stake ${stake} SOL, delegate to the TEE`
          : "Create match and delegate to the TEE",
        "base",
        () =>
          player.createGameAndDelegate(
            gameId,
            stakeLamports(stake),
            team.map((c) => c.address),
          ),
      );
      await step("Make your pick readable by you alone", "tee", () =>
        player.initOwnChoicePermission(gameId),
      );
      if (token.cancelled) return;

      const url = `${window.location.origin}${window.location.pathname}?game=${gameId.toString()}&join=1`;
      setShareUrl(url);
      window.history.replaceState(null, "", `?game=${gameId.toString()}`);
      setPhase("waiting-opponent");

      // Watch the base layer for player 2, then wait for the game on the rollup.
      while (!token.cancelled && !hostCancelledRef.current) {
        const g = await player.fetchGameBase(gameId).catch(() => null);
        if (g?.player2) {
          setOpponent(g.player2);
          break;
        }
        // Once delegated, the base copy stops decoding as ours; try the rollup.
        const er = await player.fetchGameEr(gameId).catch(() => null);
        if (er?.player2) break;
        await sleep(POLL_INTERVAL_MS);
      }
      if (token.cancelled || hostCancelledRef.current) return;
      await openPicker(player, gameId, token);
    },
    [ensureFunds, ensureBinder, step, openPicker],
  );

  const runUrl = useCallback(
    async (idStr: string, joinFlag: boolean, token: Cancelled) => {
      const gameId = new BN(idStr);
      gameIdRef.current = gameId;
      setGameIdStr(gameId.toString());

      const playerKp = loadOrCreateKeypair(PLAYER_STORAGE_KEY);
      let client = new DuelClient(playerKp);
      const g =
        (await client.fetchGameBase(gameId).catch(() => null)) ??
        (await client.fetchGameEr(gameId).catch(() => null));
      if (!g) {
        setError(
          "Match not found. Check the link, or ask your friend for a fresh invite.",
        );
        setPhase("error");
        return;
      }

      const stake = g.stake.toNumber() / LAMPORTS_PER_SOL;
      setStakeSol(stake);
      if (g.paid && !g.player2) {
        setRole(g.player1?.equals(playerKp.publicKey) ? "host" : "joiner");
        setPhase("cancelled");
        return;
      }
      const joinerNeeds = MIN_PLAY_SOL + stake;

      const me = playerKp.publicKey;
      let resumingHost = false;
      let needsJoin = false;

      if (g.player1?.equals(me)) {
        if (joinFlag && !g.player2) {
          // Own invite opened in the same browser — play as a guest identity.
          const guestKp = loadOrCreateKeypair(GUEST_STORAGE_KEY);
          client = new DuelClient(guestKp);
          const guestBal = await getSolBalance(
            client.baseConnection,
            guestKp.publicKey,
          );
          const hostBal = await getSolBalance(client.baseConnection, me);
          if (guestBal < joinerNeeds && hostBal > joinerNeeds + MIN_PLAY_SOL) {
            await transferSol(
              client.baseConnection,
              playerKp,
              guestKp.publicKey,
              joinerNeeds - guestBal,
            ).catch(() => undefined);
          }
          needsJoin = true;
        } else {
          resumingHost = true;
        }
      } else if (!g.player2) {
        needsJoin = true;
      } else if (!g.player2.equals(me)) {
        const guestKp = loadOrCreateKeypair(GUEST_STORAGE_KEY);
        if (g.player2.equals(guestKp.publicKey)) {
          client = new DuelClient(guestKp); // resume as guest
        } else {
          setError(
            "This match already has two players. Ask your friend for a fresh invite.",
          );
          setPhase("error");
          return;
        }
      }

      clientRef.current = client;
      setRole(resumingHost ? "host" : "joiner");
      setMyAddress(client.publicKey.toBase58());
      setGame(g);
      setMySide(needsJoin ? 1 : sideOf(g, client.publicKey));
      const opp = resumingHost ? g.player2 : g.player1;
      if (opp) setOpponent(opp);

      if (needsJoin) {
        // A cancelled run (React starts effects twice in development) must not
        // claim the join button, or the click would resolve the wrong run.
        if (token.cancelled) return;
        // Never stake on someone's behalf just because they opened a link.
        setPhase("confirm-join");
        await new Promise<void>((resolve) => {
          joinGateRef.current = resolve;
        });
        if (token.cancelled) return;
        await ensureFunds(client, token, joinerNeeds);
        if (token.cancelled) return;
        setPhase("setting-up");
        const team = chooseTeam(
          await ensureBinder(client, "Add three starter cards to your binder"),
          loadSavedTeam(),
        );
        if (!team) throw new Error("Your binder has no legal team of three cards.");
          await step(
          stake > 0
            ? `Join match, stake ${stake} SOL, delegate to the TEE`
            : "Join match and delegate to the TEE",
          "base",
          () =>
            client.joinGameAndDelegate(
              gameId,
              team.map((c) => c.address),
            ),
        );
        await step("Match shared by both, your pick private", "tee", () =>
          client.initGameAndOwnChoicePermissions(gameId, g.player1!),
        );
        if (token.cancelled) return;
        await openPicker(client, gameId, token);
        return;
      }

      // Resume: figure out where we left off.
      if (resumingHost && !g.player2) {
        setShareUrl(
          `${window.location.origin}${window.location.pathname}?game=${gameId.toString()}&join=1`,
        );
        setPhase("waiting-opponent");
        while (!token.cancelled && !hostCancelledRef.current) {
          const er = await client.fetchGameEr(gameId).catch(() => null);
          if (er?.player2) break;
          const base = await client.fetchGameBase(gameId).catch(() => null);
          if (base?.player2) break;
          await sleep(POLL_INTERVAL_MS);
        }
        if (token.cancelled || hostCancelledRef.current) return;
        await openPicker(client, gameId, token);
        return;
      }
      const erGame = await client.fetchGameEr(gameId).catch(() => null);
      if (resultIsSet(erGame)) {
        finish(client, erGame!, "tee", token);
        return;
      }
      if (!erGame) {
        const baseGame = await client.fetchGameBase(gameId).catch(() => null);
        if (resultIsSet(baseGame)) {
          finish(client, baseGame!, "base", token);
          return;
        }
      }
      const existing = await client.fetchMyChoiceEr(gameId).catch(() => null);
      if (existing) {
        myPickRef.current = existing;
        setMyPick(existing);
        if (erGame?.player1 && erGame.player2) {
          playersRef.current = { p1: erGame.player1, p2: erGame.player2 };
        }
        await revealLoop(client, gameId, token);
      } else {
        await openPicker(client, gameId, token);
      }
    },
    [ensureFunds, ensureBinder, finish, revealLoop, step, openPicker],
  );

  /** Host only, before anyone joins: close the match and refund the stake. */
  const cancelMatch = useCallback(async () => {
    const client = clientRef.current;
    const gameId = gameIdRef.current;
    if (!client || !gameId || phase !== "waiting-opponent") return;
    setError(null);
    hostCancelledRef.current = true;
    try {
      await step(
        stakeSol > 0 ? "Cancel the match and refund your stake" : "Cancel the match",
        "base",
        () => client.cancelGame(gameId),
      );
      setBalance(await getSolBalance(client.baseConnection, client.publicKey).catch(() => null));
      setPhase("cancelled");
    } catch {
      // Most likely someone joined in the meantime: carry on with the match.
      hostCancelledRef.current = false;
      const g = await client.fetchGameEr(gameId).catch(() => null);
      if (g?.player2) {
        setError("Your friend joined just now, so the match goes ahead.");
        await openPicker(client, gameId, tokenRef.current).catch(() => undefined);
      } else {
        setError("The match could not be cancelled. Try again.");
      }
    }
  }, [phase, stakeSol, step, openPicker]);

  const confirmJoin = useCallback(() => {
    joinGateRef.current?.();
    joinGateRef.current = null;
  }, []);

  // ----- lifecycle -----
  useEffect(() => {
    const token: Cancelled = { cancelled: false };
    tokenRef.current = token;
    setPhase("loading");
    setLog([]);
    setError(null);
    setResult(null);
    setMyPick(null);
    myPickRef.current = null;
    setOpponent(null);
    setOpponentLocked(false);
    setShareUrl(null);
    setSettled(false);
    setStakeSol(0);
    setFundNeededSol(0);
    setGame(null);
    setTeamInfo(null);
    setMatchOver(false);
    setWonMatch(false);
    setWaitedSecs(0);
    hostCancelledRef.current = false;
    playersRef.current = null;
    botRef.current = null;

    const run = async () => {
      if (mode.kind === "solo") await runSolo(token, mode.stakeSol, mode.team);
      else if (mode.kind === "host") await runHost(token, mode.stakeSol, mode.team);
      else await runUrl(mode.gameId, mode.join, token);
    };
    run().catch((e) => {
      if (token.cancelled) return;
      setError(errMsg(e));
      setPhase("error");
    });

    return () => {
      token.cancelled = true;
      joinGateRef.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // The game account stores only stats. Look both teams up in their owners'
  // binders (public on the base layer) to show card names and art.
  const p1Key = game?.player1?.toBase58();
  const p2Key = game?.player2?.toBase58();
  useEffect(() => {
    const client = clientRef.current;
    const resolved = (info: (CardInfo | undefined)[][] | null) =>
      !!info && info.every((team) => team.every(Boolean));
    if (!client || !game?.player1 || !game.player2 || resolved(teamInfo)) return;
    let stale = false;
    const same = (a: BattleCard, b: BattleCard) =>
      a.ptype === b.ptype &&
      a.hp === b.hp &&
      a.atk === b.atk &&
      a.flipBonus === b.flipBonus &&
      a.weakness === b.weakness &&
      a.resistance === b.resistance &&
      a.retreat === b.retreat;
    const lookup = async (owner: PublicKey, team: BattleCard[]) => {
      const binder = await client.fetchBinder(owner).catch(() => []);
      return team.map((slot) => {
        const record = binder.find((c) => same(c.card, slot));
        return record ? cardInfo(record.id) : undefined;
      });
    };
    // The binder read can fail or come back empty when the RPC rate-limits,
    // so keep trying for a while, showing whatever is known so far.
    const { player1, player2, team1, team2 } = game;
    (async () => {
      for (let attempt = 0; attempt < 10 && !stale; attempt++) {
        const info = await Promise.all([lookup(player1, team1), lookup(player2, team2)]);
        if (stale) return;
        setTeamInfo(info);
        if (resolved(info)) return;
        await sleep(2000);
      }
    })();
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p1Key, p2Key]);

  // Balance ticker for the wallet badge.
  useEffect(() => {
    const t = window.setInterval(async () => {
      const client = clientRef.current;
      if (!client) return;
      const bal = await getSolBalance(
        client.baseConnection,
        client.publicKey,
      ).catch(() => null);
      if (bal !== null) setBalance(bal);
    }, 10_000);
    return () => window.clearInterval(t);
  }, []);

  const myWins = game ? (mySide === 0 ? game.player1Wins : game.player2Wins) : 0;
  const theirWins = game ? (mySide === 0 ? game.player2Wins : game.player1Wins) : 0;

  return {
    phase,
    role,
    log,
    error,
    myAddress,
    balance,
    shareUrl,
    gameIdStr,
    opponent,
    opponentLocked,
    myPick,
    result,
    settled,
    stakeSol,
    potSol: stakeSol * 2,
    fundNeededSol,
    game,
    mySide,
    teamInfo,
    myWins,
    theirWins,
    round: game?.round ?? 1,
    matchOver,
    wonMatch,
    canClaimForfeit:
      phase === "waiting" && role !== "solo" && waitedSecs >= CHOICE_TIMEOUT_SECS,
    waitedSecs,
    pick,
    settle,
    confirmJoin,
    cancelMatch,
    claimForfeit,
    airdrop,
    withdraw,
    erExplorerUrl,
  };
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
