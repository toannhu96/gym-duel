// Gym Duel scan server.
//   POST /api/scan      { image: <base64>, mediaType }  -> { reading, candidates }
//   GET  /api/search?q=                                 -> { cards }
//   POST /api/register  { owner, cardId }               -> { tx }  (registrar-signed)
//   POST /api/starter   { owner }                       -> { tx }  (three starter cards)
//   GET  /api/health
import { createServer } from "node:http";
import { PublicKey } from "@solana/web3.js";
import { buildRegisterTx, loadRegistrar, PROGRAM_ID } from "./chain.mjs";
import { cardById, cards, matchCards, searchCards } from "./match.mjs";
import { readCard, ScanError } from "./scan.mjs";

const PORT = Number(process.env.PORT ?? 8787);
const MAX_BODY_BYTES = 8 * 1024 * 1024;
// One of each starter type, so a new wallet can play straight away.
const STARTERS = ["base1-46", "base1-63", "base1-44"];

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "too_large", "That photo is too large (8 MB max).");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "bad_json", "Request body must be JSON.");
  }
}

function ownerOf(body) {
  try {
    return new PublicKey(body.owner).toBase58();
  } catch {
    throw new HttpError(400, "bad_owner", "owner must be a wallet address.");
  }
}

const routes = {
  "GET /api/health": async () => ({
    ok: true,
    program: PROGRAM_ID.toBase58(),
    cards: cards.length,
    registrar: loadRegistrar()?.publicKey.toBase58() ?? null,
  }),

  "GET /api/search": async (_req, url) => ({ cards: searchCards(url.searchParams.get("q") ?? "") }),

  "POST /api/scan": async (req) => {
    const body = await readJson(req);
    if (typeof body.image !== "string" || body.image.length === 0) {
      throw new HttpError(400, "bad_image", "Send the photo as base64 in `image`.");
    }
    try {
      const reading = await readCard(body.image, body.mediaType);
      return { reading, candidates: matchCards(reading) };
    } catch (error) {
      if (error instanceof ScanError) {
        const status = error.code === "scan_unavailable" ? 503 : 422;
        throw new HttpError(status, error.code, error.message);
      }
      throw error;
    }
  },

  "POST /api/register": async (req) => {
    const body = await readJson(req);
    const owner = ownerOf(body);
    const card = cardById.get(body.cardId);
    if (!card) throw new HttpError(404, "unknown_card", "That card is not in the database.");
    return buildRegisterTx(owner, [card]);
  },

  "POST /api/starter": async (req) => {
    const body = await readJson(req);
    return buildRegisterTx(ownerOf(body), STARTERS.map((id) => cardById.get(id)));
  },
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const send = (status, payload) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    });
    res.end(JSON.stringify(payload));
  };
  if (req.method === "OPTIONS") return send(204, {});
  const handler = routes[`${req.method} ${url.pathname}`];
  if (!handler) return send(404, { error: "not_found", message: "No such route." });
  try {
    send(200, await handler(req, url));
  } catch (error) {
    if (error instanceof HttpError) return send(error.status, { error: error.code, message: error.message });
    console.error(error);
    send(500, { error: "server_error", message: "The scan server hit an error." });
  }
}).listen(PORT, () => console.log(`Gym Duel scan server on :${PORT}, program ${PROGRAM_ID.toBase58()}`));
