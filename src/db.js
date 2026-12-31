'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'aptipro.db');

let dbInstance = null;

function ensureSchema(db) {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS colleges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT UNIQUE NOT NULL,
      logo_url TEXT,
      city TEXT,
      subscription_plan TEXT NOT NULL DEFAULT 'standard' CHECK (subscription_plan IN ('free','standard','enterprise')),
      subscription_status TEXT NOT NULL DEFAULT 'active' CHECK (subscription_status IN ('active','trial','expired','suspended')),
      max_students INTEGER NOT NULL DEFAULT 500,
      approved INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      UNIQUE(college_id, name)
    );

    CREATE TABLE IF NOT EXISTS academic_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
      department_id INTEGER REFERENCES departments(id),
      name TEXT NOT NULL,
      academic_year TEXT NOT NULL,
      start_year INTEGER,
      end_year INTEGER,
      UNIQUE(college_id, name)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER REFERENCES colleges(id),
      department_id INTEGER REFERENCES departments(id),
      role TEXT NOT NULL CHECK (role IN ('student','faculty','college_admin','super_admin')),
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      avatar_color TEXT DEFAULT '#2948c8',
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK ((role = 'super_admin') = (college_id IS NULL))
    );

    CREATE TABLE IF NOT EXISTS student_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      college_id INTEGER NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
      register_no TEXT NOT NULL,
      year INTEGER NOT NULL CHECK (year BETWEEN 1 AND 5),
      batch_id INTEGER REFERENCES academic_batches(id),
      display_name TEXT,
      privacy_hide_name INTEGER NOT NULL DEFAULT 0,
      streak_days INTEGER NOT NULL DEFAULT 0,
      longest_streak INTEGER NOT NULL DEFAULT 0,
      last_active_date TEXT,
      total_practice INTEGER NOT NULL DEFAULT 0,
      UNIQUE(college_id, register_no)
    );

    CREATE TABLE IF NOT EXISTS faculty_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      college_id INTEGER NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
      designation TEXT,
      employee_id TEXT,
      assigned_batch_ids TEXT NOT NULL DEFAULT '[]',
      specialization TEXT
    );

    CREATE TABLE IF NOT EXISTS question_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      topic TEXT NOT NULL,
      description TEXT,
      UNIQUE(name, topic)
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER REFERENCES colleges(id),
      category_id INTEGER NOT NULL REFERENCES question_categories(id),
      difficulty TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
      body TEXT NOT NULL,
      options TEXT NOT NULL,
      correct INTEGER NOT NULL CHECK (correct BETWEEN 0 AND 3),
      explanation TEXT,
      marks REAL NOT NULL DEFAULT 1,
      negative_marks REAL NOT NULL DEFAULT 0,
      image_url TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('approved','pending','rejected')),
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      content_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_questions_hash ON questions(content_hash);
    CREATE INDEX IF NOT EXISTS idx_questions_cat ON questions(category_id, difficulty, status);
    CREATE INDEX IF NOT EXISTS idx_questions_college ON questions(college_id);

    CREATE TABLE IF NOT EXISTS tests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER REFERENCES colleges(id),
      created_by INTEGER REFERENCES users(id),
      title TEXT NOT NULL,
      description TEXT,
      category_name TEXT,
      topic TEXT,
      difficulty TEXT NOT NULL DEFAULT 'mixed' CHECK (difficulty IN ('easy','medium','hard','mixed')),
      total_questions INTEGER NOT NULL DEFAULT 0,
      total_marks REAL NOT NULL DEFAULT 0,
      duration_min INTEGER NOT NULL CHECK (duration_min IN (15,30,45,60)),
      starts_at TEXT,
      ends_at TEXT,
      negative_marking_enabled INTEGER NOT NULL DEFAULT 0,
      negative_marks_value REAL NOT NULL DEFAULT 0,
      shuffle_questions INTEGER NOT NULL DEFAULT 1,
      shuffle_options INTEGER NOT NULL DEFAULT 1,
      instructions TEXT,
      is_global INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','closed')),
      allow_retake INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS test_questions (
      test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id),
      college_id INTEGER REFERENCES colleges(id),
      position INTEGER NOT NULL,
      PRIMARY KEY(test_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS test_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id) ON DELETE CASCADE,
      test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
      department_id INTEGER REFERENCES departments(id),
      batch_id INTEGER REFERENCES academic_batches(id),
      student_id INTEGER REFERENCES users(id),
      assigned_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS test_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      test_id INTEGER NOT NULL REFERENCES tests(id),
      student_id INTEGER NOT NULL REFERENCES users(id),
      attempt_no INTEGER NOT NULL DEFAULT 1,
      question_order TEXT NOT NULL DEFAULT '[]',
      option_orders TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      submitted_at TEXT,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted','auto_submitted')),
      authorized_retake INTEGER NOT NULL DEFAULT 0,
      UNIQUE(test_id, student_id, attempt_no)
    );

    CREATE TABLE IF NOT EXISTS student_answers (
      attempt_id INTEGER NOT NULL REFERENCES test_attempts(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id),
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      selected INTEGER CHECK (selected IS NULL OR selected BETWEEN 0 AND 3),
      marked INTEGER NOT NULL DEFAULT 0,
      seconds INTEGER NOT NULL DEFAULT 0,
      saved_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(attempt_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS results (
      attempt_id INTEGER PRIMARY KEY REFERENCES test_attempts(id),
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      test_id INTEGER NOT NULL REFERENCES tests(id),
      student_id INTEGER NOT NULL REFERENCES users(id),
      total_questions INTEGER NOT NULL,
      answered_count INTEGER NOT NULL,
      correct_count INTEGER NOT NULL,
      wrong_count INTEGER NOT NULL,
      skipped_count INTEGER NOT NULL,
      total_marks REAL NOT NULL,
      score REAL NOT NULL,
      percentage REAL NOT NULL,
      accuracy REAL NOT NULL,
      time_seconds INTEGER NOT NULL,
      completed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TRIGGER IF NOT EXISTS trg_results_no_update
    BEFORE UPDATE ON results
    BEGIN
      SELECT RAISE(ABORT, 'Submitted test results are immutable and cannot be modified');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_results_no_delete
    BEFORE DELETE ON results
    BEGIN
      SELECT RAISE(ABORT, 'Submitted test results are immutable and cannot be deleted');
    END;

    CREATE TABLE IF NOT EXISTS leaderboards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      student_id INTEGER NOT NULL REFERENCES users(id),
      period TEXT NOT NULL,
      scope TEXT NOT NULL,
      score REAL NOT NULL,
      accuracy REAL NOT NULL,
      tests_count INTEGER NOT NULL DEFAULT 0,
      rank INTEGER NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER REFERENCES colleges(id),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL DEFAULT 'info',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER REFERENCES colleges(id),
      author_id INTEGER REFERENCES users(id),
      department_id INTEGER REFERENCES departments(id),
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high','urgent')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(user_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS practice_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER NOT NULL REFERENCES colleges(id),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id),
      category_id INTEGER NOT NULL REFERENCES question_categories(id),
      selected INTEGER NOT NULL CHECK (selected BETWEEN 0 AND 3),
      is_correct INTEGER NOT NULL,
      seconds INTEGER NOT NULL DEFAULT 0,
      is_daily_challenge INTEGER NOT NULL DEFAULT 0,
      practiced_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_practice_user ON practice_logs(user_id, practiced_at);

    CREATE TABLE IF NOT EXISTS learning_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER REFERENCES colleges(id),
      category_name TEXT NOT NULL,
      topic TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      content TEXT NOT NULL,
      formulas TEXT,
      difficulty TEXT NOT NULL DEFAULT 'medium',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college_id INTEGER,
      actor_id INTEGER,
      actor_name TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT,
      ip_address TEXT,
      at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_college ON audit_logs(college_id, at);

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      user_agent TEXT
    );
  `);
}

function getDb() {
  if (!dbInstance) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    dbInstance = new DatabaseSync(DB_PATH);
    ensureSchema(dbInstance);
  }
  return dbInstance;
}

function withTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const res = fn(db);
    db.exec('COMMIT;');
    return res;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw err;
  }
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

module.exports = {
  getDb,
  withTransaction,
  closeDb,
  DB_PATH,
  DATA_DIR,
};
