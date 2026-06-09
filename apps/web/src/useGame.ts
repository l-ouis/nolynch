import { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken } from "./api";
import type { ChatMessage, GameEvent, GameMeta, GameView } from "./types";

interface GameData {
  game: GameMeta;
  view: GameView;
  channels: string[];
}

/**
 * Loads a game, keeps it live over a websocket, and exposes the player actions.
 * The socket pushes a fresh personalized view on every committed change, so the
 * UI is always consistent with the server without polling.
 */
export function useGame(gameId: string) {
  const [view, setView] = useState<GameView | null>(null);
  const [meta, setMeta] = useState<GameMeta | null>(null);
  const [channels, setChannels] = useState<string[]>([]);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [chat, setChat] = useState<Record<string, ChatMessage[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const wsRef = useRef<WebSocket | null>(null);

  const refresh = useCallback(async () => {
    const data = await api<GameData>(`/games/${gameId}`);
    setView(data.view);
    setMeta(data.game);
    setChannels(data.channels);
    const ev = await api<{ events: GameEvent[] }>(`/games/${gameId}/events`);
    setEvents(ev.events);
    // Load chat history for every readable channel.
    const histories = await Promise.all(
      data.channels.map((c) =>
        api<{ messages: ChatMessage[] }>(`/games/${gameId}/chat?channel=${c}`).then((r) => [c, r.messages] as const),
      ),
    );
    setChat(Object.fromEntries(histories));
  }, [gameId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    refresh()
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  // Websocket lifecycle with a simple reconnect.
  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;

    function connect() {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${location.host}/ws?gameId=${gameId}&token=${getToken()}`);
      wsRef.current = ws;
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "update") {
          setView(msg.view);
          setMeta((m) => m); // meta (name) unchanged; phaseEndsAt refreshed below
          setEvents((prev) => [...prev, ...msg.events]);
          // A phase change may open/close channels — re-sync lightly.
          void api<GameData>(`/games/${gameId}`).then((d) => {
            setMeta(d.game);
            setChannels(d.channels);
          });
        } else if (msg.type === "chat") {
          setChat((prev) => ({
            ...prev,
            [msg.channel]: [...(prev[msg.channel] ?? []), msg.message],
          }));
        }
      };
      ws.onclose = () => {
        if (!closed) retry = setTimeout(connect, 1500);
      };
    }
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      wsRef.current?.close();
    };
  }, [gameId]);

  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        setError(null);
        await fn();
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [],
  );

  const actions = {
    join: () => act(() => api(`/games/${gameId}/join`, { method: "POST" })),
    leave: () => act(() => api(`/games/${gameId}/leave`, { method: "POST" })),
    start: () => act(() => api(`/games/${gameId}/start`, { method: "POST" })),
    fillBots: (count: number) =>
      act(() => api(`/games/${gameId}/fill-bots`, { method: "POST", body: { count } })),
    vote: (targetId: string) => act(() => api(`/games/${gameId}/vote`, { method: "POST", body: { targetId } })),
    clearVote: () => act(() => api(`/games/${gameId}/vote`, { method: "DELETE" })),
    submitNight: (actionId: string, targetId: string | null) =>
      act(() => api(`/games/${gameId}/night-action`, { method: "POST", body: { actionId, targetId } })),
    sendChat: (channel: string, body: string) =>
      act(() => api(`/games/${gameId}/chat`, { method: "POST", body: { channel, body } })),
  };

  return { view, meta, channels, events, chat, error, loading, refresh, actions };
}
