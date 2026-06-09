import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import type { GameListItem } from "../types";

interface SetupInfo {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
}

const PRESETS = [
  { label: "Lightning (1 min)", day: 60, night: 45 },
  { label: "Casual (1 hour)", day: 3600, night: 1800 },
  { label: "Forum (24 / 12 hr)", day: 86400, night: 43200 },
];

export function Lobby() {
  const nav = useNavigate();
  const [games, setGames] = useState<GameListItem[]>([]);
  const [setups, setSetups] = useState<SetupInfo[]>([]);
  const [name, setName] = useState("");
  const [preset, setPreset] = useState(2);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [g, s] = await Promise.all([
      api<{ games: GameListItem[] }>("/games"),
      api<{ setups: SetupInfo[] }>("/setups"),
    ]);
    setGames(g.games);
    setSetups(s.setups);
  }

  useEffect(() => {
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const p = PRESETS[preset]!;
      const r = await api<{ id: string }>("/games", {
        method: "POST",
        body: { name: name || "Untitled game", dayLengthSeconds: p.day, nightLengthSeconds: p.night },
      });
      nav(`/game/${r.id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const lobbies = games.filter((g) => g.status === "lobby");
  const active = games.filter((g) => g.status === "active");
  const ended = games.filter((g) => g.status === "ended");

  return (
    <div className="lobby">
      <section className="card create">
        <h2>Start a game</h2>
        <form onSubmit={create}>
          <input placeholder="Game name" value={name} onChange={(e) => setName(e.target.value)} />
          <select value={preset} onChange={(e) => setPreset(Number(e.target.value))}>
            {PRESETS.map((p, i) => (
              <option key={p.label} value={i}>
                {p.label}
              </option>
            ))}
          </select>
          <button className="primary">Create</button>
        </form>
        {error && <div className="error">{error}</div>}
        {setups[0] && <p className="muted small">{setups[0].name}: {setups[0].description}</p>}
      </section>

      <GameColumn title="Open lobbies" games={lobbies} empty="No open games — start one!" />
      <GameColumn title="In progress" games={active} empty="Nothing running right now." />
      {ended.length > 0 && <GameColumn title="Finished" games={ended} empty="" />}
    </div>
  );
}

function GameColumn({ title, games, empty }: { title: string; games: GameListItem[]; empty: string }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {games.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="game-list">
          {games.map((g) => (
            <li key={g.id}>
              <Link to={`/game/${g.id}`}>
                <span className="g-name">{g.name}</span>
                <span className={`badge ${g.status}`}>
                  {g.status === "lobby"
                    ? `${g.player_count} waiting`
                    : g.status === "ended"
                      ? g.winner === "town"
                        ? "Town won"
                        : g.winner === "mafia"
                          ? "Mafia won"
                          : "Ended"
                      : `${g.phase} ${g.day}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
