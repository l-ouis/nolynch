import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { bus } from "./bus.js";
import { userForToken } from "./auth.js";
import { loadState } from "./store.js";
import { canSee, viewerFor, viewForUser, type Viewer } from "./projection.js";
import { canReadChannel } from "./chat.js";

interface Conn {
  socket: WebSocket;
  userId: string;
}

/** gameId -> live connections watching it. Idle games hold no entries. */
const rooms = new Map<string, Set<Conn>>();

function join(gameId: string, conn: Conn) {
  let set = rooms.get(gameId);
  if (!set) rooms.set(gameId, (set = new Set()));
  set.add(conn);
}

function leave(gameId: string, conn: Conn) {
  const set = rooms.get(gameId);
  if (!set) return;
  set.delete(conn);
  if (set.size === 0) rooms.delete(gameId);
}

function send(socket: WebSocket, payload: unknown) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload));
}

export function registerRealtime(app: FastifyInstance) {
  app.get("/ws", { websocket: true }, (socket, req) => {
    const url = new URL(req.url, "http://localhost");
    const gameId = url.searchParams.get("gameId");
    const token = url.searchParams.get("token") ?? undefined;

    void (async () => {
      const user = await userForToken(token);
      if (!user || !gameId) {
        send(socket, { type: "error", message: "unauthorized" });
        socket.close();
        return;
      }
      const conn: Conn = { socket, userId: user.id };
      join(gameId, conn);
      send(socket, { type: "connected", gameId });

      socket.on("close", () => leave(gameId, conn));
    })();
  });

  // Fan out committed game events, filtered per viewer.
  bus.onGame(({ gameId, events, state }) => {
    const set = rooms.get(gameId);
    if (!set) return;
    for (const conn of set) {
      const viewer: Viewer = viewerFor(state, conn.userId);
      const visible = events.filter((e) => canSee(e, viewer));
      if (visible.length === 0 && state.version === undefined) continue;
      // A commit happens ~now; stamp its events so the client threads them in.
      const at = new Date().toISOString();
      send(conn.socket, {
        type: "update",
        at,
        events: visible.map((e) => ({ ...e, at })),
        view: viewForUser(state, conn.userId),
      });
    }
  });

  // Fan out chat to those allowed to read the channel.
  bus.onChat(async ({ gameId, channel, message }) => {
    const set = rooms.get(gameId);
    if (!set) return;
    const state = await loadState(gameId);
    for (const conn of set) {
      const viewer = state ? viewerFor(state, conn.userId) : { seatId: null, isMafia: false, isDead: false };
      if (!canReadChannel(channel, viewer, state?.phase ?? "lobby")) continue;
      send(conn.socket, { type: "chat", channel, message });
    }
  });
}
