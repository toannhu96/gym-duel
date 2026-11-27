import { useCallback, useEffect, useMemo, useState } from "react";
import { DuelClient, type OwnedCard } from "../lib/duel";
import { cardInfo, teamCost, TYPE_NAMES, typeColor, type CardInfo } from "../lib/cards";
import { loadSavedTeam } from "../hooks/useDuel";
import {
  getSolBalance,
  loadOrCreateKeypair,
  requestAirdrop,
  shortKey,
} from "../lib/wallet";
import {
  AIRDROP_SOL,
  DEFAULT_STAKE_SOL,
  FEE_BPS,
  MAX_CARDS_PER_WALLET,
  PLAYER_STORAGE_KEY,
  STAKE_PRESETS_SOL,
  TEAM_BUDGET,
  TEAM_SIZE,
  TEAM_STORAGE_KEY,
} from "../lib/config";
import CardTile from "./CardTile";
import ScanSheet from "./ScanSheet";
import TopUp from "./TopUp";

interface Props {
  onStart: (kind: "solo" | "host", stakeSol: number, team: string[]) => void;
}

/** Rent for one card record, with headroom. */
const CARD_RENT_SOL = 0.003;

export default function Home({ onStart }: Props) {
  const client = useMemo(
    () => new DuelClient(loadOrCreateKeypair(PLAYER_STORAGE_KEY)),
    [],
  );
  const [binder, setBinder] = useState<OwnedCard[] | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [team, setTeam] = useState<string[]>(loadSavedTeam);
  const [stake, setStake] = useState(DEFAULT_STAKE_SOL);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showFunding, setShowFunding] = useState(false);

  const refresh = useCallback(async () => {
    const [cards, bal] = await Promise.all([
      client.fetchBinder().catch(() => null),
      getSolBalance(client.baseConnection, client.publicKey).catch(() => null),
    ]);
    if (cards) setBinder(cards);
    else setNotice("Your binder could not be loaded. Check your connection and reload.");
    setBalance(bal);
  }, [client]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Drop saved team entries that are no longer in the binder.
  useEffect(() => {
    if (!binder) return;
    const owned = new Set(binder.map((c) => c.id));
    setTeam((t) => {
      const kept = t.filter((id) => owned.has(id));
      return kept.length === t.length ? t : kept;
    });
  }, [binder]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TEAM_STORAGE_KEY, JSON.stringify(team));
    } catch {
      // the team simply is not remembered next time
    }
  }, [team]);

  const selected = (binder ?? []).filter((c) => team.includes(c.id));
  const cost = teamCost(selected.map((c) => c.card));
  const teamReady = selected.length === TEAM_SIZE && cost <= TEAM_BUDGET;
  const overBudget = cost > TEAM_BUDGET;

  const toggle = (id: string) =>
    setTeam((t) =>
      t.includes(id)
        ? t.filter((x) => x !== id)
        : t.length < TEAM_SIZE
          ? [...t, id]
          : t,
    );

  const needFunds = (sol: number) => {
    if (balance !== null && balance >= sol) return false;
    setShowFunding(true);
    setNotice(
      `Your game wallet needs about ${sol.toFixed(3)} SOL for this. Add funds below.`,
    );
    return true;
  };

  const addCard = async (card: CardInfo) => {
    if (needFunds(CARD_RENT_SOL)) {
      throw new Error("Add funds to your game wallet first, then try again.");
    }
    await client.registerCard(card.id);
    await refresh();
  };

  const takeStarters = async () => {
    if (needFunds(CARD_RENT_SOL * 3)) return;
    setBusy(true);
    setNotice(null);
    try {
      await client.registerStarters();
      await refresh();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "The starter cards could not be added.");
    } finally {
      setBusy(false);
    }
  };

  const airdrop = async () => {
    setNotice("Requesting a devnet airdrop…");
    try {
      await requestAirdrop(client.baseConnection, client.publicKey, AIRDROP_SOL);
      setNotice("Airdrop received.");
      await refresh();
    } catch {
      setNotice("The devnet faucet refused. Use faucet.solana.com or top up from your wallet.");
    }
  };

  const pot = stake * 2;
  const payout = pot - (pot * FEE_BPS) / 10_000;
  const address = client.publicKey.toBase58();

  return (
    <div className="page home">
      <header className="home-top">
        <span className="brand">
          <img src="/logo.svg" alt="" width={38} height={38} />
          GYM DUEL
        </span>
        <button
          className="wallet-badge"
          onClick={() => setShowFunding((s) => !s)}
          title={address}
        >
          {shortKey(address)}
          <span className="wallet-balance">
            {balance === null ? "…" : `${balance.toFixed(3)} SOL`}
          </span>
        </button>
      </header>

      <main className="home-main">
        <section className="intro">
          <div className="arena-floor" aria-hidden />
          <span className="eyebrow">Solana devnet gym · stakes in SOL</span>
          <h1 className="title">
            Scan your cards. Stake SOL.{" "}
            <span className="title-hot">Take the gym.</span>
          </h1>
          <p className="subtitle">
            Pick three cards. Each round you and your opponent secretly send one
            into the arena; type matchups and coin flips decide it. First to
            two badges wins the pot.
          </p>
          <ul className="rule-chips">
            <li>3-card team</li>
            <li>First to 2 badges</li>
            <li>Winner takes 97%</li>
          </ul>
          <div className="type-orbs" aria-hidden>
            {TYPE_NAMES.map((t, i) => (
              <span key={t} className="type-orb" style={{ background: typeColor(i) }} title={t} />
            ))}
          </div>
        </section>

        {showFunding && (
          <section className="card fund-card">
            <h3>Your game wallet</h3>
            <p>
              You play from a wallet kept in this browser. It pays for stakes
              and for adding cards. This build runs on Solana devnet.
            </p>
            <code
              className="address"
              onClick={() => navigator.clipboard?.writeText(address).catch(() => {})}
              title="Tap to copy"
            >
              {address}
            </code>
            <div className="fund-row">
              <span className="fund-balance">
                Balance: {(balance ?? 0).toFixed(4)} SOL
              </span>
              <button className="btn btn-secondary" onClick={airdrop}>
                Request devnet airdrop
              </button>
            </div>
            <div className="fund-divider">or top up from your wallet</div>
            <TopUp address={address} defaultSol={0.2} />
            <button className="btn btn-ghost" onClick={refresh}>
              Refresh balance
            </button>
          </section>
        )}

        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}

        <section className="binder">
          <div className="section-head">
            <h2>Your binder</h2>
            <span className="section-meta">
              {binder ? `${binder.length} of ${MAX_CARDS_PER_WALLET} cards` : "Loading…"}
            </span>
          </div>

          {binder && binder.length === 0 && (
            <div className="card empty-binder">
              <p>
                Your binder is empty. Scan a Pokémon card you own, or start
                with three starter cards.
              </p>
            </div>
          )}

          {binder && binder.length > 0 && (
            <>
              <p className="team-hint">
                Tap three cards for your team. Stronger cards cost more, and a
                team can cost {TEAM_BUDGET} at most.
              </p>
              <div className="card-grid">
                {binder.map((c) => (
                  <CardTile
                    key={c.id}
                    stats={c.card}
                    info={cardInfo(c.id)}
                    selected={team.includes(c.id)}
                    dimmed={!team.includes(c.id) && team.length >= TEAM_SIZE}
                    onClick={() => toggle(c.id)}
                  />
                ))}
              </div>
            </>
          )}

          <div className="btn-row">
            <button className="btn btn-secondary" onClick={() => setScanning(true)}>
              Scan a card
            </button>
            {binder && binder.length < TEAM_SIZE && (
              <button className="btn btn-ghost" onClick={takeStarters} disabled={busy}>
                {busy ? "Adding starter cards…" : "Get three starter cards"}
              </button>
            )}
          </div>
        </section>

        <section className="card stake-card">
          <div className="section-head">
            <h2>Team</h2>
            <span className={`budget ${overBudget ? "budget-over" : ""}`}>
              {selected.length} of {TEAM_SIZE} cards · cost {cost} of {TEAM_BUDGET}
            </span>
          </div>
          {overBudget && (
            <p className="team-hint">
              This team costs too much. Swap a card for a cheaper one.
            </p>
          )}

          <p className="stake-sub">Stake per player</p>
          <div className="stake-presets">
            {STAKE_PRESETS_SOL.map((s) => (
              <button
                key={s}
                className={`stake-preset ${stake === s ? "selected" : ""}`}
                onClick={() => setStake(s)}
              >
                {s === 0 ? "Free" : `${s} SOL`}
              </button>
            ))}
          </div>
          <p className="stake-pot">
            {stake > 0 ? (
              <>
                Winner takes <strong>{payout.toFixed(4)} SOL</strong> (pot{" "}
                {pot.toFixed(3)}, 3% fee)
              </>
            ) : (
              "Free play: no SOL at stake"
            )}
          </p>

          <div className="play-buttons">
            <button
              className="btn btn-primary"
              disabled={!teamReady}
              onClick={() => onStart("solo", stake, team)}
            >
              Battle the Gym Leader
            </button>
            <button
              className="btn btn-secondary"
              disabled={!teamReady}
              onClick={() => onStart("host", stake, team)}
            >
              Challenge a friend
            </button>
          </div>
          {!teamReady && !overBudget && (
            <p className="team-hint">Choose three cards to play.</p>
          )}
          {stake > 0 && (
            <p className="team-hint">
              Against the Gym Leader you put up both stakes and get its share
              back when the match is settled.
            </p>
          )}
        </section>
      </main>

      {scanning && binder && (
        <ScanSheet
          ownedIds={new Set(binder.map((c) => c.id))}
          binderFull={binder.length >= MAX_CARDS_PER_WALLET}
          onAdd={addCard}
          onClose={() => setScanning(false)}
        />
      )}

      <footer className="footer">
        Hidden picks on a MagicBlock Private Ephemeral Rollup, coin flips from
        MagicBlock VRF. Card data from the open pokemon-tcg-data project. Not
        affiliated with Nintendo or The Pokémon Company.
      </footer>
    </div>
  );
}
