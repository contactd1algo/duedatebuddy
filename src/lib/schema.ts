/**
 * Database schema. Idempotent: runs on every boot.
 * Times are stored as timestamptz (UTC); each family carries an IANA timezone
 * used for quiet hours, kickoff and digest times.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS families (
  id SERIAL PRIMARY KEY,
  parent_name TEXT NOT NULL,
  parent_phone TEXT NOT NULL,
  parent_email TEXT,
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  quiet_start TEXT NOT NULL DEFAULT '21:30',
  quiet_end TEXT NOT NULL DEFAULT '07:00',
  kickoff_time TEXT NOT NULL DEFAULT '15:30',
  digest_time TEXT NOT NULL DEFAULT '20:00',
  parent_consent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  birth_year INTEGER,
  student_agreed_at TIMESTAMPTZ,
  sms_opt_in_at TIMESTAMPTZ,
  sms_opted_out_at TIMESTAMPTZ,
  coach_style TEXT NOT NULL DEFAULT 'friendly',
  intensity INTEGER NOT NULL DEFAULT 1,
  paused_until TIMESTAMPTZ,
  last_kickoff_on TEXT,
  last_digest_on TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assignments (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT,
  course TEXT,
  title TEXT NOT NULL,
  description TEXT,
  link TEXT,
  due_at TIMESTAMPTZ NOT NULL,
  est_minutes INTEGER NOT NULL DEFAULT 45,
  status TEXT NOT NULL DEFAULT 'open',
  completed_at TIMESTAMPTZ,
  proof TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, source, external_id)
);

CREATE TABLE IF NOT EXISTS work_blocks (
  id SERIAL PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  rung INTEGER NOT NULL DEFAULT 0,
  nudges_at_rung INTEGER NOT NULL DEFAULT 0,
  snoozes INTEGER NOT NULL DEFAULT 0,
  next_check_at TIMESTAMPTZ,
  called BOOLEAN NOT NULL DEFAULT false,
  parent_alerted BOOLEAN NOT NULL DEFAULT false,
  last_reply_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  audience TEXT NOT NULL,
  channel TEXT NOT NULL,
  body TEXT NOT NULL,
  reason TEXT,
  rung INTEGER,
  block_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_student_created ON messages (student_id, created_at);

CREATE TABLE IF NOT EXISTS risk_events (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  message_id INTEGER,
  level TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sources (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE families ADD COLUMN IF NOT EXISTS school_end TEXT NOT NULL DEFAULT '15:00';
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS proof_requested_at TIMESTAMPTZ;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS proof_reminders INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS verified_by TEXT;

ALTER TABLE students ADD COLUMN IF NOT EXISTS intake_code TEXT NOT NULL DEFAULT substr(md5(random()::text), 1, 10);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Login and phone verification. Secrets are stored only as SHA-256 hashes.
ALTER TABLE families ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS opt_in_requested_at TIMESTAMPTZ;
-- Old dashboard link tokens are replaced by sessions.
ALTER TABLE families DROP COLUMN IF EXISTS access_token;

CREATE TABLE IF NOT EXISTS auth_codes (
  id SERIAL PRIMARY KEY,
  challenge_hash TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  payload TEXT,
  ip TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  sim_code TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS auth_codes_phone_created ON auth_codes (phone, created_at);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

-- Daily homework check-in: the coach asks for the homework list every school day.
ALTER TABLE students ADD COLUMN IF NOT EXISTS checkin_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE students ADD COLUMN IF NOT EXISTS checkin_asked_at TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS checkin_answered_at TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS checkin_answer TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS checkin_reminders INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
)
`;
