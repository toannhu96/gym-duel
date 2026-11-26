use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::{
    CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, AUTHORITY_FLAG, TX_LOGS_FLAG,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::anchor::{vrf, vrf_callback};
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;
use ephemeral_rollups_sdk::vrf::instructions::{
    create_request_scoped_randomness_ix, RequestRandomnessParams,
};
use ephemeral_rollups_sdk::vrf::types::SerializableAccountMeta;

pub mod battle;
pub use battle::{BattleCard, Outcome};
use battle::{
    card_cost, is_valid_card, resolve_round, MATCH_ENERGY, MAX_ENERGY_PER_ROUND, TEAM_BUDGET,
    TEAM_SIZE,
};

declare_id!("ARsqksxgHGujsinU1ocNUsMfRw2Rn3JXfjtTtvTZoXi2");

pub const PLAYER_CHOICE_SEED: &[u8] = b"player_choice";
pub const GAME_SEED: &[u8] = b"game";
pub const VAULT_SEED: &[u8] = b"vault";
pub const CONFIG_SEED: &[u8] = b"config";
pub const BINDER_SEED: &[u8] = b"binder";
pub const CARD_SEED: &[u8] = b"card";

/// Round-wins ("Prizes") needed to take the match. Teams have three cards and
/// a round always has a winner, so a match lasts two or three rounds.
pub const TARGET_WINS: u8 = 2;
/// Cards one wallet may register.
pub const MAX_CARDS_PER_WALLET: u8 = 12;
/// House fee on the pot, in basis points (3%).
pub const FEE_BPS: u64 = 300;
/// Once one player has locked a choice, the other has this long to answer.
pub const CHOICE_TIMEOUT_SECS: i64 = 60;
/// A randomness request may be retried after this long without a callback.
pub const VRF_RETRY_SECS: i64 = 20;

#[ephemeral]
#[program]
pub mod gym_duel {

    use super::*;

    // 1️⃣ Create and auto-join as Player 1.
    // Pre-funds the Game PDA with enough rent for its ephemeral permission (room
    // for [p1, p2] members) and the PlayerChoice PDA with rent for its own (1
    // member). After delegation those lamports flow with the PDAs onto the ER,
    // where each PDA PDA-signs its CreateEphemeralPermission CPI and pays its
    // own rent — no external account needs lamports on the ER.
    pub fn create_game(ctx: Context<CreateGame>, game_id: u64, stake: u64) -> Result<()> {
        // `init_if_needed` would otherwise let anyone overwrite a live game.
        require!(ctx.accounts.game.player1.is_none(), GameError::GameExists);
        let team = load_team(
            &ctx.accounts.player1.key(),
            [&ctx.accounts.card1, &ctx.accounts.card2, &ctx.accounts.card3],
        )?;

        // Rent for the game's ephemeral permission (2 members: p1 + p2)
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player1.to_account_info(),
                    to: ctx.accounts.game.to_account_info(),
                },
            ),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(2) as u32),
        )?;
        // Rent for player1's PlayerChoice ephemeral permission (1 member: p1)
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player1.to_account_info(),
                    to: ctx.accounts.player_choice.to_account_info(),
                },
            ),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(1) as u32),
        )?;

        // Player 1's wager into the game vault — a base-layer SOL escrow PDA that
        // is never delegated, so the pot stays put while the game runs on the ER.
        if stake > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer {
                        from: ctx.accounts.player1.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                    },
                ),
                stake,
            )?;
        }

        let game = &mut ctx.accounts.game;
        let player1 = ctx.accounts.player1.key();

        game.game_id = game_id;
        game.player1 = Some(player1);
        game.player2 = None;
        game.round_result = RoundResult::None;
        game.stake = stake;
        game.paid = false;
        game.target_wins = TARGET_WINS;
        game.player1_wins = 0;
        game.player2_wins = 0;
        game.round = 1;
        game.team1 = team;
        game.used = [0; 2];
        game.energy = [MATCH_ENERGY; 2];
        game.pending = false;
        game.first_choice_at = None;
        game.requested_at = 0;

        msg!("Game ID: {}", game_id);
        msg!("Player 1 PDA: {}", player1);
        msg!("Stake per player: {} lamports", stake);
        msg!("Match: first to {} round-wins", game.target_wins);

        // initialize PlayerChoice for player 1
        let player_choice = &mut ctx.accounts.player_choice;
        player_choice.game_id = game_id;
        player_choice.player = player1;
        player_choice.choice = None;

        msg!("Game {} created and joined by {}", game_id, player1);

        Ok(())
    }

    // 2️⃣ Player 2 joins the game.
    // Pre-funds player2's PlayerChoice PDA with rent for its ephemeral permission.
    pub fn join_game(ctx: Context<JoinGame>, game_id: u64) -> Result<()> {
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.player_choice.to_account_info(),
                },
            ),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(1) as u32),
        )?;

        let game = &mut ctx.accounts.game;
        let player = ctx.accounts.player.key();

        require!(!game.paid, GameError::GameSettled);
        require!(game.player1 != Some(player), GameError::CannotJoinOwnGame);
        require!(game.player2.is_none(), GameError::GameFull);
        let team = load_team(
            &player,
            [&ctx.accounts.card1, &ctx.accounts.card2, &ctx.accounts.card3],
        )?;
        game.team2 = team;

        // Player 2 matches Player 1's wager into the vault.
        if game.stake > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer {
                        from: ctx.accounts.player.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                    },
                ),
                game.stake,
            )?;
        }

        game.player2 = Some(player);

        // Create PlayerChoice PDA for player 2
        let player_choice = &mut ctx.accounts.player_choice;
        player_choice.game_id = game_id;
        player_choice.player = player;
        player_choice.choice = None;

        msg!("{} joined Game {} as player 2", player, game_id);
        Ok(())
    }

    // 3️⃣ Player secretly picks a card and how much Energy to attach. The pick
    // lives in the player's private PlayerChoice account; the game account only
    // records WHEN the first pick landed, to start the opponent's clock.
    pub fn make_choice(ctx: Context<MakeChoice>, _game_id: u64, pick: Pick) -> Result<()> {
        let game = &mut ctx.accounts.game;
        let player = ctx.accounts.player.key();
        let side = game.side_of(&player).ok_or(GameError::NotAPlayer)?;
        require!(game.player2.is_some(), GameError::MissingOpponent);
        require!(!game.is_match_decided(), GameError::MatchDecided);
        require!(
            game.round_result == RoundResult::None && !game.pending,
            GameError::RoundInProgress
        );

        require!((pick.card as usize) < TEAM_SIZE, GameError::InvalidPick);
        require!(game.used[side] & (1 << pick.card) == 0, GameError::CardAlreadyUsed);
        require!(
            pick.energy <= MAX_ENERGY_PER_ROUND && pick.energy <= game.energy[side],
            GameError::NotEnoughEnergy
        );

        let player_choice = &mut ctx.accounts.player_choice;
        require!(player_choice.choice.is_none(), GameError::AlreadyChose);
        player_choice.choice = Some(pick);

        if game.first_choice_at.is_none() {
            game.first_choice_at = Some(Clock::get()?.unix_timestamp);
        }
        msg!("Player {} locked a pick", player);
        Ok(())
    }

    // 4️⃣ Both picks are in: publish them, then ask the VRF for the round's
    // coin flips. Flips all three ephemeral permissions to public (members = [])
    // so the picks become readable. The battle itself is resolved in
    // `callback_round`, once the randomness arrives.
    pub fn reveal_round(ctx: Context<RevealRound>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        let player1_choice = &ctx.accounts.player1_choice;
        let player2_choice = &ctx.accounts.player2_choice;
        let permission_program = ctx.accounts.permission_program.to_account_info();
        let permission_game = ctx.accounts.permission_game.to_account_info();
        let permission1 = ctx.accounts.permission1.to_account_info();
        let permission2 = ctx.accounts.permission2.to_account_info();
        let ephemeral_vault = ctx.accounts.ephemeral_vault.to_account_info();
        let magic_program = ctx.accounts.magic_program.to_account_info();

        require!(
            game.round_result == RoundResult::None && !game.pending,
            GameError::RoundInProgress
        );
        require!(game.player1.is_some() && game.player2.is_some(), GameError::MissingOpponent);

        // 1️⃣ Copy both picks into the game (they were validated in `make_choice`).
        let pick1 = player1_choice.choice.ok_or(GameError::MissingChoice)?;
        let pick2 = player2_choice.choice.ok_or(GameError::MissingChoice)?;
        game.picks = [pick1, pick2];
        game.pending = true;
        game.requested_at = Clock::get()?.unix_timestamp;

        // 5️⃣ Make game + both player_choice permissions public via UpdateEphemeralPermission.
        // is_private=false with empty members ⇒ anyone with a valid TEE auth token can read.
        let public_args = || EphemeralMembersArgs {
            is_private: false,
            members: vec![],
        };

        // Each PDA pays for its own rent delta (private → public shrinks the account,
        // refund flows back to the PDA), and PDA-signs its CPI via its own seeds.
        UpdateEphemeralPermissionCpi {
            payer: game.to_account_info(),
            permissioned_account: game.to_account_info(),
            permission: permission_game,
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: game.to_account_info(),
            authority_is_signer: false,
            args: public_args(),
        }
        .invoke_signed(&[&[GAME_SEED, &game.game_id.to_le_bytes(), &[ctx.bumps.game]]])?;

        UpdateEphemeralPermissionCpi {
            payer: player1_choice.to_account_info(),
            permissioned_account: player1_choice.to_account_info(),
            permission: permission1,
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: player1_choice.to_account_info(),
            authority_is_signer: false,
            args: public_args(),
        }
        .invoke_signed(&[&[
            PLAYER_CHOICE_SEED,
            &player1_choice.game_id.to_le_bytes(),
            player1_choice.player.as_ref(),
            &[ctx.bumps.player1_choice],
        ]])?;

        UpdateEphemeralPermissionCpi {
            payer: player2_choice.to_account_info(),
            permissioned_account: player2_choice.to_account_info(),
            permission: permission2,
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: player2_choice.to_account_info(),
            authority_is_signer: false,
            args: public_args(),
        }
        .invoke_signed(&[&[
            PLAYER_CHOICE_SEED,
            &player2_choice.game_id.to_le_bytes(),
            player2_choice.player.as_ref(),
            &[ctx.bumps.player2_choice],
        ]])?;

        game.exit(&crate::ID)?;

        // 6️⃣ Ask for this round's randomness. The oracle answers with
        // `callback_round`, normally within a slot.
        let ix = round_randomness_ix(
            ctx.accounts.payer.key(),
            ctx.accounts.oracle_queue.key(),
            game.key(),
            game.game_id,
            game.round,
        );
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        // Note: undelegation is intentionally NOT done here. Call `undelegate_all`
        // afterwards to commit + undelegate game + both player_choices in one ix.

        Ok(())
    }

    /// Ask for the round's randomness again if the first request was never
    /// answered, so a lost callback cannot freeze a staked match.
    pub fn retry_randomness(ctx: Context<RetryRandomness>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        require!(game.pending, GameError::NothingPending);
        let now = Clock::get()?.unix_timestamp;
        require!(now - game.requested_at >= VRF_RETRY_SECS, GameError::TooEarly);
        game.requested_at = now;
        let ix = round_randomness_ix(
            ctx.accounts.payer.key(),
            ctx.accounts.oracle_queue.key(),
            game.key(),
            game.game_id,
            game.round,
        );
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF callback: fight the round with the delivered randomness, hand out the
    /// Prize, and spend the cards and Energy that were played. Only the VRF
    /// program's identity can call this (`#[vrf_callback]`).
    pub fn callback_round(ctx: Context<CallbackRound>, randomness: [u8; 32]) -> Result<()> {
        let game = &mut ctx.accounts.game;
        // A retried request can be answered twice; only the first answer counts.
        if !game.pending {
            msg!("No round pending, ignoring randomness");
            return Ok(());
        }
        let player1 = game.player1.ok_or(GameError::MissingOpponent)?;
        let player2 = game.player2.ok_or(GameError::MissingOpponent)?;
        let [pick1, pick2] = game.picks;

        let card1 = game.team1[pick1.card as usize];
        let card2 = game.team2[pick2.card as usize];
        let outcome = resolve_round(&card1, &card2, pick1.energy, pick2.energy, &randomness);

        game.used[0] |= 1 << pick1.card;
        game.used[1] |= 1 << pick2.card;
        game.energy[0] = game.energy[0].saturating_sub(pick1.energy);
        game.energy[1] = game.energy[1].saturating_sub(pick2.energy);
        game.last = outcome;
        game.pending = false;
        game.first_choice_at = None;

        if outcome.winner == 0 {
            game.player1_wins += 1;
            game.round_result = RoundResult::Winner(player1);
        } else {
            game.player2_wins += 1;
            game.round_result = RoundResult::Winner(player2);
        }
        msg!(
            "Round {}: side {} wins after {} attacks (knockout: {}) — prizes {} : {}",
            game.round,
            outcome.winner + 1,
            outcome.attacks,
            outcome.knockout,
            game.player1_wins,
            game.player2_wins
        );
        Ok(())
    }

    /// A player who locked a pick wins the MATCH if the opponent has not
    /// answered within `CHOICE_TIMEOUT_SECS`, so walking away costs the stake.
    pub fn forfeit_timeout(ctx: Context<ForfeitTimeout>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        require!(!game.is_match_decided(), GameError::MatchDecided);
        require!(
            game.round_result == RoundResult::None && !game.pending,
            GameError::RoundInProgress
        );
        let started = game.first_choice_at.ok_or(GameError::TooEarly)?;
        let now = Clock::get()?.unix_timestamp;
        require!(now - started >= CHOICE_TIMEOUT_SECS, GameError::TooEarly);

        let player1 = game.player1.ok_or(GameError::MissingOpponent)?;
        let player2 = game.player2.ok_or(GameError::MissingOpponent)?;
        let chose1 = ctx.accounts.player1_choice.choice.is_some();
        let chose2 = ctx.accounts.player2_choice.choice.is_some();
        require!(chose1 != chose2, GameError::NoForfeit);

        if chose1 {
            game.player1_wins = game.target_wins;
            game.round_result = RoundResult::Winner(player1);
        } else {
            game.player2_wins = game.target_wins;
            game.round_result = RoundResult::Winner(player2);
        }
        msg!("Game {} forfeited on the choice timer", game.game_id);
        Ok(())
    }

    // 5️⃣ Advance the match after a round is revealed: either player clears the
    // round on the SAME PDAs and plays on — no new accounts, no new rent, no
    // base-layer round-trip. Clears both choices + `round_result` and flips the
    // permissions back to private (game: [p1, p2], each choice: its owner only).
    // If the match is still going it bumps `round`; if it's already decided
    // (free games only) it starts a fresh match with the score reset. The rent
    // each permission needs to grow back is exactly the refund its PDA received
    // when `reveal_round` shrank it to public, so the PDAs stay solvent.
    pub fn next_round(ctx: Context<NextRound>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        let player1_choice = &mut ctx.accounts.player1_choice;
        let player2_choice = &mut ctx.accounts.player2_choice;
        let permission_program = ctx.accounts.permission_program.to_account_info();
        let permission_game = ctx.accounts.permission_game.to_account_info();
        let permission1 = ctx.accounts.permission1.to_account_info();
        let permission2 = ctx.accounts.permission2.to_account_info();
        let ephemeral_vault = ctx.accounts.ephemeral_vault.to_account_info();
        let magic_program = ctx.accounts.magic_program.to_account_info();

        // 1️⃣ The current round must be revealed before clearing it.
        require!(game.round_result != RoundResult::None, GameError::NotRevealed);

        // 2️⃣ Either player can trigger this — but only a player.
        let player1 = game.player1.ok_or(GameError::MissingOpponent)?;
        let player2 = game.player2.ok_or(GameError::MissingOpponent)?;
        let payer = ctx.accounts.payer.key();
        require!(payer == player1 || payer == player2, GameError::NotAPlayer);

        // 3️⃣ Advance the match, or start a fresh one:
        //   - match still going → next round, keep the score.
        //   - match decided → a brand-new match (rematch). Only for free games;
        //     a staked match must be settled + claimed first (so the pot can't
        //     be replayed for).
        if game.is_match_decided() {
            require!(game.stake == 0, GameError::MustClaimFirst);
            game.player1_wins = 0;
            game.player2_wins = 0;
            game.round = 1;
            game.used = [0; 2];
            game.energy = [MATCH_ENERGY; 2];
        } else {
            game.round += 1;
        }

        // 4️⃣ Clear the round state
        game.picks = [Pick::default(); 2];
        game.round_result = RoundResult::None;
        game.first_choice_at = None;
        player1_choice.choice = None;
        player2_choice.choice = None;

        // 4️⃣ Flip permissions back to private, mirroring the initial setup.
        let member = |pubkey: Pubkey| Member {
            flags: AUTHORITY_FLAG | TX_LOGS_FLAG,
            pubkey,
        };
        let private_args = |members: Vec<Member>| EphemeralMembersArgs {
            is_private: true,
            members,
        };

        UpdateEphemeralPermissionCpi {
            payer: game.to_account_info(),
            permissioned_account: game.to_account_info(),
            permission: permission_game,
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: game.to_account_info(),
            authority_is_signer: false,
            args: private_args(vec![member(player1), member(player2)]),
        }
        .invoke_signed(&[&[GAME_SEED, &game.game_id.to_le_bytes(), &[ctx.bumps.game]]])?;

        UpdateEphemeralPermissionCpi {
            payer: player1_choice.to_account_info(),
            permissioned_account: player1_choice.to_account_info(),
            permission: permission1,
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: player1_choice.to_account_info(),
            authority_is_signer: false,
            args: private_args(vec![member(player1)]),
        }
        .invoke_signed(&[&[
            PLAYER_CHOICE_SEED,
            &player1_choice.game_id.to_le_bytes(),
            player1_choice.player.as_ref(),
            &[ctx.bumps.player1_choice],
        ]])?;

        UpdateEphemeralPermissionCpi {
            payer: player2_choice.to_account_info(),
            permissioned_account: player2_choice.to_account_info(),
            permission: permission2,
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: player2_choice.to_account_info(),
            authority_is_signer: false,
            args: private_args(vec![member(player2)]),
        }
        .invoke_signed(&[&[
            PLAYER_CHOICE_SEED,
            &player2_choice.game_id.to_le_bytes(),
            player2_choice.player.as_ref(),
            &[ctx.bumps.player2_choice],
        ]])?;

        msg!(
            "Game {} advanced to round {} by {}",
            game.game_id,
            game.round,
            payer
        );
        Ok(())
    }

    /// Commit + undelegate game + both player_choices in a single magic-intent
    /// bundle. Bring the whole game state back to the base layer at once and
    /// release all three PDAs from the ER.
    ///
    /// Only allowed once the MATCH is decided (someone reached `target_wins`):
    /// undelegating mid-match would strand the game on the base layer where
    /// `reveal_round` (ER-only) can no longer run, leaving the pot unclaimable.
    pub fn undelegate_all(ctx: Context<UndelegateAll>) -> Result<()> {
        require!(
            ctx.accounts.game.is_match_decided(),
            GameError::MatchNotDecided
        );
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[
            ctx.accounts.game.to_account_info(),
            ctx.accounts.player1_choice.to_account_info(),
            ctx.accounts.player2_choice.to_account_info(),
        ])
        .build_and_invoke()?;
        Ok(())
    }

    // 6️⃣ Pay out the pot. Runs on the BASE layer after `undelegate_all` has
    // brought the decided match back from the ER. The match winner (first to
    // `target_wins` round-wins) takes the whole pot. The vault is a system-owned
    // PDA, so it signs its own outgoing transfer via seeds. Idempotent via
    // `paid`. Anyone can trigger it — the funds only ever go to the players
    // recorded on the game.
    pub fn claim_pot(ctx: Context<ClaimPot>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        let winner = game.match_winner().ok_or(GameError::MatchNotDecided)?;
        require!(!game.paid, GameError::AlreadyPaid);

        let player1 = game.player1.ok_or(GameError::MissingOpponent)?;
        let player2 = game.player2.ok_or(GameError::MissingOpponent)?;
        require!(
            ctx.accounts.player1.key() == player1,
            GameError::WrongPlayerAccount
        );
        require!(
            ctx.accounts.player2.key() == player2,
            GameError::WrongPlayerAccount
        );

        game.paid = true;

        // Nothing staked → nothing to pay out.
        if game.stake == 0 {
            return Ok(());
        }

        let game_id_bytes = game.game_id.to_le_bytes();
        let signer_seeds: &[&[&[u8]]] = &[&[VAULT_SEED, &game_id_bytes, &[ctx.bumps.vault]]];

        let to = if winner == player1 {
            ctx.accounts.player1.to_account_info()
        } else {
            ctx.accounts.player2.to_account_info()
        };
        let pot = game.stake.checked_mul(2).ok_or(GameError::MathOverflow)?;
        let fee = pot
            .checked_mul(FEE_BPS)
            .ok_or(GameError::MathOverflow)?
            / 10_000;
        if fee > 0 {
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.fee_wallet.to_account_info(),
                fee,
                &ctx.accounts.system_program,
                signer_seeds,
            )?;
        }
        pay_from_vault(
            &ctx.accounts.vault,
            &to,
            pot - fee,
            &ctx.accounts.system_program,
            signer_seeds,
        )?;
        msg!(
            "Paid {} lamports to match winner {} ({} fee)",
            pot - fee,
            winner,
            fee
        );

        Ok(())
    }

    // Refund the creator if nobody ever joined. Base layer; only callable by
    // player1 while player2 is still empty. Marks the game settled so it can't
    // be joined or refunded twice.
    pub fn cancel_game(ctx: Context<CancelGame>) -> Result<()> {
        let game = &mut ctx.accounts.game;
        let player1 = game.player1.ok_or(GameError::MissingOpponent)?;
        require!(
            ctx.accounts.player1.key() == player1,
            GameError::WrongPlayerAccount
        );
        require!(game.player2.is_none(), GameError::CannotCancelStarted);
        require!(!game.paid, GameError::AlreadyPaid);

        game.paid = true;

        if game.stake > 0 {
            let game_id_bytes = game.game_id.to_le_bytes();
            let signer_seeds: &[&[&[u8]]] = &[&[VAULT_SEED, &game_id_bytes, &[ctx.bumps.vault]]];
            pay_from_vault(
                &ctx.accounts.vault,
                &ctx.accounts.player1.to_account_info(),
                game.stake,
                &ctx.accounts.system_program,
                signer_seeds,
            )?;
        }
        msg!("Game {} cancelled, stake refunded to creator", game.game_id);
        Ok(())
    }

    /// One-time setup: who may attest card stats, and where the fee goes.
    pub fn init_config(ctx: Context<InitConfig>, registrar: Pubkey, fee_wallet: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.registrar = registrar;
        config.fee_wallet = fee_wallet;
        Ok(())
    }

    /// Add a scanned card to the owner's binder. The registrar (the scan
    /// server) must co-sign, which is what stops a player inventing stats. The
    /// team-budget `cost` is always recomputed here, never trusted.
    pub fn register_card(
        ctx: Context<RegisterCard>,
        card_id: [u8; 16],
        card: BattleCard,
    ) -> Result<()> {
        require!(is_valid_card(&card), GameError::InvalidCard);
        let mut card = card;
        card.cost = card_cost(card.hp, card.atk);

        let binder = &mut ctx.accounts.binder;
        require!(binder.count < MAX_CARDS_PER_WALLET, GameError::BinderFull);
        binder.owner = ctx.accounts.owner.key();
        binder.count += 1;

        let record = &mut ctx.accounts.card_record;
        record.owner = ctx.accounts.owner.key();
        record.card_id = card_id;
        record.card = card;
        Ok(())
    }

    /// Delegate account to the delegation program based on account type
    /// Set specific validator based on ER, see https://docs.magicblock.gg/pages/get-started/how-integrate-your-program/local-setup
    pub fn delegate_pda(ctx: Context<DelegatePda>, account_type: AccountType) -> Result<()> {
        let seed_data = derive_seeds_from_account_type(&account_type);
        let seeds_refs: Vec<&[u8]> = seed_data.iter().map(|s| s.as_slice()).collect();

        let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
        ctx.accounts.delegate_pda(
            &ctx.accounts.payer,
            &seeds_refs,
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Create an ephemeral permission for a delegated account directly on the ER.
    /// The `permissioned_account` PDA is both `payer` and `permissioned_account` —
    /// it covers its own rent from the lamports pre-funded at `create_game` /
    /// `join_game` time, and signs the CPI via its seeds derived from `account_type`.
    /// Idempotent: skips if the permission already exists. `members = Some(vec)` →
    /// private with that member list; `members = None` → public.
    pub fn init_permission(
        ctx: Context<PermissionContextRps>,
        account_type: AccountType,
        members: Option<Vec<Member>>,
    ) -> Result<()> {
        if ctx.accounts.permission.lamports() > 0 {
            msg!("Permission already exists, skipping creation");
            return Ok(());
        }

        let seed_data = derive_seeds_from_account_type(&account_type);
        let (_, bump) = Pubkey::find_program_address(
            &seed_data.iter().map(|s| s.as_slice()).collect::<Vec<_>>(),
            &crate::ID,
        );
        let mut seeds = seed_data.clone();
        seeds.push(vec![bump]);
        let seed_refs: Vec<&[u8]> = seeds.iter().map(|s| s.as_slice()).collect();

        let (is_private, member_list) = match members {
            Some(m) => (true, m),
            None => (false, vec![]),
        };

        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.permissioned_account.to_account_info(),
            permissioned_account: ctx.accounts.permissioned_account.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private,
                members: member_list,
            },
        }
        .invoke_signed(&[seed_refs.as_slice()])?;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(game_id: u64)]
pub struct CreateGame<'info> {
    #[account(
        init_if_needed,
        payer = player1,
        space = 8 + Game::INIT_SPACE,
        seeds = [GAME_SEED, &game_id.to_le_bytes()],
        bump
    )]
    pub game: Account<'info, Game>,

    #[account(
        init_if_needed,
        payer = player1,
        space = 8 + PlayerChoice::INIT_SPACE,
        seeds = [PLAYER_CHOICE_SEED, &game_id.to_le_bytes(), player1.key().as_ref()],
        bump
    )]
    pub player_choice: Account<'info, PlayerChoice>,

    /// CHECK: SOL escrow PDA, system-owned, holds the pot. Validated by seeds.
    #[account(mut, seeds = [VAULT_SEED, &game_id.to_le_bytes()], bump)]
    pub vault: SystemAccount<'info>,


    #[account(constraint = card1.owner == player1.key() @ GameError::NotYourCard)]
    pub card1: Account<'info, CardRecord>,
    #[account(constraint = card2.owner == player1.key() @ GameError::NotYourCard)]
    pub card2: Account<'info, CardRecord>,
    #[account(constraint = card3.owner == player1.key() @ GameError::NotYourCard)]
    pub card3: Account<'info, CardRecord>,

    #[account(mut)]
    pub player1: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(game_id: u64)]
pub struct JoinGame<'info> {
    #[account(
        mut,
        seeds = [GAME_SEED, &game_id.to_le_bytes()],
        bump
    )]
    pub game: Account<'info, Game>,

    #[account(
        init_if_needed,
        payer = player,
        space = 8 + PlayerChoice::INIT_SPACE,
        seeds = [PLAYER_CHOICE_SEED, &game_id.to_le_bytes(), player.key().as_ref()],
        bump
    )]
    pub player_choice: Account<'info, PlayerChoice>,

    /// CHECK: SOL escrow PDA, system-owned, holds the pot. Validated by seeds.
    #[account(mut, seeds = [VAULT_SEED, &game_id.to_le_bytes()], bump)]
    pub vault: SystemAccount<'info>,


    #[account(constraint = card1.owner == player.key() @ GameError::NotYourCard)]
    pub card1: Account<'info, CardRecord>,
    #[account(constraint = card2.owner == player.key() @ GameError::NotYourCard)]
    pub card2: Account<'info, CardRecord>,
    #[account(constraint = card3.owner == player.key() @ GameError::NotYourCard)]
    pub card3: Account<'info, CardRecord>,

    #[account(mut)]
    pub player: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(game_id: u64)]
pub struct MakeChoice<'info> {
    #[account(mut, seeds = [GAME_SEED, &game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,

    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game_id.to_le_bytes(), player.key().as_ref()],
        bump
    )]
    pub player_choice: Account<'info, PlayerChoice>,

    #[account(mut)]
    pub player: Signer<'info>,
}

#[vrf]
#[derive(Accounts)]
pub struct RevealRound<'info> {
    /// CHECK: validated by the VRF program when it processes the request
    #[account(mut)]
    pub oracle_queue: UncheckedAccount<'info>,
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,

    /// Player1's choice PDA (derived automatically)
    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player1.unwrap().as_ref()],
        bump
    )]
    pub player1_choice: Account<'info, PlayerChoice>,

    /// Player2's choice PDA (derived automatically)
    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player2.unwrap().as_ref()],
        bump
    )]
    pub player2_choice: Account<'info, PlayerChoice>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_game: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission1: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission2: UncheckedAccount<'info>,
    /// Anyone can trigger this
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: PERMISSION PROGRAM
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// Context for `next_round` — same account set as `RevealRound`: the game,
/// both choice PDAs (re-derived from the players stored on the game) and their
/// permission accounts, which get flipped back to private for the next round.
#[derive(Accounts)]
pub struct NextRound<'info> {
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,

    /// Player1's choice PDA (derived automatically)
    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player1.unwrap().as_ref()],
        bump
    )]
    pub player1_choice: Account<'info, PlayerChoice>,

    /// Player2's choice PDA (derived automatically)
    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player2.unwrap().as_ref()],
        bump
    )]
    pub player2_choice: Account<'info, PlayerChoice>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_game: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission1: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission2: UncheckedAccount<'info>,
    /// Must be one of the two players (checked in the handler)
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: PERMISSION PROGRAM
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// Context for `retry_randomness`.
#[vrf]
#[derive(Accounts)]
pub struct RetryRandomness<'info> {
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: validated by the VRF program when it processes the request
    #[account(mut)]
    pub oracle_queue: UncheckedAccount<'info>,
}

/// Context for `callback_round`. `#[vrf_callback]` adds the VRF identity
/// signer, so nobody else can feed a round its "randomness".
#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackRound<'info> {
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,
}

/// Context for `forfeit_timeout`.
#[derive(Accounts)]
pub struct ForfeitTimeout<'info> {
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,
    #[account(
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player1.unwrap().as_ref()],
        bump
    )]
    pub player1_choice: Account<'info, PlayerChoice>,
    #[account(
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player2.unwrap().as_ref()],
        bump
    )]
    pub player2_choice: Account<'info, PlayerChoice>,
    pub payer: Signer<'info>,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(card_id: [u8; 16])]
pub struct RegisterCard<'info> {
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + Binder::INIT_SPACE,
        seeds = [BINDER_SEED, owner.key().as_ref()],
        bump
    )]
    pub binder: Account<'info, Binder>,
    #[account(
        init,
        payer = owner,
        space = 8 + CardRecord::INIT_SPACE,
        seeds = [CARD_SEED, owner.key().as_ref(), &card_id],
        bump
    )]
    pub card_record: Account<'info, CardRecord>,
    #[account(mut)]
    pub owner: Signer<'info>,
    /// The scan server. Its signature attests the stats match a real card.
    #[account(address = config.registrar @ GameError::WrongRegistrar)]
    pub registrar: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// Context for `undelegate_all` — commits + undelegates game + both player_choice
/// PDAs in a single magic-intent bundle. `#[commit]` auto-adds `magic_context` and
/// `magic_program`. Player addresses are derived from the game's stored state.
#[commit]
#[derive(Accounts)]
pub struct UndelegateAll<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,
    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player1.unwrap().as_ref()],
        bump,
    )]
    pub player1_choice: Account<'info, PlayerChoice>,
    #[account(
        mut,
        seeds = [PLAYER_CHOICE_SEED, &game.game_id.to_le_bytes(), game.player2.unwrap().as_ref()],
        bump,
    )]
    pub player2_choice: Account<'info, PlayerChoice>,
}

/// Context for `claim_pot` — base layer, after the game is undelegated. The
/// vault signs its own payout via seeds; both player accounts are passed so the
/// winner (or both, on a tie) can be paid.
#[derive(Accounts)]
pub struct ClaimPot<'info> {
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,
    /// CHECK: SOL escrow PDA, system-owned. Validated by seeds.
    #[account(mut, seeds = [VAULT_SEED, &game.game_id.to_le_bytes()], bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: payout recipient, verified against game.player1 in the handler.
    #[account(mut)]
    pub player1: UncheckedAccount<'info>,
    /// CHECK: payout recipient, verified against game.player2 in the handler.
    #[account(mut)]
    pub player2: UncheckedAccount<'info>,
    #[account(seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// CHECK: receives the house fee; must be the wallet set in the config.
    #[account(mut, address = config.fee_wallet @ GameError::WrongFeeWallet)]
    pub fee_wallet: UncheckedAccount<'info>,
    /// Anyone can trigger the payout.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// Context for `cancel_game` — base layer refund of the creator's stake when
/// no one joined.
#[derive(Accounts)]
pub struct CancelGame<'info> {
    #[account(mut, seeds = [GAME_SEED, &game.game_id.to_le_bytes()], bump)]
    pub game: Account<'info, Game>,
    /// CHECK: SOL escrow PDA, system-owned. Validated by seeds.
    #[account(mut, seeds = [VAULT_SEED, &game.game_id.to_le_bytes()], bump)]
    pub vault: SystemAccount<'info>,
    /// Only the creator can cancel; refund goes back to them.
    #[account(mut)]
    pub player1: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// Unified delegate PDA context
#[delegate]
#[derive(Accounts)]
pub struct DelegatePda<'info> {
    /// CHECK: The PDA to delegate
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
    pub payer: Signer<'info>,
    /// CHECK: Checked by the delegate program
    pub validator: Option<UncheckedAccount<'info>>,
}

/// Context for `init_permission` — runs on the ER, creates an ephemeral permission
/// for the delegated `permissioned_account`. The PDA itself is the rent payer and
/// signs the CPI via seeds (so it must be `mut`); the `authority` Signer just covers
/// the outer tx fee on the ER.
#[derive(Accounts)]
pub struct PermissionContextRps<'info> {
    /// CHECK: The delegated PDA whose access is being gated; pays its own permission
    /// rent and signs the CPI via the seeds derived from `account_type`.
    #[account(mut)]
    pub permissioned_account: UncheckedAccount<'info>,
    /// CHECK: verified by permission program
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: PERMISSION PROGRAM
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct Game {
    pub game_id: u64,
    pub player1: Option<Pubkey>,
    pub player2: Option<Pubkey>,
    /// The picks of the round being resolved (published at `reveal_round`).
    pub picks: [Pick; 2],
    pub round_result: RoundResult, // the CURRENT round's result
    pub stake: u64,                // per-player wager in lamports (0 = free game)
    pub paid: bool,                // pot claimed / game cancelled
    pub target_wins: u8,           // Prizes needed to take the match
    pub player1_wins: u8,          // Prizes taken
    pub player2_wins: u8,
    pub round: u8, // current round number, 1-based
    /// Each side's three cards, copied in at create/join so the rollup never
    /// needs the card accounts.
    pub team1: [BattleCard; 3],
    pub team2: [BattleCard; 3],
    /// Bit i set = that side's card i has been played.
    pub used: [u8; 2],
    /// Energy each side has left for the match.
    pub energy: [u8; 2],
    /// Randomness requested, callback not yet received.
    pub pending: bool,
    /// Unix time the first pick of this round landed, if any has.
    pub first_choice_at: Option<i64>,
    /// Unix time the randomness was last requested.
    pub requested_at: i64,
    /// How the last resolved round played out, for the client's replay.
    pub last: Outcome,
}
impl Game {
    /// The match is over once a player reaches `target_wins` round-wins.
    pub fn is_match_decided(&self) -> bool {
        self.player1_wins >= self.target_wins || self.player2_wins >= self.target_wins
    }

    /// Pubkey of the match winner, or None if the match is still in progress.
    pub fn match_winner(&self) -> Option<Pubkey> {
        if self.player1_wins >= self.target_wins {
            self.player1
        } else if self.player2_wins >= self.target_wins {
            self.player2
        } else {
            None
        }
    }

    /// 0 for player 1, 1 for player 2, None for anyone else.
    pub fn side_of(&self, player: &Pubkey) -> Option<usize> {
        if self.player1.as_ref() == Some(player) {
            Some(0)
        } else if self.player2.as_ref() == Some(player) {
            Some(1)
        } else {
            None
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, PartialEq, Eq, Debug)]
pub enum RoundResult {
    Winner(Pubkey),
    Tie,
    None,
}

/// A player's secret move for one round.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Pick {
    /// Index of the card in the player's team (0-2).
    pub card: u8,
    /// Energy attached this round (0-3).
    pub energy: u8,
}

#[account]
#[derive(InitSpace)]
pub struct PlayerChoice {
    pub game_id: u64,
    pub player: Pubkey,
    pub choice: Option<Pick>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Key of the scan server allowed to attest card stats.
    pub registrar: Pubkey,
    pub fee_wallet: Pubkey,
}

/// Counts the cards a wallet has registered.
#[account]
#[derive(InitSpace)]
pub struct Binder {
    pub owner: Pubkey,
    pub count: u8,
}

/// One scanned card in a player's binder.
#[account]
#[derive(InitSpace)]
pub struct CardRecord {
    pub owner: Pubkey,
    /// Card id from the card database (for example "base1-4"), zero-padded.
    pub card_id: [u8; 16],
    pub card: BattleCard,
}

#[error_code]
pub enum GameError {
    #[msg("You already made your choice.")]
    AlreadyChose,
    #[msg("You cannot join your own game.")]
    CannotJoinOwnGame,
    #[msg("Both players must make a choice first.")]
    MissingChoice,
    #[msg("Opponent not found.")]
    MissingOpponent,
    #[msg("Game is already full.")]
    GameFull,
    #[msg("The winner has not been revealed yet.")]
    NotRevealed,
    #[msg("Only a player of this game can do this.")]
    NotAPlayer,
    #[msg("The pot has already been paid out.")]
    AlreadyPaid,
    #[msg("This game has already been settled.")]
    GameSettled,
    #[msg("Wrong player account for this game.")]
    WrongPlayerAccount,
    #[msg("Cannot cancel a game that already has two players.")]
    CannotCancelStarted,
    #[msg("Arithmetic overflow.")]
    MathOverflow,
    #[msg("The match is not decided yet.")]
    MatchNotDecided,
    #[msg("Settle and claim the pot before starting a new match.")]
    MustClaimFirst,
    #[msg("A game with this id already exists.")]
    GameExists,
    #[msg("The match is already decided.")]
    MatchDecided,
    #[msg("This round is already being resolved.")]
    RoundInProgress,
    #[msg("That is not one of your three cards.")]
    InvalidPick,
    #[msg("That card was already played this match.")]
    CardAlreadyUsed,
    #[msg("Not enough Energy for that pick.")]
    NotEnoughEnergy,
    #[msg("No randomness request is pending.")]
    NothingPending,
    #[msg("It is too early to do that.")]
    TooEarly,
    #[msg("Nobody can be forfeited: both or neither player has chosen.")]
    NoForfeit,
    #[msg("The card's stats are out of range.")]
    InvalidCard,
    #[msg("This wallet's binder is full.")]
    BinderFull,
    #[msg("That card belongs to another wallet.")]
    NotYourCard,
    #[msg("A team needs three different cards.")]
    DuplicateCard,
    #[msg("The team costs more than the budget allows.")]
    TeamOverBudget,
    #[msg("Wrong registrar signer.")]
    WrongRegistrar,
    #[msg("Wrong fee wallet.")]
    WrongFeeWallet,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum AccountType {
    Game { game_id: u64 },
    PlayerChoice { game_id: u64, player: Pubkey },
}

/// Transfer `amount` lamports out of the system-owned vault PDA, which signs
/// for itself via `signer_seeds`.
fn pay_from_vault<'info>(
    vault: &SystemAccount<'info>,
    to: &AccountInfo<'info>,
    amount: u64,
    system_program: &Program<'info, System>,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    transfer(
        CpiContext::new_with_signer(
            system_program.key(),
            Transfer {
                from: vault.to_account_info(),
                to: to.clone(),
            },
            signer_seeds,
        ),
        amount,
    )
}

/// Check three card records form a legal team and return their stats.
fn load_team<'info>(
    owner: &Pubkey,
    cards: [&Account<'info, CardRecord>; TEAM_SIZE],
) -> Result<[BattleCard; TEAM_SIZE]> {
    require!(
        cards[0].key() != cards[1].key()
            && cards[0].key() != cards[2].key()
            && cards[1].key() != cards[2].key(),
        GameError::DuplicateCard
    );
    let mut team = [BattleCard::default(); TEAM_SIZE];
    let mut cost: u8 = 0;
    for (slot, record) in team.iter_mut().zip(cards.iter()) {
        require!(record.owner == *owner, GameError::NotYourCard);
        *slot = record.card;
        cost = cost.saturating_add(record.card.cost);
    }
    require!(cost <= TEAM_BUDGET, GameError::TeamOverBudget);
    Ok(team)
}

/// The randomness request for one round of one game. The callback only needs
/// the game account.
fn round_randomness_ix(
    payer: Pubkey,
    oracle_queue: Pubkey,
    game: Pubkey,
    game_id: u64,
    round: u8,
) -> anchor_lang::solana_program::instruction::Instruction {
    let mut caller_seed = [0u8; 32];
    caller_seed[..8].copy_from_slice(&game_id.to_le_bytes());
    caller_seed[8] = round;
    create_request_scoped_randomness_ix(RequestRandomnessParams {
        payer,
        oracle_queue,
        callback_program_id: ID,
        callback_discriminator: instruction::CallbackRound::DISCRIMINATOR.to_vec(),
        caller_seed,
        accounts_metas: Some(vec![SerializableAccountMeta {
            pubkey: game,
            is_signer: false,
            is_writable: true,
        }]),
        ..Default::default()
    })
}

fn derive_seeds_from_account_type(account_type: &AccountType) -> Vec<Vec<u8>> {
    match account_type {
        AccountType::Game { game_id } => {
            vec![GAME_SEED.to_vec(), game_id.to_le_bytes().to_vec()]
        }
        AccountType::PlayerChoice { game_id, player } => {
            vec![
                PLAYER_CHOICE_SEED.to_vec(),
                game_id.to_le_bytes().to_vec(),
                player.to_bytes().to_vec(),
            ]
        }
    }
}
