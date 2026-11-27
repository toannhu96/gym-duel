import { useEffect, useState } from "react";
import { ATTACK_STEP_MS, useDuel, type GameMode, type ResultView } from "../hooks/useDuel";
import type { GameAccount } from "../lib/duel";
import { hitDamage, type BattleCard, type CardInfo } from "../lib/cards";
import { FEE_BPS, MAX_ENERGY_PER_ROUND, MATCH_ENERGY } from "../lib/config";
import { shortKey } from "../lib/wallet";
import CardTile from "./CardTile";
import ShareCard from "./ShareCard";
import ActivityLog from "./ActivityLog";
import TopUp from "./TopUp";
import Withdraw from "./Withdraw";

interface Props {
  mode: GameMode;
  onHome: () => void;
  onPlayAgain: () => void;
}

type TeamInfo = (CardInfo | undefined)[][] | null;

const teamsOf = (game: GameAccount, mySide: number) => ({
  mine: mySide === 0 ? game.team1 : game.team2,
  theirs: mySide === 0 ? game.team2 : game.team1,
});

export default function GamePage({ mode, onHome, onPlayAgain }: Props) {
  const m = useDuel(mode);
  const [airdropMsg, setAirdropMsg] = useState<string | null>(null);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const staked = m.stakeSol > 0;
  const payout = m.potSol - (m.potSol * FEE_BPS) / 10_000;
  const opponentName = m.role === "solo" ? "Gym Leader" : "Opponent";

  const shortfall = Math.max(0, m.fundNeededSol - (m.balance ?? 0));
  const topUpDefault = Math.max(0.01, Math.ceil((shortfall + 0.005) * 1000) / 1000);

  const copyAddress = () => {
    if (m.myAddress) navigator.clipboard?.writeText(m.myAddress).catch(() => {});
  };

  const requestDrop = async () => {
    setAirdropMsg("Requesting airdrop…");
    try {
      await m.airdrop();
      setAirdropMsg("Airdrop received.");
    } catch {
      setAirdropMsg("The devnet faucet refused. Try faucet.solana.com instead.");
    }
  };

  const inMatch = [
    "pick",
    "submitting",
    "waiting",
    "revealing",
    "round-over",
    "done",
  ].includes(m.phase);

  return (
    <div className="page game">
      <header className="game-header">
        <button className="btn btn-ghost brand-home" onClick={onHome}>
          <img src="/favicon.svg" alt="" width={26} height={26} />
          Home
        </button>
        {m.myAddress && (
          <div className="wallet-area">
            <button className="wallet-badge" onClick={copyAddress} title={m.myAddress}>
              {shortKey(m.myAddress)}
              {m.balance !== null && (
                <span className="wallet-balance">{m.balance.toFixed(3)} SOL</span>
              )}
            </button>
            <button
              className="btn btn-ghost withdraw-link"
              onClick={() => setShowWithdraw(true)}
            >
              Withdraw
            </button>
          </div>
        )}
      </header>

      {m.gameIdStr && (
        <div className="pot-banner">
          {staked ? (
            <>
              Stake <strong>{m.stakeSol} SOL</strong> each · winner takes{" "}
              <strong>{payout.toFixed(4)} SOL</strong>
            </>
          ) : (
            "Free play"
          )}
        </div>
      )}

      {inMatch && m.game && (
        <div className="score-banner">
          <Prizes label="You" won={m.myWins} target={m.game.targetWins} />
          {!m.matchOver && <span className="score-round">Round {m.round}</span>}
          <Prizes label={opponentName} won={m.theirWins} target={m.game.targetWins} />
        </div>
      )}

      {showWithdraw && (
        <Withdraw
          balance={m.balance}
          onWithdraw={m.withdraw}
          onClose={() => setShowWithdraw(false)}
        />
      )}

      <main className="game-main">
        {m.phase === "loading" && (
          <div className="center-state">
            <p className="status-line pulse">Loading the match…</p>
          </div>
        )}

        {m.phase === "needs-funds" && (
          <div className="card fund-card">
            <h3>Add funds to your game wallet</h3>
            <p>
              This match needs about {m.fundNeededSol.toFixed(3)} SOL in the
              wallet kept in this browser (devnet).
            </p>
            <code className="address" onClick={copyAddress} title="Tap to copy">
              {m.myAddress}
            </code>
            <div className="fund-row">
              <span className="fund-balance">
                Balance: {(m.balance ?? 0).toFixed(4)} SOL
              </span>
              <button className="btn btn-secondary" onClick={requestDrop}>
                Request devnet airdrop
              </button>
            </div>
            {airdropMsg && <p className="fund-msg">{airdropMsg}</p>}
            <div className="fund-divider">or top up from your wallet</div>
            {m.myAddress && <TopUp address={m.myAddress} defaultSol={topUpDefault} />}
            <p className="fund-msg">The match continues once the funds arrive.</p>
          </div>
        )}

        {m.phase === "confirm-join" && (
          <div className="card join-card">
            <h3>You have been challenged</h3>
            <p>
              {staked ? (
                <>
                  Joining stakes <strong>{m.stakeSol} SOL</strong>. The winner
                  takes <strong>{payout.toFixed(4)} SOL</strong>.
                </>
              ) : (
                "This is a free match with no SOL at stake."
              )}
            </p>
            <p className="fund-msg">
              You play with the team saved on your home screen, or three
              starter cards if you have none yet.
            </p>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={m.confirmJoin}>
                {staked ? `Join and stake ${m.stakeSol} SOL` : "Join the match"}
              </button>
              <button className="btn btn-ghost" onClick={onHome}>
                Not now
              </button>
            </div>
          </div>
        )}

        {m.phase === "error" && (
          <div className="card error-card">
            <h3>Something went wrong</h3>
            <p>{m.error}</p>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={onPlayAgain}>
                Start a new match
              </button>
              <button className="btn btn-secondary" onClick={onHome}>
                Home
              </button>
            </div>
          </div>
        )}

        {m.phase === "setting-up" && (
          <p className="status-line pulse">Setting up the match on-chain…</p>
        )}

        {m.phase === "waiting-opponent" && (
          <>
            <p className="status-line pulse">Waiting for your friend to join…</p>
            {m.shareUrl && <ShareCard url={m.shareUrl} />}
            <button className="btn btn-ghost" onClick={m.cancelMatch}>
              {staked ? "Cancel and get your stake back" : "Cancel the match"}
            </button>
            {m.error && <p className="fund-msg">{m.error}</p>}
          </>
        )}

        {m.phase === "cancelled" && (
          <div className="card done-card">
            <h3>Match cancelled</h3>
            <p className="status-line">
              {m.role === "joiner"
                ? "The host cancelled this match before anyone joined. Ask them for a new invite."
                : staked
                  ? `Nobody joined, so your ${m.stakeSol} SOL stake was refunded.`
                  : "Nobody joined, so the match was closed."}
            </p>
            <div className="btn-row">
              {m.role !== "joiner" && (
                <button className="btn btn-primary" onClick={onPlayAgain}>
                  Start a new match
                </button>
              )}
              <button className="btn btn-ghost" onClick={onHome}>
                Home
              </button>
            </div>
          </div>
        )}

        {(m.phase === "pick" || m.phase === "submitting") && m.game && (
          <PickBoard
            game={m.game}
            mySide={m.mySide}
            teamInfo={m.teamInfo}
            opponentName={opponentName}
            opponentLocked={m.opponentLocked}
            submitting={m.phase === "submitting"}
            onLock={m.pick}
          />
        )}

        {m.phase === "waiting" && m.game && (
          <div className="card waiting-card">
            <p className="status-line pulse">
              {m.game.pending
                ? "Both picks are in. Flipping the coins…"
                : `Your pick is locked. Waiting for ${opponentName.toLowerCase()}'s pick…`}
            </p>
            {m.myPick && (
              <div className="locked-pick">
                <CardTile
                  compact
                  stats={teamsOf(m.game, m.mySide).mine[m.myPick.card]}
                  info={m.teamInfo?.[m.mySide]?.[m.myPick.card]}
                />
                <span>{m.myPick.energy} Energy attached</span>
              </div>
            )}
            {m.canClaimForfeit && (
              <button className="btn btn-primary" onClick={m.claimForfeit}>
                Opponent timed out: claim the match
              </button>
            )}
            {m.error && <p className="fund-msg">{m.error}</p>}
          </div>
        )}

        {(m.phase === "revealing" || m.phase === "round-over" || m.phase === "done") &&
          m.game &&
          m.result && (
            <Replay
              key={`${m.round}-${m.myWins}-${m.theirWins}`}
              game={m.game}
              result={m.result}
              teamInfo={m.teamInfo}
              opponentName={opponentName}
            />
          )}

        {m.phase === "round-over" && (
          <p className="status-line pulse">Next round starting…</p>
        )}

        {m.phase === "done" && (
          <div className="card done-card">
            <h3 className={m.wonMatch ? "outcome-win" : "outcome-lose"}>
              {m.wonMatch ? "You won the duel" : "You lost the duel"}
            </h3>
            <p className="status-line">
              {m.settled
                ? staked
                  ? m.wonMatch
                    ? `${payout.toFixed(4)} SOL was paid to your game wallet.`
                    : "The pot was paid to the winner."
                  : "The result is settled on Solana."
                : staked
                  ? m.wonMatch
                    ? "Settle the match to collect the pot."
                    : "Settle the match to close it on Solana."
                  : "Settle to record the result on Solana."}
            </p>
            {m.error && <p className="fund-msg">{m.error}</p>}
            <div className="btn-row">
              {!m.settled ? (
                <button className="btn btn-primary" onClick={m.settle}>
                  {staked && m.wonMatch ? "Settle and collect the pot" : "Settle the match"}
                </button>
              ) : (
                <button className="btn btn-primary" onClick={onPlayAgain}>
                  Play again
                </button>
              )}
              <button className="btn btn-ghost" onClick={onHome}>
                Home
              </button>
            </div>
          </div>
        )}

        <ActivityLog entries={m.log} erTxUrl={m.erExplorerUrl} />
      </main>
    </div>
  );
}

function Prizes({ label, won, target }: { label: string; won: number; target: number }) {
  return (
    <span className="prizes" aria-label={`${label}: ${won} of ${target} badges`}>
      <span className="score-label">{label}</span>
      {Array.from({ length: target }, (_, i) => (
        <i key={i} className={`prize ${i < Math.min(won, target) ? "prize-on" : ""}`} />
      ))}
    </span>
  );
}

interface PickBoardProps {
  game: GameAccount;
  mySide: number;
  teamInfo: TeamInfo;
  opponentName: string;
  opponentLocked: boolean;
  submitting: boolean;
  onLock: (pick: { card: number; energy: number }) => void;
}

/** Choose one unused card and how much Energy to attach, then lock it in. */
function PickBoard({
  game,
  mySide,
  teamInfo,
  opponentName,
  opponentLocked,
  submitting,
  onLock,
}: PickBoardProps) {
  const { mine, theirs } = teamsOf(game, mySide);
  const theirSide = 1 - mySide;
  const isUsed = (side: number, i: number) => (game.used[side] & (1 << i)) !== 0;
  const myEnergy = game.energy[mySide];
  const [card, setCard] = useState<number | null>(null);
  const [energy, setEnergy] = useState(0);
  const maxEnergy = Math.min(MAX_ENERGY_PER_ROUND, myEnergy);
  const attached = Math.min(energy, maxEnergy);

  return (
    <div className="board">
      <section>
        <div className="section-head">
          <h2>{opponentName}'s team</h2>
          <span className="section-meta">
            {game.energy[theirSide]} of {MATCH_ENERGY} Energy left
            {opponentLocked ? " · pick locked" : ""}
          </span>
        </div>
        <div className="card-grid">
          {theirs.map((stats, i) => (
            <CardTile
              key={i}
              compact
              stats={stats}
              info={teamInfo?.[theirSide]?.[i]}
              dimmed={isUsed(theirSide, i)}
              badge={isUsed(theirSide, i) ? "Played" : undefined}
            />
          ))}
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>Who will you send out?</h2>
          <span className="section-meta">
            {myEnergy} of {MATCH_ENERGY} Energy left
          </span>
        </div>
        <div className="card-grid">
          {mine.map((stats, i) => (
            <CardTile
              key={i}
              stats={stats}
              info={teamInfo?.[mySide]?.[i]}
              dimmed={isUsed(mySide, i)}
              badge={isUsed(mySide, i) ? "Played" : undefined}
              selected={card === i}
              onClick={isUsed(mySide, i) || submitting ? undefined : () => setCard(i)}
            />
          ))}
        </div>
      </section>

      <section className="card lock-card">
        <div className="energy-row">
          <span id="energy-label">Energy to attach (+20 damage each)</span>
          <div className="stepper" role="group" aria-labelledby="energy-label">
            <button
              className="btn btn-ghost"
              onClick={() => setEnergy(Math.max(0, attached - 1))}
              disabled={attached === 0 || submitting}
              aria-label="Less Energy"
            >
              −
            </button>
            <output>{attached}</output>
            <button
              className="btn btn-ghost"
              onClick={() => setEnergy(Math.min(maxEnergy, attached + 1))}
              disabled={attached >= maxEnergy || submitting}
              aria-label="More Energy"
            >
              +
            </button>
          </div>
        </div>

        {card !== null && (
          <ul className="preview">
            {theirs.map((foe, i) =>
              isUsed(theirSide, i) ? null : (
                <li key={i}>
                  <span>vs {teamInfo?.[theirSide]?.[i]?.name ?? `card ${i + 1}`}</span>
                  <span>
                    you hit <b>{hitDamage(mine[card], foe, attached, false)}</b> of{" "}
                    {foe.hp} HP · {speedNote(mine[card], foe)}
                  </span>
                </li>
              ),
            )}
          </ul>
        )}

        <button
          className="btn btn-primary"
          disabled={card === null || submitting}
          onClick={() => card !== null && onLock({ card, energy: attached })}
        >
          {submitting
            ? "Locking your pick…"
            : card === null
              ? "Choose a card"
              : `Go, ${(teamInfo?.[mySide]?.[card]?.name ?? "this card").toUpperCase()}!`}
        </button>
        <p className="team-hint">
          Your pick stays hidden until both players have locked. A heads coin
          flip adds bonus damage to an attack.
        </p>
      </section>
    </div>
  );
}

const speedNote = (mine: BattleCard, foe: BattleCard) =>
  mine.retreat < foe.retreat
    ? "you attack first"
    : mine.retreat > foe.retreat
      ? "they attack first"
      : "coin flip for first attack";

interface ReplayProps {
  game: GameAccount;
  result: ResultView;
  teamInfo: TeamInfo;
  opponentName: string;
}

/** Plays the resolved round back one attack at a time. */
function Replay({ game, result, teamInfo, opponentName }: ReplayProps) {
  const { mine, theirs } = teamsOf(game, result.mySide);
  const theirSide = 1 - result.mySide;
  const myCard = mine[result.myPick.card];
  const theirCard = theirs[result.theirPick.card];
  const total = result.steps.length;
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (shown >= total) return;
    const t = window.setTimeout(() => setShown((s) => s + 1), ATTACK_STEP_MS);
    return () => window.clearTimeout(t);
  }, [shown, total]);

  if (result.forfeit) {
    return (
      <div className="card replay">
        <h3 className={result.won ? "outcome-win" : "outcome-lose"}>
          {result.won ? "Your opponent ran out of time" : "You ran out of time"}
        </h3>
        <p className="status-line">
          {result.won
            ? "They did not lock a pick in time, so the match is yours."
            : "You did not lock a pick in time, so the match went to your opponent."}
        </p>
      </div>
    );
  }

  const step = shown > 0 ? result.steps[shown - 1] : null;
  const hpNow = step ? step.hp : [game.team1[game.picks[0].card].hp, game.team2[game.picks[1].card].hp];
  const myHp = hpNow[result.mySide];
  const theirHp = hpNow[theirSide];
  const finished = shown >= total;
  const iAttacked = step ? step.attacker === result.mySide : false;

  const myInfo = teamInfo?.[result.mySide]?.[result.myPick.card];
  const theirInfo = teamInfo?.[theirSide]?.[result.theirPick.card];
  const myName = (myInfo?.name ?? "your Pokémon").toUpperCase();
  const theirName = (theirInfo?.name ?? "their Pokémon").toUpperCase();
  const foe = `${opponentName}'s ${theirName}`;

  // Battle text in the style of the games, built from the program's replay.
  let message: string;
  if (!step) {
    message = `${opponentName} sent out ${theirName}! Go, ${myName}!`;
  } else {
    const attacker = iAttacked ? myName : foe;
    const attack = (iAttacked ? myInfo : theirInfo)?.attack ?? "an attack";
    const bonus = (iAttacked ? myCard : theirCard).flipBonus;
    message = `${attacker} used ${attack}!`;
    if (step.heads && bonus > 0) message += ` Heads: +${bonus}!`;
    if (step.superEffective) message += " It's super effective!";
    else if (step.resisted) message += " It's not very effective…";
    message += ` (${step.damage} damage)`;
    if (finished && result.knockout) {
      message += ` ${iAttacked ? foe : myName} fainted!`;
    }
  }

  return (
    <div className="card replay">
      <div className="battlefield">
        <div className="combatant foe">
          <HpBox name={theirName} owner={opponentName} stats={theirCard} hp={theirHp} energy={result.theirPick.energy} />
          <div className={`mon ${step && iAttacked ? "mon-hit" : ""} ${theirHp === 0 ? "mon-fainted" : ""}`}>
            <CardTile compact stats={theirCard} info={theirInfo} />
          </div>
        </div>
        <div className="combatant ally">
          <div className={`mon ${step && !iAttacked ? "mon-hit" : ""} ${myHp === 0 ? "mon-fainted" : ""}`}>
            <CardTile compact stats={myCard} info={myInfo} />
          </div>
          <HpBox name={myName} owner="You" stats={myCard} hp={myHp} energy={result.myPick.energy} />
        </div>
      </div>

      <div className="dialog" role="status">
        <p>{message}</p>
        {!finished && <span className="dialog-next" aria-hidden>▼</span>}
      </div>
      <p className="replay-count">
        Attack {Math.min(shown, total)} of {total}
      </p>

      {finished && (
        <h3 className={result.won ? "outcome-win" : "outcome-lose"}>
          {result.won
            ? result.knockout
              ? "Knockout. You win a badge."
              : "You had more HP left. You win a badge."
            : result.knockout
              ? `Knocked out. ${opponentName} wins a badge.`
              : `${opponentName} had more HP left and wins a badge.`}
        </h3>
      )}
    </div>
  );
}

/** The game-style status box: name, HP bar that turns yellow then red, Energy. */
function HpBox({
  name,
  owner,
  stats,
  hp,
  energy,
}: {
  name: string;
  owner: string;
  stats: BattleCard;
  hp: number;
  energy: number;
}) {
  const share = hp / stats.hp;
  const level = share > 0.5 ? "hp-high" : share > 0.2 ? "hp-mid" : "hp-low";
  return (
    <div className="hp-box">
      <div className="hp-box-head">
        <span className="hp-name">{name}</span>
        <span className="hp-owner">{owner}</span>
      </div>
      <div className="hp-row">
        <span className="hp-tag">HP</span>
        <div className="hp-track" aria-label={`${hp} of ${stats.hp} HP`}>
          <div className={`hp-fill ${level}`} style={{ width: `${share * 100}%` }} />
        </div>
      </div>
      <div className="hp-box-foot">
        <span className="hp-text">
          {hp}/{stats.hp}
        </span>
        <span className="hp-energy" aria-label={`${energy} Energy attached`}>
          {"⚡".repeat(energy) || "no Energy"}
        </span>
      </div>
    </div>
  );
}
