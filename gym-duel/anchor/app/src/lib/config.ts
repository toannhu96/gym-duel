import { PublicKey } from "@solana/web3.js";
import rawIdl from "../idl/gym_duel.json";

const env = import.meta.env;

// Defaults to the address from the locally built IDL (kept fresh by `yarn sync-idl`),
// so the app tracks whatever `anchor keys sync && anchor build` produced.
export const PROGRAM_ID = new PublicKey(env.VITE_PROGRAM_ID || rawIdl.address);

export const BASE_ENDPOINT: string =
  env.VITE_BASE_ENDPOINT || "https://rpc.magicblock.app/devnet";
export const TEE_ENDPOINT: string =
  env.VITE_TEE_ENDPOINT || "https://devnet-tee.magicblock.app";
export const TEE_WS_ENDPOINT: string =
  env.VITE_TEE_WS_ENDPOINT || TEE_ENDPOINT.replace(/^http/, "ws");

// TEE ER validator the PDAs get delegated to.
export const ER_VALIDATOR = new PublicKey(
  env.VITE_VALIDATOR || "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo",
);
export const VAULT_ID = new PublicKey(
  "MagicVau1t999999999999999999999999999999999",
);

// MagicBlock VRF oracle queue on the Ephemeral Rollup (devnet and mainnet).
export const VRF_EPHEMERAL_QUEUE = new PublicKey(
  env.VITE_VRF_QUEUE || "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc",
);

// Scan server (card reading + registrar co-signing). Empty = same origin,
// which the Vite dev server proxies to localhost:8787.
export const API_BASE: string = env.VITE_API_BASE || "";

export const GAME_SEED = "game";
export const PLAYER_CHOICE_SEED = "player_choice";
export const VAULT_SEED = "vault";
export const CONFIG_SEED = "config";
export const CARD_SEED = "card";

// Game rules mirrored from the program (programs/gym-duel/src/battle.rs).
export const TEAM_SIZE = 3;
export const TEAM_BUDGET = 7;
export const MATCH_ENERGY = 5;
export const MAX_ENERGY_PER_ROUND = 3;
export const ENERGY_DAMAGE = 20;
export const RESISTANCE_REDUCTION = 30;
export const MAX_CARDS_PER_WALLET = 12;
export const FEE_BPS = 300;
export const CHOICE_TIMEOUT_SECS = 60;
export const VRF_RETRY_SECS = 20;

// Burner wallets in localStorage (same pattern as the roll-dice app).
export const PLAYER_STORAGE_KEY = "gymduel-player-keypair";
export const GUEST_STORAGE_KEY = "gymduel-guest-keypair"; // same-browser second player
export const BOT_STORAGE_KEY = "gymduel-bot-keypair"; // single-player robot opponent

export const TEAM_STORAGE_KEY = "gymduel-team";

// Covers account rent for a match plus, for a new wallet, three starter cards.
export const MIN_PLAY_SOL = 0.03;
export const AIRDROP_SOL = 0.2;
export const BOT_FUND_SOL = 0.03;

// Wager presets (SOL). The match winner takes the pot minus the 3% fee.
export const DEFAULT_STAKE_SOL = 0.05;
export const STAKE_PRESETS_SOL = [0, 0.01, 0.05, 0.1];
// Keep a little SOL back from withdrawals for the next tx fee.
export const WITHDRAW_RESERVE_SOL = 0.003;

// Endpoint the top-up submits through. Wallets derive the chain from the URL
// and FALL BACK TO MAINNET for unrecognized ones — so only reuse the base
// endpoint when it's clearly classifiable, else pin devnet.
export const TOPUP_ENDPOINT: string =
  env.VITE_TOPUP_ENDPOINT ||
  (/mainnet|\bdevnet\b|\btestnet\b|\blocalhost\b|\b127\.0\.0\.1\b/i.test(
    BASE_ENDPOINT,
  )
    ? BASE_ENDPOINT
    : "https://rpc.magicblock.app/devnet");

export const TOPUP_NETWORK_LABEL = /mainnet/i.test(TOPUP_ENDPOINT)
  ? "mainnet"
  : /\btestnet\b/i.test(TOPUP_ENDPOINT)
    ? "testnet"
    : /localhost|127\.0\.0\.1/.test(TOPUP_ENDPOINT)
      ? "local cluster"
      : "devnet";

export const POLL_INTERVAL_MS = 2500;

export const isDevnet = BASE_ENDPOINT.includes("devnet");
export const baseExplorerTxUrl = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}${isDevnet ? "?cluster=devnet" : BASE_ENDPOINT.startsWith("http://localhost") ? `?cluster=custom&customUrl=${encodeURIComponent(BASE_ENDPOINT)}` : ""}`;

// ER transactions live on the TEE — explorers can only read them through a
// connection that carries the viewer's auth token, so the link embeds the
// player's own tokenized RPC URL as a Solscan custom cluster.
export const erExplorerTxUrl = (sig: string, tokenizedRpc: string) =>
  `https://solscan.io/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(tokenizedRpc)}`;
