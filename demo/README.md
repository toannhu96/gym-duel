# Gym Duel demo video

`gym-duel-demo.mp4`: 60.1 s, 1920×1080, 30 fps, H.264 + AAC. Music and voiceover are mixed in, with the music ducking under the voice. Loudness is about −14 LUFS.

`gym-duel-voiceover.mp3` is the voiceover on its own, timed to the video, so it can be placed at 0:00 in any editor.

## Scenes

| Time | Scene | What it shows |
|-|-|-|
| 0:00 | Enter the gym | Title screen: the Gym Duel badge, PRESS START |
| 0:05.6 | Scan a card | A real Charizard card is read from a photo and matched to Base 4/102 |
| 0:13.1 | Build a team | Charizard, Bulbasaur and Squirtle picked within the team budget of 7 |
| 0:20.1 | How a round works | Pick in secret → lock both picks → VRF flips coins → stronger card wins a badge; first to 2 |
| 0:29.1 | Secret pick | The pick is sealed in MagicBlock's Private Ephemeral Rollup |
| 0:36.6 | Why VRF | What VRF decides, its random bytes turned into 12 coin flips, and why nobody can rig them |
| 0:48.1 | Earn badges | Two badges, then the result is settled on Solana |
| 0:54.1 | Play Gym Duel | End card: gym-duel.gcp.nudgen.net, Built on MagicBlock · Solana Blitz v10 |

## Narration

| Starts at | Line |
|-|-|
| 0:00.3 | This is Gym Duel: your real Pokémon cards, live on Solana. |
| 0:05.9 | Snap a photo of any card. AI reads it and adds the exact card to your binder. |
| 0:13.4 | Pick a team of three. Stronger cards cost more, so build within a budget of seven. |
| 0:20.4 | Each round, both players secretly pick a card and Energy. The stronger card wins a badge. First to two takes the gym. |
| 0:29.4 | Your pick is sealed in MagicBlock's private rollup, so nobody can peek, not even the Gym Leader. |
| 0:36.9 | Then MagicBlock VRF flips the coins, only after both picks lock. It's verifiable randomness: nobody can predict or rig the luck. |
| 0:48.4 | Win two badges, and the result is settled on Solana. |
| 0:54.4 | Gym Duel. Built on MagicBlock for Solana Blitz. Come take the gym! |

## How it was made

- The picture is an animation built around real screenshots of the production app, captured during an end-to-end run of a free match.
- The music is an original 8-bit style score, generated from the same timeline.
- The voice is the author's own cloned voice, generated with ElevenLabs.
- The audio was mixed with ffmpeg.
