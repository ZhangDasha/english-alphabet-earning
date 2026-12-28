CREATE TABLE IF NOT EXISTS practice_answers (
  id uuid PRIMARY KEY, child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES practice_sessions(id) ON DELETE CASCADE,
  question_id uuid NOT NULL, option_id text NOT NULL, is_correct boolean NOT NULL,
  response_json jsonb NOT NULL, answered_at timestamptz NOT NULL DEFAULT now(), idempotency_key text NOT NULL,
  UNIQUE(session_id, question_id), UNIQUE(child_id, idempotency_key)
);
