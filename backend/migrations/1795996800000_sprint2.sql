-- Up Migration
ALTER TABLE users ADD COLUMN timezone text NOT NULL DEFAULT 'UTC';
ALTER TABLE users ADD COLUMN oauth_generation bigint NOT NULL DEFAULT 0;
CREATE TABLE weekly_goals (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  total integer NOT NULL CHECK(total BETWEEN 1 AND 100),
  easy integer CHECK(easy BETWEEN 1 AND 100),
  medium integer CHECK(medium BETWEEN 1 AND 100),
  hard integer CHECK(hard BETWEEN 1 AND 100),
  CHECK(COALESCE(easy,0)+COALESCE(medium,0)+COALESCE(hard,0)<=total)
);
CREATE TABLE profile_badges (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pattern text NOT NULL CHECK(pattern IN ('solid','border','half-h','half-v','band-h','band-v','hoops','stripes','quarters','checks','cross','saltire','sash')),
  primary_color text NOT NULL CHECK(primary_color IN ('purple','navy','sky','green','gold','orange','red','maroon','silver','white','black')),
  secondary_color text NOT NULL CHECK(secondary_color IN ('purple','navy','sky','green','gold','orange','red','maroon','silver','white','black'))
);
CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 40),
  creator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  join_code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE TABLE group_memberships (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  CHECK(left_at IS NULL OR left_at >= joined_at)
);
CREATE UNIQUE INDEX group_active_member ON group_memberships(group_id,user_id) WHERE left_at IS NULL;
CREATE INDEX group_memberships_user ON group_memberships(user_id,group_id) WHERE left_at IS NULL;
CREATE TABLE follows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,followed_id), CHECK(user_id<>followed_id)
);
CREATE INDEX follows_followers ON follows(followed_id,user_id);
CREATE TABLE post_votes (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(post_id,user_id)
);
CREATE TABLE post_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES post_comments(id) ON DELETE CASCADE,
  body text NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK((deleted AND body='') OR (NOT deleted AND length(btrim(body)) BETWEEN 1 AND 1000))
);
CREATE INDEX comments_post_time ON post_comments(post_id,created_at,id);
CREATE INDEX comments_parent ON post_comments(parent_id);
CREATE TABLE daily_totals (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  easy integer NOT NULL DEFAULT 0 CHECK(easy>=0),
  medium integer NOT NULL DEFAULT 0 CHECK(medium>=0),
  hard integer NOT NULL DEFAULT 0 CHECK(hard>=0),
  github_commits integer NOT NULL DEFAULT 0 CHECK(github_commits>=0),
  ide_seconds integer NOT NULL DEFAULT 0 CHECK(ide_seconds>=0),
  PRIMARY KEY(user_id,day)
);
INSERT INTO daily_totals(user_id,day,easy,medium,hard)
SELECT s.user_id,(s.first_solved_at AT TIME ZONE 'UTC')::date,
  count(*) FILTER(WHERE p.difficulty='easy'), count(*) FILTER(WHERE p.difficulty='medium'), count(*) FILTER(WHERE p.difficulty='hard')
FROM submissions s JOIN problems p ON p.id=s.problem_id WHERE s.source='leetcode' GROUP BY 1,2;
CREATE FUNCTION update_daily_solves() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE difficulty_name text;
BEGIN
  IF TG_OP IN ('DELETE','UPDATE') AND OLD.source='leetcode' THEN
    SELECT difficulty INTO difficulty_name FROM problems WHERE id=OLD.problem_id;
    UPDATE daily_totals SET easy=easy-(difficulty_name='easy')::int,
      medium=medium-(difficulty_name='medium')::int,hard=hard-(difficulty_name='hard')::int
    WHERE user_id=OLD.user_id AND day=(OLD.first_solved_at AT TIME ZONE 'UTC')::date;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') AND NEW.source='leetcode' THEN
    SELECT difficulty INTO difficulty_name FROM problems WHERE id=NEW.problem_id;
    INSERT INTO daily_totals(user_id,day,easy,medium,hard)
      VALUES(NEW.user_id,(NEW.first_solved_at AT TIME ZONE 'UTC')::date,
        (difficulty_name='easy')::int,(difficulty_name='medium')::int,(difficulty_name='hard')::int)
      ON CONFLICT(user_id,day) DO UPDATE SET easy=daily_totals.easy+EXCLUDED.easy,
        medium=daily_totals.medium+EXCLUDED.medium,hard=daily_totals.hard+EXCLUDED.hard;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER submissions_daily_totals AFTER INSERT OR UPDATE OR DELETE ON submissions
  FOR EACH ROW EXECUTE FUNCTION update_daily_solves();
CREATE TABLE service_connections (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK(provider IN ('github','wakatime')),
  account_name text NOT NULL,
  token_ciphertext text,
  status text NOT NULL CHECK(status IN ('connected','stale','disconnected')),
  expires_at timestamptz,
  last_checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,provider)
);
CREATE TABLE oauth_states (
  state_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier_ciphertext text NOT NULL,
  generation bigint NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX oauth_states_user ON oauth_states(user_id);
-- Down Migration
DROP TABLE oauth_states,service_connections;
DROP TRIGGER submissions_daily_totals ON submissions;
DROP FUNCTION update_daily_solves();
DROP TABLE daily_totals,post_comments,post_votes,follows,group_memberships,groups,profile_badges,weekly_goals;
ALTER TABLE users DROP COLUMN timezone, DROP COLUMN oauth_generation;
