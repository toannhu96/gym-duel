import { useMemo, useRef, useState } from "react";
import { ApiError, api } from "../lib/duel";
import { CARDS, toBattleCard, type CardInfo } from "../lib/cards";
import CardTile from "./CardTile";

interface Props {
  /** Ids already in the binder, so they cannot be added twice. */
  ownedIds: Set<string>;
  binderFull: boolean;
  /** Registers the card on-chain; rejects with a readable message. */
  onAdd: (card: CardInfo) => Promise<void>;
  onClose: () => void;
}

interface ScanResponse {
  reading: { name: string; number: string | null; hp: number | null };
  candidates: (CardInfo & { score: number })[];
}

const MAX_PHOTO_EDGE = 1400;

/** Downscale a photo so uploads stay small on mobile data. */
async function toJpegBase64(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

export default function ScanSheet({ ownedIds, binderFull, onAdd, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"scan" | "add" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [read, setRead] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<CardInfo[]>([]);
  const [query, setQuery] = useState("");

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return CARDS.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 12);
  }, [query]);

  const scan = async (file: File) => {
    setBusy("scan");
    setMessage(null);
    setRead(null);
    setCandidates([]);
    try {
      const image = await toJpegBase64(file);
      const res = await api<ScanResponse>("/api/scan", {
        image,
        mediaType: "image/jpeg",
      });
      const { name, number } = res.reading;
      setRead(number ? `${name}, number ${number}` : name);
      setCandidates(res.candidates);
      if (res.candidates.length === 0) {
        setMessage(
          "That card is not in the game's card list yet. Search by name below to check.",
        );
      }
    } catch (e) {
      setMessage(
        e instanceof ApiError && (e.code === "scan_unavailable" || e.code === "offline")
          ? "Scanning is not available right now. Search for your card by name below."
          : e instanceof Error
            ? e.message
            : "That photo could not be read. Try again.",
      );
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const add = async (card: CardInfo) => {
    setBusy("add");
    setMessage(null);
    try {
      await onAdd(card);
      setMessage(`${card.name} is in your binder.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The card could not be added.");
    } finally {
      setBusy(null);
    }
  };

  const list = (cards: CardInfo[]) => (
    <div className="scan-results">
      {cards.map((card) => {
        const owned = ownedIds.has(card.id);
        return (
          <div key={card.id} className="scan-result">
            <CardTile stats={toBattleCard(card)} info={card} compact />
            <div className="scan-result-side">
              <span className="scan-set">
                {card.set} · {card.number}/{card.total}
              </span>
              <button
                className="btn btn-primary"
                disabled={owned || binderFull || busy !== null}
                onClick={() => add(card)}
              >
                {owned ? "In binder" : "Add to binder"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="card scan-sheet"
        role="dialog"
        aria-label="Add a card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="scan-head">
          <h3>Add a card</h3>
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>

        {binderFull && (
          <p className="scan-note">Your binder is full (12 cards).</p>
        )}

        <input
          ref={fileRef}
          id="scan-photo"
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) scan(file);
          }}
        />
        <button
          className="btn btn-primary scan-shoot"
          disabled={busy !== null || binderFull}
          onClick={() => fileRef.current?.click()}
        >
          {busy === "scan" ? "Reading your card…" : "Take a photo of a card"}
        </button>
        <p className="scan-note">
          Lay the card flat in good light. The name and the number at the bottom
          need to be readable.
        </p>

        {read && <p className="scan-read">Read from the photo: {read}</p>}
        {message && (
          <p className="scan-message" role="status">
            {message}
          </p>
        )}
        {busy === "add" && <p className="scan-message">Adding to your binder…</p>}
        {candidates.length > 0 && list(candidates)}

        <label className="scan-search" htmlFor="scan-query">
          Or search by name
          <input
            id="scan-query"
            type="search"
            placeholder="Charizard"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {searchResults.length > 0 && list(searchResults)}
        {query.trim().length >= 2 && searchResults.length === 0 && (
          <p className="scan-note">No card with that name in the card list.</p>
        )}
      </div>
    </div>
  );
}
