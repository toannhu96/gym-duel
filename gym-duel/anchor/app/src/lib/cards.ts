import rawCards from "../data/cards.json";
import {
  ENERGY_DAMAGE,
  RESISTANCE_REDUCTION,
  TEAM_BUDGET,
  TEAM_SIZE,
} from "./config";

/** A card from the bundled database (built by scripts/build-cards.mjs). */
export interface CardInfo {
  id: string;
  name: string;
  set: string;
  number: string;
  total: number;
  attack: string;
  ptype: number;
  hp: number;
  atk: number;
  flip: number;
  weak: number;
  resist: number;
  retreat: number;
  cost: number;
  img: string;
}

/** The stats the program stores for a card (see battle.rs `BattleCard`). */
export interface BattleCard {
  ptype: number;
  hp: number;
  atk: number;
  flipBonus: number;
  weakness: number;
  resistance: number;
  retreat: number;
  cost: number;
}

/** How a resolved round played out (see battle.rs `Outcome`). */
export interface RoundOutcome {
  winner: number;
  first: number;
  flips: number;
  attacks: number;
  hpLeft: number[];
  knockout: boolean;
}

export const CARDS = rawCards as CardInfo[];
const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
export const cardInfo = (id: string): CardInfo | undefined => BY_ID.get(id);

export const NO_TYPE = 255;
export const TYPE_NAMES = [
  "Grass",
  "Fire",
  "Water",
  "Lightning",
  "Psychic",
  "Fighting",
  "Darkness",
  "Metal",
  "Dragon",
  "Fairy",
  "Colorless",
];
export const TYPE_COLORS = [
  "#5fbf5a",
  "#f0663c",
  "#3d9be9",
  "#f2c230",
  "#b05fd6",
  "#c8773a",
  "#5a5670",
  "#9aa6b2",
  "#b89a2e",
  "#ee7fb6",
  "#c9c2b4",
];
export const typeName = (t: number) =>
  t === NO_TYPE ? "none" : (TYPE_NAMES[t] ?? "?");
export const typeColor = (t: number) => TYPE_COLORS[t] ?? "#888";

export const toBattleCard = (c: CardInfo): BattleCard => ({
  ptype: c.ptype,
  hp: c.hp,
  atk: c.atk,
  flipBonus: c.flip,
  weakness: c.weak,
  resistance: c.resist,
  retreat: c.retreat,
  cost: c.cost,
});

export const teamCost = (cards: { cost: number }[]) =>
  cards.reduce((sum, c) => sum + c.cost, 0);

export const isLegalTeam = (cards: { id: string; cost: number }[]) =>
  cards.length === TEAM_SIZE &&
  new Set(cards.map((c) => c.id)).size === TEAM_SIZE &&
  teamCost(cards) <= TEAM_BUDGET;

/** Same formula as battle.rs `hit_damage`. */
export function hitDamage(
  attacker: BattleCard,
  defender: BattleCard,
  energy: number,
  heads: boolean,
): number {
  let dmg = attacker.atk + ENERGY_DAMAGE * energy;
  if (heads) dmg += attacker.flipBonus;
  if (defender.weakness === attacker.ptype) dmg *= 2;
  if (defender.resistance === attacker.ptype)
    dmg = Math.max(0, dmg - RESISTANCE_REDUCTION);
  return dmg;
}

export interface AttackStep {
  /** 0 = side A (player 1) attacked, 1 = side B. */
  attacker: number;
  heads: boolean;
  damage: number;
  /** HP of both sides after this attack. */
  hp: [number, number];
  superEffective: boolean;
  resisted: boolean;
}

/**
 * Rebuild a round attack by attack from what the program recorded. The
 * program stays the judge: this only replays its coin flips for the animation.
 */
export function replayRound(
  a: BattleCard,
  b: BattleCard,
  energyA: number,
  energyB: number,
  outcome: RoundOutcome,
): AttackStep[] {
  const cards = [a, b];
  const energy = [energyA, energyB];
  const hp: [number, number] = [a.hp, b.hp];
  const steps: AttackStep[] = [];
  for (let k = 0; k < outcome.attacks; k++) {
    const attacker = (outcome.first + k) % 2;
    const defender = 1 - attacker;
    const heads = ((outcome.flips >> k) & 1) === 1;
    const damage = hitDamage(
      cards[attacker],
      cards[defender],
      energy[attacker],
      heads,
    );
    hp[defender] = Math.max(0, hp[defender] - damage);
    steps.push({
      attacker,
      heads,
      damage,
      hp: [hp[0], hp[1]],
      superEffective: cards[defender].weakness === cards[attacker].ptype,
      resisted: cards[defender].resistance === cards[attacker].ptype,
    });
  }
  return steps;
}
