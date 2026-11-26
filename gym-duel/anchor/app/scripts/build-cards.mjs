// Builds src/data/cards.json from the open PokemonTCG/pokemon-tcg-data repo.
// Usage: node scripts/build-cards.mjs [setId ...]
// Each card is reduced to the stats the on-chain battle uses.
import { writeFile } from "node:fs/promises";

const RAW = "https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master";
const DEFAULT_SETS = ["base1", "base2", "base3", "swsh1", "sv1", "sv3pt5"];
export const TYPES = [
  "Grass", "Fire", "Water", "Lightning", "Psychic", "Fighting",
  "Darkness", "Metal", "Dragon", "Fairy", "Colorless",
];
const NONE = 255;

const typeIndex = (name) => {
  const i = TYPES.indexOf(name);
  return i === -1 ? NONE : i;
};

export const cardCost = (hp, atk) => {
  const rating = hp + atk;
  if (rating <= 120) return 1;
  if (rating <= 220) return 2;
  if (rating <= 350) return 3;
  return 4;
};

/** Reduce one raw card to battle stats, or null if it cannot fight. */
export function normalize(raw, set) {
  if (raw.supertype !== "Pokémon") return null;
  const hp = Number.parseInt(raw.hp, 10);
  const ptype = typeIndex(raw.types?.[0]);
  if (!Number.isFinite(hp) || hp <= 0 || hp > 400 || ptype === NONE) return null;

  // Strongest attack by its printed number ("40+" and "30x" count as 40 and 30).
  let best = { name: "Struggle", damage: 0, text: "" };
  for (const attack of raw.attacks ?? []) {
    const damage = Number.parseInt(attack.damage, 10) || 0;
    if (damage > best.damage) best = { name: attack.name, damage, text: attack.text ?? "" };
  }
  const flip = /Flip a coin\. If heads, this attack does (\d+) more damage/i.exec(best.text);
  const atk = Math.min(best.damage, 400);

  return {
    id: raw.id,
    name: raw.name,
    set: set.name,
    number: raw.number,
    total: set.printedTotal,
    attack: best.name,
    ptype,
    hp,
    atk,
    flip: flip ? Math.min(Number(flip[1]), 100) : 20,
    weak: typeIndex(raw.weaknesses?.[0]?.type),
    resist: typeIndex(raw.resistances?.[0]?.type),
    retreat: Math.min(raw.convertedRetreatCost ?? 0, 5),
    cost: cardCost(hp, atk),
    img: raw.images?.small ?? "",
  };
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const wanted = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_SETS;
  const sets = await getJson(`${RAW}/sets/en.json`);
  const out = [];
  for (const id of wanted) {
    const set = sets.find((s) => s.id === id);
    if (!set) throw new Error(`unknown set ${id}`);
    const cards = await getJson(`${RAW}/cards/en/${id}.json`);
    const kept = cards.map((c) => normalize(c, set)).filter(Boolean);
    console.log(`${set.name}: ${kept.length} of ${cards.length} cards`);
    out.push(...kept);
  }
  const target = new URL("../src/data/cards.json", import.meta.url);
  await writeFile(target, JSON.stringify(out));
  console.log(`wrote ${out.length} cards`);
}
