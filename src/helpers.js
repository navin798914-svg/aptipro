'use strict';

const { getDb } = require('./db');
const { sha256, parseCookie } = require('./auth');

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function reqText(val, field = 'Field', max = 160) {
  if (typeof val !== 'string' || !val.trim()) {
    throw httpError(400, `${field} is required`);
  }
  const clean = val.trim();
  if (clean.length > max) {
    throw httpError(400, `${field} must be ${max} characters or fewer`);
  }
  return clean;
}

function optText(val, max = 2000) {
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') return String(val).slice(0, max);
  return val.trim().slice(0, max);
}

function parseIntId(val, field = 'ID') {
  const n = Number(val);
  if (!Number.isInteger(n) || n <= 0) {
    throw httpError(400, `Invalid ${field}`);
  }
  return n;
}

function safeJsonParse(str, fallback) {
  if (str === null || str === undefined) return fallback;
  if (typeof str !== 'string') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function getSessionUser(req) {
  const token = parseCookie(req.headers.cookie || '', 'sid')
    || (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.length < 32) return null;
  const db = getDb();
  const row = db.prepare(`
    SELECT u.id, u.college_id, u.department_id, u.role, u.name, u.email, u.active, u.avatar_color,
           c.name AS college_name, c.code AS college_code, c.active AS college_active,
           c.subscription_plan,
           d.name AS department_name
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN colleges c ON c.id = u.college_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE s.token_hash = ?
      AND datetime(s.expires_at) > datetime('now')
      AND u.active = 1
      AND (u.college_id IS NULL OR c.active = 1)
  `).get(sha256(token));
  return row || null;
}

function requireAuth(...roles) {
  return (req, res, next) => {
    const user = getSessionUser(req);
    if (!user) return next(httpError(401, 'Please sign in to continue'));
    if (roles.length && !roles.includes(user.role)) {
      return next(httpError(403, 'You do not have permission to perform this action'));
    }
    req.user = user;
    next();
  };
}

function logAudit(user, action, targetType = null, targetId = null, details = '', ip = '') {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO audit_logs (college_id, actor_id, actor_name, actor_role, action, target_type, target_id, details, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      user ? user.college_id : null,
      user ? user.id : null,
      user ? user.name : 'System',
      user ? user.role : 'system',
      action,
      targetType,
      targetId !== null && targetId !== undefined ? String(targetId) : null,
      details,
      ip || ''
    );
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}

function notifyUsers(userIds, { collegeId = null, type = 'info', title, body, link = '' }) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO notifications (college_id, user_id, type, title, body, link)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const seen = new Set();
  for (const uid of userIds) {
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    stmt.run(collegeId, uid, type, title, body, link);
  }
}

function finalizeAttempt(attemptId, status = 'submitted') {
  const db = getDb();
  const attempt = db.prepare(`
    SELECT * FROM test_attempts WHERE id = ?
  `).get(attemptId);
  if (!attempt) throw httpError(404, 'Attempt not found');

  if (attempt.status !== 'in_progress') {
    return db.prepare('SELECT * FROM results WHERE attempt_id = ?').get(attemptId);
  }

  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(attempt.test_id);
  const qRows = db.prepare(`
    SELECT q.id, q.correct, q.marks, q.negative_marks
    FROM test_questions tq
    JOIN questions q ON q.id = tq.question_id
    WHERE tq.test_id = ?
  `).all(attempt.test_id);

  const ansRows = db.prepare(`
    SELECT * FROM student_answers WHERE attempt_id = ?
  `).all(attemptId);
  const ansMap = new Map(ansRows.map(a => [a.question_id, a]));

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;
  let score = 0;
  let totalMarks = 0;
  let timeSeconds = 0;

  for (const q of qRows) {
    const marks = Number(q.marks) || 1;
    totalMarks += marks;
    const ans = ansMap.get(q.id);
    if (ans) timeSeconds += Math.max(0, Number(ans.seconds) || 0);
    if (!ans || ans.selected === null || ans.selected === undefined) {
      skippedCount++;
    } else if (Number(ans.selected) === Number(q.correct)) {
      correctCount++;
      score += marks;
    } else {
      wrongCount++;
      if (test.negative_marking_enabled) {
        const penalty = Number(test.negative_marks_value) > 0
          ? Number(test.negative_marks_value)
          : (Number(q.negative_marks) || 0);
        score -= penalty;
      }
    }
  }

  // Fallback wall-clock elapsed time if per-question timers are low
  const startedMs = Date.parse(attempt.started_at.replace(' ', 'T') + 'Z') || Date.now();
  const wallSec = Math.max(1, Math.min(test.duration_min * 60, Math.round((Date.now() - startedMs) / 1000)));
  if (timeSeconds < 5) timeSeconds = wallSec;

  score = Math.max(0, Number(score.toFixed(2)));
  const answeredCount = correctCount + wrongCount;
  const percentage = totalMarks > 0 ? Number(((score / totalMarks) * 100).toFixed(2)) : 0;
  const accuracy = answeredCount > 0 ? Number(((correctCount / answeredCount) * 100).toFixed(2)) : 0;

  db.prepare(`
    UPDATE test_attempts
    SET status = ?, submitted_at = datetime('now')
    WHERE id = ?
  `).run(status, attemptId);

  db.prepare(`
    INSERT INTO results (
      attempt_id, college_id, test_id, student_id,
      total_questions, answered_count, correct_count, wrong_count, skipped_count,
      total_marks, score, percentage, accuracy, time_seconds
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    attemptId, attempt.college_id, attempt.test_id, attempt.student_id,
    qRows.length, answeredCount, correctCount, wrongCount, skippedCount,
    totalMarks, score, percentage, accuracy, timeSeconds
  );

  // Update student streak
  updateStudentStreak(attempt.student_id, 0);

  // Notify student & test creator
  notifyUsers([attempt.student_id], {
    collegeId: attempt.college_id,
    type: 'result',
    title: 'Test Result Ready',
    body: `You scored ${score}/${totalMarks} (${percentage}%) in "${test.title}".`,
    link: `#/results/${attemptId}`,
  });
  if (test.created_by && test.created_by !== attempt.student_id) {
    notifyUsers([test.created_by], {
      collegeId: attempt.college_id,
      type: 'analytics',
      title: 'Test Attempt Submitted',
      body: `A student submitted "${test.title}" (${percentage}% score).`,
      link: '#/faculty/analytics',
    });
  }

  return db.prepare('SELECT * FROM results WHERE attempt_id = ?').get(attemptId);
}

function autoExpireStaleAttempts(studentId = null) {
  const db = getDb();
  const rows = studentId
    ? db.prepare(`
        SELECT id FROM test_attempts
        WHERE status = 'in_progress' AND student_id = ? AND datetime(expires_at) <= datetime('now')
      `).all(studentId)
    : db.prepare(`
        SELECT id FROM test_attempts
        WHERE status = 'in_progress' AND datetime(expires_at) <= datetime('now')
      `).all();

  for (const r of rows) {
    try {
      finalizeAttempt(r.id, 'auto_submitted');
    } catch (err) {
      console.error('Auto-expire error for attempt', r.id, err.message);
    }
  }
}

function updateStudentStreak(userId, addPractice = 0) {
  const db = getDb();
  const prof = db.prepare('SELECT * FROM student_profiles WHERE user_id = ?').get(userId);
  if (!prof) return;
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  let streak = prof.streak_days || 0;
  if (prof.last_active_date === today) {
    // unchanged
  } else if (prof.last_active_date === yesterday) {
    streak += 1;
  } else {
    streak = 1;
  }
  const longest = Math.max(prof.longest_streak || 0, streak);
  db.prepare(`
    UPDATE student_profiles
    SET streak_days = ?, longest_streak = ?, last_active_date = ?, total_practice = total_practice + ?
    WHERE user_id = ?
  `).run(streak, longest, today, addPractice, userId);
}

function computeLeaderboard({ scope = 'overall', period = 'all', collegeId = null, departmentId = null, batchId = null }) {
  const db = getDb();
  const params = [];
  const clauses = [`u.role = 'student'`, `u.active = 1`, `c.active = 1`];

  if (scope === 'college' && collegeId) {
    clauses.push('u.college_id = ?');
    params.push(Number(collegeId));
  } else if (scope === 'department' && collegeId && departmentId) {
    clauses.push('u.college_id = ?', 'u.department_id = ?');
    params.push(Number(collegeId), Number(departmentId));
  } else if (scope === 'batch' && collegeId && batchId) {
    clauses.push('u.college_id = ?', 'sp.batch_id = ?');
    params.push(Number(collegeId), Number(batchId));
  }

  let dateFilter = '';
  if (period === 'weekly') {
    dateFilter = `AND datetime(r.completed_at) >= datetime('now', '-7 days')`;
  } else if (period === 'monthly') {
    dateFilter = `AND datetime(r.completed_at) >= datetime('now', '-30 days')`;
  }

  const rows = db.prepare(`
    SELECT
      u.id AS student_id,
      u.name AS full_name,
      u.college_id,
      u.department_id,
      u.avatar_color,
      c.name AS college_name,
      c.code AS college_code,
      d.name AS department_name,
      b.name AS batch_name,
      sp.display_name,
      sp.privacy_hide_name,
      sp.register_no,
      sp.streak_days,
      COUNT(r.attempt_id) AS tests_count,
      ROUND(COALESCE(AVG(r.percentage), 0), 2) AS avg_percentage,
      ROUND(COALESCE(SUM(r.score), 0), 2) AS total_score,
      ROUND(COALESCE(AVG(r.accuracy), 0), 2) AS avg_accuracy,
      ROUND(COALESCE(AVG(r.time_seconds), 0), 0) AS avg_time_seconds,
      MIN(r.completed_at) AS first_completed_at
    FROM users u
    JOIN colleges c ON c.id = u.college_id
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN academic_batches b ON b.id = sp.batch_id
    LEFT JOIN results r ON r.student_id = u.id ${dateFilter}
    WHERE ${clauses.join(' AND ')}
    GROUP BY u.id
    HAVING tests_count > 0 OR ? = 'all'
    ORDER BY total_score DESC, avg_accuracy DESC, avg_time_seconds ASC, first_completed_at ASC
  `).all(...params, period);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    student_id: row.student_id,
    display_name: row.privacy_hide_name
      ? (row.display_name || `Learner #${row.student_id}`)
      : (row.display_name || row.full_name),
    full_name_hidden: Boolean(row.privacy_hide_name),
    college_id: row.college_id,
    college_name: row.college_name,
    college_code: row.college_code,
    department_name: row.department_name || 'General',
    batch_name: row.batch_name || '—',
    avatar_color: row.avatar_color || '#2948c8',
    streak_days: row.streak_days || 0,
    tests_count: row.tests_count || 0,
    total_score: row.total_score || 0,
    avg_percentage: row.avg_percentage || 0,
    avg_accuracy: row.avg_accuracy || 0,
    avg_time_seconds: row.avg_time_seconds || 0,
  }));
}

function getStudentRankInCollege(studentId, collegeId) {
  const board = computeLeaderboard({ scope: 'college', period: 'all', collegeId });
  const entry = board.find(r => r.student_id === studentId);
  return entry ? { rank: entry.rank, total: board.length } : { rank: null, total: board.length };
}

module.exports = {
  httpError,
  reqText,
  optText,
  parseIntId,
  safeJsonParse,
  getSessionUser,
  requireAuth,
  logAudit,
  notifyUsers,
  finalizeAttempt,
  autoExpireStaleAttempts,
  updateStudentStreak,
  computeLeaderboard,
  getStudentRankInCollege,
};
