'use strict';

const express = require('express');
const { getDb, withTransaction } = require('../db');
const { seededShuffle } = require('../auth');
const {
  httpError,
  parseIntId,
  safeJsonParse,
  requireAuth,
  finalizeAttempt,
  autoExpireStaleAttempts,
  updateStudentStreak,
  getStudentRankInCollege,
  optText,
} = require('../helpers');
const { generateStudentResultPdf } = require('../reports');

const router = express.Router();

// ==================== STUDENT DASHBOARD ====================
router.get('/student/dashboard', requireAuth('student'), (req, res) => {
  const db = getDb();
  const u = req.user;
  autoExpireStaleAttempts(u.id);

  const profile = db.prepare(`
    SELECT sp.*, b.name AS batch_name, b.academic_year
    FROM student_profiles sp
    LEFT JOIN academic_batches b ON b.id = sp.batch_id
    WHERE sp.user_id = ?
  `).get(u.id);

  const stats = db.prepare(`
    SELECT
      COUNT(*) AS total_tests,
      ROUND(COALESCE(AVG(percentage), 0), 1) AS avg_score,
      ROUND(COALESCE(MAX(percentage), 0), 1) AS highest_score,
      ROUND(COALESCE(AVG(accuracy), 0), 1) AS overall_accuracy,
      COALESCE(SUM(correct_count), 0) AS total_correct,
      COALESCE(SUM(wrong_count), 0) AS total_wrong
    FROM results
    WHERE student_id = ? AND college_id = ?
  `).get(u.id, u.college_id);

  const practiceStats = db.prepare(`
    SELECT COUNT(*) AS count, SUM(is_correct) AS correct
    FROM practice_logs WHERE user_id = ? AND college_id = ?
  `).get(u.id, u.college_id);

  const recentResults = db.prepare(`
    SELECT r.*, t.title AS test_title, t.category_name, t.duration_min
    FROM results r
    JOIN tests t ON t.id = r.test_id
    WHERE r.student_id = ? AND r.college_id = ?
    ORDER BY r.completed_at DESC
    LIMIT 6
  `).all(u.id, u.college_id);

  const scoreTrend = db.prepare(`
    SELECT t.title, r.percentage, r.accuracy, r.completed_at
    FROM results r
    JOIN tests t ON t.id = r.test_id
    WHERE r.student_id = ? AND r.college_id = ?
    ORDER BY r.completed_at ASC
    LIMIT 12
  `).all(u.id, u.college_id);

  // Topic performance across both test answers and practice logs
  const topicPerf = db.prepare(`
    SELECT
      qc.name AS category_name,
      qc.topic,
      COUNT(*) AS attempted,
      SUM(CASE WHEN sa.selected = q.correct THEN 1 ELSE 0 END) AS correct
    FROM student_answers sa
    JOIN test_attempts ta ON ta.id = sa.attempt_id
    JOIN questions q ON q.id = sa.question_id
    JOIN question_categories qc ON qc.id = q.category_id
    WHERE ta.student_id = ? AND ta.status != 'in_progress' AND sa.selected IS NOT NULL
    GROUP BY qc.id
    ORDER BY (CAST(correct AS REAL) / COUNT(*)) ASC
  `).all(u.id).map(r => ({
    ...r,
    accuracy: r.attempted > 0 ? Math.round((r.correct / r.attempted) * 100) : 0,
  }));

  const categoryPerf = db.prepare(`
    SELECT
      qc.name AS category_name,
      COUNT(*) AS attempted,
      SUM(CASE WHEN sa.selected = q.correct THEN 1 ELSE 0 END) AS correct
    FROM student_answers sa
    JOIN test_attempts ta ON ta.id = sa.attempt_id
    JOIN questions q ON q.id = sa.question_id
    JOIN question_categories qc ON qc.id = q.category_id
    WHERE ta.student_id = ? AND ta.status != 'in_progress' AND sa.selected IS NOT NULL
    GROUP BY qc.name
    ORDER BY qc.name
  `).all(u.id).map(r => ({
    category_name: r.category_name,
    attempted: r.attempted,
    accuracy: r.attempted > 0 ? Math.round((r.correct / r.attempted) * 100) : 0,
  }));

  const weakTopics = topicPerf.filter(t => t.accuracy < 65).slice(0, 4);
  const strongTopics = [...topicPerf].sort((a, b) => b.accuracy - a.accuracy).filter(t => t.accuracy >= 70).slice(0, 4);

  const upcomingTests = getAvailableTestsForStudent(u)
    .filter(t => t.attempt_status !== 'submitted' && t.attempt_status !== 'auto_submitted')
    .slice(0, 5);

  const announcements = db.prepare(`
    SELECT a.*, u2.name AS author_name
    FROM announcements a
    LEFT JOIN users u2 ON u2.id = a.author_id
    WHERE (a.college_id IS NULL OR a.college_id = ?)
      AND (a.department_id IS NULL OR a.department_id = ?)
    ORDER BY a.created_at DESC
    LIMIT 5
  `).all(u.college_id, u.department_id);

  const collegeRank = getStudentRankInCollege(u.id, u.college_id);
  const bookmarkCount = db.prepare('SELECT COUNT(*) AS cnt FROM bookmarks WHERE user_id = ?').get(u.id).cnt;

  const recommended = (weakTopics.length ? weakTopics : [
    { category_name: 'Quantitative Aptitude', topic: 'Percentages', accuracy: 55 },
    { category_name: 'Logical Reasoning', topic: 'Number Series', accuracy: 60 },
  ]).slice(0, 3).map(t => ({
    category_name: t.category_name,
    topic: t.topic,
    reason: weakTopics.length ? `Current accuracy ${t.accuracy}% — boost your score` : 'High-frequency placement topic',
  }));

  res.json({
    me: u,
    profile,
    stats: {
      ...stats,
      total_practice: (profile?.total_practice || 0),
      practice_logged: practiceStats.count || 0,
      practice_accuracy: practiceStats.count > 0 ? Math.round((practiceStats.correct / practiceStats.count) * 100) : 0,
      streak_days: profile?.streak_days || 0,
      longest_streak: profile?.longest_streak || 0,
      bookmarks_count: bookmarkCount,
      college_rank: collegeRank.rank,
      college_students_ranked: collegeRank.total,
    },
    recentResults,
    scoreTrend,
    categoryPerf,
    weakTopics,
    strongTopics,
    upcomingTests,
    announcements,
    recommended,
  });
});

// Update student display name & privacy setting
router.patch('/student/profile', requireAuth('student'), (req, res) => {
  const db = getDb();
  const displayName = optText(req.body.display_name, 60);
  const privacyHide = req.body.privacy_hide_name ? 1 : 0;
  db.prepare(`
    UPDATE student_profiles
    SET display_name = ?, privacy_hide_name = ?
    WHERE user_id = ? AND college_id = ?
  `).run(displayName || null, privacyHide, req.user.id, req.user.college_id);
  res.json({ ok: true, display_name: displayName, privacy_hide_name: Boolean(privacyHide) });
});

// ==================== TESTS LIST FOR STUDENT ====================
function getAvailableTestsForStudent(user) {
  const db = getDb();
  const prof = db.prepare('SELECT batch_id FROM student_profiles WHERE user_id = ?').get(user.id);
  const batchId = prof?.batch_id || null;

  const rows = db.prepare(`
    SELECT DISTINCT
      t.*,
      u.name AS created_by_name,
      c.name AS college_name,
      (SELECT ta.id FROM test_attempts ta WHERE ta.test_id = t.id AND ta.student_id = ? ORDER BY ta.attempt_no DESC LIMIT 1) AS latest_attempt_id,
      (SELECT ta.status FROM test_attempts ta WHERE ta.test_id = t.id AND ta.student_id = ? ORDER BY ta.attempt_no DESC LIMIT 1) AS attempt_status,
      (SELECT r.percentage FROM results r JOIN test_attempts ta2 ON ta2.id = r.attempt_id WHERE ta2.test_id = t.id AND ta2.student_id = ? ORDER BY ta2.attempt_no DESC LIMIT 1) AS latest_percentage,
      (SELECT COUNT(*) FROM test_attempts ta3 WHERE ta3.test_id = t.id AND ta3.student_id = ?) AS attempts_count
    FROM tests t
    LEFT JOIN users u ON u.id = t.created_by
    LEFT JOIN colleges c ON c.id = t.college_id
    LEFT JOIN test_assignments a ON a.test_id = t.id
    WHERE t.status = 'published'
      AND (
        t.college_id IS NULL
        OR (
          t.college_id = ?
          AND (
            a.id IS NULL
            OR a.student_id = ?
            OR (a.department_id IS NULL AND a.batch_id IS NULL)
            OR (a.department_id = ? AND (a.batch_id IS NULL OR a.batch_id = ?))
            OR (a.batch_id = ? AND a.department_id IS NULL)
          )
        )
      )
    ORDER BY t.created_at DESC
  `).all(user.id, user.id, user.id, user.id, user.college_id, user.id, user.department_id, batchId, batchId);

  return rows.map(r => ({
    id: r.id,
    title: r.title,
    description: r.description,
    category_name: r.category_name,
    topic: r.topic,
    difficulty: r.difficulty,
    total_questions: r.total_questions,
    total_marks: r.total_marks,
    duration_min: r.duration_min,
    starts_at: r.starts_at,
    ends_at: r.ends_at,
    negative_marking_enabled: Boolean(r.negative_marking_enabled),
    negative_marks_value: r.negative_marks_value,
    shuffle_questions: Boolean(r.shuffle_questions),
    shuffle_options: Boolean(r.shuffle_options),
    instructions: r.instructions,
    is_global: Boolean(r.is_global || r.college_id === null),
    college_name: r.college_name || 'Global Platform',
    created_by_name: r.created_by_name || 'Platform Admin',
    allow_retake: Boolean(r.allow_retake),
    latest_attempt_id: r.latest_attempt_id,
    attempt_status: r.attempt_status,
    latest_percentage: r.latest_percentage,
    attempts_count: r.attempts_count || 0,
  }));
}

router.get('/tests', requireAuth('student'), (req, res) => {
  autoExpireStaleAttempts(req.user.id);
  res.json({ tests: getAvailableTestsForStudent(req.user) });
});

// ==================== EXAM ENGINE ====================
router.post('/tests/:id/start', requireAuth('student'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const testId = parseIntId(req.params.id, 'test ID');
  autoExpireStaleAttempts(u.id);

  // Verify test is accessible to this student (tenant isolation!)
  const available = getAvailableTestsForStudent(u);
  const testAccess = available.find(t => t.id === testId);
  if (!testAccess) {
    throw httpError(404, 'Test not found or not assigned to your college/batch');
  }

  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(testId);
  const now = Date.now();
  if (test.starts_at && Date.parse(test.starts_at.replace(' ', 'T') + 'Z') > now) {
    throw httpError(400, 'This test has not started yet');
  }
  if (test.ends_at && Date.parse(test.ends_at.replace(' ', 'T') + 'Z') < now) {
    throw httpError(400, 'This test deadline has passed');
  }

  // Resume active in-progress attempt if exists
  const active = db.prepare(`
    SELECT * FROM test_attempts
    WHERE test_id = ? AND student_id = ? AND status = 'in_progress'
    ORDER BY attempt_no DESC LIMIT 1
  `).get(testId, u.id);

  let attempt = active;
  if (!attempt) {
    const prev = db.prepare(`
      SELECT COUNT(*) AS cnt, MAX(attempt_no) AS max_no
      FROM test_attempts WHERE test_id = ? AND student_id = ?
    `).get(testId, u.id);

    if (prev.cnt > 0 && !test.allow_retake) {
      throw httpError(409, 'You have already attempted this test. Contact your faculty to authorize a retake.');
    }

    const qIds = db.prepare(`
      SELECT question_id FROM test_questions WHERE test_id = ? ORDER BY position
    `).all(testId).map(r => r.question_id);

    if (qIds.length === 0) {
      throw httpError(400, 'This test has no questions configured yet');
    }

    const nextNo = (prev.max_no || 0) + 1;
    const seed = `${testId}:${u.id}:${nextNo}:${Date.now()}`;
    const orderedQIds = test.shuffle_questions ? seededShuffle(qIds, seed) : qIds;
    const optionOrders = {};
    for (const qid of orderedQIds) {
      optionOrders[qid] = test.shuffle_options
        ? seededShuffle([0, 1, 2, 3], `${seed}:q:${qid}`)
        : [0, 1, 2, 3];
    }

    const expiresAt = new Date(Date.now() + test.duration_min * 60 * 1000)
      .toISOString().replace('T', ' ').slice(0, 19);

    const attId = Number(db.prepare(`
      INSERT INTO test_attempts (college_id, test_id, student_id, attempt_no, question_order, option_orders, expires_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'in_progress')
    `).run(u.college_id, testId, u.id, nextNo, JSON.stringify(orderedQIds), JSON.stringify(optionOrders), expiresAt).lastInsertRowid);

    attempt = db.prepare('SELECT * FROM test_attempts WHERE id = ?').get(attId);
  }

  res.json(buildAttemptPayload(attempt, test));
});

function buildAttemptPayload(attempt, test) {
  const db = getDb();
  const qOrder = safeJsonParse(attempt.question_order, []);
  const optionOrders = safeJsonParse(attempt.option_orders, {});

  // CRITICAL SECURITY: NEVER SELECT `correct` or `explanation` while attempt is active!
  const qRows = db.prepare(`
    SELECT q.id, q.body, q.options, q.difficulty, q.marks, q.negative_marks, q.image_url,
           qc.name AS category_name, qc.topic
    FROM test_questions tq
    JOIN questions q ON q.id = tq.question_id
    JOIN question_categories qc ON qc.id = q.category_id
    WHERE tq.test_id = ?
  `).all(test.id);
  const qMap = new Map(qRows.map(q => [q.id, q]));

  const savedRows = db.prepare(`
    SELECT question_id, selected, marked, seconds FROM student_answers WHERE attempt_id = ?
  `).all(attempt.id);
  const savedMap = new Map(savedRows.map(s => [s.question_id, s]));

  const questions = qOrder.map((qid, index) => {
    const q = qMap.get(qid);
    if (!q) return null;
    const rawOpts = safeJsonParse(q.options, []);
    const perm = optionOrders[qid] || [0, 1, 2, 3];
    const displayOptions = perm.map(origIdx => ({ origIdx, text: rawOpts[origIdx] }));
    const saved = savedMap.get(qid);
    return {
      index: index + 1,
      id: q.id,
      body: q.body,
      image_url: q.image_url,
      category_name: q.category_name,
      topic: q.topic,
      difficulty: q.difficulty,
      marks: q.marks,
      negative_marks: test.negative_marking_enabled ? (test.negative_marks_value || q.negative_marks) : 0,
      options: displayOptions,
      selected: saved?.selected ?? null,
      marked: Boolean(saved?.marked),
      seconds: saved?.seconds || 0,
    };
  }).filter(Boolean);

  const expiresMs = Date.parse(attempt.expires_at.replace(' ', 'T') + 'Z');
  const remainingSeconds = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));

  return {
    attempt_id: attempt.id,
    test: {
      id: test.id,
      title: test.title,
      description: test.description,
      duration_min: test.duration_min,
      total_marks: test.total_marks,
      negative_marking_enabled: Boolean(test.negative_marking_enabled),
      negative_marks_value: test.negative_marks_value,
      instructions: test.instructions,
    },
    started_at: attempt.started_at,
    expires_at: attempt.expires_at,
    remaining_seconds: remainingSeconds,
    server_time: new Date().toISOString(),
    questions,
  };
}

router.get('/attempts/:attemptId', requireAuth('student'), (req, res) => {
  const db = getDb();
  const attemptId = parseIntId(req.params.attemptId, 'attempt ID');
  const attempt = db.prepare(`
    SELECT * FROM test_attempts WHERE id = ? AND student_id = ? AND college_id = ?
  `).get(attemptId, req.user.id, req.user.college_id);
  if (!attempt) throw httpError(404, 'Attempt not found');

  if (attempt.status !== 'in_progress') {
    throw httpError(409, 'This attempt has already been submitted');
  }
  const expiresMs = Date.parse(attempt.expires_at.replace(' ', 'T') + 'Z');
  if (Date.now() >= expiresMs) {
    finalizeAttempt(attemptId, 'auto_submitted');
    throw httpError(409, 'Time expired. Your test has been automatically submitted.');
  }
  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(attempt.test_id);
  res.json(buildAttemptPayload(attempt, test));
});

router.post('/attempts/:attemptId/answer', requireAuth('student'), (req, res) => {
  const db = getDb();
  const attemptId = parseIntId(req.params.attemptId, 'attempt ID');
  const attempt = db.prepare(`
    SELECT * FROM test_attempts WHERE id = ? AND student_id = ? AND college_id = ?
  `).get(attemptId, req.user.id, req.user.college_id);
  if (!attempt) throw httpError(404, 'Attempt not found');
  if (attempt.status !== 'in_progress') {
    throw httpError(409, 'Attempt is already submitted and locked');
  }
  const expiresMs = Date.parse(attempt.expires_at.replace(' ', 'T') + 'Z');
  if (Date.now() >= expiresMs) {
    finalizeAttempt(attemptId, 'auto_submitted');
    throw httpError(409, 'Time expired. Your test was automatically submitted.');
  }

  const questionId = parseIntId(req.body.question_id, 'question ID');
  const validQ = db.prepare(`
    SELECT 1 FROM test_questions WHERE test_id = ? AND question_id = ?
  `).get(attempt.test_id, questionId);
  if (!validQ) throw httpError(400, 'Question does not belong to this test');

  const rawSel = req.body.selected;
  let selected = null;
  if (rawSel !== null && rawSel !== undefined && rawSel !== '') {
    const n = Number(rawSel);
    if (!Number.isInteger(n) || n < 0 || n > 3) {
      throw httpError(400, 'Selected option must be 0, 1, 2, or 3');
    }
    selected = n;
  }
  const marked = req.body.marked ? 1 : 0;
  const seconds = Math.max(0, Math.min(7200, Math.round(Number(req.body.seconds) || 0)));

  db.prepare(`
    INSERT INTO student_answers (attempt_id, question_id, college_id, selected, marked, seconds, saved_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(attempt_id, question_id) DO UPDATE SET
      selected = excluded.selected,
      marked = excluded.marked,
      seconds = MAX(student_answers.seconds, excluded.seconds),
      saved_at = datetime('now')
  `).run(attemptId, questionId, req.user.college_id, selected, marked, seconds);

  res.json({ ok: true, saved_at: new Date().toISOString() });
});

router.post('/attempts/:attemptId/submit', requireAuth('student'), (req, res) => {
  const db = getDb();
  const attemptId = parseIntId(req.params.attemptId, 'attempt ID');
  const attempt = db.prepare(`
    SELECT * FROM test_attempts WHERE id = ? AND student_id = ? AND college_id = ?
  `).get(attemptId, req.user.id, req.user.college_id);
  if (!attempt) throw httpError(404, 'Attempt not found');

  const result = withTransaction(() => {
    const status = req.body.auto ? 'auto_submitted' : 'submitted';
    return finalizeAttempt(attemptId, status);
  });

  res.json({ ok: true, result });
});

// ==================== RESULTS & PDF REPORT ====================
router.get('/results', requireAuth('student'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT r.*, t.title AS test_title, t.category_name, t.difficulty, t.duration_min,
           (SELECT COUNT(*) + 1 FROM results r2 WHERE r2.test_id = r.test_id AND (r2.score > r.score OR (r2.score = r.score AND r2.time_seconds < r.time_seconds))) AS rank
    FROM results r
    JOIN tests t ON t.id = r.test_id
    WHERE r.student_id = ? AND r.college_id = ?
    ORDER BY r.completed_at DESC
  `).all(req.user.id, req.user.college_id);
  res.json({ results: rows });
});

function loadDetailedResult(attemptId, user) {
  const db = getDb();
  const row = db.prepare(`
    SELECT r.*, t.title AS test_title, t.description AS test_description, t.duration_min,
           t.category_name, t.negative_marking_enabled, t.negative_marks_value,
           u.name AS student_name, u.email AS student_email,
           sp.register_no, sp.year, d.name AS department_name,
           c.name AS college_name, c.code AS college_code,
           ta.status AS attempt_status, ta.started_at, ta.submitted_at,
           (SELECT COUNT(*) + 1 FROM results r2 WHERE r2.test_id = r.test_id AND (r2.score > r.score OR (r2.score = r.score AND r2.time_seconds < r.time_seconds))) AS rank,
           (SELECT COUNT(*) FROM results r3 WHERE r3.test_id = r.test_id) AS total_participants
    FROM results r
    JOIN test_attempts ta ON ta.id = r.attempt_id
    JOIN tests t ON t.id = r.test_id
    JOIN users u ON u.id = r.student_id
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN colleges c ON c.id = r.college_id
    WHERE r.attempt_id = ?
  `).get(attemptId);

  if (!row) throw httpError(404, 'Result not found');

  // Strict authorization & tenant check
  if (user.role === 'student' && row.student_id !== user.id) {
    throw httpError(403, 'You can only view your own results');
  }
  if ((user.role === 'faculty' || user.role === 'college_admin') && row.college_id !== user.college_id) {
    throw httpError(403, 'Cross-college result access is prohibited');
  }

  const answers = db.prepare(`
    SELECT q.id AS question_id, q.body, q.options, q.correct, q.explanation, q.marks, q.difficulty,
           qc.name AS category_name, qc.topic,
           sa.selected, sa.marked, sa.seconds
    FROM test_questions tq
    JOIN questions q ON q.id = tq.question_id
    JOIN question_categories qc ON qc.id = q.category_id
    LEFT JOIN student_answers sa ON sa.question_id = q.id AND sa.attempt_id = ?
    WHERE tq.test_id = ?
    ORDER BY tq.position
  `).all(attemptId, row.test_id).map(a => ({
    ...a,
    options: safeJsonParse(a.options, []),
    selected: a.selected === undefined ? null : a.selected,
    is_correct: a.selected !== null && a.selected !== undefined && Number(a.selected) === Number(a.correct),
  }));

  return { result: row, answers };
}

router.get('/results/:attemptId', requireAuth('student', 'faculty', 'college_admin', 'super_admin'), (req, res) => {
  const attemptId = parseIntId(req.params.attemptId, 'attempt ID');
  res.json(loadDetailedResult(attemptId, req.user));
});

router.get('/results/:attemptId/pdf', requireAuth('student', 'faculty', 'college_admin', 'super_admin'), (req, res) => {
  const attemptId = parseIntId(req.params.attemptId, 'attempt ID');
  const { result, answers } = loadDetailedResult(attemptId, req.user);
  generateStudentResultPdf(res, {
    result,
    test: { id: result.test_id, title: result.test_title },
    student: {
      id: result.student_id,
      name: result.student_name,
      register_no: result.register_no,
      department_name: result.department_name,
    },
    college: { name: result.college_name },
    answers,
    rank: result.rank,
  });
});

// ==================== PRACTICE MODE ====================
router.get('/practice/questions', requireAuth('student'), (req, res) => {
  const db = getDb();
  const { category, topic, difficulty, mode, limit } = req.query;
  const max = Math.min(30, Math.max(1, Number(limit) || 10));

  const clauses = [`q.status = 'approved'`, `(q.college_id IS NULL OR q.college_id = ?)`];
  const params = [req.user.college_id];

  if (category && category !== 'all') {
    clauses.push('qc.name = ?');
    params.push(String(category));
  }
  if (topic && topic !== 'all') {
    clauses.push('qc.topic = ?');
    params.push(String(topic));
  }
  if (difficulty && difficulty !== 'all') {
    clauses.push('q.difficulty = ?');
    params.push(String(difficulty));
  }

  const joinParams = [];
  let joinExtra = '';
  if (mode === 'incorrect') {
    joinExtra = `JOIN (
      SELECT question_id FROM practice_logs WHERE user_id = ? AND is_correct = 0 GROUP BY question_id
    ) inc ON inc.question_id = q.id`;
    joinParams.push(req.user.id);
  } else if (mode === 'bookmarked') {
    joinExtra = `JOIN bookmarks bm ON bm.question_id = q.id AND bm.user_id = ?`;
    joinParams.push(req.user.id);
  }

  const orderClause = mode === 'daily' ? 'q.id ASC' : 'RANDOM()';
  const rows = db.prepare(`
    SELECT q.id, q.body, q.options, q.difficulty, q.marks, q.image_url,
           qc.id AS category_id, qc.name AS category_name, qc.topic,
           CASE WHEN b.user_id IS NOT NULL THEN 1 ELSE 0 END AS bookmarked
    FROM questions q
    JOIN question_categories qc ON qc.id = q.category_id
    ${joinExtra}
    LEFT JOIN bookmarks b ON b.question_id = q.id AND b.user_id = ?
    WHERE ${clauses.join(' AND ')}
    ORDER BY ${orderClause}
    LIMIT ?
  `).all(...joinParams, req.user.id, ...params, max);

  let resultRows = rows;
  if (mode === 'daily') {
    const daySeed = new Date().toISOString().slice(0, 10);
    resultRows = seededShuffle(rows, daySeed).slice(0, 5);
  }

  // Do NOT send correct answer before the student checks their answer!
  res.json({
    questions: resultRows.map(q => ({
      id: q.id,
      body: q.body,
      options: safeJsonParse(q.options, []),
      difficulty: q.difficulty,
      category_id: q.category_id,
      category_name: q.category_name,
      topic: q.topic,
      image_url: q.image_url,
      bookmarked: Boolean(q.bookmarked),
    })),
  });
});

router.post('/practice/check', requireAuth('student'), (req, res) => {
  const db = getDb();
  const questionId = parseIntId(req.body.question_id, 'question ID');
  const selected = Number(req.body.selected);
  if (!Number.isInteger(selected) || selected < 0 || selected > 3) {
    throw httpError(400, 'Select one of the four options');
  }
  const q = db.prepare(`
    SELECT * FROM questions
    WHERE id = ? AND status = 'approved' AND (college_id IS NULL OR college_id = ?)
  `).get(questionId, req.user.college_id);
  if (!q) throw httpError(404, 'Question not found');

  const isCorrect = selected === q.correct ? 1 : 0;
  const seconds = Math.max(0, Math.min(3600, Math.round(Number(req.body.seconds) || 0)));
  const isDaily = req.body.is_daily ? 1 : 0;

  db.prepare(`
    INSERT INTO practice_logs (college_id, user_id, question_id, category_id, selected, is_correct, seconds, is_daily_challenge)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.user.college_id, req.user.id, q.id, q.category_id, selected, isCorrect, seconds, isDaily);

  updateStudentStreak(req.user.id, 1);

  res.json({
    is_correct: Boolean(isCorrect),
    correct: q.correct,
    explanation: q.explanation || 'Review the core formula for this topic.',
  });
});

router.get('/practice/history', requireAuth('student'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT pl.id, pl.question_id, pl.selected, pl.is_correct, pl.seconds, pl.is_daily_challenge, pl.practiced_at,
           q.body, q.difficulty, qc.name AS category_name, qc.topic
    FROM practice_logs pl
    JOIN questions q ON q.id = pl.question_id
    JOIN question_categories qc ON qc.id = pl.category_id
    WHERE pl.user_id = ? AND pl.college_id = ?
    ORDER BY pl.practiced_at DESC
    LIMIT 40
  `).all(req.user.id, req.user.college_id);
  res.json({ history: rows });
});

router.post('/bookmarks/toggle', requireAuth('student'), (req, res) => {
  const db = getDb();
  const qId = parseIntId(req.body.question_id, 'question ID');
  const note = optText(req.body.note, 200);
  const existing = db.prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND question_id = ?').get(req.user.id, qId);
  if (existing) {
    db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND question_id = ?').run(req.user.id, qId);
    return res.json({ bookmarked: false });
  }
  const q = db.prepare('SELECT id FROM questions WHERE id = ? AND (college_id IS NULL OR college_id = ?)').get(qId, req.user.college_id);
  if (!q) throw httpError(404, 'Question not found');
  db.prepare('INSERT INTO bookmarks (user_id, question_id, college_id, note) VALUES (?, ?, ?, ?)')
    .run(req.user.id, qId, req.user.college_id, note);
  res.json({ bookmarked: true });
});

router.get('/bookmarks', requireAuth('student'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT q.id, q.body, q.options, q.correct, q.explanation, q.difficulty,
           qc.name AS category_name, qc.topic, b.note, b.created_at
    FROM bookmarks b
    JOIN questions q ON q.id = b.question_id
    JOIN question_categories qc ON qc.id = q.category_id
    WHERE b.user_id = ? AND b.college_id = ?
    ORDER BY b.created_at DESC
  `).all(req.user.id, req.user.college_id).map(r => ({
    ...r,
    options: safeJsonParse(r.options, []),
  }));
  res.json({ bookmarks: rows });
});

// ==================== LEARNING MATERIALS ====================
router.get('/materials', requireAuth('student', 'faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const { category } = req.query;
  const clauses = ['(college_id IS NULL OR college_id = ?)'];
  const params = [req.user.college_id || -1];
  if (category && category !== 'all') {
    clauses.push('category_name = ?');
    params.push(String(category));
  }
  const rows = db.prepare(`
    SELECT * FROM learning_materials WHERE ${clauses.join(' AND ')} ORDER BY category_name, topic
  `).all(...params);
  res.json({ materials: rows });
});

module.exports = router;
