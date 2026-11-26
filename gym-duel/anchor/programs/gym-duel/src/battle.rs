//! Pure battle rules for Gym Duel. No account access, so every rule here is
//! unit-tested with plain `cargo test`.

use anchor_lang::prelude::*;

/// Energy types, in the order the client encodes them.
pub mod ptype {
    pub const GRASS: u8 = 0;
    pub const FIRE: u8 = 1;
    pub const WATER: u8 = 2;
    pub const LIGHTNING: u8 = 3;
    pub const PSYCHIC: u8 = 4;
    pub const FIGHTING: u8 = 5;
    pub const DARKNESS: u8 = 6;
    pub const METAL: u8 = 7;
    pub const DRAGON: u8 = 8;
    pub const FAIRY: u8 = 9;
    pub const COLORLESS: u8 = 10;
    /// "No weakness" / "no resistance".
    pub const NONE: u8 = 255;
    pub const COUNT: u8 = 11;
}

pub const TEAM_SIZE: usize = 3;
/// Total `cost` a team may add up to.
pub const TEAM_BUDGET: u8 = 7;
/// Energy each player has for the whole match.
pub const MATCH_ENERGY: u8 = 5;
/// Most Energy a player may attach in one round.
pub const MAX_ENERGY_PER_ROUND: u8 = 3;
/// Damage added per attached Energy.
pub const ENERGY_DAMAGE: u32 = 20;
/// Damage removed when the defender resists the attacker's type.
pub const RESISTANCE_REDUCTION: u32 = 30;
/// Each card attacks at most this many times in a round.
pub const MAX_ATTACKS_EACH: u8 = 6;
/// Coin-flip bonus used when the printed attack has no "+N on heads".
pub const DEFAULT_FLIP_BONUS: u8 = 20;

/// The stats of one Pokémon card, as read off the printed card.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct BattleCard {
    /// Energy type, see [`ptype`].
    pub ptype: u8,
    pub hp: u16,
    /// Damage of the card's strongest attack.
    pub atk: u16,
    /// Extra damage on a heads coin flip.
    pub flip_bonus: u8,
    /// Type this card is weak to (takes double damage), or `ptype::NONE`.
    pub weakness: u8,
    /// Type this card resists (takes 30 less), or `ptype::NONE`.
    pub resistance: u8,
    /// Retreat cost, 0-4. Lower attacks first.
    pub retreat: u8,
    /// Team-budget cost, derived on-chain by [`card_cost`].
    pub cost: u8,
}

/// Team-budget cost from a card's raw power, so three huge cards can't be stacked.
pub fn card_cost(hp: u16, atk: u16) -> u8 {
    match hp as u32 + atk as u32 {
        0..=120 => 1,
        121..=220 => 2,
        221..=350 => 3,
        _ => 4,
    }
}

/// A card is playable only with sane stats.
pub fn is_valid_card(card: &BattleCard) -> bool {
    let type_ok = |t: u8| t < ptype::COUNT;
    let opt_type_ok = |t: u8| t < ptype::COUNT || t == ptype::NONE;
    type_ok(card.ptype)
        && card.hp > 0
        && card.hp <= 400
        && card.atk <= 400
        && card.flip_bonus <= 100
        && opt_type_ok(card.weakness)
        && opt_type_ok(card.resistance)
        && card.retreat <= 5
}

/// Damage of one attack: (atk + Energy + heads bonus), then weakness x2, then resistance -30.
pub fn hit_damage(attacker: &BattleCard, defender: &BattleCard, energy: u8, heads: bool) -> u16 {
    let mut dmg = attacker.atk as u32 + ENERGY_DAMAGE * energy as u32;
    if heads {
        dmg += attacker.flip_bonus as u32;
    }
    if defender.weakness == attacker.ptype {
        dmg *= 2;
    }
    if defender.resistance == attacker.ptype {
        dmg = dmg.saturating_sub(RESISTANCE_REDUCTION);
    }
    dmg.min(u16::MAX as u32) as u16
}

/// What happened in a round. Enough for a client to replay it attack by attack.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Outcome {
    /// 0 = side A (player 1) won, 1 = side B (player 2).
    pub winner: u8,
    /// Which side attacked first.
    pub first: u8,
    /// Bit k is set if attack k (0-based, in order) flipped heads.
    pub flips: u16,
    /// Number of attacks that happened.
    pub attacks: u8,
    /// HP left on each side when the round ended.
    pub hp_left: [u16; 2],
    /// True if the round ended by knockout, false if it went the distance.
    pub knockout: bool,
}

/// Resolve one round. `rnd` is the 32 bytes from the VRF:
/// byte 0 breaks a speed tie, bytes 1..=12 are the per-attack coin flips,
/// byte 13 breaks an exact tie when nobody is knocked out.
pub fn resolve_round(
    a: &BattleCard,
    b: &BattleCard,
    energy_a: u8,
    energy_b: u8,
    rnd: &[u8; 32],
) -> Outcome {
    let cards = [a, b];
    let energy = [energy_a, energy_b];
    let mut hp = [a.hp, b.hp];

    let first = if a.retreat < b.retreat {
        0
    } else if b.retreat < a.retreat {
        1
    } else {
        rnd[0] & 1
    };

    let mut flips: u16 = 0;
    let mut attacks: u8 = 0;
    let total_attacks = MAX_ATTACKS_EACH * 2;

    for k in 0..total_attacks {
        let att = ((first + k) % 2) as usize;
        let def = 1 - att;
        let heads = rnd[1 + k as usize] & 1 == 1;
        if heads {
            flips |= 1 << k;
        }
        let dmg = hit_damage(cards[att], cards[def], energy[att], heads);
        hp[def] = hp[def].saturating_sub(dmg);
        attacks = k + 1;
        if hp[def] == 0 {
            return Outcome {
                winner: att as u8,
                first,
                flips,
                attacks,
                hp_left: hp,
                knockout: true,
            };
        }
    }

    // Nobody was knocked out: higher share of HP left wins (cross-multiplied
    // so there is no division), and an exact tie goes to a coin flip.
    let share_a = hp[0] as u32 * b.hp as u32;
    let share_b = hp[1] as u32 * a.hp as u32;
    let winner = if share_a > share_b {
        0
    } else if share_b > share_a {
        1
    } else {
        rnd[13] & 1
    };

    Outcome {
        winner,
        first,
        flips,
        attacks,
        hp_left: hp,
        knockout: false,
    }
}

#[cfg(test)]
mod tests {
    use super::ptype::*;
    use super::*;

    fn card(ptype: u8, hp: u16, atk: u16, weakness: u8, resistance: u8, retreat: u8) -> BattleCard {
        BattleCard {
            ptype,
            hp,
            atk,
            flip_bonus: DEFAULT_FLIP_BONUS,
            weakness,
            resistance,
            retreat,
            cost: card_cost(hp, atk),
        }
    }

    fn charizard() -> BattleCard {
        card(FIRE, 120, 100, WATER, FIGHTING, 3)
    }
    fn blastoise() -> BattleCard {
        card(WATER, 100, 40, LIGHTNING, NONE, 3)
    }

    const TAILS: [u8; 32] = [0; 32];
    const HEADS: [u8; 32] = [1; 32];

    #[test]
    fn cost_bands() {
        assert_eq!(card_cost(40, 30), 1);
        assert_eq!(card_cost(60, 60), 1);
        assert_eq!(card_cost(100, 40), 2);
        assert_eq!(card_cost(120, 100), 2);
        assert_eq!(card_cost(180, 120), 3);
        assert_eq!(card_cost(330, 300), 4);
    }

    #[test]
    fn weakness_doubles_after_bonuses() {
        // Blastoise into Charizard: (40) x2 = 80, heads (40+20) x2 = 120.
        assert_eq!(hit_damage(&blastoise(), &charizard(), 0, false), 80);
        assert_eq!(hit_damage(&blastoise(), &charizard(), 0, true), 120);
        // One Energy also reaches the knockout number: (40+20) x2 = 120.
        assert_eq!(hit_damage(&blastoise(), &charizard(), 1, false), 120);
    }

    #[test]
    fn resistance_subtracts_thirty_and_floors_at_zero() {
        let machop = card(FIGHTING, 50, 20, PSYCHIC, NONE, 1);
        assert_eq!(hit_damage(&machop, &charizard(), 0, false), 0);
        let machamp = card(FIGHTING, 100, 60, PSYCHIC, NONE, 3);
        assert_eq!(hit_damage(&machamp, &charizard(), 0, false), 30);
    }

    #[test]
    fn no_modifier_when_types_do_not_match() {
        assert_eq!(hit_damage(&charizard(), &blastoise(), 0, false), 100);
        assert_eq!(hit_damage(&charizard(), &blastoise(), 2, true), 160);
    }

    #[test]
    fn lower_retreat_attacks_first() {
        let fast = card(LIGHTNING, 60, 60, FIGHTING, NONE, 1);
        let slow = card(GRASS, 60, 60, FIRE, NONE, 3);
        let out = resolve_round(&fast, &slow, 0, 0, &TAILS);
        assert_eq!(out.first, 0);
        assert_eq!(out.winner, 0, "equal cards: the faster one lands the KO first");
        let out = resolve_round(&slow, &fast, 0, 0, &TAILS);
        assert_eq!(out.first, 1);
        assert_eq!(out.winner, 1);
    }

    #[test]
    fn speed_tie_uses_the_opening_coin_flip() {
        let mut rnd = TAILS;
        assert_eq!(resolve_round(&charizard(), &blastoise(), 0, 0, &rnd).first, 0);
        rnd[0] = 1;
        assert_eq!(resolve_round(&charizard(), &blastoise(), 0, 0, &rnd).first, 1);
    }

    #[test]
    fn charizard_vs_blastoise_goes_to_whoever_strikes_first() {
        // Charizard first: 100 damage knocks out Blastoise (100 HP) in one attack.
        let out = resolve_round(&charizard(), &blastoise(), 0, 0, &TAILS);
        assert_eq!((out.winner, out.attacks, out.knockout), (0, 1, true));
        assert_eq!(out.hp_left, [120, 0]);

        // Blastoise first on tails: 80 leaves Charizard at 40, Charizard answers with the KO.
        let mut rnd = TAILS;
        rnd[0] = 1;
        let out = resolve_round(&charizard(), &blastoise(), 0, 0, &rnd);
        assert_eq!((out.winner, out.attacks), (0, 2));
        assert_eq!(out.hp_left, [40, 0]);

        // Blastoise first and heads: (40+20) x2 = 120 knocks Charizard out.
        rnd[1] = 1;
        let out = resolve_round(&charizard(), &blastoise(), 0, 0, &rnd);
        assert_eq!((out.winner, out.attacks, out.flips), (1, 1, 1));

        // Blastoise first with one Energy: 120 without needing the flip.
        let mut rnd = TAILS;
        rnd[0] = 1;
        let out = resolve_round(&charizard(), &blastoise(), 0, 1, &rnd);
        assert_eq!((out.winner, out.attacks), (1, 1));
    }

    #[test]
    fn energy_turns_a_losing_matchup() {
        let a = card(PSYCHIC, 70, 30, DARKNESS, NONE, 1);
        let b = card(COLORLESS, 70, 40, FIGHTING, NONE, 2);
        // No Energy: a hits 30,30,30 (needs 3), b hits 40,40 (needs 2). a is first: a,b,a,b -> b wins.
        assert_eq!(resolve_round(&a, &b, 0, 0, &TAILS).winner, 1);
        // Three Energy: a hits 90 and wins on the first attack.
        assert_eq!(resolve_round(&a, &b, 3, 0, &TAILS).winner, 0);
    }

    #[test]
    fn flips_are_recorded_per_attack() {
        let a = card(GRASS, 200, 10, NONE, NONE, 1);
        let b = card(METAL, 200, 10, NONE, NONE, 2);
        let mut rnd = TAILS;
        rnd[1] = 1; // attack 0 heads
        rnd[3] = 1; // attack 2 heads
        let out = resolve_round(&a, &b, 0, 0, &rnd);
        assert_eq!(out.attacks, 12);
        assert_eq!(out.flips, 0b101);
        assert!(!out.knockout);
        // a dealt 30+10+30+10+10+10 = 100, b dealt 60.
        assert_eq!(out.hp_left, [140, 100]);
        assert_eq!(out.winner, 0);
    }

    #[test]
    fn no_knockout_compares_share_of_hp_not_raw_hp() {
        let mut a = card(GRASS, 100, 30, NONE, NONE, 1);
        a.flip_bonus = 0;
        let mut b = card(METAL, 400, 0, NONE, NONE, 2);
        b.flip_bonus = 0;
        // a: 6 attacks x 30 = 180 -> b at 220/400 = 55%. b deals 0 -> a at 100/100.
        // a wins on share of HP even though b has more HP left in absolute terms.
        let out = resolve_round(&a, &b, 0, 0, &TAILS);
        assert_eq!(out.hp_left, [100, 220]);
        assert_eq!(out.winner, 0);
    }

    #[test]
    fn exact_tie_goes_to_the_last_coin() {
        let mut wall = card(COLORLESS, 100, 0, NONE, NONE, 2);
        wall.flip_bonus = 0;
        let mut rnd = TAILS;
        let out = resolve_round(&wall, &wall, 0, 0, &rnd);
        assert_eq!((out.winner, out.knockout), (0, false));
        rnd[13] = 1;
        assert_eq!(resolve_round(&wall, &wall, 0, 0, &rnd).winner, 1);
    }

    #[test]
    fn all_heads_never_reads_past_the_random_bytes() {
        let mut wall = card(COLORLESS, 400, 0, NONE, NONE, 2);
        wall.flip_bonus = 1;
        let out = resolve_round(&wall, &wall, 0, 0, &HEADS);
        assert_eq!(out.attacks, 12);
        assert_eq!(out.flips, 0x0fff);
    }

    #[test]
    fn card_validation() {
        assert!(is_valid_card(&charizard()));
        let mut bad = charizard();
        bad.hp = 0;
        assert!(!is_valid_card(&bad));
        let mut bad = charizard();
        bad.ptype = 42;
        assert!(!is_valid_card(&bad));
        let mut bad = charizard();
        bad.weakness = 11;
        assert!(!is_valid_card(&bad));
    }
}
