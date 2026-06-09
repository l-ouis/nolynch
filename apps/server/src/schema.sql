-- nolynch schema. Event-sourced: game_events is the source of truth; the
-- games row is a denormalized projection kept in sync for listing and the
-- phase scheduler, so we never replay every game just to find what's due.

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_bot        BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- For databases created before is_bot existed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_bot BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS games (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  seed           TEXT NOT NULL,
  config         JSONB NOT NULL,
  status         TEXT NOT NULL DEFAULT 'lobby',   -- lobby | active | ended
  phase          TEXT NOT NULL DEFAULT 'lobby',   -- lobby | day | night | ended
  day            INT  NOT NULL DEFAULT 0,
  winner         TEXT,
  -- When the current phase auto-advances. The scheduler polls this.
  phase_ends_at  TIMESTAMPTZ,
  created_by     UUID NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS games_due_idx
  ON games (phase_ends_at)
  WHERE status = 'active';

-- Append-only event log. (game_id, seq) gives per-game ordering and acts as an
-- optimistic-concurrency guard on append.
CREATE TABLE IF NOT EXISTS game_events (
  id         BIGSERIAL PRIMARY KEY,
  game_id    UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  seq        INT  NOT NULL,
  type       TEXT NOT NULL,
  payload    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (game_id, seq)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  game_id    UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  channel    TEXT NOT NULL,            -- day | mafia | dead
  user_id    UUID NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_lookup_idx
  ON chat_messages (game_id, channel, id);

-- Finished games feed profile stats. One row per seat per completed game.
CREATE TABLE IF NOT EXISTS game_results (
  game_id    UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id),
  role_id    TEXT NOT NULL,
  alignment  TEXT NOT NULL,
  won        BOOLEAN NOT NULL,
  survived   BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, user_id)
);

CREATE INDEX IF NOT EXISTS game_results_user_idx ON game_results (user_id);
