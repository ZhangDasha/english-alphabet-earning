CREATE TABLE IF NOT EXISTS topics (
  id text PRIMARY KEY, slug text NOT NULL UNIQUE, title_zh text NOT NULL, sort_order integer NOT NULL
);
CREATE TABLE IF NOT EXISTS words (
  id text PRIMARY KEY, topic_id text NOT NULL REFERENCES topics(id), word_en text NOT NULL,
  meaning_zh text NOT NULL, image_path text NOT NULL, example_en text NOT NULL,
  sort_order integer NOT NULL, UNIQUE(topic_id, word_en)
);

CREATE TABLE IF NOT EXISTS practice_sessions (
  id uuid PRIMARY KEY, child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  topic_id text NOT NULL REFERENCES topics(id), question_count integer NOT NULL,
  answered_count integer NOT NULL DEFAULT 0, correct_count integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('active', 'completed')),
  completed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS practice_sessions_child_created_idx ON practice_sessions(child_id, created_at DESC);

CREATE TABLE IF NOT EXISTS word_progress (
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE, word_id text NOT NULL REFERENCES words(id),
  attempt_count integer NOT NULL DEFAULT 0, correct_count integer NOT NULL DEFAULT 0,
  state text NOT NULL CHECK (state IN ('unlearned', 'learning', 'mastered')),
  last_learned_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, word_id)
);
CREATE INDEX IF NOT EXISTS word_progress_child_last_idx ON word_progress(child_id, last_learned_at DESC);
