import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../api";

interface ProfileData {
  user: { username: string; joinedAt: string };
  stats: {
    gamesPlayed: number;
    wins: number;
    winRate: number;
    survivals: number;
    townGames: number;
    mafiaGames: number;
  };
  recent: {
    game_id: string;
    name: string;
    role_id: string;
    alignment: string;
    won: boolean;
    survived: boolean;
  }[];
}

export function Profile() {
  const { username = "" } = useParams();
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    api<ProfileData>(`/users/${username}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : "failed to load"));
  }, [username]);

  if (error) return <div className="center muted">{error}</div>;
  if (!data) return <div className="center muted">loading profile…</div>;

  const { stats } = data;
  return (
    <div className="profile">
      <section className="card">
        <h1>{data.user.username}</h1>
        <p className="muted">Joined {new Date(data.user.joinedAt).toLocaleDateString()}</p>
        <div className="stat-grid">
          <Stat label="Games" value={stats.gamesPlayed} />
          <Stat label="Wins" value={stats.wins} />
          <Stat label="Win rate" value={`${Math.round(stats.winRate * 100)}%`} />
          <Stat label="Survived" value={stats.survivals} />
          <Stat label="As Town" value={stats.townGames} />
          <Stat label="As Mafia" value={stats.mafiaGames} />
        </div>
      </section>

      <section className="card">
        <h2>Recent games</h2>
        {data.recent.length === 0 ? (
          <p className="muted">No finished games yet.</p>
        ) : (
          <ul className="history">
            {data.recent.map((r) => (
              <li key={r.game_id}>
                <Link to={`/game/${r.game_id}`}>{r.name}</Link>
                <span className={`align ${r.alignment}`}>{r.role_id}</span>
                <span className={r.won ? "won" : "lost"}>{r.won ? "won" : "lost"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat">
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}
