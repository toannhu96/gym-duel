<img src="app/public/logo.svg" alt="" width="96">

# Gym Duel

Scan your Pokémon TCG cards, stake SOL and duel. Built for MagicBlock's Solana Blitz v10 on the official Rock Paper Scissors example.

- **Hidden picks:** each round both players secretly choose a card and Energy inside a Private Ephemeral Rollup (TEE).
- **VRF coin flips:** MagicBlock VRF decides who attacks first on a speed tie and the bonus-damage flip on every attack.
- **Staked matches:** both stakes sit in a vault on Solana; the winner takes the pot minus a 3% fee.
- **Scan to play:** a photo of a card is read by Claude vision, matched against a bundled card list, and registered on-chain with a server co-signature so stats cannot be forged.

## Status

Deployed on Solana devnet: program `ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2` ([explorer](https://explorer.solana.com/address/ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2?cluster=devnet)), registrar `VfpWCKbVe96a4fJTDQ76Pac6R35rnyZMprYaoGvRpNS`.

| Part | State |
|---|---|
| Program (`programs/gym-duel`) | 13 rule tests and 3 simulator tests pass |
| Devnet end to end | Full staked matches played and settled: headless (`app/scripts/smoke-devnet.mjs`), in the app against the Gym Leader (the robot opponent), and between two browsers. VRF callbacks arrive in about 0.3 s on the private rollup |
| Scan server (`app/server`) | Reads real card photos with Claude vision (about 2 s each) and matches them; registration tested |

## Rules

- A team is 3 cards from your binder with total cost 7 or less. Cost comes from HP + attack: up to 120 is 1, up to 220 is 2, up to 350 is 3, above is 4.
- Each player has 5 Energy per match and may attach 0–3 per round (+20 damage each).
- Damage per attack: (attack + Energy + heads bonus), doubled against a weakness, minus 30 against a resistance.
- Lower retreat cost attacks first; a tie is a coin flip. Cards trade up to 6 attacks each. A knockout wins the round; otherwise the higher share of HP left wins.
- The round winner takes a Prize, shown in the app as a gym badge. Two Prizes win the match. A played card cannot be used again.
- If one player locks a pick and the other does not answer within 60 seconds, the first player can claim the match.

The rules live in `programs/gym-duel/src/battle.rs` with their tests.

## Run the tests

Needs Rust, the Solana CLI 3.1.9 and Anchor 1.0.2 (see the versions in the MagicBlock examples).

```bash
cargo test -p gym-duel --lib
```

```bash
cargo build-sbf --manifest-path programs/gym-duel/Cargo.toml
```

```bash
cargo test --manifest-path tests-magicsvm-rs/Cargo.toml
```

The simulator tests depend on `../../test-utils/rust` from the `magicblock-labs/magicblock-examples` repository, so keep this folder at `magicblock-examples/gym-duel/anchor`.

## Deploy to devnet

`target/deploy/gym_duel-keypair.json` is the program's deploy key (program id `ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2`). Keep it; without it the program gets a new address and `declare_id!` plus the IDL must change.

Fund a deployer wallet with about 6.5 devnet SOL (https://faucet.solana.com), then:

```bash
./scripts/deploy-devnet.sh ~/.config/solana/id.json ./registrar.json
```

If the deploy panics with a WebSocket or certificate error (common behind proxies), add `DEPLOY_FLAGS=--use-rpc` before the command. If a deploy fails halfway, reclaim the upload buffer's SOL with `solana program close --buffers`.

This deploys the program and creates its config with the registrar key (created if missing) and the fee wallet (the deployer unless you pass a third argument).

## Run the app

```bash
cd app && yarn
```

Scan server (card reading and registrar co-signing). `ANTHROPIC_API_KEY` is optional: without it the app offers name search only.

```bash
REGISTRAR_KEYPAIR=../registrar.json ANTHROPIC_API_KEY=... yarn server
```

Web app, in a second terminal:

```bash
yarn dev
```

Open the printed address on a phone on the same network. Players use a wallet kept in the browser; fund it from the home screen (devnet airdrop or a top-up from your own wallet).

If your Claude API key is not scoped to one workspace, also set `ANTHROPIC_WORKSPACE_ID` (the `wrkspc_…` ID of a workspace in the key's organization). Wrong credentials make scanning fall back to name search.

Useful settings: `SCAN_MODEL` (default `claude-opus-5-5`), `RPC_URL`, `GYM_DUEL_PROGRAM_ID` for the server; `VITE_API_BASE`, `VITE_BASE_ENDPOINT`, `VITE_TEE_ENDPOINT` for the app.

## End-to-end suite

Drives the real app in phone-sized browsers against the program on devnet, with fresh wallets funded from the wallet you pass (needs about 0.7 devnet SOL; most of it is swept back). It starts the scan server and the web app itself.

```bash
cd app && REGISTRAR_KEYPAIR=../registrar.json node e2e/run.mjs ~/.config/solana/id.json
```

Needs Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`). Set `ANTHROPIC_API_KEY` to also test reading a real card photo. Screenshots go to `app/e2e/results/`.

| Scenario | What it checks |
|---|---|
| Solo journey | Starter cards, adding cards by name search, the team budget blocking an over-budget team, the funding screen continuing by itself, a free match against the Gym Leader (robot), settling |
| Staked PvP with a reload | Invite link, join with the stake shown, the guest reloading mid-match and resuming, both settling, the fee wallet receiving exactly 3% |
| Timeout forfeit | A guest who never picks; the host's claim button after 60 s; host wins and is paid; guest sees "You ran out of time" |
| Host cancels | Refund of the stake before anyone joins; the invite link then says the match is closed |
| Photo scan | With a key, a photo of Base Set Charizard resolves to that card; without one, the app falls back to name search |

Last run (2026-11-27): all five pass, including photo scan (Base Set Charizard read and matched to 4/102). Direct scan checks also matched Base Set Pikachu 58/102 and 151 Charizard ex 006/165, and rejected a non-card image.

## Devnet smoke test

Plays a full 0.01 SOL match between two fresh wallets, settles it and prints explorer links. Needs the registrar key and a funded wallet (it uses 0.16 SOL and returns most of it).

```bash
cd app && REGISTRAR_KEYPAIR=../registrar.json node scripts/smoke-devnet.mjs ~/.config/solana/id.json
```

## Card data

`yarn cards` rebuilds `app/src/data/cards.json` from the open `PokemonTCG/pokemon-tcg-data` repository (Base, Jungle, Fossil, Sword & Shield, Scarlet & Violet, 151). Pass set ids to choose others.

## Known limits

- A scan shows someone photographed a card, not that they own it. Real ownership would come from tokenized cards.
- A reaction to bots or collusion is out of scope for the hackathon build.
- If VRF callbacks do not arrive on the TEE validator on devnet, the planned fallback is the standard Ephemeral Rollup with commit–reveal picks.
- Card names and images belong to Nintendo, Creatures and GAME FREAK. This is an unaffiliated hackathon demo.

## Branding

The logo is original artwork: a gym badge with two cards facing off and a lightning strike. Files in `app/public/`: `logo.svg` (badge), `favicon.svg` (simplified for small sizes), `logo-lockup.png` (badge with wordmark, 1200×480) and `apple-touch-icon.png`.
