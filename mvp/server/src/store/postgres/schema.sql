CREATE TABLE IF NOT EXISTS stories (
  id text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('hub', 'branch')),
  hub_id text REFERENCES stories (id),
  title text NOT NULL,
  CHECK (
    (role = 'hub' AND hub_id IS NULL)
    OR (role = 'branch' AND hub_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS story_entries (
  id text PRIMARY KEY,
  story_id text NOT NULL REFERENCES stories (id),
  occurred_at timestamptz NOT NULL,
  body text NOT NULL
);

CREATE TABLE IF NOT EXISTS story_entry_sources (
  id text PRIMARY KEY,
  entry_id text NOT NULL REFERENCES story_entries (id),
  url text NOT NULL,
  label text NOT NULL
);

CREATE TABLE IF NOT EXISTS morning_items (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('bluf', 'weather', 'market', 'osint')),
  body text NOT NULL,
  link text,
  posted_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS cfp_roundup_items (
  id text PRIMARY KEY,
  roundup_at timestamptz NOT NULL,
  title text NOT NULL,
  url text NOT NULL
);

-- Schema v2 (NEWS-240). The statements above are the NEWS-224 tables and stay
-- as they were. Everything below widens them and can be applied again safely.
-- Fixed values are listed in docs/DECISIONS.md (2026-11-16). Tone is not stored.
-- A required column has no default: applying this over NEWS-224 rows fails.

ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS status text NOT NULL
    CHECK (status IN ('developing', 'active', 'stalled', 'waiting')),
  ADD COLUMN IF NOT EXISTS now_summary text,
  ADD COLUMN IF NOT EXISTS now_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS cadence text,
  ADD COLUMN IF NOT EXISTS last_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_check_at timestamptz,
  ADD COLUMN IF NOT EXISTS unchanged_note text,
  ADD COLUMN IF NOT EXISTS earlier_summary text,
  ADD COLUMN IF NOT EXISTS sources_note text,
  ADD COLUMN IF NOT EXISTS thread_url text;

ALTER TABLE story_entries
  ADD COLUMN IF NOT EXISTS headline text NOT NULL,
  ADD COLUMN IF NOT EXISTS label text NOT NULL
    CHECK (
      label IN (
        'official_ruling',
        'official',
        'on_record',
        'reported',
        'working',
        'single_outlet',
        'claim_no_new_evidence',
        'claim_no_evidence_shown'
      )
    ),
  ADD COLUMN IF NOT EXISTS changes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS occurred_until timestamptz,
  ADD COLUMN IF NOT EXISTS occurred_precision text NOT NULL
    CHECK (occurred_precision IN ('time', 'day'));

-- A 'day' entry has no clock time. It is stored at 00:00 UTC of its calendar
-- day and shown as that date, not shifted into the viewer's zone.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'story_entries_until_not_before_start'
      AND conrelid = 'story_entries'::regclass
  ) THEN
    ALTER TABLE story_entries
      ADD CONSTRAINT story_entries_until_not_before_start
      CHECK (occurred_until IS NULL OR occurred_until >= occurred_at);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'story_entries_day_at_utc_midnight'
      AND conrelid = 'story_entries'::regclass
  ) THEN
    ALTER TABLE story_entries
      ADD CONSTRAINT story_entries_day_at_utc_midnight
      CHECK (
        occurred_precision <> 'day'
        OR (
          (occurred_at AT TIME ZONE 'UTC')::time = TIME '00:00'
          AND (
            occurred_until IS NULL
            OR (occurred_until AT TIME ZONE 'UTC')::time = TIME '00:00'
          )
        )
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS story_entries_story_occurred_idx
  ON story_entries (story_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS story_sources (
  id text PRIMARY KEY,
  story_id text NOT NULL REFERENCES stories (id),
  outlet text NOT NULL,
  title text,
  url text,
  published_on date,
  via text,
  group_label text,
  note text
);

CREATE INDEX IF NOT EXISTS story_sources_story_idx ON story_sources (story_id);

-- position keeps an entry's sources in the order they were given.
ALTER TABLE story_entry_sources
  ADD COLUMN IF NOT EXISTS source_id text REFERENCES story_sources (id),
  ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;

ALTER TABLE cfp_roundup_items
  ADD COLUMN IF NOT EXISTS topic text,
  ADD COLUMN IF NOT EXISTS source_name text,
  ADD COLUMN IF NOT EXISTS status text
    CHECK (status IN ('working', 'unconfirmed'));

ALTER TABLE cfp_roundup_items ALTER COLUMN url DROP NOT NULL;

ALTER TABLE morning_items ADD COLUMN IF NOT EXISTS data jsonb;

CREATE TABLE IF NOT EXISTS categories (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS story_categories (
  story_id text NOT NULL REFERENCES stories (id),
  category_id text NOT NULL REFERENCES categories (id),
  PRIMARY KEY (story_id, category_id)
);

CREATE TABLE IF NOT EXISTS story_tags (
  id text PRIMARY KEY,
  story_id text NOT NULL REFERENCES stories (id),
  slug text NOT NULL,
  name text NOT NULL,
  UNIQUE (story_id, slug)
);

CREATE TABLE IF NOT EXISTS entry_tags (
  entry_id text NOT NULL REFERENCES story_entries (id),
  tag_id text NOT NULL REFERENCES story_tags (id),
  PRIMARY KEY (entry_id, tag_id)
);

CREATE TABLE IF NOT EXISTS story_dates (
  id text PRIMARY KEY,
  story_id text NOT NULL REFERENCES stories (id),
  starts_on date NOT NULL,
  ends_on date,
  label text NOT NULL,
  CHECK (ends_on IS NULL OR ends_on >= starts_on)
);

CREATE INDEX IF NOT EXISTS story_dates_story_idx ON story_dates (story_id, starts_on);

CREATE TABLE IF NOT EXISTS story_panels (
  id text PRIMARY KEY,
  story_id text NOT NULL REFERENCES stories (id),
  kind text NOT NULL,
  title text NOT NULL,
  payload jsonb NOT NULL,
  sort integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS story_panels_story_idx ON story_panels (story_id, sort);

CREATE TABLE IF NOT EXISTS story_links (
  from_story_id text NOT NULL REFERENCES stories (id),
  to_story_id text NOT NULL REFERENCES stories (id),
  note text NOT NULL,
  PRIMARY KEY (from_story_id, to_story_id),
  CHECK (from_story_id <> to_story_id)
);

CREATE TABLE IF NOT EXISTS breaking_items (
  id text PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  headline text NOT NULL,
  label text NOT NULL
    CHECK (
      label IN (
        'official_ruling',
        'official',
        'on_record',
        'reported',
        'working',
        'single_outlet',
        'claim_no_new_evidence',
        'claim_no_evidence_shown'
      )
    ),
  source_name text,
  via text,
  url text,
  story_id text REFERENCES stories (id),
  entry_id text REFERENCES story_entries (id),
  CHECK (entry_id IS NULL OR story_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS breaking_items_occurred_idx ON breaking_items (occurred_at DESC);

-- day is the calendar day the sender files the note under. It is not derived
-- from a UTC time.
CREATE TABLE IF NOT EXISTS cfp_day_notes (
  day date PRIMARY KEY,
  still_working text,
  dropped text
);

-- Schema v3 (NEWS-254): user accounts, read markers, follow/hide, story owner.
-- Decisions: docs/DECISIONS.md, 2026-11-16 multi-user and per-user entries,
-- and the 2026-11-20 sign-in entry. Like v2, it can be applied again safely.

-- Invite-only accounts. Email is stored trimmed and lowercased by the store;
-- the unique index on lower(email) holds even for a row written another way.
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL CHECK (email <> ''),
  password_hash text NOT NULL CHECK (password_hash <> ''),
  display_name text NOT NULL CHECK (display_name <> ''),
  created_at timestamptz NOT NULL,
  disabled_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));

-- A story with an owner is private to that user; no owner means shared.
-- Until Phil decides the open branch questions, only a hub may be private.
-- That a branch's hub is not private is checked by the store.
ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS owner_user_id text REFERENCES users (id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'stories_branch_not_private'
      AND conrelid = 'stories'::regclass
  ) THEN
    ALTER TABLE stories
      ADD CONSTRAINT stories_branch_not_private
      CHECK (role = 'hub' OR owner_user_id IS NULL);
  END IF;
END
$$;

-- One marker per user and tracker. A story tracker names its story; CFP and
-- Weather are one tracker each, with no id. read_up_to only moves forward.
CREATE TABLE IF NOT EXISTS read_markers (
  user_id text NOT NULL REFERENCES users (id),
  tracker_kind text NOT NULL CHECK (tracker_kind IN ('story', 'cfp', 'weather')),
  tracker_id text REFERENCES stories (id),
  read_up_to timestamptz,
  last_opened_at timestamptz,
  CHECK ((tracker_kind = 'story') = (tracker_id IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT (user_id, tracker_kind, tracker_id)
);

-- Follow or hide, per user, for a story or a topic. It changes only what that
-- user sees. Topics live outside Postgres, so topic_id has no foreign key.
CREATE TABLE IF NOT EXISTS user_follows (
  user_id text NOT NULL REFERENCES users (id),
  story_id text REFERENCES stories (id),
  topic_id text CHECK (topic_id <> ''),
  state text NOT NULL CHECK (state IN ('follow', 'hide')),
  updated_at timestamptz NOT NULL,
  CHECK ((story_id IS NULL) <> (topic_id IS NULL)),
  UNIQUE NULLS NOT DISTINCT (user_id, story_id, topic_id)
);

-- One row: the schema version applied. ensureDashboardSchema writes it after
-- the statements above and runs nothing once it is current.
CREATE TABLE IF NOT EXISTS dashboard_schema_version (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  version integer NOT NULL
);

-- Schema v4 (NEWS-228): the ingest contract. An update may carry no body (its
-- headline and change bullets say what changed), and a citation that points at
-- a story_sources row takes that row's URL, which may be empty. A citation with
-- no row still needs its own URL.
ALTER TABLE story_entries ALTER COLUMN body DROP NOT NULL;

ALTER TABLE story_entry_sources ALTER COLUMN url DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'story_entry_sources_url_or_source'
      AND conrelid = 'story_entry_sources'::regclass
  ) THEN
    ALTER TABLE story_entry_sources
      ADD CONSTRAINT story_entry_sources_url_or_source
      CHECK (url IS NOT NULL OR source_id IS NOT NULL);
  END IF;
END
$$;

-- Schema v5 (NEWS-263): one token per agent, and who wrote each row.
-- Decisions: docs/DECISIONS.md, 2026-11-24 (NEWS-262) and 2026-11-26 (NEWS-263).
-- An agent's token is stored only as its SHA-256 hash (hex). A disabled agent
-- stays in the table: its rows keep naming it.
CREATE TABLE IF NOT EXISTS agents (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (btrim(name) <> ''),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS agents_name_lower_idx ON agents (lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS agents_token_hash_idx ON agents (token_hash);

-- written_by: the agent or the user that last changed the row. Rows written
-- before v5 (under INGEST_TOKEN) have neither, until the operator claims them
-- for an agent (`npm run agents -- add --claim-unattributed`). The store
-- always sets one. A story also records who created it, and has a creator
-- exactly when it has a writer.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'stories', 'story_sources', 'story_tags', 'story_dates', 'story_panels',
    'story_links', 'story_categories', 'story_entries', 'breaking_items',
    'cfp_roundup_items', 'cfp_day_notes', 'morning_items'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I
         ADD COLUMN IF NOT EXISTS written_by_agent_id text REFERENCES agents (id),
         ADD COLUMN IF NOT EXISTS written_by_user_id text REFERENCES users (id)',
      t
    );
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = t || '_one_writer' AND conrelid = t::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I
           CHECK (written_by_agent_id IS NULL OR written_by_user_id IS NULL)',
        t, t || '_one_writer'
      );
    END IF;
  END LOOP;
END
$$;

ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS created_by_agent_id text REFERENCES agents (id),
  ADD COLUMN IF NOT EXISTS created_by_user_id text REFERENCES users (id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'stories_one_creator' AND conrelid = 'stories'::regclass
  ) THEN
    ALTER TABLE stories
      ADD CONSTRAINT stories_one_creator
      CHECK (created_by_agent_id IS NULL OR created_by_user_id IS NULL);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'stories_creator_with_writer' AND conrelid = 'stories'::regclass
  ) THEN
    ALTER TABLE stories
      ADD CONSTRAINT stories_creator_with_writer
      CHECK (
        (created_by_agent_id IS NULL AND created_by_user_id IS NULL)
        = (written_by_agent_id IS NULL AND written_by_user_id IS NULL)
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS stories_created_by_agent_idx ON stories (created_by_agent_id);

-- Schema v6 (NEWS-270): a CFP item may be confirmed. The v2 column check above
-- cannot widen on a database that already has the column, so it is replaced.
ALTER TABLE cfp_roundup_items DROP CONSTRAINT IF EXISTS cfp_roundup_items_status_check;
ALTER TABLE cfp_roundup_items
  ADD CONSTRAINT cfp_roundup_items_status_check
  CHECK (status IN ('working', 'unconfirmed', 'confirmed'));

-- Schema v7 (NEWS-265): corrections and soft removes. A removed row keeps its id;
-- removed_at, one remover, and a short reason are set together or not at all.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'stories', 'story_entries', 'breaking_items', 'cfp_roundup_items',
    'cfp_day_notes', 'morning_items'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I
         ADD COLUMN IF NOT EXISTS removed_at timestamptz,
         ADD COLUMN IF NOT EXISTS removed_by_agent_id text REFERENCES agents (id),
         ADD COLUMN IF NOT EXISTS removed_by_user_id text REFERENCES users (id),
         ADD COLUMN IF NOT EXISTS removed_reason text',
      t
    );
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', t, t || '_removal_complete');
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I
         CHECK (
           (
             removed_at IS NULL
             AND removed_by_agent_id IS NULL
             AND removed_by_user_id IS NULL
             AND removed_reason IS NULL
           )
           OR (
             removed_at IS NOT NULL
             AND removed_reason IS NOT NULL
             AND char_length(removed_reason) BETWEEN 1 AND 500
             AND (
               (removed_by_agent_id IS NOT NULL AND removed_by_user_id IS NULL)
               OR (removed_by_agent_id IS NULL AND removed_by_user_id IS NOT NULL)
             )
           )
         )',
      t,
      t || '_removal_complete'
    );
  END LOOP;
END
$$;

ALTER TABLE story_entries
  ADD COLUMN IF NOT EXISTS corrects text REFERENCES story_entries (id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'story_entries_corrects_not_self'
      AND conrelid = 'story_entries'::regclass
  ) THEN
    ALTER TABLE story_entries
      ADD CONSTRAINT story_entries_corrects_not_self
      CHECK (corrects IS NULL OR corrects <> id);
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS story_entries_one_live_correction
  ON story_entries (corrects)
  WHERE corrects IS NOT NULL AND removed_at IS NULL;

-- Schema v8 (NEWS-402, NEWS-404). Everything below can be applied again safely.
-- The due read (NEWS-378) lists one agent's stories whose next check has come.

CREATE INDEX IF NOT EXISTS stories_due_idx
  ON stories (created_by_agent_id, next_check_at)
  WHERE removed_at IS NULL AND next_check_at IS NOT NULL;

-- Closed stories (NEWS-404): a finished story keeps everything and leaves the
-- daily views. Closing needs a final summary (the NOW line) and no next check.
-- closed_at is set by the database when a story becomes closed, kept while it
-- stays closed, and cleared when a re-post reopens it.

ALTER TABLE stories DROP CONSTRAINT IF EXISTS stories_status_check;
ALTER TABLE stories
  ADD CONSTRAINT stories_status_check
  CHECK (status IN ('developing', 'active', 'stalled', 'waiting', 'closed'));

ALTER TABLE stories ADD COLUMN IF NOT EXISTS closed_at timestamptz;

CREATE OR REPLACE FUNCTION stories_keep_closed_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'closed' THEN
    IF TG_OP = 'UPDATE' AND OLD.status = 'closed' AND OLD.closed_at IS NOT NULL THEN
      NEW.closed_at := OLD.closed_at;
    ELSE
      NEW.closed_at := now();
    END IF;
  ELSE
    NEW.closed_at := NULL;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS stories_closed_at ON stories;
CREATE TRIGGER stories_closed_at
  BEFORE INSERT OR UPDATE ON stories
  FOR EACH ROW EXECUTE FUNCTION stories_keep_closed_at();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stories_closed_complete' AND conrelid = 'stories'::regclass
  ) THEN
    ALTER TABLE stories
      ADD CONSTRAINT stories_closed_complete
      CHECK (
        status <> 'closed'
        OR (
          now_summary IS NOT NULL
          AND btrim(now_summary) <> ''
          AND next_check_at IS NULL
          AND closed_at IS NOT NULL
        )
      );
  END IF;
END
$$;

-- Schema v9 (NEWS-411): who a tracked story was handed to. The operator's
-- `npm run checks -- reassign` moves a story's creator agent (and the branches
-- its old creator made) to another agent, and writes one row here per story
-- moved. Who wrote each row is not changed. The rows go with their story if
-- it is ever hard-deleted; agents are never deleted. Everything below can be
-- applied again safely.
CREATE TABLE IF NOT EXISTS story_owner_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  story_id text NOT NULL REFERENCES stories (id) ON DELETE CASCADE,
  from_agent_id text NOT NULL REFERENCES agents (id),
  to_agent_id text NOT NULL REFERENCES agents (id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  reason text CHECK (reason IS NULL OR btrim(reason) <> ''),
  CONSTRAINT story_owner_changes_two_agents CHECK (from_agent_id <> to_agent_id)
);

CREATE INDEX IF NOT EXISTS story_owner_changes_story_idx ON story_owner_changes (story_id, changed_at);

-- Schema v10 (NEWS-447): per-account Home panel settings. One row says whether
-- one account shows one panel kind on Home. Defaults live in code, so a row is
-- written only when a reader changes something. The kind list is code too: a
-- new panel kind needs no schema change. Everything below can be applied again
-- safely.
CREATE TABLE IF NOT EXISTS user_panel_settings (
  user_id text NOT NULL REFERENCES users (id),
  kind text NOT NULL CHECK (btrim(kind) <> ''),
  visible boolean NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, kind)
);

-- Schema v11 (NEWS-466): a per-account session epoch. A session's stamp is made
-- from the password hash and this number, so disabling an account (which bumps
-- it) ends every session it held, and re-enabling it does not bring them back.
-- At 0 the stamp is the one sessions made before v11 hold, so adding the column
-- signs nobody out. No row is rewritten. Everything below can be applied again
-- safely.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 0 CHECK (session_epoch >= 0);

-- Schema v12 (NEWS-452): when the admin last set who can see a story, from the
-- admin stories routes. While it is set, an agent's re-post keeps the owner the
-- admin chose (docs/INGEST.md, Private stories). Null means the admin never set
-- it. No row is rewritten. Everything below can be applied again safely.
ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS visibility_set_at timestamptz;

-- Schema v13 (NEWS-486): the story the landing page features. featured_at is
-- when the admin featured it; null means not featured. The unique index holds
-- at most one featured story, and the admin route clears the old one when it
-- sets a new one. No row is rewritten. Everything below can be applied again
-- safely.
ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS featured_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS stories_one_featured
  ON stories ((featured_at IS NOT NULL)) WHERE featured_at IS NOT NULL;

-- Schema v14 (NEWS-442): a CFP item may name the story it is about, as a Breaking
-- item does. Null means no story. Existing rows stay null (no back-fill), and a
-- CFP item stays fixed once stored. Everything below can be applied again safely.
ALTER TABLE cfp_roundup_items
  ADD COLUMN IF NOT EXISTS story_id text REFERENCES stories (id);

CREATE INDEX IF NOT EXISTS cfp_roundup_items_story_idx
  ON cfp_roundup_items (story_id, roundup_at DESC) WHERE story_id IS NOT NULL;

-- Schema v15 (NEWS-277): when an agent's token was last accepted on an ingest
-- request, for the operator's agents list. Null means never. Existing agents stay
-- null (no back-fill). Everything below can be applied again safely.
ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS last_used_at timestamptz;

-- Schema v16 (NEWS-287): two indexes for reads that would otherwise scan a whole
-- table. The agent story list orders and pages by id COLLATE "C", which the primary
-- key (in the default collation) cannot serve. The story rail's "Also in" read looks
-- up entry_tags by tag_id, and that table's primary key starts with entry_id. No row
-- is changed. Everything below can be applied again safely.
CREATE INDEX IF NOT EXISTS stories_id_c_idx ON stories (id COLLATE "C");

CREATE INDEX IF NOT EXISTS entry_tags_tag_idx ON entry_tags (tag_id);

-- Schema v17 (NEWS-515): artifacts, the primary records behind entries and stories.
-- One row per link: url_key is the link in the form two posts are compared by, unique
-- among the artifacts that are not removed. entry_artifacts and story_artifacts attach
-- one artifact to many entries and stories. No row of another table is changed.
-- Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS artifacts (
  id text PRIMARY KEY,
  type text NOT NULL CONSTRAINT artifacts_type_check CHECK (
    type IN ('filing', 'ruling', 'executive_order', 'statute', 'report', 'dataset', 'transcript', 'document')
  ),
  title text NOT NULL,
  issuer text NOT NULL,
  url text NOT NULL,
  url_key text NOT NULL,
  dated_on date,
  reference text,
  written_by_agent_id text REFERENCES agents (id),
  written_by_user_id text REFERENCES users (id),
  removed_at timestamptz,
  removed_by_agent_id text REFERENCES agents (id),
  removed_by_user_id text REFERENCES users (id),
  removed_reason text,
  CONSTRAINT artifacts_one_writer CHECK (num_nonnulls(written_by_agent_id, written_by_user_id) = 1),
  CONSTRAINT artifacts_removal_complete CHECK (
    (
      removed_at IS NULL
      AND removed_reason IS NULL
      AND num_nonnulls(removed_by_agent_id, removed_by_user_id) = 0
    )
    OR (
      removed_at IS NOT NULL
      AND removed_reason IS NOT NULL
      AND char_length(removed_reason) BETWEEN 1 AND 500
      AND num_nonnulls(removed_by_agent_id, removed_by_user_id) = 1
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS artifacts_url_key_idx ON artifacts (url_key) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS entry_artifacts (
  entry_id text NOT NULL REFERENCES story_entries (id),
  artifact_id text NOT NULL REFERENCES artifacts (id),
  position integer NOT NULL,
  PRIMARY KEY (entry_id, artifact_id)
);

CREATE TABLE IF NOT EXISTS story_artifacts (
  story_id text NOT NULL REFERENCES stories (id),
  artifact_id text NOT NULL REFERENCES artifacts (id),
  written_by_agent_id text REFERENCES agents (id),
  written_by_user_id text REFERENCES users (id),
  PRIMARY KEY (story_id, artifact_id),
  CONSTRAINT story_artifacts_one_writer CHECK (num_nonnulls(written_by_agent_id, written_by_user_id) = 1)
);

-- Schema v18 (NEWS-371): sessions ended by signing out. One row per signed-out session:
-- its random id (never the cookie) and when it was signed out. The session check refuses
-- a listed id. A row is of no use once it is 7 days old, when the session is refused for
-- its age anyway; the next sign-out deletes it. No row of another table is changed.
-- Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS revoked_sessions (
  sid text PRIMARY KEY,
  revoked_at timestamptz NOT NULL
);

-- Schema v19 (NEWS-535): site-password sessions made while the operator account could not be
-- looked up, and completed later. One row per completed session: its random id (never the
-- cookie), the account and the stamp it was completed with, and when. The session check uses
-- the row in place of the account a cookie would name, and never changes it. A row is of no
-- use once it is 7 days old, as above; the next one written deletes it. The account has no
-- foreign key: a row that went away with its account would let the session be completed again.
-- No row of another table is changed. Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS completed_sessions (
  sid text PRIMARY KEY,
  user_id text NOT NULL,
  stamp text NOT NULL,
  completed_at timestamptz NOT NULL
);

-- Schema v20 (NEWS-544): access keys for AI assistants, and when the site received an entry.
-- assistant_keys holds one row per key a reader made: its SHA-256 hash (never the key) and the
-- session stamp of the account when it was made, so a new password or a disable ends it.
-- Turning a key off deletes its row. story_entries.received_at is filled by the database for
-- entries stored from now on. Entries stored before it have none, and no value is invented.
-- Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS assistant_keys (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users (id),
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE CONSTRAINT assistant_keys_hash_check CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  stamp text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS assistant_keys_user_idx ON assistant_keys (user_id);

ALTER TABLE story_entries
  ADD COLUMN IF NOT EXISTS received_at timestamptz;

ALTER TABLE story_entries
  ALTER COLUMN received_at SET DEFAULT now();

-- Schema v21 (NEWS-545): Claude's own apps, connected by signing in and allowing it.
-- assistant_connections holds one row per connection, with the session stamp of the account when
-- it was allowed, as assistant_keys does. Turning it off deletes the row and its tokens.
-- assistant_codes holds the one-time code an Allow hands to Claude; request_id lets one request be
-- allowed once. connection_id is what the code was traded for, so a code used twice can end it. It
-- has no foreign key: ending a connection must not wait on its code. Old codes are deleted when the
-- next is made. assistant_tokens holds the short-lived access tokens and the refresh tokens that
-- renew them; a used refresh token stays until it expires, so a copy used later is noticed.
-- Codes and tokens are stored as SHA-256 hashes only. No row of another table is changed.
-- Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS assistant_connections (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users (id),
  stamp text NOT NULL,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS assistant_connections_user_idx ON assistant_connections (user_id);

CREATE TABLE IF NOT EXISTS assistant_codes (
  code_hash text PRIMARY KEY CONSTRAINT assistant_codes_hash_check CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  request_id text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES users (id),
  stamp text NOT NULL,
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL,
  connection_id text
);

CREATE TABLE IF NOT EXISTS assistant_tokens (
  token_hash text PRIMARY KEY CONSTRAINT assistant_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  connection_id text NOT NULL REFERENCES assistant_connections (id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT assistant_tokens_kind_check CHECK (kind IN ('access', 'refresh')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS assistant_tokens_connection_idx ON assistant_tokens (connection_id);

-- Schema v22 (NEWS-551): how each feed's runs are going. One row per feed in feeders/sources.json,
-- replaced by every run's report, so a feed that runs often stays one row. failing_since and
-- failure_reason are set while the last reading or post failed. The last_good columns hold what the
-- last whole reading of the source gave, and stay when a later run fails. No row of another table is
-- changed. Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS feed_reports (
  feed text PRIMARY KEY,
  reported_at timestamptz NOT NULL,
  failing_since timestamptz,
  failure_reason text,
  last_good_at timestamptz,
  rows_read integer,
  rows_expected integer,
  covers_to date,
  CONSTRAINT feed_reports_failure_complete CHECK (num_nonnulls(failing_since, failure_reason) IN (0, 2)),
  CONSTRAINT feed_reports_reading_complete CHECK (num_nonnulls(last_good_at, rows_read, rows_expected, covers_to) IN (0, 4))
);

-- Schema v23 (NEWS-552): a Breaking item may link its via (a service that found it and asks for a
-- credit), and may be for the admin alone, such as one from a source licensed for personal use only.
-- Stored items get no link and stay visible as they were. Everything below can be applied again safely.
ALTER TABLE breaking_items
  ADD COLUMN IF NOT EXISTS via_url text,
  ADD COLUMN IF NOT EXISTS admin_only boolean NOT NULL DEFAULT false;

-- Schema v24 (NEWS-522): the admin creates and edits stories on the site. A draft is private to the
-- admin who made it, has no next check, and becomes a shared story when published; draft_hub_id is the
-- hub it then joins. admin_kept names the fields the admin set, which an agent's re-post leaves alone.
-- watch_instructions is the admin's note to the checker. Stored stories are not drafts, keep nothing
-- and have no note. Everything below can be applied again safely.
ALTER TABLE stories
  ADD COLUMN IF NOT EXISTS draft boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS draft_hub_id text,
  ADD COLUMN IF NOT EXISTS admin_kept text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS watch_instructions text;

-- Schema v25 (NEWS-522): readers suggest stories. A suggestion waits until the admin declines it, with
-- a note if they write one, or publishes the story they made from it (story_id, set while that story
-- is still a draft). No row of another table is changed. Everything below can be applied again safely.
CREATE TABLE IF NOT EXISTS story_suggestions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users (id),
  subject text NOT NULL,
  reason text,
  link text,
  state text NOT NULL DEFAULT 'waiting',
  created_at timestamptz NOT NULL,
  answered_at timestamptz,
  note text,
  story_id text REFERENCES stories (id) ON DELETE SET NULL,
  CONSTRAINT story_suggestions_subject_check CHECK (subject <> ''),
  CONSTRAINT story_suggestions_state_check CHECK (state IN ('waiting', 'added', 'declined')),
  CONSTRAINT story_suggestions_answered_check CHECK ((state = 'waiting') = (answered_at IS NULL))
);

CREATE INDEX IF NOT EXISTS story_suggestions_user_idx ON story_suggestions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS story_suggestions_story_idx ON story_suggestions (story_id);

-- Schema v26 (NEWS-562): the Places feeder says which stories' pages hold its list, so each Earthquakes
-- card shows its own check time. stories_checked maps a story id to that time; NULL means the feed's last
-- reading listed none. Stored rows are not changed. Everything below can be applied again safely.
ALTER TABLE feed_reports
  ADD COLUMN IF NOT EXISTS stories_checked jsonb;
