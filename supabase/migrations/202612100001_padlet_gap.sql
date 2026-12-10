-- Batch 2: board formats, reaction modes, private grades and word moderation.
ALTER TABLE boards DROP CONSTRAINT IF EXISTS boards_format_check;
ALTER TABLE boards ADD CONSTRAINT boards_format_check CHECK(format IN ('wall','grid','columns','timeline','table'));
ALTER TABLE boards ADD COLUMN IF NOT EXISTS reaction_mode TEXT NOT NULL DEFAULT 'like' CHECK(reaction_mode IN ('like','vote','star','grade'));
ALTER TABLE boards ADD COLUMN IF NOT EXISTS word_filter BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE reactions ADD COLUMN IF NOT EXISTS value INTEGER NOT NULL DEFAULT 1;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS filter_reason TEXT;
CREATE TABLE IF NOT EXISTS post_grades (
 post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
 grader_id TEXT NOT NULL REFERENCES principals(id), value INTEGER NOT NULL CHECK(value BETWEEN 0 AND 100), updated_at TEXT NOT NULL
);
ALTER TABLE public.post_grades ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.post_grades FROM anon, authenticated;
