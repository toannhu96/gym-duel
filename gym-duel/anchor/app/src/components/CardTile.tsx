import { useState } from "react";
import {
  NO_TYPE,
  typeColor,
  typeName,
  type BattleCard,
  type CardInfo,
} from "../lib/cards";

interface Props {
  stats: BattleCard;
  /** Database entry, when known: gives the name, attack name and art. */
  info?: CardInfo;
  selected?: boolean;
  dimmed?: boolean;
  /** Small label over the card, for example "Played". */
  badge?: string;
  compact?: boolean;
  onClick?: () => void;
}

/** One Pokémon card with the stats the battle uses. */
export default function CardTile({
  stats,
  info,
  selected,
  dimmed,
  badge,
  compact,
  onClick,
}: Props) {
  const [artFailed, setArtFailed] = useState(false);
  const color = typeColor(stats.ptype);
  const name = info?.name ?? `${typeName(stats.ptype)} Pokémon`;
  const classes = [
    "tcg",
    compact ? "tcg-compact" : "",
    selected ? "tcg-selected" : "",
    dimmed ? "tcg-dimmed" : "",
    onClick ? "tcg-button" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const body = (
    <>
      <div className="tcg-art" style={{ background: color }}>
        {info?.img && !artFailed ? (
          <img
            src={info.img}
            alt=""
            loading="lazy"
            onError={() => setArtFailed(true)}
          />
        ) : (
          <span className="tcg-art-fallback">{typeName(stats.ptype)}</span>
        )}
        {badge && <span className="tcg-badge">{badge}</span>}
      </div>
      <div className="tcg-body">
        <div className="tcg-name" title={name}>
          {name}
        </div>
        <div className="tcg-line">
          <span className="tcg-type" style={{ background: color }}>
            {typeName(stats.ptype)}
          </span>
          <span className="tcg-cost" aria-label={`Team cost ${stats.cost}`}>
            {"●".repeat(stats.cost)}
          </span>
        </div>
        <dl className="tcg-stats">
          <div>
            <dt>HP</dt>
            <dd>{stats.hp}</dd>
          </div>
          <div>
            <dt>ATK</dt>
            <dd>{stats.atk}</dd>
          </div>
          <div>
            <dt>Speed</dt>
            <dd>{5 - stats.retreat}</dd>
          </div>
        </dl>
        {!compact && (
          <div className="tcg-matchups">
            <span>
              Weak:{" "}
              <b>
                {stats.weakness === NO_TYPE ? "none" : typeName(stats.weakness)}
              </b>
            </span>
            <span>
              Resists:{" "}
              <b>
                {stats.resistance === NO_TYPE
                  ? "none"
                  : typeName(stats.resistance)}
              </b>
            </span>
          </div>
        )}
      </div>
    </>
  );

  return onClick ? (
    <button
      type="button"
      className={classes}
      onClick={onClick}
      aria-pressed={!!selected}
    >
      {body}
    </button>
  ) : (
    <div className={classes}>{body}</div>
  );
}
