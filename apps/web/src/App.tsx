import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { Login } from "./pages/Login";
import { Lobby } from "./pages/Lobby";
import { GameRoom } from "./pages/GameRoom";
import { Profile } from "./pages/Profile";

export function App() {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  // The game room is a full-bleed canvas with its own centred title block.
  const inGame = location.pathname.startsWith("/game/");

  if (loading) return <div className="center muted">loading…</div>;

  return (
    <div className="app">
      {!inGame && (
        <header className="topbar">
          <Link to="/" className="brand">
            no<span>lynch</span>
          </Link>
          <nav>
            {user ? (
              <>
                <Link to={`/u/${user.username}`}>{user.username}</Link>
                <button className="link" onClick={logout}>
                  log out
                </button>
              </>
            ) : null}
          </nav>
        </header>
      )}

      <main>
        <Routes>
          <Route path="/" element={user ? <Lobby /> : <Login />} />
          <Route path="/game/:id" element={user ? <GameRoom /> : <Navigate to="/" />} />
          <Route path="/u/:username" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
