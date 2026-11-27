// Read a photographed Pokémon card with Claude vision and return what is printed on it.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const CardReading = z.object({
  is_pokemon_card: z.boolean(),
  name: z.string(),
  hp: z.number().int().nullable(),
  number: z.string().nullable(),
  set_total: z.number().int().nullable(),
});

const PROMPT = `This photo should show one Pokémon Trading Card Game card. Read what is printed on it.

- name: the Pokémon's name exactly as printed at the top of the card, including suffixes such as "ex", "V" or "VMAX". Give the English name if the card is in another language and you recognise the Pokémon.
- hp: the HP number printed at the top right, or null if you cannot read it.
- number: the collector number printed at the bottom of the card, the part before the slash (for "4/102" give "4"), or null if you cannot read it.
- set_total: the part after the slash (for "4/102" give 102), or null if there is no slash or you cannot read it.
- is_pokemon_card: false if the photo is not a Pokémon TCG Pokémon card (for example a Trainer or Energy card, another game, or no card at all). In that case put an empty string in name.

Report only what you can see. Do not guess a number you cannot read.`;

const MODEL = process.env.SCAN_MODEL ?? "claude-opus-5-5";
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

let client;

/** Thrown for problems the player can fix by taking another photo. */
export class ScanError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export async function readCard(imageBase64, mediaType) {
  if (!MEDIA_TYPES.has(mediaType)) {
    throw new ScanError("bad_image", "Use a JPEG, PNG or WebP photo.");
  }
  // Keys that are not scoped to one workspace must name it on every request.
  client ??= new Anthropic(
    process.env.ANTHROPIC_WORKSPACE_ID
      ? { defaultHeaders: { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID } }
      : {},
  );

  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      // Reading a few fields off a card needs little deliberation.
      output_config: { effort: "low", format: zodOutputFormat(CardReading) },
      // If a safety classifier declines the request, re-run it on the default fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    });
  } catch (error) {
    // Bad or mis-scoped credentials (wrong key, workspace or permissions) are
    // a server setup problem: the app falls back to searching by name.
    if (
      error instanceof Anthropic.AuthenticationError ||
      error instanceof Anthropic.PermissionDeniedError ||
      error instanceof Anthropic.NotFoundError
    ) {
      console.error("scan unavailable:", error.message);
      throw new ScanError("scan_unavailable", "The scanner's Claude credentials are not set up correctly.");
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new ScanError("busy", "The scanner is busy. Try again in a moment.");
    }
    if (error instanceof Anthropic.BadRequestError) {
      throw new ScanError("bad_image", "That photo could not be read. Try another one.");
    }
    // No usable credentials or no route to the API: the request never got a
    // response. The app falls back to searching by name.
    if (error instanceof Anthropic.APIConnectionError || !(error instanceof Anthropic.APIError)) {
      console.error("scan unavailable:", error);
      throw new ScanError("scan_unavailable", "The scanner cannot reach Claude right now.");
    }
    throw error;
  }

  if (response.stop_reason === "refusal") {
    throw new ScanError("unreadable", "The scanner would not read that photo. Try another one.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new ScanError("unreadable", "The scanner ran out of room reading that photo. Try again.");
  }
  const text = response.content.find((block) => block.type === "text")?.text;
  let reading;
  try {
    reading = CardReading.parse(JSON.parse(text ?? ""));
  } catch {
    throw new ScanError("unreadable", "The scanner returned something unexpected. Try again.");
  }
  if (!reading.is_pokemon_card || reading.name.trim() === "") {
    throw new ScanError("not_a_card", "That does not look like a Pokémon card. Try a clearer photo.");
  }
  return reading;
}
