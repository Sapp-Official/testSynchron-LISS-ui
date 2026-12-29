CREATE TABLE IF NOT EXISTS system_state (
  id INTEGER PRIMARY KEY,
  maintenance BOOLEAN NOT NULL DEFAULT FALSE,
  broadcast_message TEXT NULL,
  broadcast_type TEXT NULL,
  festive_ambient BOOLEAN NOT NULL DEFAULT FALSE,
  version TEXT NOT NULL DEFAULT '1.0.0',
  hidden_pages JSONB NOT NULL DEFAULT '["notes"]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_state (id, maintenance)
VALUES (1, FALSE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NULL,
  year TEXT NULL,
  role TEXT NOT NULL DEFAULT 'Student',
  status TEXT NOT NULL DEFAULT 'Active',
  joined TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_users_last_seen_idx ON app_users (last_seen DESC);

CREATE TABLE IF NOT EXISTS logs (
  id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  details TEXT NULL
);

CREATE INDEX IF NOT EXISTS logs_created_at_idx ON logs (created_at DESC);

ALTER TABLE system_state ADD COLUMN IF NOT EXISTS hidden_pages JSONB NOT NULL DEFAULT '["notes"]';
ALTER TABLE system_state ADD COLUMN IF NOT EXISTS festive_ambient BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT NULL;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT NULL;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS subscription_status TEXT NULL;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS show_supporter BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS app_notes (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  subject_id TEXT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_notes_student_id_idx ON app_notes (student_id);

CREATE TABLE IF NOT EXISTS app_feedback (
  id TEXT PRIMARY KEY,
  ticket_number TEXT NOT NULL UNIQUE,
  student_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  severity INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 5),
  details TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_feedback_student_id_idx ON app_feedback (student_id);
CREATE INDEX IF NOT EXISTS app_feedback_created_at_idx ON app_feedback (created_at DESC);

ALTER TABLE app_feedback ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open';
ALTER TABLE app_feedback ADD COLUMN IF NOT EXISTS resolved_notified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS app_assignments (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  due_date TIMESTAMPTZ NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  priority TEXT NOT NULL DEFAULT 'Medium',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_assignments_student_id_idx ON app_assignments (student_id);
ALTER TABLE app_assignments ALTER COLUMN due_date DROP NOT NULL;
ALTER TABLE app_assignments ADD COLUMN IF NOT EXISTS subject_id TEXT NULL;

ALTER TABLE system_state ADD COLUMN IF NOT EXISTS version TEXT NOT NULL DEFAULT '1.0.0';

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS user_preferences JSONB NULL;

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS blacklisted BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS canvas_links (
  id TEXT PRIMARY KEY,
  class_name TEXT NOT NULL,
  canvas_url TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  school_year INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE canvas_links ADD COLUMN IF NOT EXISTS school_year INTEGER;
UPDATE canvas_links SET school_year = EXTRACT(YEAR FROM (created_at AT TIME ZONE 'Australia/Sydney'))::int WHERE school_year IS NULL;
ALTER TABLE canvas_links ALTER COLUMN school_year SET NOT NULL;
ALTER TABLE canvas_links DROP CONSTRAINT IF EXISTS canvas_links_class_name_student_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS canvas_links_student_year_class_key ON canvas_links (student_id, school_year, class_name);
CREATE INDEX IF NOT EXISTS canvas_links_class_name_idx ON canvas_links (class_name);
CREATE INDEX IF NOT EXISTS canvas_links_student_id_idx ON canvas_links (student_id);

CREATE TABLE IF NOT EXISTS canvas_class_links (
  id TEXT PRIMARY KEY,
  class_key TEXT NOT NULL,
  school_year INTEGER NOT NULL,
  class_name TEXT NOT NULL,
  course_id TEXT NOT NULL,
  submitted_by TEXT NOT NULL,
  locked_status TEXT NULL CHECK (locked_status IN ('verified', 'rejected')),
  reports_acknowledged INTEGER NOT NULL DEFAULT 0,
  duplicate_notified_courses TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_year, class_key, course_id)
);

ALTER TABLE canvas_class_links ADD COLUMN IF NOT EXISTS duplicate_notified_courses TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE canvas_class_links ADD COLUMN IF NOT EXISTS reports_acknowledged INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS canvas_class_links_submitted_by_idx ON canvas_class_links (submitted_by, created_at);

CREATE TABLE IF NOT EXISTS canvas_class_link_votes (
  link_id TEXT NOT NULL REFERENCES canvas_class_links(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL,
  vote SMALLINT NOT NULL CHECK (vote IN (1, -1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (link_id, student_id)
);

CREATE INDEX IF NOT EXISTS canvas_class_link_votes_student_idx ON canvas_class_link_votes (student_id);

CREATE TABLE IF NOT EXISTS shared_resources (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS shared_resources_sender_id_idx ON shared_resources (sender_id);
CREATE INDEX IF NOT EXISTS shared_resources_recipient_id_idx ON shared_resources (recipient_id);
CREATE INDEX IF NOT EXISTS shared_resources_status_idx ON shared_resources (status);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notifications_user_id_idx ON notifications (user_id);
CREATE INDEX IF NOT EXISTS notifications_read_idx ON notifications (read);
CREATE INDEX IF NOT EXISTS notifications_created_at_idx ON notifications (created_at DESC);

CREATE TABLE IF NOT EXISTS data_deletion_requests (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  name TEXT NULL,
  email TEXT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS data_deletion_requests_pending_key
  ON data_deletion_requests (student_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS data_deletion_requests_created_at_idx ON data_deletion_requests (created_at DESC);

CREATE TABLE IF NOT EXISTS broadcast_notifications (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  created_by TEXT NULL,
  target_years TEXT[] NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE broadcast_notifications ADD COLUMN IF NOT EXISTS target_years TEXT[] NULL;

CREATE INDEX IF NOT EXISTS broadcast_notifications_created_at_idx ON broadcast_notifications (created_at DESC);

CREATE TABLE IF NOT EXISTS broadcast_notification_dismissals (
  broadcast_id TEXT NOT NULL REFERENCES broadcast_notifications(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (broadcast_id, student_id)
);

CREATE INDEX IF NOT EXISTS broadcast_notification_dismissals_student_idx ON broadcast_notification_dismissals (student_id);

CREATE TABLE IF NOT EXISTS app_build_notes (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  author TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_build_notes_created_at_idx ON app_build_notes (created_at DESC);

DROP TABLE IF EXISTS ai_usage_logs;
DROP TABLE IF EXISTS ai_cache;
ALTER TABLE system_state DROP COLUMN IF EXISTS ai_provider;
ALTER TABLE system_state DROP COLUMN IF EXISTS ai_model;
ALTER TABLE system_state DROP COLUMN IF EXISTS ai_disabled;
ALTER TABLE system_state DROP COLUMN IF EXISTS ai_features;

-- LISS data.
CREATE TABLE IF NOT EXISTS liss_teachers (
  teacher_id TEXT PRIMARY KEY,
  code TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS liss_student_identities (
  student_id TEXT PRIMARY KEY,
  email TEXT NOT NULL
);
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'liss_student_identities' AND column_name = 'email'
  ) THEN
    CREATE INDEX IF NOT EXISTS liss_student_identity_email_idx ON liss_student_identities (email);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS liss_class_memberships (
  student_id TEXT NOT NULL,
  class_code TEXT NOT NULL,
  PRIMARY KEY (student_id, class_code)
);
CREATE INDEX IF NOT EXISTS liss_class_membership_class_idx ON liss_class_memberships (class_code);

CREATE TABLE IF NOT EXISTS liss_classes (
  class_code TEXT PRIMARY KEY,
  class_name TEXT NOT NULL DEFAULT '',
  subject_code TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS liss_timetable_lessons (
  class_code TEXT NOT NULL,
  day INTEGER NOT NULL,
  period TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  room TEXT,
  teacher_id TEXT,
  PRIMARY KEY (class_code, day, period)
);
CREATE INDEX IF NOT EXISTS liss_timetable_lesson_class_idx ON liss_timetable_lessons (class_code);

CREATE TABLE IF NOT EXISTS liss_daily_variations (
  date TEXT NOT NULL,
  period TEXT NOT NULL,
  class_code TEXT NOT NULL,
  room TEXT,
  teacher_id TEXT,
  replacing TEXT,
  PRIMARY KEY (date, period, class_code)
);

CREATE TABLE IF NOT EXISTS liss_bell_times (
  id TEXT PRIMARY KEY,
  data JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS liss_calendar (
  id TEXT PRIMARY KEY,
  data JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS liss_rooms (
  room_id TEXT PRIMARY KEY,
  data JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS liss_events (
  id TEXT PRIMARY KEY,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  data JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS liss_events_range_idx ON liss_events (start_date, end_date);

CREATE TABLE IF NOT EXISTS liss_families (
  code TEXT PRIMARY KEY,
  data JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS app_users_email_lower_idx ON app_users (LOWER(email));

CREATE TABLE IF NOT EXISTS auth_otp_codes (
  id BIGSERIAL PRIMARY KEY,
  email_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auth_otp_codes_email_idx ON auth_otp_codes (email_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS auth_passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  name TEXT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  transports TEXT NULL,
  aaguid TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS auth_passkeys_user_idx ON auth_passkeys (user_id);

CREATE TABLE IF NOT EXISTS auth_passkey_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,
  user_id TEXT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auth_passkey_challenges_expires_idx ON auth_passkey_challenges (expires_at);

