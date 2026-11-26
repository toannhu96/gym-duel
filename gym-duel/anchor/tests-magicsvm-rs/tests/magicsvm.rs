use {
    anchor_lang::{
        prelude::Pubkey, system_program, AccountDeserialize, Id, InstructionData, ToAccountMetas,
    },
    gym_duel::{
        self, accounts, battle::ptype, instruction, AccountType, BattleCard, Game, Pick,
        BINDER_SEED, CARD_SEED, CONFIG_SEED, GAME_SEED, PLAYER_CHOICE_SEED, VAULT_SEED,
    },
    ephemeral_rollups_sdk::{
        access_control::structs::{EphemeralPermission, Member, AUTHORITY_FLAG, TX_LOGS_FLAG},
        anchor::{DelegationProgram, MagicProgram},
        consts::{EPHEMERAL_VAULT_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
        pda::{
            delegate_buffer_pda_from_delegated_account_and_owner_program,
            delegation_metadata_pda_from_delegated_account,
            delegation_record_pda_from_delegated_account,
        },
    },
    magicsvm::{MagicSVM, TransactionTarget},
    solana_address::Address,
    solana_clock::Clock,
    solana_instruction::Instruction,
    solana_keypair::Keypair,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_signer::Signer,
    std::path::PathBuf,
    test_utils::{as_address, as_pubkey, client_ix, program_so_path, send_ixs, sign_tx},
};

const GAME_ID: u64 = 1;
const STAKE: u64 = LAMPORTS_PER_SOL / 20;

const VRF_PROGRAM_ID: Pubkey =
    Pubkey::from_str_const("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_EPHEMERAL_QUEUE: Pubkey =
    Pubkey::from_str_const("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const SLOT_HASHES: Pubkey = Pubkey::from_str_const("SysvarS1otHashes111111111111111111111111111");

fn program_so() -> PathBuf {
    program_so_path(env!("CARGO_MANIFEST_DIR"), "gym_duel")
}

fn program_id() -> Pubkey {
    gym_duel::ID
}

fn program_address() -> Address {
    as_address(program_id())
}

fn ix(data: impl InstructionData, accounts: impl ToAccountMetas) -> Instruction {
    client_ix(program_address(), data, accounts)
}

fn send(
    svm: &mut MagicSVM,
    target: TransactionTarget,
    payer: &Keypair,
    extra_signers: &[&Keypair],
    ixs: Vec<Instruction>,
    label: &str,
) {
    let mut signers: Vec<&Keypair> = vec![payer];
    signers.extend_from_slice(extra_signers);
    send_ixs(svm, target, &signers, &ixs, label);
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &program_id()).0
}

fn permission_pda(account: &Pubkey) -> Pubkey {
    EphemeralPermission::find_pda(account).0
}

fn game_id_bytes() -> [u8; 8] {
    GAME_ID.to_le_bytes()
}

fn member(pubkey: Pubkey) -> Member {
    Member {
        flags: AUTHORITY_FLAG | TX_LOGS_FLAG,
        pubkey,
    }
}

fn create_game_ix(
    game: Pubkey,
    player_choice: Pubkey,
    vault: Pubkey,
    player1: Pubkey,
    cards: [Pubkey; 3],
) -> Instruction {
    ix(
        instruction::CreateGame {
            game_id: GAME_ID,
            stake: STAKE,
        },
        accounts::CreateGame {
            game,
            player_choice,
            vault,
            card1: cards[0],
            card2: cards[1],
            card3: cards[2],
            player1,
            system_program: system_program::ID,
        },
    )
}

fn join_game_ix(
    game: Pubkey,
    player_choice: Pubkey,
    vault: Pubkey,
    player: Pubkey,
    cards: [Pubkey; 3],
) -> Instruction {
    ix(
        instruction::JoinGame { game_id: GAME_ID },
        accounts::JoinGame {
            game,
            player_choice,
            vault,
            card1: cards[0],
            card2: cards[1],
            card3: cards[2],
            player,
            system_program: system_program::ID,
        },
    )
}

fn delegate_pda_ix(
    pda_addr: Pubkey,
    payer: Pubkey,
    validator: Pubkey,
    account_type: AccountType,
) -> Instruction {
    ix(
        instruction::DelegatePda { account_type },
        accounts::DelegatePda {
            buffer_pda: delegate_buffer_pda_from_delegated_account_and_owner_program(
                &pda_addr,
                &program_id(),
            ),
            delegation_record_pda: delegation_record_pda_from_delegated_account(&pda_addr),
            delegation_metadata_pda: delegation_metadata_pda_from_delegated_account(&pda_addr),
            pda: pda_addr,
            payer,
            validator: Some(validator),
            owner_program: program_id(),
            delegation_program: DelegationProgram::id(),
            system_program: system_program::ID,
        },
    )
}

fn init_permission_ix(
    permissioned_account: Pubkey,
    permission: Pubkey,
    authority: Pubkey,
    account_type: AccountType,
    members: Option<Vec<Member>>,
) -> Instruction {
    ix(
        instruction::InitPermission {
            account_type,
            members,
        },
        accounts::PermissionContextRps {
            permissioned_account,
            permission,
            authority,
            permission_program: PERMISSION_PROGRAM_ID,
            ephemeral_vault: EPHEMERAL_VAULT_ID,
            magic_program: MAGIC_PROGRAM_ID,
        },
    )
}

fn make_choice_ix(player_choice: Pubkey, player: Pubkey, card: u8, energy: u8) -> Instruction {
    ix(
        instruction::MakeChoice {
            _game_id: GAME_ID,
            pick: Pick { card, energy },
        },
        accounts::MakeChoice {
            game: pda(&[GAME_SEED, &game_id_bytes()]),
            player_choice,
            player,
        },
    )
}

fn reveal_round_ix(
    game: Pubkey,
    p1_choice: Pubkey,
    p2_choice: Pubkey,
    permission_game: Pubkey,
    permission1: Pubkey,
    permission2: Pubkey,
    payer: Pubkey,
) -> Instruction {
    ix(
        instruction::RevealRound {},
        accounts::RevealRound {
            oracle_queue: DEFAULT_EPHEMERAL_QUEUE,
            program_identity: pda(&[b"identity"]),
            vrf_program: VRF_PROGRAM_ID,
            slot_hashes: SLOT_HASHES,
            system_program: system_program::ID,
            game,
            player1_choice: p1_choice,
            player2_choice: p2_choice,
            permission_game,
            permission1,
            permission2,
            payer,
            permission_program: PERMISSION_PROGRAM_ID,
            ephemeral_vault: EPHEMERAL_VAULT_ID,
            magic_program: MAGIC_PROGRAM_ID,
        },
    )
}

fn next_round_ix(
    game: Pubkey,
    p1_choice: Pubkey,
    p2_choice: Pubkey,
    permission_game: Pubkey,
    permission1: Pubkey,
    permission2: Pubkey,
    payer: Pubkey,
) -> Instruction {
    ix(
        instruction::NextRound {},
        accounts::NextRound {
            game,
            player1_choice: p1_choice,
            player2_choice: p2_choice,
            permission_game,
            permission1,
            permission2,
            payer,
            permission_program: PERMISSION_PROGRAM_ID,
            ephemeral_vault: EPHEMERAL_VAULT_ID,
            magic_program: MAGIC_PROGRAM_ID,
        },
    )
}

fn undelegate_all_ix(
    payer: Pubkey,
    game: Pubkey,
    p1_choice: Pubkey,
    p2_choice: Pubkey,
) -> Instruction {
    ix(
        instruction::UndelegateAll {},
        accounts::UndelegateAll {
            payer,
            game,
            player1_choice: p1_choice,
            player2_choice: p2_choice,
            magic_program: MagicProgram::id(),
            magic_context: MAGIC_CONTEXT_ID,
        },
    )
}

fn claim_pot_ix(
    game: Pubkey,
    vault: Pubkey,
    player1: Pubkey,
    player2: Pubkey,
    fee_wallet: Pubkey,
    payer: Pubkey,
) -> Instruction {
    ix(
        instruction::ClaimPot {},
        accounts::ClaimPot {
            game,
            vault,
            player1,
            player2,
            config: pda(&[CONFIG_SEED]),
            fee_wallet,
            payer,
            system_program: system_program::ID,
        },
    )
}

fn init_config_ix(admin: Pubkey, registrar: Pubkey, fee_wallet: Pubkey) -> Instruction {
    ix(
        instruction::InitConfig {
            registrar,
            fee_wallet,
        },
        accounts::InitConfig {
            config: pda(&[CONFIG_SEED]),
            admin,
            system_program: system_program::ID,
        },
    )
}

fn card_id(name: &str) -> [u8; 16] {
    let mut id = [0u8; 16];
    id[..name.len()].copy_from_slice(name.as_bytes());
    id
}

fn card_pda(owner: &Pubkey, name: &str) -> Pubkey {
    pda(&[CARD_SEED, owner.as_ref(), &card_id(name)])
}

fn register_card_ix(owner: Pubkey, registrar: Pubkey, name: &str, card: BattleCard) -> Instruction {
    ix(
        instruction::RegisterCard {
            card_id: card_id(name),
            card,
        },
        accounts::RegisterCard {
            config: pda(&[CONFIG_SEED]),
            binder: pda(&[BINDER_SEED, owner.as_ref()]),
            card_record: card_pda(&owner, name),
            owner,
            registrar,
            system_program: system_program::ID,
        },
    )
}

fn forfeit_timeout_ix(game: Pubkey, p1_choice: Pubkey, p2_choice: Pubkey, payer: Pubkey) -> Instruction {
    ix(
        instruction::ForfeitTimeout {},
        accounts::ForfeitTimeout {
            game,
            player1_choice: p1_choice,
            player2_choice: p2_choice,
            payer,
        },
    )
}

fn card(ptype: u8, hp: u16, atk: u16, weakness: u8, retreat: u8) -> BattleCard {
    BattleCard {
        ptype,
        hp,
        atk,
        flip_bonus: 20,
        weakness,
        resistance: ptype::NONE,
        retreat,
        // Deliberately wrong: the program must recompute this.
        cost: 0,
    }
}

/// Send and return whether the transaction succeeded, for the negative cases.
fn try_send(
    svm: &mut MagicSVM,
    target: TransactionTarget,
    signers: &[&Keypair],
    ixs: Vec<Instruction>,
) -> bool {
    let tx = sign_tx(signers, &ixs, svm.latest_blockhash_for(target));
    let ok = svm.send_transaction_to(target, tx).is_ok();
    svm.expire_blockhash_for(target);
    ok
}

fn game_state(svm: &MagicSVM, target: TransactionTarget, game: Pubkey) -> Game {
    let data = svm
        .get_account_for(target, &as_address(game))
        .expect("game account")
        .data;
    Game::try_deserialize(&mut &data[..]).expect("decode game")
}

/// Advance one slot so the simulated VRF oracle answers, and require exactly
/// one successful callback.
fn fulfill(svm: &mut MagicSVM) {
    let slot = svm.get_sysvar::<Clock>().slot;
    let results = svm.warp_to_slot(slot + 1);
    assert_eq!(results.len(), 1, "expected one VRF callback");
    for result in results {
        if let Err(failed) = result {
            panic!("callback failed: {:?}\nlogs: {:#?}", failed.err, failed.meta.logs);
        }
    }
}

struct Table {
    svm: MagicSVM,
    player1: Keypair,
    player2: Keypair,
    registrar: Keypair,
    fee_wallet: Pubkey,
    game: Pubkey,
    vault: Pubkey,
    p1_choice: Pubkey,
    p2_choice: Pubkey,
}

impl Table {
    fn p1(&self) -> Pubkey {
        as_pubkey(&self.player1.pubkey())
    }
    fn p2(&self) -> Pubkey {
        as_pubkey(&self.player2.pubkey())
    }
    fn permissions(&self) -> (Pubkey, Pubkey, Pubkey) {
        (
            permission_pda(&self.game),
            permission_pda(&self.p1_choice),
            permission_pda(&self.p2_choice),
        )
    }
}

const P1_CARDS: [&str; 3] = ["base1-4", "base1-2", "base1-58"];
const P2_CARDS: [&str; 3] = ["base1-46", "base1-63", "base1-44"];

/// Boot the simulator, configure the program and give both players a binder.
/// Player 1's cards are faster (retreat 0) and each knocks out any of player
/// 2's cards in one attack, so every round goes to player 1 whatever the coins
/// say. That keeps the test deterministic against real randomness.
fn seat_players() -> Table {
    let player1 = Keypair::new();
    let player2 = Keypair::new();
    let registrar = Keypair::new();
    let fee_wallet = as_pubkey(&Keypair::new().pubkey());
    let mut svm = MagicSVM::new();
    svm.add_program_from_file(program_address(), program_so())
        .expect("load program");
    for key in [&player1, &player2, &registrar] {
        svm.airdrop(&key.pubkey(), 2 * LAMPORTS_PER_SOL).expect("airdrop");
    }
    let p1 = as_pubkey(&player1.pubkey());
    let p2 = as_pubkey(&player2.pubkey());
    let reg = as_pubkey(&registrar.pubkey());

    send(
        &mut svm,
        TransactionTarget::Base,
        &registrar,
        &[],
        vec![init_config_ix(reg, reg, fee_wallet)],
        "init config",
    );

    let p1_team = [
        card(ptype::FIRE, 120, 100, ptype::WATER, 0),   // cost 2
        card(ptype::WATER, 100, 60, ptype::LIGHTNING, 0), // cost 2
        card(ptype::LIGHTNING, 60, 60, ptype::FIGHTING, 0), // cost 1
    ];
    let p2_team = [
        card(ptype::GRASS, 40, 10, ptype::FIRE, 3),
        card(ptype::GRASS, 40, 10, ptype::FIRE, 3),
        card(ptype::GRASS, 40, 10, ptype::FIRE, 3),
    ];
    for (owner, names, team) in [(&player1, P1_CARDS, p1_team), (&player2, P2_CARDS, p2_team)] {
        let owner_key = as_pubkey(&owner.pubkey());
        for (name, stats) in names.iter().zip(team) {
            send(
                &mut svm,
                TransactionTarget::Base,
                owner,
                &[&registrar],
                vec![register_card_ix(owner_key, reg, name, stats)],
                "register card",
            );
        }
    }

    let game = pda(&[GAME_SEED, &game_id_bytes()]);
    let vault = pda(&[VAULT_SEED, &game_id_bytes()]);
    let p1_choice = pda(&[PLAYER_CHOICE_SEED, &game_id_bytes(), p1.as_ref()]);
    let p2_choice = pda(&[PLAYER_CHOICE_SEED, &game_id_bytes(), p2.as_ref()]);
    Table {
        svm,
        player1,
        player2,
        registrar,
        fee_wallet,
        game,
        vault,
        p1_choice,
        p2_choice,
    }
}

/// Create, join, delegate and set up permissions: the table is ready for picks.
fn start_match(t: &mut Table) {
    let validator = as_pubkey(&t.svm.validator_identity());
    let (p1, p2) = (t.p1(), t.p2());
    let (permission_game, permission1, permission2) = t.permissions();
    let p1_cards = P1_CARDS.map(|name| card_pda(&p1, name));
    let p2_cards = P2_CARDS.map(|name| card_pda(&p2, name));

    send(
        &mut t.svm,
        TransactionTarget::Base,
        &t.player1,
        &[],
        vec![
            create_game_ix(t.game, t.p1_choice, t.vault, p1, p1_cards),
            delegate_pda_ix(
                t.p1_choice,
                p1,
                validator,
                AccountType::PlayerChoice {
                    game_id: GAME_ID,
                    player: p1,
                },
            ),
        ],
        "create game + delegate p1 choice",
    );
    send(
        &mut t.svm,
        TransactionTarget::Ephemeral,
        &t.player1,
        &[],
        vec![init_permission_ix(
            t.p1_choice,
            permission1,
            p1,
            AccountType::PlayerChoice {
                game_id: GAME_ID,
                player: p1,
            },
            Some(vec![member(p1)]),
        )],
        "init p1 choice permission",
    );
    send(
        &mut t.svm,
        TransactionTarget::Base,
        &t.player2,
        &[],
        vec![
            join_game_ix(t.game, t.p2_choice, t.vault, p2, p2_cards),
            delegate_pda_ix(t.game, p2, validator, AccountType::Game { game_id: GAME_ID }),
            delegate_pda_ix(
                t.p2_choice,
                p2,
                validator,
                AccountType::PlayerChoice {
                    game_id: GAME_ID,
                    player: p2,
                },
            ),
        ],
        "join + delegate game + p2 choice",
    );
    send(
        &mut t.svm,
        TransactionTarget::Ephemeral,
        &t.player2,
        &[],
        vec![
            init_permission_ix(
                t.game,
                permission_game,
                p2,
                AccountType::Game { game_id: GAME_ID },
                Some(vec![member(p1), member(p2)]),
            ),
            init_permission_ix(
                t.p2_choice,
                permission2,
                p2,
                AccountType::PlayerChoice {
                    game_id: GAME_ID,
                    player: p2,
                },
                Some(vec![member(p2)]),
            ),
        ],
        "init game + p2 choice permissions",
    );
}

fn pick(t: &mut Table, side: u8, card: u8, energy: u8, label: &str) {
    let (key, choice, player) = if side == 0 {
        (&t.player1, t.p1_choice, t.p1())
    } else {
        (&t.player2, t.p2_choice, t.p2())
    };
    let ixs = vec![make_choice_ix(choice, player, card, energy)];
    send_ixs(&mut t.svm, TransactionTarget::Ephemeral, &[key], &ixs, label);
}

fn reveal(t: &mut Table, label: &str) {
    let (permission_game, permission1, permission2) = t.permissions();
    let p1 = t.p1();
    let ixs = vec![reveal_round_ix(
        t.game,
        t.p1_choice,
        t.p2_choice,
        permission_game,
        permission1,
        permission2,
        p1,
    )];
    send_ixs(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], &ixs, label);
}

#[test]
fn staked_match_plays_out_and_pays_the_winner() {
    let mut t = seat_players();
    start_match(&mut t);
    let (p1, p2) = (t.p1(), t.p2());
    let (permission_game, permission1, permission2) = t.permissions();
    let p1_choice_address = as_address(t.p1_choice);
    let p2_choice_address = as_address(t.p2_choice);

    // The program recomputed the card costs and copied both teams in.
    t.svm.set_authorized_user(Some(t.player1.pubkey()));
    let game = game_state(&t.svm, TransactionTarget::Ephemeral, t.game);
    assert_eq!(game.team1.map(|c| c.cost), [2, 2, 1]);
    assert_eq!(game.team2.map(|c| c.cost), [1, 1, 1]);
    assert_eq!(game.energy, [5, 5]);

    // Round 1: hidden picks.
    pick(&mut t, 0, 0, 2, "r1 p1 pick");
    pick(&mut t, 1, 1, 3, "r1 p2 pick");
    t.svm.set_authorized_user(Some(t.player2.pubkey()));
    assert!(
        t.svm
            .get_account_for(TransactionTarget::Ephemeral, &p1_choice_address)
            .is_none(),
        "player 2 can read player 1's pick before the reveal"
    );
    t.svm.set_authorized_user(Some(t.player1.pubkey()));
    assert!(
        t.svm
            .get_account_for(TransactionTarget::Ephemeral, &p2_choice_address)
            .is_none(),
        "player 1 can read player 2's pick before the reveal"
    );

    // A second pick in the same round is rejected.
    let again = vec![make_choice_ix(t.p1_choice, p1, 1, 0)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], again));

    reveal(&mut t, "reveal round 1");
    let game = game_state(&t.svm, TransactionTarget::Ephemeral, t.game);
    assert!(game.pending, "round should wait for randomness");
    assert_eq!(game.player1_wins, 0);
    fulfill(&mut t.svm);

    let game = game_state(&t.svm, TransactionTarget::Ephemeral, t.game);
    assert!(!game.pending);
    assert_eq!((game.player1_wins, game.player2_wins), (1, 0));
    assert_eq!(game.used, [0b001, 0b010]);
    assert_eq!(game.energy, [3, 2]);
    assert_eq!(game.last.winner, 0);
    assert_eq!(game.last.first, 0, "retreat 0 attacks before retreat 3");
    assert!(game.last.knockout);
    assert_eq!(game.last.attacks, 1);

    let next = vec![next_round_ix(
        t.game,
        t.p1_choice,
        t.p2_choice,
        permission_game,
        permission1,
        permission2,
        p2,
    )];
    send_ixs(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player2], &next, "next round");

    // Round 2: a played card and unaffordable Energy are both rejected.
    let used_card = vec![make_choice_ix(t.p1_choice, p1, 0, 0)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], used_card));
    let too_much = vec![make_choice_ix(t.p2_choice, p2, 0, 3)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player2], too_much));

    // The match cannot be pulled off the rollup before it is decided.
    let early = vec![undelegate_all_ix(p1, t.game, t.p1_choice, t.p2_choice)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], early));

    pick(&mut t, 0, 2, 0, "r2 p1 pick");
    pick(&mut t, 1, 0, 2, "r2 p2 pick");
    reveal(&mut t, "reveal round 2");
    fulfill(&mut t.svm);
    let game = game_state(&t.svm, TransactionTarget::Ephemeral, t.game);
    assert_eq!((game.player1_wins, game.player2_wins), (2, 0));
    assert!(game.is_match_decided());

    let undelegate = vec![undelegate_all_ix(p1, t.game, t.p1_choice, t.p2_choice)];
    send_ixs(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], &undelegate, "undelegate all");
    let game_base = t
        .svm
        .get_account_for(TransactionTarget::Base, &as_address(t.game))
        .expect("game back on base");
    assert_eq!(game_base.owner, program_address(), "game owner should be program");

    // Payout: 3% of the pot to the fee wallet, the rest to the winner.
    let pot = STAKE * 2;
    let fee = pot * 3 / 100;
    let vault_address = as_address(t.vault);
    let fee_address = as_address(t.fee_wallet);
    assert_eq!(t.svm.get_balance(&vault_address).unwrap_or(0), pot);
    let p1_before = t.svm.get_balance(&t.player1.pubkey()).unwrap_or(0);
    // Player 2 pays the fee for the claim, so player 1's balance moves by the payout only.
    let claim = vec![claim_pot_ix(t.game, t.vault, p1, p2, t.fee_wallet, p2)];
    send_ixs(&mut t.svm, TransactionTarget::Base, &[&t.player2], &claim, "claim pot");
    assert_eq!(t.svm.get_balance(&vault_address).unwrap_or(0), 0, "vault not drained");
    assert_eq!(t.svm.get_balance(&fee_address).unwrap_or(0), fee);
    assert_eq!(
        t.svm.get_balance(&t.player1.pubkey()).unwrap_or(0),
        p1_before + pot - fee
    );

    // The pot cannot be claimed twice.
    let claim = vec![claim_pot_ix(t.game, t.vault, p1, p2, t.fee_wallet, p2)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Base, &[&t.player2], claim));
}

#[test]
fn cards_need_the_registrar_and_teams_need_to_fit_the_budget() {
    let mut t = seat_players();
    let p1 = t.p1();
    let reg = as_pubkey(&t.registrar.pubkey());

    // Someone other than the registrar cannot attest a card.
    let forged = vec![register_card_ix(p1, p1, "forged-1", card(ptype::FIRE, 400, 400, ptype::NONE, 0))];
    assert!(!try_send(&mut t.svm, TransactionTarget::Base, &[&t.player1], forged));

    // Out-of-range stats are rejected even with the registrar's signature.
    let broken = vec![register_card_ix(p1, reg, "broken-1", card(ptype::FIRE, 0, 50, ptype::NONE, 0))];
    assert!(!try_send(&mut t.svm, TransactionTarget::Base, &[&t.player1, &t.registrar], broken));

    // Three cost-4 cards (12) do not fit the budget of 7.
    for name in ["big-1", "big-2", "big-3"] {
        send(
            &mut t.svm,
            TransactionTarget::Base,
            &t.player1,
            &[&t.registrar],
            vec![register_card_ix(p1, reg, name, card(ptype::DRAGON, 330, 300, ptype::FAIRY, 3))],
            "register big card",
        );
    }
    let big = ["big-1", "big-2", "big-3"].map(|name| card_pda(&p1, name));
    let over = vec![create_game_ix(t.game, t.p1_choice, t.vault, p1, big)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Base, &[&t.player1], over));

    // The same card three times is not a team.
    let one = card_pda(&p1, P1_CARDS[0]);
    let dup = vec![create_game_ix(t.game, t.p1_choice, t.vault, p1, [one, one, one])];
    assert!(!try_send(&mut t.svm, TransactionTarget::Base, &[&t.player1], dup));

    // Another wallet's cards cannot be borrowed.
    let p2 = t.p2();
    let theirs = P2_CARDS.map(|name| card_pda(&p2, name));
    let stolen = vec![create_game_ix(t.game, t.p1_choice, t.vault, p1, theirs)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Base, &[&t.player1], stolen));
}

#[test]
fn a_player_who_never_answers_forfeits_the_match() {
    let mut t = seat_players();
    start_match(&mut t);
    let p1 = t.p1();

    pick(&mut t, 0, 0, 0, "p1 pick");

    // Too early: the opponent still has time.
    let early = vec![forfeit_timeout_ix(t.game, t.p1_choice, t.p2_choice, p1)];
    assert!(!try_send(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], early));

    let mut clock = t.svm.get_sysvar::<Clock>();
    clock.unix_timestamp += 61;
    t.svm.set_sysvar(&clock);

    let forfeit = vec![forfeit_timeout_ix(t.game, t.p1_choice, t.p2_choice, p1)];
    send_ixs(&mut t.svm, TransactionTarget::Ephemeral, &[&t.player1], &forfeit, "forfeit");
    t.svm.set_authorized_user(Some(t.player1.pubkey()));
    let game = game_state(&t.svm, TransactionTarget::Ephemeral, t.game);
    assert!(game.is_match_decided());
    assert_eq!(game.match_winner(), Some(p1));
}
