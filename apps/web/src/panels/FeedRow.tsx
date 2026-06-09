import type { ReactNode } from "react";
import type { FeedItemData } from "../workspace";
import type { GameEvent } from "../types";

/**
 * Renders one feed row — a chat line or a game event — identically wherever it
 * appears (the Table thread and any Casebook). `trailing` is an optional control
 * placed at the row's right edge (a drag grip in the thread, a remove ✕ in a
 * casebook).
 */
export function FeedRow({
  item,
  nameOf,
  trailing,
}: {
  item: FeedItemData;
  nameOf: (id: string) => string;
  trailing?: ReactNode;
}) {
  if (item.kind === "chat") {
    return (
      <div className="feed-msg">
        <span className="who">{item.username}</span>
        <span className="body">{item.body}</span>
        {trailing}
      </div>
    );
  }

  const event = item.event;
  if (event.type === "PhaseChanged") {
    const t = describe(event, nameOf);
    return t ? (
      <div className="feed-divider">
        <span>{t}</span>
      </div>
    ) : null;
  }
  if (event.type === "VoteCast") {
    const voter = nameOf(event.voterId as string);
    const target = event.targetId === "nolynch" ? "No-lynch" : nameOf(event.targetId as string);
    return (
      <div className="feed-event vote">
        <span className="v-who">{voter}</span>
        <span className="v-arrow">
          <span className="v-label">votes</span>
        </span>
        <span className="v-who">{target}</span>
        {trailing}
      </div>
    );
  }
  if (event.type === "VoteCleared") {
    return (
      <div className="feed-event vote unvote">
        <span className="v-who">{nameOf(event.voterId as string)}</span>
        <span className="v-arrow">
          <span className="v-label">unvotes</span>
        </span>
        {trailing}
      </div>
    );
  }
  const text = describe(event, nameOf);
  return text ? (
    <div className={`feed-event ${event.type}`}>
      <span className="ev-line">{text}</span>
      {trailing}
    </div>
  ) : null;
}

/** Which event types we surface as feed rows at all. */
export function renderableEvent(e: GameEvent): boolean {
  return [
    "GameStarted",
    "PhaseChanged",
    "PlayerLynched",
    "VoteCast",
    "VoteCleared",
    "NoLynch",
    "PlayerKilled",
    "InvestigationResult",
    "GameEnded",
  ].includes(e.type);
}

export function describe(e: GameEvent, nameOf: (id: string) => string): string | null {
  switch (e.type) {
    case "GameStarted":
      return "the game begins; roles have been dealt";
    case "PhaseChanged":
      return e.to === "day" ? `Day ${e.day}` : e.to === "night" ? "Night falls" : null;
    case "PlayerLynched":
      return `${nameOf(e.playerId as string)} is lynched${e.roleId ? `, the ${e.roleId}` : ""}`;
    case "NoLynch":
      return "the town reaches no decision";
    case "PlayerKilled":
      return `${nameOf(e.playerId as string)} is found dead${e.roleId ? `, the ${e.roleId}` : ""}`;
    case "InvestigationResult":
      return `investigation: ${nameOf(e.targetId as string)} reads as ${e.result}`;
    case "GameEnded":
      return `${e.winner === "town" ? "the Town" : "the Mafia"} wins`;
    default:
      return null;
  }
}
