-- =============================================================================
-- AptiPro – Multi-College Campus Aptitude Platform
-- Production PostgreSQL 15+ Multi-Tenant Schema with Row-Level Security (RLS)
-- =============================================================================

CREATE TABLE colleges (
  id serial PRIMARY KEY,
  code text UNIQUE NOT NULL,
  name text UNIQUE NOT NULL,
  logo_url text,
  city text,
  subscription_plan text NOT NULL DEFAULT 'standard' CHECK (subscription_plan IN ('free','standard','enterprise')),
  subscription_status text NOT NULL DEFAULT 'active' CHECK (subscription_status IN ('active','trial','expired','suspended')),
  max_students int NOT NULL DEFAULT 500,
  approved boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE departments (
  id serial PRIMARY KEY,
  college_id int NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
  name text NOT NULL,
  code text NOT NULL,
  UNIQUE(college_id, name),
  UNIQUE(college_id, id)
);

CREATE TABLE academic_batches (
  id serial PRIMARY KEY,
  college_id int NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
  department_id int REFERENCES departments(id),
  name text NOT NULL,
  academic_year text NOT NULL,
  start_year int,
  end_year int,
  UNIQUE(college_id, name),
  UNIQUE(college_id, id)
);

CREATE TABLE users (
  id serial PRIMARY KEY,
  college_id int REFERENCES colleges(id),
  department_id int,
  role text NOT NULL CHECK (role IN ('student','faculty','college_admin','super_admin')),
  name text NOT NULL,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  avatar_color text DEFAULT '#2948c8',
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'super_admin') = (college_id IS NULL)),
  FOREIGN KEY (college_id, department_id) REFERENCES departments(college_id, id),
  UNIQUE(college_id, id)
);

CREATE TABLE student_profiles (
  user_id int PRIMARY KEY,
  college_id int NOT NULL,
  register_no text NOT NULL,
  year int NOT NULL CHECK (year BETWEEN 1 AND 5),
  batch_id int,
  display_name text,
  privacy_hide_name boolean NOT NULL DEFAULT false,
  streak_days int NOT NULL DEFAULT 0,
  longest_streak int NOT NULL DEFAULT 0,
  last_active_date date,
  total_practice int NOT NULL DEFAULT 0,
  UNIQUE(college_id, register_no),
  FOREIGN KEY (college_id, user_id) REFERENCES users(college_id, id) ON DELETE CASCADE,
  FOREIGN KEY (college_id, batch_id) REFERENCES academic_batches(college_id, id)
);

CREATE TABLE faculty_profiles (
  user_id int PRIMARY KEY,
  college_id int NOT NULL,
  designation text,
  employee_id text,
  assigned_batch_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  specialization text,
  FOREIGN KEY (college_id, user_id) REFERENCES users(college_id, id) ON DELETE CASCADE
);

CREATE TABLE question_categories (
  id serial PRIMARY KEY,
  name text NOT NULL,
  topic text NOT NULL,
  description text,
  UNIQUE(name, topic)
);

-- college_id NULL = global question bank content
CREATE TABLE questions (
  id serial PRIMARY KEY,
  college_id int REFERENCES colleges(id),
  category_id int NOT NULL REFERENCES question_categories(id),
  difficulty text NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
  body text NOT NULL,
  options jsonb NOT NULL CHECK (jsonb_array_length(options) = 4),
  correct smallint NOT NULL CHECK (correct BETWEEN 0 AND 3),
  explanation text,
  marks numeric(6,2) NOT NULL DEFAULT 1,
  negative_marks numeric(6,2) NOT NULL DEFAULT 0,
  image_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('approved','pending','rejected')),
  created_by int REFERENCES users(id),
  approved_by int REFERENCES users(id),
  content_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_questions_hash ON questions(content_hash);
CREATE INDEX idx_questions_cat ON questions(category_id, difficulty, status);

CREATE TABLE tests (
  id serial PRIMARY KEY,
  college_id int REFERENCES colleges(id),
  created_by int REFERENCES users(id),
  title text NOT NULL,
  description text,
  category_name text,
  topic text,
  difficulty text NOT NULL DEFAULT 'mixed' CHECK (difficulty IN ('easy','medium','hard','mixed')),
  total_questions int NOT NULL DEFAULT 0,
  total_marks numeric(8,2) NOT NULL DEFAULT 0,
  duration_min int NOT NULL CHECK (duration_min IN (15,30,45,60)),
  starts_at timestamptz,
  ends_at timestamptz,
  negative_marking_enabled boolean NOT NULL DEFAULT false,
  negative_marks_value numeric(6,2) NOT NULL DEFAULT 0,
  shuffle_questions boolean NOT NULL DEFAULT true,
  shuffle_options boolean NOT NULL DEFAULT true,
  instructions text,
  is_global boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','closed')),
  allow_retake boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE test_questions (
  test_id int NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  question_id int NOT NULL REFERENCES questions(id),
  college_id int REFERENCES colleges(id),
  position int NOT NULL,
  PRIMARY KEY(test_id, question_id)
);

CREATE TABLE test_assignments (
  id serial PRIMARY KEY,
  college_id int NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
  test_id int NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  department_id int REFERENCES departments(id),
  batch_id int REFERENCES academic_batches(id),
  student_id int REFERENCES users(id),
  assigned_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE test_attempts (
  id serial PRIMARY KEY,
  college_id int NOT NULL REFERENCES colleges(id),
  test_id int NOT NULL REFERENCES tests(id),
  student_id int NOT NULL REFERENCES users(id),
  attempt_no int NOT NULL DEFAULT 1,
  question_order jsonb NOT NULL DEFAULT '[]'::jsonb,
  option_orders jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  submitted_at timestamptz,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted','auto_submitted')),
  authorized_retake boolean NOT NULL DEFAULT false,
  UNIQUE(test_id, student_id, attempt_no)
);

CREATE TABLE student_answers (
  attempt_id int NOT NULL REFERENCES test_attempts(id) ON DELETE CASCADE,
  question_id int NOT NULL REFERENCES questions(id),
  college_id int NOT NULL REFERENCES colleges(id),
  selected smallint CHECK (selected IS NULL OR selected BETWEEN 0 AND 3),
  marked boolean NOT NULL DEFAULT false,
  seconds int NOT NULL DEFAULT 0,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(attempt_id, question_id)
);

CREATE TABLE results (
  attempt_id int PRIMARY KEY REFERENCES test_attempts(id),
  college_id int NOT NULL REFERENCES colleges(id),
  test_id int NOT NULL REFERENCES tests(id),
  student_id int NOT NULL REFERENCES users(id),
  total_questions int NOT NULL,
  answered_count int NOT NULL,
  correct_count int NOT NULL,
  wrong_count int NOT NULL,
  skipped_count int NOT NULL,
  total_marks numeric(8,2) NOT NULL,
  score numeric(8,2) NOT NULL,
  percentage numeric(6,2) NOT NULL,
  accuracy numeric(6,2) NOT NULL,
  time_seconds int NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leaderboards (
  id serial PRIMARY KEY,
  college_id int NOT NULL REFERENCES colleges(id),
  student_id int NOT NULL REFERENCES users(id),
  period text NOT NULL,
  scope text NOT NULL,
  score numeric(8,2) NOT NULL,
  accuracy numeric(6,2) NOT NULL,
  tests_count int NOT NULL DEFAULT 0,
  rank int NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id serial PRIMARY KEY,
  college_id int REFERENCES colleges(id),
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL DEFAULT 'info',
  title text NOT NULL,
  body text NOT NULL,
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE announcements (
  id serial PRIMARY KEY,
  college_id int REFERENCES colleges(id),
  author_id int REFERENCES users(id),
  department_id int REFERENCES departments(id),
  title text NOT NULL,
  body text NOT NULL,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high','urgent')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bookmarks (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id int NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  college_id int NOT NULL REFERENCES colleges(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, question_id)
);

CREATE TABLE practice_logs (
  id serial PRIMARY KEY,
  college_id int NOT NULL REFERENCES colleges(id),
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id int NOT NULL REFERENCES questions(id),
  category_id int NOT NULL REFERENCES question_categories(id),
  selected smallint NOT NULL CHECK (selected BETWEEN 0 AND 3),
  is_correct boolean NOT NULL,
  seconds int NOT NULL DEFAULT 0,
  is_daily_challenge boolean NOT NULL DEFAULT false,
  practiced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE learning_materials (
  id serial PRIMARY KEY,
  college_id int REFERENCES colleges(id),
  category_name text NOT NULL,
  topic text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  content text NOT NULL,
  formulas text,
  difficulty text NOT NULL DEFAULT 'medium',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id serial PRIMARY KEY,
  college_id int,
  actor_id int,
  actor_name text,
  actor_role text,
  action text NOT NULL,
  target_type text,
  target_id text,
  details text,
  ip_address text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text
);

-- =============================================================================
-- Multi-Tenant Row-Level Security (RLS)
-- =============================================================================
CREATE FUNCTION cid() RETURNS int LANGUAGE sql STABLE AS
  $$SELECT nullif(current_setting('app.college', true), '')::int$$;
CREATE FUNCTION is_super() RETURNS bool LANGUAGE sql STABLE AS
  $$SELECT current_setting('app.role', true) = 'super_admin'$$;

DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'college_id' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (is_super() OR college_id = cid()) WITH CHECK (is_super() OR college_id = cid())', t);
  END LOOP;
END $$;

CREATE POLICY global_q ON questions FOR SELECT USING (college_id IS NULL);
CREATE POLICY global_t ON tests FOR SELECT USING (college_id IS NULL);
CREATE POLICY global_tq ON test_questions FOR SELECT USING (college_id IS NULL);
CREATE POLICY global_ann ON announcements FOR SELECT USING (college_id IS NULL);
CREATE POLICY global_lm ON learning_materials FOR SELECT USING (college_id IS NULL);

ALTER TABLE colleges ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_college ON colleges USING (is_super() OR id = cid()) WITH CHECK (is_super());

-- Immutability guard: submitted test results cannot be modified or deleted
CREATE FUNCTION frozen_results() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Submitted test results are immutable and cannot be modified or deleted';
END $$;
CREATE TRIGGER trg_results_immutable BEFORE UPDATE OR DELETE ON results
  FOR EACH ROW EXECUTE FUNCTION frozen_results();

-- Non-owner application role so RLS is strictly enforced
CREATE ROLE aptipro_app LOGIN;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aptipro_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO aptipro_app;
