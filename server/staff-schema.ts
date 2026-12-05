export const staffSchema = `
CREATE TABLE IF NOT EXISTS staff_roles (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  staff_role TEXT NOT NULL CHECK(staff_role IN ('instructor','coordinator')),
  assigned_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS staff_assignments (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL DEFAULT '',
  assigned_at TEXT NOT NULL,
  UNIQUE(account_id, course_id, batch_id)
);
CREATE INDEX IF NOT EXISTS staff_assignments_account ON staff_assignments(account_id, course_id);
CREATE TABLE IF NOT EXISTS login_otps (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  login_tab TEXT NOT NULL CHECK(login_tab IN ('student','admin')),
  purpose TEXT NOT NULL CHECK(purpose IN ('otp_login','2fa')),
  code_hash TEXT NOT NULL,
  remember INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_otps_account ON login_otps(account_id, created_at DESC);
CREATE TABLE IF NOT EXISTS gmail_mail_connections (
  admin_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  password_sealed TEXT NOT NULL,
  connected_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_provider_overrides (
  admin_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('microsoft','titan','gmail')),
  revision TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS instructor_messages (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  instructor_id TEXT NOT NULL DEFAULT '',
  sender_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK(sender_role IN ('student','instructor','admin')),
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS instructor_messages_course ON instructor_messages(course_id, student_id, created_at DESC);
CREATE TABLE IF NOT EXISTS live_session_topics (
  class_id TEXT PRIMARY KEY REFERENCES live_classes(id) ON DELETE CASCADE,
  topic TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS instructor_session_attendance (
  class_id TEXT NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  instructor_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  checked_in_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(class_id, instructor_id)
);
CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK(category IN ('revit_install','software','website','other')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','resolved')),
  assigned_to TEXT NOT NULL DEFAULT '',
  resolved_by TEXT NOT NULL DEFAULT '',
  resolved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS support_tickets_status ON support_tickets(status, updated_at DESC);
CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK(sender_role IN ('student','coordinator','admin')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS support_ticket_messages_ticket ON support_ticket_messages(ticket_id, created_at ASC);
CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL,
  event_type TEXT NOT NULL,
  course_id TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_logs_recent ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS activity_logs_actor ON activity_logs(actor_id, created_at DESC);
`;
