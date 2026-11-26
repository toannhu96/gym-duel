// Turn what the scanner read off a card into ranked candidates from the card database.
import { readFileSync } from "node:fs";

export const cards = JSON.parse(
  readFileSync(new URL("../src/data/cards.json", import.meta.url), "utf8"),
);
export const cardById = new Map(cards.map((c) => [c.id, c]));

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Edit distance, for names the scanner misread by a letter or two. */
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

function nameScore(read, name) {
  if (!read) return 0;
  if (read === name) return 60;
  if (name.startsWith(read) || read.startsWith(name)) return 45;
  if (name.includes(read) || read.includes(name)) return 35;
  const d = distance(read, name);
  const allowed = Math.max(1, Math.floor(name.length / 4));
  return d <= allowed ? 40 - d * 8 : 0;
}

/**
 * Rank cards against a scan. The collector number plus set size identifies a
 * printing almost uniquely, so those weigh as much as the name.
 */
export function matchCards(scan, limit = 3) {
  const read = norm(scan.name);
  const number = norm(scan.number).replace(/^0+(?=\d)/, "");
  const scored = [];
  for (const card of cards) {
    const byName = nameScore(read, norm(card.name));
    const sameNumber = number !== "" && norm(card.number) === number;
    if (byName === 0 && !sameNumber) continue;
    let score = byName;
    if (sameNumber) score += 25;
    if (sameNumber && scan.set_total && card.total === scan.set_total) score += 25;
    if (scan.hp && card.hp === scan.hp) score += 10;
    scored.push({ card, score });
  }
  scored.sort((a, b) => b.score - a.score || a.card.id.localeCompare(b.card.id));
  return scored.slice(0, limit).map(({ card, score }) => ({ ...card, score }));
}

/** Plain name search, for the manual fallback. */
export function searchCards(query, limit = 12) {
  const q = norm(query);
  if (q.length < 2) return [];
  return cards
    .map((card) => ({ card, score: nameScore(q, norm(card.name)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.card.id.localeCompare(b.card.id))
    .slice(0, limit)
    .map((x) => x.card);
}
