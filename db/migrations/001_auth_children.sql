CREATE TABLE IF NOT EXISTS parents (
  id uuid PRIMARY KEY,
  email_normalized text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  consent_at timestamptz NOT NULL,
  consent_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  parent_id uuid NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_parent_active_idx ON sessions(parent_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS children (
  id uuid PRIMARY KEY,
  parent_id uuid NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  nickname varchar(12) NOT NULL CHECK (char_length(nickname) BETWEEN 1 AND 12),
  age_band text NOT NULL CHECK (age_band IN ('3-4', '4-5', '5-6')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS children_parent_created_idx ON children(parent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS login_throttles (
  email_normalized text PRIMARY KEY,
  failed_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
