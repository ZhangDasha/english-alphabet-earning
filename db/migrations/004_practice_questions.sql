ALTER TABLE practice_sessions ADD COLUMN questions jsonb NOT NULL DEFAULT '[]'::jsonb;
