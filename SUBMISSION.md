# Solana Blitz v10: Proof of Work

**Project name:** Gym Duel

**Description**

Gym Duel turns your real Pokémon TCG cards into a fair, on-chain card duel on Solana. Snap a photo of a card: Claude vision reads it and matches it to the exact printed card, and a registrar co-signs its stats on chain. Build a team of 3 within a cost budget of 7, then duel a friend or the Gym Leader bot. Each round both players secretly pick a card and up to 3 Energy, and the stronger card (type advantage x2, resistance -30, Energy +20, coin-flip bonus) wins a badge. First to 2 badges takes the gym and the pot (3% fee). Duels can be played for free or with a SOL stake.

How it uses MagicBlock:
- **Private Ephemeral Rollup (TEE):** the match runs delegated on the TEE validator.
  - Each player's pick stays hidden until both are locked in, so there is no front-running and no peeking.
  - Results commit back to Solana when the match settles.
- **MagicBlock VRF:** one verifiable random value per round decides:
  - who moves first on a speed tie;
  - every heads-or-tails coin flip;
  - exact ties.

  It is requested only after both picks are locked, so nobody (player, server or validator) can predict or rig the luck.

Live on devnet, with an end-to-end tested web app.

**Categories:** Games · Privacy · Consumer

**Project website:** https://gym-duel.gcp.nudgen.net

**GitHub repo:** https://github.com/toannhu96/gym-duel

**Pitch & Demo:** link to the uploaded [`demo/gym-duel-demo.mp4`](demo/gym-duel-demo.mp4) (YouTube or similar)

**Explorer link:** https://explorer.solana.com/address/ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2?cluster=devnet

**On-chain addresses**
- Program (devnet): `ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2`
