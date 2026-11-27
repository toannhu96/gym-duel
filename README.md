<p align="center"><img src="gym-duel/anchor/app/public/logo-lockup.png" alt="Gym Duel" width="600"></p>

# Gym Duel

Scan your Pokémon TCG cards, stake SOL and duel on MagicBlock's Private Ephemeral Rollup, with VRF coin flips. Built for Solana Blitz v10.

The project lives in [`gym-duel/anchor`](gym-duel/anchor/README.md): program, tests, scan server, web app, deploy scripts and the end-to-end suite. `test-utils/rust` is the helper crate its simulator tests use, taken from [magicblock-labs/magicblock-examples](https://github.com/magicblock-labs/magicblock-examples) (MIT, see `LICENSE`).

Devnet program: `ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2`.

## Demo

- Live app: https://gym-duel.gcp.nudgen.net
- Demo video (60 s, 1080p, with voiceover): [`demo/gym-duel-demo.mp4`](demo/gym-duel-demo.mp4). Scenes and narration are in [`demo/README.md`](demo/README.md).
- Hackathon submission notes: [`SUBMISSION.md`](SUBMISSION.md)

Keys are not in this repository. Keep these private and outside it:
- `gym-duel/anchor/target/deploy/gym_duel-keypair.json`, needed to upgrade the program;
- the registrar keypair, needed by the scan server to register cards.
