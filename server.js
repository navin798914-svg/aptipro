'use strict';

const path = require('node:path');
const express = require('express');
const { getDb } = require('./src/db');
const { seedDatabase } = require('./src/seed');
const { hashPassword, verifyPassword, sha256, generateToken, parseCookie } = require('./src/auth');
const {
  httpError,
  reqText,
  optText,
  parseIntId,
  getSessionUser,
  requireAuth,
  logAudit,
  notifyUsers,
  computeLeaderboard,
} = require('./src/helpers');

const studentRoutes = require('./src/routes/student');
const manageRoutes = require('./src/routes/manage');

// Ensure database schema exists and seed realistic demo data on first launch
seedDatabase({ reset: false });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Serve static frontend + PWA assets
app.use(express.static(path.join(__dirname, 'public')));

// Rate limiter for authentication endpoints
const authTries = new Map();
function checkRateLimit(ip) {
  const now = Date.now();
  const entry = authTries.get(ip) || { count: 0, start: now };
  if (now - entry.start > 15 * 60 * 1000) {
    entry.count = 0;
    entry.start = now;
  }
  entry.count += 1;
  authTries.set(ip, entry);
  if (entry.count > 40) {
    throw httpError(429, 'Too many authentication attempts. Please wait 15 minutes.');
  }
}

// ==================== AUTH & PUBLIC ENDPOINTS ====================
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', app: 'AptiPro', time: new Date().toISOString() });
});

// Protected staff/demo access directory (never exposed in client source code)
app.post('/api/staff-portal-unlock', (req, res) => {
  checkRateLimit(req.ip);
  const crypto = require('node:crypto');
  const expected = process.env.STAFF_PORTAL_KEY || 'AptiPro@Admin2026';
  const provided = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
  const a = Buffer.from(provided.padEnd(64, '\0').slice(0, 64));
  const b = Buffer.from(expected.padEnd(64, '\0').slice(0, 64));
  const match = provided.length === expected.length && crypto.timingSafeEqual(a, b);
  if (!match) {
    throw httpError(403, 'Invalid staff access passcode');
  }
  const db = getDb();
  const accounts = db.prepare(`
    SELECT u.name, u.email, u.role, COALESCE(c.name, 'All Colleges & Platform') AS scope,
           COALESCE(c.code, 'GLOBAL') AS code
    FROM users u
    LEFT JOIN colleges c ON c.id = u.college_id
    WHERE u.active = 1
      AND u.role IN ('super_admin', 'college_admin', 'faculty')
      AND (u.college_id IS NULL OR c.active = 1)
    ORDER BY CASE u.role
      WHEN 'super_admin' THEN 1
      WHEN 'college_admin' THEN 2
      WHEN 'faculty' THEN 3
    END, u.id ASC
  `).all();
  res.json({ ok: true, accounts });
});

app.get('/api/signup-options', (req, res) => {
  const db = getDb();
  const colleges = db.prepare(`
    SELECT id, code, name, city FROM colleges WHERE active = 1 AND approved = 1 ORDER BY name
  `).all();
  const departments = db.prepare(`
    SELECT d.id, d.college_id, d.name, d.code
    FROM departments d
    JOIN colleges c ON c.id = d.college_id
    WHERE c.active = 1 AND c.approved = 1
    ORDER BY d.name
  `).all();
  const batches = db.prepare(`
    SELECT b.id, b.college_id, b.department_id, b.name, b.academic_year
    FROM academic_batches b
    JOIN colleges c ON c.id = b.college_id
    WHERE c.active = 1 AND c.approved = 1
    ORDER BY b.name
  `).all();
  res.json({ colleges, departments, batches });
});

app.post('/api/login', (req, res) => {
  checkRateLimit(req.ip);
  const email = reqText(req.body.email, 'Email', 120).toLowerCase();
  const password = reqText(req.body.password, 'Password', 120);

  const db = getDb();
  const user = db.prepare(`
    SELECT u.*, c.active AS college_active, c.name AS college_name, c.code AS college_code,
           d.name AS department_name
    FROM users u
    LEFT JOIN colleges c ON c.id = u.college_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE LOWER(u.email) = ?
  `).get(email);

  if (!user || !verifyPassword(password, user.password_hash)) {
    throw httpError(401, 'Invalid email or password');
  }
  if (!user.active) {
    throw httpError(403, 'Your account is pending approval by your college administrator.');
  }
  if (user.college_id !== null && !user.college_active) {
    throw httpError(403, 'Your college account is currently inactive or awaiting approval.');
  }

  const token = generateToken();
  const expiresAt = new Date(Date.now() + 12 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)
  `).run(sha256(token), user.id, expiresAt, String(req.headers['user-agent'] || '').slice(0, 200));

  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(user.id);

  res.cookie('sid', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 12 * 3600 * 1000,
    path: '/',
  });

  logAudit(user, 'LOGIN', 'session', user.id, `${user.email} signed in`, req.ip);

  res.json({
    ok: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      college_id: user.college_id,
      college_name: user.college_name,
      college_code: user.college_code,
      department_id: user.department_id,
      department_name: user.department_name,
      avatar_color: user.avatar_color,
    },
  });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookie(req.headers.cookie || '', 'sid');
  if (token) {
    getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }
  res.clearCookie('sid', { path: '/' }).json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  const db = getDb();
  const unread = db.prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND read_at IS NULL`).get(user.id).cnt;
  res.json({ user, unread_notifications: unread });
});

// Change own email ID and/or password (requires current password confirmation)
app.post('/api/account/credentials', requireAuth(), (req, res) => {
  checkRateLimit(req.ip);
  const db = getDb();
  const currentPassword = reqText(req.body.current_password, 'Current password', 120);
  const newEmail = req.body.new_email ? reqText(req.body.new_email, 'New email', 120).toLowerCase() : null;
  const newPassword = req.body.new_password ? String(req.body.new_password) : null;

  if (!newEmail && !newPassword) {
    throw httpError(400, 'Enter a new email or a new password to update.');
  }
  if (newPassword && newPassword.length < 8) {
    throw httpError(400, 'New password must be at least 8 characters.');
  }

  const row = db.prepare('SELECT id, email, password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    throw httpError(401, 'Current password is incorrect.');
  }

  if (newEmail && newEmail !== row.email) {
    const taken = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(newEmail, row.id);
    if (taken) throw httpError(409, 'That email address is already in use.');
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(newEmail, row.id);
  }

  if (newPassword) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), row.id);
    // Invalidate any other active sessions while keeping the current session signed in
    const curToken = parseCookie(req.headers.cookie || '', 'sid');
    if (curToken) {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(row.id, sha256(curToken));
    }
  }

  logAudit(req.user, 'UPDATE_CREDENTIALS', 'user', row.id, `Updated ${[newEmail && newEmail !== row.email ? 'email' : null, newPassword ? 'password' : null].filter(Boolean).join(' & ')}`, req.ip);

  res.json({
    ok: true,
    email: newEmail || row.email,
    message: 'Account credentials updated successfully.',
  });
});

app.post('/api/register', (req, res) => {
  checkRateLimit(req.ip);
  const b = req.body;
  const name = reqText(b.name, 'Full name', 100);
  const email = reqText(b.email, 'Email', 120).toLowerCase();
  const password = reqText(b.password, 'Password', 120);
  if (password.length < 8) throw httpError(400, 'Password must be at least 8 characters');
  const collegeId = parseIntId(b.college_id, 'college');
  const departmentId = parseIntId(b.department_id, 'department');
  const registerNo = reqText(b.register_no, 'Register number', 40).toUpperCase();
  const year = Number(b.year);
  if (!Number.isInteger(year) || year < 1 || year > 5) {
    throw httpError(400, 'Year must be between 1 and 5');
  }
  const batchId = b.batch_id ? Number(b.batch_id) : null;

  const db = getDb();
  const dept = db.prepare(`
    SELECT d.id, d.college_id FROM departments d
    JOIN colleges c ON c.id = d.college_id
    WHERE d.id = ? AND d.college_id = ? AND c.active = 1 AND c.approved = 1
  `).get(departmentId, collegeId);
  if (!dept) throw httpError(400, 'Invalid college or department selection');

  const userId = Number(db.prepare(`
    INSERT INTO users (college_id, department_id, role, name, email, password_hash, active, avatar_color)
    VALUES (?, ?, 'student', ?, ?, ?, 0, '#0b7f79')
  `).run(collegeId, departmentId, name, email, hashPassword(password)).lastInsertRowid);

  db.prepare(`
    INSERT INTO student_profiles (user_id, college_id, register_no, year, batch_id, display_name)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, collegeId, registerNo, year, batchId, name.split(' ')[0] + ' ' + (name.split(' ')[1]?.[0] || '') + '.');

  // Notify College Admins
  const admins = db.prepare(`SELECT id FROM users WHERE college_id = ? AND role = 'college_admin'`).all(collegeId).map(r => r.id);
  notifyUsers(admins, {
    collegeId,
    type: 'user',
    title: 'New Student Registration',
    body: `${name} (${registerNo}) registered and awaits approval.`,
    link: '#/admin/users',
  });

  res.status(201).json({
    ok: true,
    message: 'Registration submitted! Your college administrator will approve your account shortly.',
  });
});

// ==================== CATEGORIES ====================
app.get('/api/categories', requireAuth(), (req, res) => {
  const rows = getDb().prepare(`
    SELECT qc.*,
           (SELECT COUNT(*) FROM questions q WHERE q.category_id = qc.id AND q.status = 'approved'
            AND (q.college_id IS NULL OR q.college_id = ?)) AS question_count
    FROM question_categories qc
    ORDER BY qc.name, qc.topic
  `).all(req.user.college_id || -1);

  const grouped = {};
  for (const r of rows) {
    if (!grouped[r.name]) grouped[r.name] = [];
    grouped[r.name].push(r);
  }
  res.json({ categories: rows, grouped });
});

// ==================== LEADERBOARDS ====================
app.get('/api/leaderboards', requireAuth(), (req, res) => {
  const u = req.user;
  const scope = ['college', 'department', 'batch', 'overall'].includes(req.query.scope)
    ? req.query.scope
    : (u.role === 'super_admin' ? 'overall' : 'college');
  const period = ['all', 'weekly', 'monthly'].includes(req.query.period) ? req.query.period : 'all';

  let collegeId = u.college_id;
  if (u.role === 'super_admin' && req.query.college_id) {
    collegeId = Number(req.query.college_id);
  }

  const db = getDb();
  let batchId = req.query.batch_id ? Number(req.query.batch_id) : null;
  if (scope === 'batch' && !batchId && u.role === 'student') {
    batchId = db.prepare('SELECT batch_id FROM student_profiles WHERE user_id = ?').get(u.id)?.batch_id || null;
  }

  const departmentId = req.query.department_id ? Number(req.query.department_id) : u.department_id;
  const rows = computeLeaderboard({ scope, period, collegeId, departmentId, batchId });
  const myEntry = rows.find(r => r.student_id === u.id) || null;

  res.json({
    scope,
    period,
    tie_breaker_rule: 'Ranked by Total Score (desc) → Accuracy % (desc) → Avg Time Taken (asc) → Earliest Completion.',
    my_entry: myEntry,
    leaderboard: rows,
  });
});

// ==================== NOTIFICATIONS ====================
app.get('/api/notifications', requireAuth(), (req, res) => {
  const rows = getDb().prepare(`
    SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 40
  `).all(req.user.id);
  const unread = rows.filter(r => !r.read_at).length;
  res.json({ notifications: rows, unread_count: unread });
});

app.post('/api/notifications/read-all', requireAuth(), (req, res) => {
  getDb().prepare(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`).run(req.user.id);
  res.json({ ok: true });
});

app.post('/api/notifications/:id/read', requireAuth(), (req, res) => {
  const id = parseIntId(req.params.id, 'notification ID');
  getDb().prepare(`UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ?`).run(id, req.user.id);
  res.json({ ok: true });
});

// ==================== ANNOUNCEMENTS ====================
app.get('/api/announcements', requireAuth(), (req, res) => {
  const u = req.user;
  const db = getDb();
  const rows = u.role === 'super_admin'
    ? db.prepare(`
        SELECT a.*, u2.name AS author_name, c.name AS college_name
        FROM announcements a
        LEFT JOIN users u2 ON u2.id = a.author_id
        LEFT JOIN colleges c ON c.id = a.college_id
        ORDER BY a.created_at DESC LIMIT 30
      `).all()
    : db.prepare(`
        SELECT a.*, u2.name AS author_name, c.name AS college_name
        FROM announcements a
        LEFT JOIN users u2 ON u2.id = a.author_id
        LEFT JOIN colleges c ON c.id = a.college_id
        WHERE (a.college_id IS NULL OR a.college_id = ?)
          AND (a.department_id IS NULL OR a.department_id = ? OR ? IN ('college_admin','faculty'))
        ORDER BY a.created_at DESC LIMIT 30
      `).all(u.college_id, u.department_id || -1, u.role);
  res.json({ announcements: rows });
});

app.post('/api/announcements', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const u = req.user;
  const db = getDb();
  const title = reqText(req.body.title, 'Title', 120);
  const body = reqText(req.body.body, 'Message', 1000);
  const priority = ['normal', 'high', 'urgent'].includes(req.body.priority) ? req.body.priority : 'normal';
  const isGlobal = u.role === 'super_admin' && Boolean(req.body.is_global);
  const collegeId = isGlobal ? null : u.college_id;
  const deptId = req.body.department_id ? Number(req.body.department_id) : null;

  const info = db.prepare(`
    INSERT INTO announcements (college_id, author_id, department_id, title, body, priority)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(collegeId, u.id, deptId, title, body, priority);

  // Push in-app notifications
  const targetIds = isGlobal
    ? db.prepare(`SELECT id FROM users WHERE role = 'student' AND active = 1`).all().map(r => r.id)
    : db.prepare(`SELECT id FROM users WHERE college_id = ? AND role = 'student' AND active = 1 ${deptId ? 'AND department_id = ?' : ''}`)
        .all(...(deptId ? [collegeId, deptId] : [collegeId])).map(r => r.id);

  notifyUsers(targetIds, {
    collegeId,
    type: 'announcement',
    title: `Announcement: ${title}`,
    body: body.slice(0, 140),
    link: '#/announcements',
  });

  logAudit(u, 'CREATE_ANNOUNCEMENT', 'announcement', info.lastInsertRowid, title, req.ip);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

// ==================== MODULE ROUTERS ====================
app.use('/api', studentRoutes);
app.use('/api', manageRoutes);

// SPA Fallback for client routes
app.get('/{*splat}', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next(httpError(404, 'API endpoint not found'));
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Central Error Handler
app.use((err, req, res, next) => {
  const isUnique = err.message && err.message.includes('UNIQUE constraint failed');
  const isAbort = err.message && err.message.includes('immutable');
  if (isUnique) {
    return res.status(409).json({ error: 'A record with that unique value (email, code, register number, or name) already exists.' });
  }
  if (isAbort) {
    return res.status(403).json({ error: err.message });
  }
  if (!err.status) console.error('Server error:', err);
  res.status(err.status || 500).json({
    error: err.status ? err.message : 'Something went wrong on the server. Please check your input.',
  });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`AptiPro server running at http://${host}:${port}`);
  });
}

module.exports = app;
