import { EventEmitter } from "node:events";
import type { GameEvent, GameState } from "@nolynch/engine";

/** A batch of events committed to a game, plus the resulting state. */
export interface GameCommit {
  gameId: string;
  events: GameEvent[];
  state: GameState;
}

export interface ChatBroadcast {
  gameId: string;
  channel: string;
  message: { id: string; userId: string; username: string; body: string; createdAt: string };
}

/**
 * Decouples the write path (store, chat) from the fan-out path (realtime). The
 * store commits to Postgres and emits here; the realtime hub listens and pushes
 * to connected sockets. Idle games have no listeners, so this costs nothing.
 */
class Bus extends EventEmitter {
  emitGame(commit: GameCommit) {
    this.emit("game", commit);
  }
  onGame(fn: (c: GameCommit) => void) {
    this.on("game", fn);
  }
  emitChat(msg: ChatBroadcast) {
    this.emit("chat", msg);
  }
  onChat(fn: (m: ChatBroadcast) => void) {
    this.on("chat", fn);
  }
}

export const bus = new Bus();
