/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/gym_duel.json`.
 */
export type GymDuel = {
  address: "ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2";
  metadata: {
    name: "gymDuel";
    version: "0.1.0";
    spec: "0.1.0";
    description: "Created with Anchor";
  };
  instructions: [
    {
      name: "callbackRound";
      docs: [
        "VRF callback: fight the round with the delivered randomness, hand out the",
        "Prize, and spend the cards and Energy that were played. Only the VRF",
        "program's identity can call this (`#[vrf_callback]`).",
      ];
      discriminator: [240, 175, 109, 10, 45, 172, 226, 205];
      accounts: [
        {
          name: "vrfProgramIdentity";
          docs: [
            "Scoped VRF identity PDA, bound to this program. Its presence as a signer proves",
            "the callback was issued by the VRF program for this program.",
          ];
          signer: true;
        },
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
      ];
      args: [
        {
          name: "randomness";
          type: {
            array: ["u8", 32];
          };
        },
      ];
    },
    {
      name: "cancelGame";
      discriminator: [121, 194, 154, 118, 103, 235, 149, 52];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "vault";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [118, 97, 117, 108, 116];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player1";
          docs: ["Only the creator can cancel; refund goes back to them."];
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [];
    },
    {
      name: "claimPot";
      discriminator: [210, 85, 35, 217, 204, 65, 38, 17];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "vault";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [118, 97, 117, 108, 116];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player1";
          writable: true;
        },
        {
          name: "player2";
          writable: true;
        },
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [99, 111, 110, 102, 105, 103];
              },
            ];
          };
        },
        {
          name: "feeWallet";
          writable: true;
        },
        {
          name: "payer";
          docs: ["Anyone can trigger the payout."];
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [];
    },
    {
      name: "createGame";
      discriminator: [124, 69, 75, 66, 184, 220, 72, 206];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "arg";
                path: "gameId";
              },
            ];
          };
        },
        {
          name: "playerChoice";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "arg";
                path: "gameId";
              },
              {
                kind: "account";
                path: "player1";
              },
            ];
          };
        },
        {
          name: "vault";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [118, 97, 117, 108, 116];
              },
              {
                kind: "arg";
                path: "gameId";
              },
            ];
          };
        },
        {
          name: "card1";
        },
        {
          name: "card2";
        },
        {
          name: "card3";
        },
        {
          name: "player1";
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "gameId";
          type: "u64";
        },
        {
          name: "stake";
          type: "u64";
        },
      ];
    },
    {
      name: "delegatePda";
      docs: [
        "Delegate account to the delegation program based on account type",
        "Set specific validator based on ER, see https://docs.magicblock.gg/pages/get-started/how-integrate-your-program/local-setup",
      ];
      discriminator: [248, 217, 193, 46, 124, 191, 64, 135];
      accounts: [
        {
          name: "bufferPda";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [98, 117, 102, 102, 101, 114];
              },
              {
                kind: "account";
                path: "pda";
              },
            ];
            program: {
              kind: "const";
              value: [
                140,
                24,
                155,
                129,
                20,
                83,
                211,
                120,
                154,
                10,
                8,
                5,
                111,
                81,
                171,
                49,
                43,
                231,
                135,
                91,
                54,
                114,
                136,
                255,
                254,
                86,
                41,
                218,
                53,
                127,
                125,
                179,
              ];
            };
          };
        },
        {
          name: "delegationRecordPda";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [100, 101, 108, 101, 103, 97, 116, 105, 111, 110];
              },
              {
                kind: "account";
                path: "pda";
              },
            ];
            program: {
              kind: "account";
              path: "delegationProgram";
            };
          };
        },
        {
          name: "delegationMetadataPda";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97,
                ];
              },
              {
                kind: "account";
                path: "pda";
              },
            ];
            program: {
              kind: "account";
              path: "delegationProgram";
            };
          };
        },
        {
          name: "pda";
          writable: true;
        },
        {
          name: "payer";
          signer: true;
        },
        {
          name: "validator";
          optional: true;
        },
        {
          name: "ownerProgram";
          address: "ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2";
        },
        {
          name: "delegationProgram";
          address: "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "accountType";
          type: {
            defined: {
              name: "accountType";
            };
          };
        },
      ];
    },
    {
      name: "forfeitTimeout";
      docs: [
        "A player who locked a pick wins the MATCH if the opponent has not",
        "answered within `CHOICE_TIMEOUT_SECS`, so walking away costs the stake.",
      ];
      discriminator: [214, 210, 0, 53, 234, 238, 120, 60];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player1Choice";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player1";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player2Choice";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player2";
                account: "game";
              },
            ];
          };
        },
        {
          name: "payer";
          signer: true;
        },
      ];
      args: [];
    },
    {
      name: "initConfig";
      docs: [
        "One-time setup: who may attest card stats, and where the fee goes.",
      ];
      discriminator: [23, 235, 115, 232, 168, 96, 1, 231];
      accounts: [
        {
          name: "config";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [99, 111, 110, 102, 105, 103];
              },
            ];
          };
        },
        {
          name: "admin";
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "registrar";
          type: "pubkey";
        },
        {
          name: "feeWallet";
          type: "pubkey";
        },
      ];
    },
    {
      name: "initPermission";
      docs: [
        "Create an ephemeral permission for a delegated account directly on the ER.",
        "The `permissioned_account` PDA is both `payer` and `permissioned_account` —",
        "it covers its own rent from the lamports pre-funded at `create_game` /",
        "`join_game` time, and signs the CPI via its seeds derived from `account_type`.",
        "Idempotent: skips if the permission already exists. `members = Some(vec)` →",
        "private with that member list; `members = None` → public.",
      ];
      discriminator: [66, 14, 153, 250, 187, 36, 179, 236];
      accounts: [
        {
          name: "permissionedAccount";
          docs: [
            "rent and signs the CPI via the seeds derived from `account_type`.",
          ];
          writable: true;
        },
        {
          name: "permission";
          writable: true;
        },
        {
          name: "authority";
          writable: true;
          signer: true;
        },
        {
          name: "permissionProgram";
          address: "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1";
        },
        {
          name: "ephemeralVault";
          writable: true;
          address: "MagicVau1t999999999999999999999999999999999";
        },
        {
          name: "magicProgram";
          address: "Magic11111111111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "accountType";
          type: {
            defined: {
              name: "accountType";
            };
          };
        },
        {
          name: "members";
          type: {
            option: {
              vec: {
                defined: {
                  name: "member";
                };
              };
            };
          };
        },
      ];
    },
    {
      name: "joinGame";
      discriminator: [107, 112, 18, 38, 56, 173, 60, 128];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "arg";
                path: "gameId";
              },
            ];
          };
        },
        {
          name: "playerChoice";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "arg";
                path: "gameId";
              },
              {
                kind: "account";
                path: "player";
              },
            ];
          };
        },
        {
          name: "vault";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [118, 97, 117, 108, 116];
              },
              {
                kind: "arg";
                path: "gameId";
              },
            ];
          };
        },
        {
          name: "card1";
        },
        {
          name: "card2";
        },
        {
          name: "card3";
        },
        {
          name: "player";
          writable: true;
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "gameId";
          type: "u64";
        },
      ];
    },
    {
      name: "makeChoice";
      discriminator: [207, 18, 251, 32, 135, 122, 160, 77];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "arg";
                path: "gameId";
              },
            ];
          };
        },
        {
          name: "playerChoice";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "arg";
                path: "gameId";
              },
              {
                kind: "account";
                path: "player";
              },
            ];
          };
        },
        {
          name: "player";
          writable: true;
          signer: true;
        },
      ];
      args: [
        {
          name: "gameId";
          type: "u64";
        },
        {
          name: "pick";
          type: {
            defined: {
              name: "pick";
            };
          };
        },
      ];
    },
    {
      name: "nextRound";
      discriminator: [71, 165, 58, 85, 228, 54, 16, 73];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player1Choice";
          docs: ["Player1's choice PDA (derived automatically)"];
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player1";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player2Choice";
          docs: ["Player2's choice PDA (derived automatically)"];
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player2";
                account: "game";
              },
            ];
          };
        },
        {
          name: "permissionGame";
          writable: true;
        },
        {
          name: "permission1";
          writable: true;
        },
        {
          name: "permission2";
          writable: true;
        },
        {
          name: "payer";
          docs: ["Must be one of the two players (checked in the handler)"];
          writable: true;
          signer: true;
        },
        {
          name: "permissionProgram";
          address: "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1";
        },
        {
          name: "ephemeralVault";
          writable: true;
          address: "MagicVau1t999999999999999999999999999999999";
        },
        {
          name: "magicProgram";
          address: "Magic11111111111111111111111111111111111111";
        },
      ];
      args: [];
    },
    {
      name: "processUndelegation";
      discriminator: [196, 28, 41, 206, 48, 37, 51, 167];
      accounts: [
        {
          name: "baseAccount";
          writable: true;
        },
        {
          name: "buffer";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114,
                ];
              },
              {
                kind: "account";
                path: "baseAccount";
              },
            ];
            program: {
              kind: "const";
              value: [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62,
              ];
            };
          };
        },
        {
          name: "payer";
          writable: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "accountSeeds";
          type: {
            vec: "bytes";
          };
        },
      ];
    },
    {
      name: "registerCard";
      docs: [
        "Add a scanned card to the owner's binder. The registrar (the scan",
        "server) must co-sign, which is what stops a player inventing stats. The",
        "team-budget `cost` is always recomputed here, never trusted.",
      ];
      discriminator: [33, 25, 154, 111, 155, 31, 45, 36];
      accounts: [
        {
          name: "config";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [99, 111, 110, 102, 105, 103];
              },
            ];
          };
        },
        {
          name: "binder";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [98, 105, 110, 100, 101, 114];
              },
              {
                kind: "account";
                path: "owner";
              },
            ];
          };
        },
        {
          name: "cardRecord";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [99, 97, 114, 100];
              },
              {
                kind: "account";
                path: "owner";
              },
              {
                kind: "arg";
                path: "cardId";
              },
            ];
          };
        },
        {
          name: "owner";
          writable: true;
          signer: true;
        },
        {
          name: "registrar";
          docs: [
            "The scan server. Its signature attests the stats match a real card.",
          ];
          signer: true;
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [
        {
          name: "cardId";
          type: {
            array: ["u8", 16];
          };
        },
        {
          name: "card";
          type: {
            defined: {
              name: "battleCard";
            };
          };
        },
      ];
    },
    {
      name: "retryRandomness";
      docs: [
        "Ask for the round's randomness again if the first request was never",
        "answered, so a lost callback cannot freeze a staked match.",
      ];
      discriminator: [150, 38, 239, 219, 143, 192, 79, 104];
      accounts: [
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "payer";
          writable: true;
          signer: true;
        },
        {
          name: "oracleQueue";
          writable: true;
        },
        {
          name: "programIdentity";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [105, 100, 101, 110, 116, 105, 116, 121];
              },
            ];
          };
        },
        {
          name: "vrfProgram";
          address: "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz";
        },
        {
          name: "slotHashes";
          address: "SysvarS1otHashes111111111111111111111111111";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [];
    },
    {
      name: "revealRound";
      discriminator: [146, 249, 2, 210, 169, 145, 120, 6];
      accounts: [
        {
          name: "oracleQueue";
          writable: true;
        },
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player1Choice";
          docs: ["Player1's choice PDA (derived automatically)"];
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player1";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player2Choice";
          docs: ["Player2's choice PDA (derived automatically)"];
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player2";
                account: "game";
              },
            ];
          };
        },
        {
          name: "permissionGame";
          writable: true;
        },
        {
          name: "permission1";
          writable: true;
        },
        {
          name: "permission2";
          writable: true;
        },
        {
          name: "payer";
          docs: ["Anyone can trigger this"];
          writable: true;
          signer: true;
        },
        {
          name: "permissionProgram";
          address: "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1";
        },
        {
          name: "ephemeralVault";
          writable: true;
          address: "MagicVau1t999999999999999999999999999999999";
        },
        {
          name: "magicProgram";
          address: "Magic11111111111111111111111111111111111111";
        },
        {
          name: "programIdentity";
          pda: {
            seeds: [
              {
                kind: "const";
                value: [105, 100, 101, 110, 116, 105, 116, 121];
              },
            ];
          };
        },
        {
          name: "vrfProgram";
          address: "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz";
        },
        {
          name: "slotHashes";
          address: "SysvarS1otHashes111111111111111111111111111";
        },
        {
          name: "systemProgram";
          address: "11111111111111111111111111111111";
        },
      ];
      args: [];
    },
    {
      name: "undelegateAll";
      docs: [
        "Commit + undelegate game + both player_choices in a single magic-intent",
        "bundle. Bring the whole game state back to the base layer at once and",
        "release all three PDAs from the ER.",
        "",
        "Only allowed once the MATCH is decided (someone reached `target_wins`):",
        "undelegating mid-match would strand the game on the base layer where",
        "`reveal_round` (ER-only) can no longer run, leaving the pot unclaimable.",
      ];
      discriminator: [85, 123, 97, 145, 66, 22, 252, 69];
      accounts: [
        {
          name: "payer";
          writable: true;
          signer: true;
        },
        {
          name: "game";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [103, 97, 109, 101];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player1Choice";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player1";
                account: "game";
              },
            ];
          };
        },
        {
          name: "player2Choice";
          writable: true;
          pda: {
            seeds: [
              {
                kind: "const";
                value: [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114,
                  95,
                  99,
                  104,
                  111,
                  105,
                  99,
                  101,
                ];
              },
              {
                kind: "account";
                path: "game.game_id";
                account: "game";
              },
              {
                kind: "account";
                path: "game.player2";
                account: "game";
              },
            ];
          };
        },
        {
          name: "magicProgram";
          address: "Magic11111111111111111111111111111111111111";
        },
        {
          name: "magicContext";
          writable: true;
          address: "MagicContext1111111111111111111111111111111";
        },
      ];
      args: [];
    },
  ];
  accounts: [
    {
      name: "binder";
      discriminator: [156, 60, 140, 75, 151, 85, 67, 63];
    },
    {
      name: "cardRecord";
      discriminator: [251, 16, 238, 248, 145, 213, 126, 170];
    },
    {
      name: "config";
      discriminator: [155, 12, 170, 224, 30, 250, 204, 130];
    },
    {
      name: "game";
      discriminator: [27, 90, 166, 125, 74, 100, 121, 18];
    },
    {
      name: "playerChoice";
      discriminator: [116, 20, 210, 159, 85, 200, 132, 149];
    },
  ];
  errors: [
    {
      code: 6000;
      name: "alreadyChose";
      msg: "You already made your choice.";
    },
    {
      code: 6001;
      name: "cannotJoinOwnGame";
      msg: "You cannot join your own game.";
    },
    {
      code: 6002;
      name: "missingChoice";
      msg: "Both players must make a choice first.";
    },
    {
      code: 6003;
      name: "missingOpponent";
      msg: "Opponent not found.";
    },
    {
      code: 6004;
      name: "gameFull";
      msg: "Game is already full.";
    },
    {
      code: 6005;
      name: "notRevealed";
      msg: "The winner has not been revealed yet.";
    },
    {
      code: 6006;
      name: "notAPlayer";
      msg: "Only a player of this game can do this.";
    },
    {
      code: 6007;
      name: "alreadyPaid";
      msg: "The pot has already been paid out.";
    },
    {
      code: 6008;
      name: "gameSettled";
      msg: "This game has already been settled.";
    },
    {
      code: 6009;
      name: "wrongPlayerAccount";
      msg: "Wrong player account for this game.";
    },
    {
      code: 6010;
      name: "cannotCancelStarted";
      msg: "Cannot cancel a game that already has two players.";
    },
    {
      code: 6011;
      name: "mathOverflow";
      msg: "Arithmetic overflow.";
    },
    {
      code: 6012;
      name: "matchNotDecided";
      msg: "The match is not decided yet.";
    },
    {
      code: 6013;
      name: "mustClaimFirst";
      msg: "Settle and claim the pot before starting a new match.";
    },
    {
      code: 6014;
      name: "gameExists";
      msg: "A game with this id already exists.";
    },
    {
      code: 6015;
      name: "matchDecided";
      msg: "The match is already decided.";
    },
    {
      code: 6016;
      name: "roundInProgress";
      msg: "This round is already being resolved.";
    },
    {
      code: 6017;
      name: "invalidPick";
      msg: "That is not one of your three cards.";
    },
    {
      code: 6018;
      name: "cardAlreadyUsed";
      msg: "That card was already played this match.";
    },
    {
      code: 6019;
      name: "notEnoughEnergy";
      msg: "Not enough Energy for that pick.";
    },
    {
      code: 6020;
      name: "nothingPending";
      msg: "No randomness request is pending.";
    },
    {
      code: 6021;
      name: "tooEarly";
      msg: "It is too early to do that.";
    },
    {
      code: 6022;
      name: "noForfeit";
      msg: "Nobody can be forfeited: both or neither player has chosen.";
    },
    {
      code: 6023;
      name: "invalidCard";
      msg: "The card's stats are out of range.";
    },
    {
      code: 6024;
      name: "binderFull";
      msg: "This wallet's binder is full.";
    },
    {
      code: 6025;
      name: "notYourCard";
      msg: "That card belongs to another wallet.";
    },
    {
      code: 6026;
      name: "duplicateCard";
      msg: "A team needs three different cards.";
    },
    {
      code: 6027;
      name: "teamOverBudget";
      msg: "The team costs more than the budget allows.";
    },
    {
      code: 6028;
      name: "wrongRegistrar";
      msg: "Wrong registrar signer.";
    },
    {
      code: 6029;
      name: "wrongFeeWallet";
      msg: "Wrong fee wallet.";
    },
  ];
  types: [
    {
      name: "accountType";
      type: {
        kind: "enum";
        variants: [
          {
            name: "game";
            fields: [
              {
                name: "gameId";
                type: "u64";
              },
            ];
          },
          {
            name: "playerChoice";
            fields: [
              {
                name: "gameId";
                type: "u64";
              },
              {
                name: "player";
                type: "pubkey";
              },
            ];
          },
        ];
      };
    },
    {
      name: "battleCard";
      docs: ["The stats of one Pokémon card, as read off the printed card."];
      type: {
        kind: "struct";
        fields: [
          {
            name: "ptype";
            docs: ["Energy type, see [`ptype`]."];
            type: "u8";
          },
          {
            name: "hp";
            type: "u16";
          },
          {
            name: "atk";
            docs: ["Damage of the card's strongest attack."];
            type: "u16";
          },
          {
            name: "flipBonus";
            docs: ["Extra damage on a heads coin flip."];
            type: "u8";
          },
          {
            name: "weakness";
            docs: [
              "Type this card is weak to (takes double damage), or `ptype::NONE`.",
            ];
            type: "u8";
          },
          {
            name: "resistance";
            docs: ["Type this card resists (takes 30 less), or `ptype::NONE`."];
            type: "u8";
          },
          {
            name: "retreat";
            docs: ["Retreat cost, 0-4. Lower attacks first."];
            type: "u8";
          },
          {
            name: "cost";
            docs: ["Team-budget cost, derived on-chain by [`card_cost`]."];
            type: "u8";
          },
        ];
      };
    },
    {
      name: "binder";
      docs: ["Counts the cards a wallet has registered."];
      type: {
        kind: "struct";
        fields: [
          {
            name: "owner";
            type: "pubkey";
          },
          {
            name: "count";
            type: "u8";
          },
        ];
      };
    },
    {
      name: "cardRecord";
      docs: ["One scanned card in a player's binder."];
      type: {
        kind: "struct";
        fields: [
          {
            name: "owner";
            type: "pubkey";
          },
          {
            name: "cardId";
            docs: [
              'Card id from the card database (for example "base1-4"), zero-padded.',
            ];
            type: {
              array: ["u8", 16];
            };
          },
          {
            name: "card";
            type: {
              defined: {
                name: "battleCard";
              };
            };
          },
        ];
      };
    },
    {
      name: "config";
      type: {
        kind: "struct";
        fields: [
          {
            name: "admin";
            type: "pubkey";
          },
          {
            name: "registrar";
            docs: ["Key of the scan server allowed to attest card stats."];
            type: "pubkey";
          },
          {
            name: "feeWallet";
            type: "pubkey";
          },
        ];
      };
    },
    {
      name: "game";
      type: {
        kind: "struct";
        fields: [
          {
            name: "gameId";
            type: "u64";
          },
          {
            name: "player1";
            type: {
              option: "pubkey";
            };
          },
          {
            name: "player2";
            type: {
              option: "pubkey";
            };
          },
          {
            name: "picks";
            docs: [
              "The picks of the round being resolved (published at `reveal_round`).",
            ];
            type: {
              array: [
                {
                  defined: {
                    name: "pick";
                  };
                },
                2,
              ];
            };
          },
          {
            name: "roundResult";
            type: {
              defined: {
                name: "roundResult";
              };
            };
          },
          {
            name: "stake";
            type: "u64";
          },
          {
            name: "paid";
            type: "bool";
          },
          {
            name: "targetWins";
            type: "u8";
          },
          {
            name: "player1Wins";
            type: "u8";
          },
          {
            name: "player2Wins";
            type: "u8";
          },
          {
            name: "round";
            type: "u8";
          },
          {
            name: "team1";
            docs: [
              "Each side's three cards, copied in at create/join so the rollup never",
              "needs the card accounts.",
            ];
            type: {
              array: [
                {
                  defined: {
                    name: "battleCard";
                  };
                },
                3,
              ];
            };
          },
          {
            name: "team2";
            type: {
              array: [
                {
                  defined: {
                    name: "battleCard";
                  };
                },
                3,
              ];
            };
          },
          {
            name: "used";
            docs: ["Bit i set = that side's card i has been played."];
            type: {
              array: ["u8", 2];
            };
          },
          {
            name: "energy";
            docs: ["Energy each side has left for the match."];
            type: {
              array: ["u8", 2];
            };
          },
          {
            name: "pending";
            docs: ["Randomness requested, callback not yet received."];
            type: "bool";
          },
          {
            name: "firstChoiceAt";
            docs: [
              "Unix time the first pick of this round landed, if any has.",
            ];
            type: {
              option: "i64";
            };
          },
          {
            name: "requestedAt";
            docs: ["Unix time the randomness was last requested."];
            type: "i64";
          },
          {
            name: "last";
            docs: [
              "How the last resolved round played out, for the client's replay.",
            ];
            type: {
              defined: {
                name: "outcome";
              };
            };
          },
        ];
      };
    },
    {
      name: "member";
      repr: {
        kind: "c";
      };
      type: {
        kind: "struct";
        fields: [
          {
            name: "flags";
            type: "u8";
          },
          {
            name: "pubkey";
            type: "pubkey";
          },
        ];
      };
    },
    {
      name: "outcome";
      docs: [
        "What happened in a round. Enough for a client to replay it attack by attack.",
      ];
      type: {
        kind: "struct";
        fields: [
          {
            name: "winner";
            docs: ["0 = side A (player 1) won, 1 = side B (player 2)."];
            type: "u8";
          },
          {
            name: "first";
            docs: ["Which side attacked first."];
            type: "u8";
          },
          {
            name: "flips";
            docs: [
              "Bit k is set if attack k (0-based, in order) flipped heads.",
            ];
            type: "u16";
          },
          {
            name: "attacks";
            docs: ["Number of attacks that happened."];
            type: "u8";
          },
          {
            name: "hpLeft";
            docs: ["HP left on each side when the round ended."];
            type: {
              array: ["u16", 2];
            };
          },
          {
            name: "knockout";
            docs: [
              "True if the round ended by knockout, false if it went the distance.",
            ];
            type: "bool";
          },
        ];
      };
    },
    {
      name: "pick";
      docs: ["A player's secret move for one round."];
      type: {
        kind: "struct";
        fields: [
          {
            name: "card";
            docs: ["Index of the card in the player's team (0-2)."];
            type: "u8";
          },
          {
            name: "energy";
            docs: ["Energy attached this round (0-3)."];
            type: "u8";
          },
        ];
      };
    },
    {
      name: "playerChoice";
      type: {
        kind: "struct";
        fields: [
          {
            name: "gameId";
            type: "u64";
          },
          {
            name: "player";
            type: "pubkey";
          },
          {
            name: "choice";
            type: {
              option: {
                defined: {
                  name: "pick";
                };
              };
            };
          },
        ];
      };
    },
    {
      name: "roundResult";
      type: {
        kind: "enum";
        variants: [
          {
            name: "winner";
            fields: ["pubkey"];
          },
          {
            name: "tie";
          },
          {
            name: "none";
          },
        ];
      };
    },
  ];
};
