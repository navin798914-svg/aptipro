'use strict';

const express = require('express');
const { getDb, withTransaction } = require('../db');
const { hashPassword, normalizeQuestionHash } = require('../auth');
const {
  httpError,
  reqText,
  optText,
  parseIntId,
  safeJsonParse,
  requireAuth,
  logAudit,
  notifyUsers,
} = require('../helpers');
const { generateAnalyticsPdf, sendWorkbook, parseQuestionsBuffer } = require('../reports');

const router = express.Router();

// ==================== QUESTION BANK ====================
router.get('/questions', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const { category, topic, difficulty, status, scope, search } = req.query;

  const clauses = [];
  const params = [];

  if (u.role === 'super_admin') {
    if (scope === 'global') clauses.push('q.college_id IS NULL');
    else if (scope && !isNaN(Number(scope))) {
      clauses.push('q.college_id = ?');
      params.push(Number(scope));
    }
  } else {
    if (scope === 'global') clauses.push('q.college_id IS NULL');
    else if (scope === 'college') {
      clauses.push('q.college_id = ?');
      params.push(u.college_id);
    } else {
      clauses.push('(q.college_id IS NULL OR q.college_id = ?)');
      params.push(u.college_id);
    }
  }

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
  if (status && status !== 'all') {
    clauses.push('q.status = ?');
    params.push(String(status));
  }
  if (search && String(search).trim()) {
    clauses.push('(LOWER(q.body) LIKE ? OR LOWER(qc.topic) LIKE ?)');
    const like = `%${String(search).trim().toLowerCase()}%`;
    params.push(like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT q.*, qc.name AS category_name, qc.topic,
           c.name AS college_name, u2.name AS created_by_name
    FROM questions q
    JOIN question_categories qc ON qc.id = q.category_id
    LEFT JOIN colleges c ON c.id = q.college_id
    LEFT JOIN users u2 ON u2.id = q.created_by
    ${where}
    ORDER BY q.created_at DESC, q.id DESC
    LIMIT 300
  `).all(...params);

  res.json({
    questions: rows.map(r => ({
      ...r,
      options: safeJsonParse(r.options, []),
      scope_label: r.college_id === null ? 'Global' : (r.college_name || 'College'),
    })),
  });
});

router.post('/questions', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const b = req.body;

  const categoryId = parseIntId(b.category_id, 'category');
  const cat = db.prepare('SELECT * FROM question_categories WHERE id = ?').get(categoryId);
  if (!cat) throw httpError(400, 'Invalid question category/topic');

  const difficulty = String(b.difficulty || 'medium').toLowerCase();
  if (!['easy', 'medium', 'hard'].includes(difficulty)) {
    throw httpError(400, 'Difficulty must be easy, medium, or hard');
  }
  const body = reqText(b.body, 'Question text', 1500);
  const opts = Array.isArray(b.options)
    ? b.options.map(o => reqText(String(o || ''), 'Option', 300))
    : [reqText(b.option_a, 'Option A', 300), reqText(b.option_b, 'Option B', 300), reqText(b.option_c, 'Option C', 300), reqText(b.option_d, 'Option D', 300)];
  if (opts.length !== 4) throw httpError(400, 'Exactly 4 options are required');

  const correct = Number(b.correct);
  if (!Number.isInteger(correct) || correct < 0 || correct > 3) {
    throw httpError(400, 'Correct answer index must be 0 to 3');
  }

  const explanation = optText(b.explanation, 1500);
  const marks = Math.max(0.5, Math.min(20, Number(b.marks) || 1));
  const negativeMarks = Math.max(0, Math.min(10, Number(b.negative_marks) || 0));
  const imageUrl = optText(b.image_url, 500) || null;

  const collegeId = u.role === 'super_admin'
    ? (b.is_global || !b.college_id ? null : parseIntId(b.college_id, 'college'))
    : u.college_id;

  // Duplicate detection
  const contentHash = normalizeQuestionHash(body, opts);
  const dup = db.prepare(`
    SELECT id FROM questions WHERE content_hash = ? AND (college_id IS NULL OR college_id = ?)
  `).get(contentHash, collegeId || -1);
  if (dup && !b.allow_duplicate) {
    throw httpError(409, `Duplicate question detected (matches Question #${dup.id})`);
  }

  // Faculty-created questions go to pending approval unless college_admin or super_admin
  const status = (u.role === 'super_admin' || u.role === 'college_admin') ? 'approved' : 'pending';
  const approvedBy = status === 'approved' ? u.id : null;

  const qId = Number(db.prepare(`
    INSERT INTO questions (college_id, category_id, difficulty, body, options, correct, explanation, marks, negative_marks, image_url, status, created_by, approved_by, content_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    collegeId, categoryId, difficulty, body, JSON.stringify(opts), correct,
    explanation, marks, negativeMarks, imageUrl, status, u.id, approvedBy, contentHash
  ).lastInsertRowid);

  logAudit(u, 'CREATE_QUESTION', 'question', qId, `${cat.name} / ${cat.topic} (${status})`, req.ip);
  res.status(201).json({ ok: true, id: qId, status });
});

router.put('/questions/:id', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const qId = parseIntId(req.params.id, 'question ID');
  const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(qId);
  if (!existing) throw httpError(404, 'Question not found');

  if (u.role !== 'super_admin' && existing.college_id !== u.college_id) {
    throw httpError(403, 'You can only edit questions belonging to your college');
  }

  const b = req.body;
  const categoryId = b.category_id ? parseIntId(b.category_id, 'category') : existing.category_id;
  const difficulty = b.difficulty ? String(b.difficulty).toLowerCase() : existing.difficulty;
  if (!['easy', 'medium', 'hard'].includes(difficulty)) throw httpError(400, 'Invalid difficulty');

  const body = b.body !== undefined ? reqText(b.body, 'Question text', 1500) : existing.body;
  const opts = Array.isArray(b.options) && b.options.length === 4
    ? b.options.map(o => reqText(String(o || ''), 'Option', 300))
    : safeJsonParse(existing.options, []);
  const correct = b.correct !== undefined ? Number(b.correct) : existing.correct;
  const explanation = b.explanation !== undefined ? optText(b.explanation, 1500) : existing.explanation;
  const marks = b.marks !== undefined ? Math.max(0.5, Number(b.marks) || 1) : existing.marks;
  const neg = b.negative_marks !== undefined ? Math.max(0, Number(b.negative_marks) || 0) : existing.negative_marks;
  const contentHash = normalizeQuestionHash(body, opts);

  db.prepare(`
    UPDATE questions
    SET category_id = ?, difficulty = ?, body = ?, options = ?, correct = ?, explanation = ?,
        marks = ?, negative_marks = ?, content_hash = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(categoryId, difficulty, body, JSON.stringify(opts), correct, explanation, marks, neg, contentHash, qId);

  logAudit(u, 'UPDATE_QUESTION', 'question', qId, 'Updated question content', req.ip);
  res.json({ ok: true });
});

router.post('/questions/:id/status', requireAuth('college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const qId = parseIntId(req.params.id, 'question ID');
  const status = String(req.body.status || '');
  if (!['approved', 'pending', 'rejected'].includes(status)) throw httpError(400, 'Invalid status');

  const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(qId);
  if (!existing) throw httpError(404, 'Question not found');
  if (u.role !== 'super_admin' && existing.college_id !== u.college_id) {
    throw httpError(403, 'Cannot moderate questions from another college');
  }

  db.prepare(`
    UPDATE questions SET status = ?, approved_by = ?, updated_at = datetime('now') WHERE id = ?
  `).run(status, u.id, qId);

  logAudit(u, 'MODERATE_QUESTION', 'question', qId, `Set status to ${status}`, req.ip);
  res.json({ ok: true, status });
});

router.delete('/questions/:id', requireAuth('college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const qId = parseIntId(req.params.id, 'question ID');
  const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(qId);
  if (!existing) throw httpError(404, 'Question not found');
  if (u.role !== 'super_admin' && existing.college_id !== u.college_id) {
    throw httpError(403, 'Cannot delete questions from another college');
  }

  const used = db.prepare('SELECT COUNT(*) AS cnt FROM test_questions WHERE question_id = ?').get(qId).cnt;
  if (used > 0) {
    throw httpError(409, 'This question is used in an existing test and cannot be deleted. Reject/archive it instead.');
  }
  db.prepare('DELETE FROM questions WHERE id = ?').run(qId);
  logAudit(u, 'DELETE_QUESTION', 'question', qId, 'Deleted question', req.ip);
  res.json({ ok: true });
});

// Download Excel import template
router.get('/questions/template', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  sendWorkbook(res, 'AptiPro-Question-Template.xlsx', [[
    'Questions',
    [
      {
        category: 'Quantitative Aptitude',
        topic: 'Percentages',
        difficulty: 'easy',
        body: 'What is 25% of 320?',
        option_a: '60',
        option_b: '70',
        option_c: '80',
        option_d: '90',
        correct: 2,
        explanation: '25% is 1/4, and 320 / 4 = 80.',
        marks: 1,
        negative_marks: 0.25,
      },
      {
        category: 'Logical Reasoning',
        topic: 'Number Series',
        difficulty: 'medium',
        body: 'Find the next number: 4, 9, 16, 25, ?',
        option_a: '30',
        option_b: '32',
        option_c: '36',
        option_d: '49',
        correct: 2,
        explanation: 'Consecutive perfect squares: 2^2, 3^2, 4^2, 5^2, 6^2 = 36.',
        marks: 1,
        negative_marks: 0.25,
      },
    ],
  ]]);
});

// Bulk Import Excel/CSV (accepts base64 payload in JSON for clean handling without multipart dependency)
router.post('/questions/import', requireAuth('college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const { fileBase64, is_global } = req.body;
  if (!fileBase64 || typeof fileBase64 !== 'string') {
    throw httpError(400, 'Upload a valid .xlsx or .csv file');
  }

  const base64Data = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length > 5 * 1024 * 1024) {
    throw httpError(400, 'File must be under 5 MB');
  }

  const rows = parseQuestionsBuffer(buffer);
  if (!rows.length) {
    throw httpError(400, 'No rows found in the uploaded file');
  }

  const collegeId = u.role === 'super_admin' && is_global ? null : (u.college_id || null);
  const cats = db.prepare('SELECT * FROM question_categories').all();
  const catLookup = new Map(cats.map(c => [`${c.name.toLowerCase()}::${c.topic.toLowerCase()}`, c.id]));
  const topicLookup = new Map(cats.map(c => [c.topic.toLowerCase(), c.id]));

  let inserted = 0;
  let skippedDup = 0;
  const errors = [];

  withTransaction(() => {
    const insertStmt = db.prepare(`
      INSERT INTO questions (college_id, category_id, difficulty, body, options, correct, explanation, marks, negative_marks, status, created_by, approved_by, content_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)
    `);

    rows.forEach((raw, idx) => {
      try {
        const rowNum = idx + 2;
        const catName = String(raw.category || raw.Category || '').trim().toLowerCase();
        const topicName = String(raw.topic || raw.Topic || '').trim().toLowerCase();
        const catId = catLookup.get(`${catName}::${topicName}`) || topicLookup.get(topicName);
        if (!catId) throw new Error(`Row ${rowNum}: Unknown category/topic "${raw.category} / ${raw.topic}"`);

        const body = String(raw.body || raw.question || raw.Question || '').trim();
        const opts = [
          String(raw.option_a ?? raw.A ?? '').trim(),
          String(raw.option_b ?? raw.B ?? '').trim(),
          String(raw.option_c ?? raw.C ?? '').trim(),
          String(raw.option_d ?? raw.D ?? '').trim(),
        ];
        if (!body || opts.some(o => !o)) throw new Error(`Row ${rowNum}: Missing question text or options`);

        let correctRaw = raw.correct ?? raw.answer ?? raw.Correct;
        let correct = Number(correctRaw);
        if (isNaN(correct)) {
          const map = { a: 0, b: 1, c: 2, d: 3 };
          correct = map[String(correctRaw).trim().toLowerCase()];
        }
        if (!Number.isInteger(correct) || correct < 0 || correct > 3) {
          throw new Error(`Row ${rowNum}: Correct answer must be 0-3 or A-D`);
        }

        const diff = String(raw.difficulty || raw.Difficulty || 'medium').trim().toLowerCase();
        const validDiff = ['easy', 'medium', 'hard'].includes(diff) ? diff : 'medium';
        const hash = normalizeQuestionHash(body, opts);

        const dup = db.prepare('SELECT id FROM questions WHERE content_hash = ? AND (college_id IS NULL OR college_id = ?)')
          .get(hash, collegeId || -1);
        if (dup) {
          skippedDup++;
          return;
        }

        insertStmt.run(
          collegeId, catId, validDiff, body, JSON.stringify(opts), correct,
          String(raw.explanation || raw.Explanation || '').trim(),
          Math.max(0.5, Number(raw.marks) || 1),
          Math.max(0, Number(raw.negative_marks) || 0),
          u.id, u.id, hash
        );
        inserted++;
      } catch (e) {
        errors.push(e.message);
      }
    });
  });

  logAudit(u, 'BULK_IMPORT_QUESTIONS', 'question', null, `Inserted ${inserted}, skipped ${skippedDup} duplicates, ${errors.length} errors`, req.ip);
  res.json({ ok: true, inserted, skipped_duplicates: skippedDup, errors: errors.slice(0, 20) });
});

// ==================== TEST MANAGEMENT ====================
router.get('/manage/tests', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const where = u.role === 'super_admin' ? '' : 'WHERE t.college_id = ? OR t.college_id IS NULL';
  const params = u.role === 'super_admin' ? [] : [u.college_id];

  const tests = db.prepare(`
    SELECT t.*,
           c.name AS college_name,
           u2.name AS created_by_name,
           (SELECT COUNT(*) FROM test_attempts ta WHERE ta.test_id = t.id AND ta.status != 'in_progress' ${u.role === 'super_admin' ? '' : 'AND ta.college_id = ' + Number(u.college_id)}) AS completed_count,
           (SELECT COUNT(*) FROM test_attempts ta WHERE ta.test_id = t.id AND ta.status = 'in_progress' ${u.role === 'super_admin' ? '' : 'AND ta.college_id = ' + Number(u.college_id)}) AS live_count,
           (SELECT ROUND(AVG(r.percentage), 1) FROM results r WHERE r.test_id = t.id ${u.role === 'super_admin' ? '' : 'AND r.college_id = ' + Number(u.college_id)}) AS avg_percentage
    FROM tests t
    LEFT JOIN colleges c ON c.id = t.college_id
    LEFT JOIN users u2 ON u2.id = t.created_by
    ${where}
    ORDER BY t.created_at DESC
  `).all(...params);

  res.json({ tests });
});

router.post('/manage/tests', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const b = req.body;

  const title = reqText(b.title, 'Test title', 160);
  const description = optText(b.description, 800);
  const categoryName = optText(b.category_name, 80) || 'Mixed';
  const topic = optText(b.topic, 80) || 'Mixed Topics';
  const difficulty = ['easy', 'medium', 'hard', 'mixed'].includes(b.difficulty) ? b.difficulty : 'mixed';
  const durationMin = Number(b.duration_min);
  if (![15, 30, 45, 60].includes(durationMin)) {
    throw httpError(400, 'Duration must be 15, 30, 45, or 60 minutes');
  }
  const totalRequested = Math.max(1, Math.min(60, Number(b.total_questions) || 10));
  const negEnabled = Boolean(b.negative_marking_enabled);
  const negVal = negEnabled ? Math.max(0, Math.min(5, Number(b.negative_marks_value) || 0.25)) : 0;
  const shuffleQ = b.shuffle_questions !== false;
  const shuffleO = b.shuffle_options !== false;
  const allowRetake = Boolean(b.allow_retake);
  const instructions = optText(b.instructions, 1200) || 'Read each question carefully. Answers auto-save. The test submits automatically when time expires.';
  const startsAt = b.starts_at ? String(b.starts_at).replace('T', ' ').slice(0, 19) : null;
  const endsAt = b.ends_at ? String(b.ends_at).replace('T', ' ').slice(0, 19) : null;
  const isGlobal = u.role === 'super_admin' && Boolean(b.is_global);
  const collegeId = isGlobal ? null : (u.role === 'super_admin' ? parseIntId(b.college_id, 'college') : u.college_id);

  // Pick questions either explicitly or randomly from approved question bank
  let selectedQs = [];
  if (Array.isArray(b.question_ids) && b.question_ids.length > 0) {
    const placeholders = b.question_ids.map(() => '?').join(',');
    selectedQs = db.prepare(`
      SELECT id, marks FROM questions
      WHERE id IN (${placeholders}) AND status = 'approved'
        AND (college_id IS NULL OR college_id = ?)
    `).all(...b.question_ids.map(Number), collegeId || -1);
  } else {
    const clauses = [`q.status = 'approved'`, `(q.college_id IS NULL OR q.college_id = ?)`];
    const params = [collegeId || -1];
    if (categoryName && categoryName !== 'Mixed' && categoryName !== 'all') {
      clauses.push('qc.name = ?');
      params.push(categoryName);
    }
    if (topic && topic !== 'Mixed Topics' && topic !== 'All Topics' && topic !== 'all') {
      clauses.push('qc.topic = ?');
      params.push(topic);
    }
    if (difficulty !== 'mixed') {
      clauses.push('q.difficulty = ?');
      params.push(difficulty);
    }
    selectedQs = db.prepare(`
      SELECT q.id, q.marks
      FROM questions q
      JOIN question_categories qc ON qc.id = q.category_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY RANDOM()
      LIMIT ?
    `).all(...params, totalRequested);
  }

  if (!selectedQs.length) {
    throw httpError(400, 'No approved questions match the selected category/difficulty filter.');
  }

  const totalMarks = Number(selectedQs.reduce((s, q) => s + (Number(q.marks) || 1), 0).toFixed(2));

  const testId = withTransaction(() => {
    const tId = Number(db.prepare(`
      INSERT INTO tests (
        college_id, created_by, title, description, category_name, topic, difficulty,
        total_questions, total_marks, duration_min, starts_at, ends_at,
        negative_marking_enabled, negative_marks_value, shuffle_questions, shuffle_options,
        instructions, is_global, status, allow_retake
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?)
    `).run(
      collegeId, u.id, title, description, categoryName, topic, difficulty,
      selectedQs.length, totalMarks, durationMin, startsAt, endsAt,
      negEnabled ? 1 : 0, negVal, shuffleQ ? 1 : 0, shuffleO ? 1 : 0,
      instructions, isGlobal ? 1 : 0, allowRetake ? 1 : 0
    ).lastInsertRowid);

    const insTQ = db.prepare('INSERT INTO test_questions (test_id, question_id, college_id, position) VALUES (?, ?, ?, ?)');
    selectedQs.forEach((q, idx) => insTQ.run(tId, q.id, collegeId, idx + 1));

    // Create test assignment if college-scoped
    if (!isGlobal && collegeId) {
      const deptId = b.department_id ? Number(b.department_id) : null;
      const batchId = b.batch_id ? Number(b.batch_id) : null;
      db.prepare(`
        INSERT INTO test_assignments (college_id, test_id, department_id, batch_id, assigned_by)
        VALUES (?, ?, ?, ?, ?)
      `).run(collegeId, tId, deptId, batchId, u.id);

      // Notify matching students
      const stClauses = [`role = 'student'`, `active = 1`, `college_id = ?`];
      const stParams = [collegeId];
      if (deptId) {
        stClauses.push('department_id = ?');
        stParams.push(deptId);
      }
      const targetStudents = db.prepare(`SELECT id FROM users WHERE ${stClauses.join(' AND ')}`).all(...stParams).map(r => r.id);
      notifyUsers(targetStudents, {
        collegeId,
        type: 'test',
        title: 'New Test Assigned',
        body: `"${title}" (${durationMin} mins, ${selectedQs.length} Qs) is now available.`,
        link: '#/tests',
      });
    }
    return tId;
  });

  logAudit(u, isGlobal ? 'CREATE_GLOBAL_TEST' : 'CREATE_TEST', 'test', testId, title, req.ip);
  res.status(201).json({ ok: true, id: testId, total_questions: selectedQs.length, total_marks: totalMarks });
});

function getTestMonitorData(testId, u) {
  const db = getDb();
  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(testId);
  if (!test) throw httpError(404, 'Test not found');
  if (u.role !== 'super_admin' && test.college_id !== null && test.college_id !== u.college_id) {
    throw httpError(403, 'Cross-college test monitoring is prohibited');
  }

  const tenantFilter = u.role === 'super_admin' ? '' : 'AND ta.college_id = ?';
  const params = u.role === 'super_admin' ? [testId] : [testId, u.college_id];

  const attempts = db.prepare(`
    SELECT ta.id AS attempt_id, ta.status, ta.attempt_no, ta.started_at, ta.submitted_at,
           u2.id AS student_id, u2.name AS student_name, u2.email,
           sp.register_no, d.name AS department_name, c.name AS college_name,
           r.score, r.total_marks, r.percentage, r.accuracy, r.correct_count, r.wrong_count, r.skipped_count, r.time_seconds,
           (SELECT COUNT(*) FROM student_answers sa WHERE sa.attempt_id = ta.id AND sa.selected IS NOT NULL) AS answered_live
    FROM test_attempts ta
    JOIN users u2 ON u2.id = ta.student_id
    LEFT JOIN student_profiles sp ON sp.user_id = u2.id
    LEFT JOIN departments d ON d.id = u2.department_id
    LEFT JOIN colleges c ON c.id = ta.college_id
    LEFT JOIN results r ON r.attempt_id = ta.id
    WHERE ta.test_id = ? ${tenantFilter}
    ORDER BY ta.started_at DESC
  `).all(...params);

  return { test, attempts };
}

router.get('/manage/tests/:id/monitor', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const testId = parseIntId(req.params.id, 'test ID');
  res.json(getTestMonitorData(testId, req.user));
});

router.get('/manage/tests/:id/monitor/export/:format', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const testId = parseIntId(req.params.id, 'test ID');
  const format = String(req.params.format || '').toLowerCase();
  if (!['xlsx', 'pdf'].includes(format)) {
    throw httpError(400, 'Export format must be xlsx or pdf');
  }

  const { test, attempts } = getTestMonitorData(testId, req.user);
  const safeSlug = String(test.title || `test-${testId}`)
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || `test-${testId}`;

  const submitted = attempts.filter(a => a.status !== 'in_progress');
  const liveCount = attempts.length - submitted.length;
  const avgPct = submitted.length
    ? (submitted.reduce((s, a) => s + (Number(a.percentage) || 0), 0) / submitted.length).toFixed(1)
    : '0.0';
  const avgAcc = submitted.length
    ? (submitted.reduce((s, a) => s + (Number(a.accuracy) || 0), 0) / submitted.length).toFixed(1)
    : '0.0';

  logAudit(req.user, 'EXPORT_TEST_MONITOR', 'test', testId, `Exported ${attempts.length} records as ${format.toUpperCase()}`, req.ip);

  if (format === 'xlsx') {
    const attemptRows = attempts.map((a, idx) => ({
      SNo: idx + 1,
      Student: a.student_name,
      RegisterNo: a.register_no || '',
      Email: a.email || '',
      College: a.college_name || '',
      Department: a.department_name || '',
      AttemptNo: a.attempt_no || 1,
      Status: a.status === 'in_progress' ? `In Progress (${a.answered_live} answered)` : a.status,
      Score: a.score !== null && a.score !== undefined ? a.score : '',
      TotalMarks: a.total_marks !== null && a.total_marks !== undefined ? a.total_marks : test.total_marks,
      Percentage: a.percentage !== null && a.percentage !== undefined ? `${a.percentage}%` : '',
      Accuracy: a.accuracy !== null && a.accuracy !== undefined ? `${a.accuracy}%` : '',
      Correct: a.correct_count ?? '',
      Wrong: a.wrong_count ?? '',
      Skipped: a.skipped_count ?? '',
      TimeTakenSec: a.time_seconds ?? '',
      StartedAt: a.started_at || '',
      SubmittedAt: a.submitted_at || '',
    }));

    const summaryRows = [
      { Metric: 'Test Title', Value: test.title },
      { Metric: 'Category', Value: test.category_name || 'Mixed' },
      { Metric: 'Difficulty', Value: test.difficulty || 'mixed' },
      { Metric: 'Duration (min)', Value: test.duration_min },
      { Metric: 'Total Questions', Value: test.total_questions },
      { Metric: 'Total Marks', Value: test.total_marks },
      { Metric: 'Total Attempts', Value: attempts.length },
      { Metric: 'Submitted', Value: submitted.length },
      { Metric: 'Live / In Progress', Value: liveCount },
      { Metric: 'Average Score %', Value: `${avgPct}%` },
      { Metric: 'Average Accuracy %', Value: `${avgAcc}%` },
      { Metric: 'Exported By', Value: `${req.user.name} (${req.user.role})` },
      { Metric: 'Exported At', Value: new Date().toISOString() },
    ];

    return sendWorkbook(res, `AptiPro-${safeSlug}-Results.xlsx`, [
      ['Attempts', attemptRows],
      ['Summary', summaryRows],
    ]);
  }

  return generateAnalyticsPdf(res, {
    filename: `AptiPro-${safeSlug}-Results.pdf`,
    title: test.title,
    subtitle: `Live Monitor Export • ${attempts.length} attempt(s) • Exported by ${req.user.name} (${req.user.role.replace('_', ' ')}) • ${new Date().toLocaleString()}`,
    summary: [
      ['Total Attempts', attempts.length],
      ['Submitted', submitted.length],
      ['In Progress', liveCount],
      ['Avg Score', `${avgPct}%`],
      ['Avg Accuracy', `${avgAcc}%`],
    ],
    headers: ['Student', 'Reg No', 'College', 'Department', 'Status', 'Score', 'Accuracy'],
    rows: attempts.map(a => [
      a.student_name,
      a.register_no || '—',
      a.college_name || '—',
      a.department_name || '—',
      a.status === 'in_progress' ? `Live (${a.answered_live})` : a.status,
      a.score !== null && a.score !== undefined ? `${a.score}/${a.total_marks} (${a.percentage}%)` : '—',
      a.accuracy !== null && a.accuracy !== undefined ? `${a.accuracy}%` : '—',
    ]),
  });
});

router.post('/manage/tests/:id/toggle-retake', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const testId = parseIntId(req.params.id, 'test ID');
  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(testId);
  if (!test) throw httpError(404, 'Test not found');
  if (u.role !== 'super_admin' && test.college_id !== u.college_id) {
    throw httpError(403, 'Cannot modify another college\'s test');
  }
  const next = test.allow_retake ? 0 : 1;
  db.prepare('UPDATE tests SET allow_retake = ? WHERE id = ?').run(next, testId);
  logAudit(u, 'TOGGLE_RETAKE', 'test', testId, `allow_retake=${next}`, req.ip);
  res.json({ ok: true, allow_retake: Boolean(next) });
});

router.delete('/manage/tests/:id', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const testId = parseIntId(req.params.id, 'test ID');
  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(testId);
  if (!test) throw httpError(404, 'Test not found');
  if (u.role !== 'super_admin' && test.college_id !== u.college_id) {
    throw httpError(403, 'Cannot delete another college\'s test');
  }
  const attempts = db.prepare('SELECT COUNT(*) AS cnt FROM test_attempts WHERE test_id = ?').get(testId).cnt;
  if (attempts > 0) {
    db.prepare(`UPDATE tests SET status = 'closed' WHERE id = ?`).run(testId);
    return res.json({ ok: true, closed: true, message: 'Test had attempts so it was archived (closed) instead of deleted.' });
  }
  db.prepare('DELETE FROM tests WHERE id = ?').run(testId);
  logAudit(u, 'DELETE_TEST', 'test', testId, test.title, req.ip);
  res.json({ ok: true, deleted: true });
});

// ==================== FACULTY ANALYTICS & EXPORTS ====================
function buildCollegeAnalytics(collegeId, departmentId = null) {
  const db = getDb();
  const deptClause = departmentId ? 'AND u.department_id = ?' : '';
  const params = departmentId ? [collegeId, Number(departmentId)] : [collegeId];

  const students = db.prepare(`
    SELECT u.id, u.name, u.email, u.active, u.department_id, d.name AS department_name,
           sp.register_no, sp.year, b.name AS batch_name, sp.streak_days, sp.total_practice,
           COUNT(r.attempt_id) AS tests_attempted,
           ROUND(COALESCE(AVG(r.percentage), 0), 1) AS avg_percentage,
           ROUND(COALESCE(MAX(r.percentage), 0), 1) AS highest_percentage,
           ROUND(COALESCE(AVG(r.accuracy), 0), 1) AS avg_accuracy
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN academic_batches b ON b.id = sp.batch_id
    LEFT JOIN results r ON r.student_id = u.id
    WHERE u.college_id = ? AND u.role = 'student' ${deptClause}
    GROUP BY u.id
    ORDER BY avg_percentage DESC, u.name ASC
  `).all(...params);

  const attemptedStudents = students.filter(s => s.tests_attempted > 0).length;
  const scoreRow = db.prepare(`
    SELECT COUNT(*) AS total_submissions,
           ROUND(COALESCE(AVG(r.percentage), 0), 1) AS avg_score,
           ROUND(COALESCE(MAX(r.percentage), 0), 1) AS highest_score,
           ROUND(COALESCE(MIN(r.percentage), 0), 1) AS lowest_score
    FROM results r
    JOIN users u ON u.id = r.student_id
    WHERE r.college_id = ? ${deptClause}
  `).get(...params);

  const deptStats = db.prepare(`
    SELECT d.id, d.name, d.code,
           COUNT(DISTINCT u.id) AS student_count,
           COUNT(r.attempt_id) AS submissions,
           ROUND(COALESCE(AVG(r.percentage), 0), 1) AS avg_score,
           ROUND(COALESCE(AVG(r.accuracy), 0), 1) AS avg_accuracy
    FROM departments d
    LEFT JOIN users u ON u.department_id = d.id AND u.role = 'student'
    LEFT JOIN results r ON r.student_id = u.id
    WHERE d.college_id = ?
    GROUP BY d.id
    ORDER BY avg_score DESC
  `).all(collegeId);

  const topicStats = db.prepare(`
    SELECT qc.name AS category_name, qc.topic,
           COUNT(*) AS attempts,
           SUM(CASE WHEN sa.selected = q.correct THEN 1 ELSE 0 END) AS correct
    FROM student_answers sa
    JOIN test_attempts ta ON ta.id = sa.attempt_id
    JOIN users u ON u.id = ta.student_id
    JOIN questions q ON q.id = sa.question_id
    JOIN question_categories qc ON qc.id = q.category_id
    WHERE ta.college_id = ? AND ta.status != 'in_progress' AND sa.selected IS NOT NULL ${deptClause}
    GROUP BY qc.id
    ORDER BY (CAST(correct AS REAL) / COUNT(*)) ASC
  `).all(...params).map(t => ({
    ...t,
    accuracy: t.attempts > 0 ? Math.round((t.correct / t.attempts) * 100) : 0,
  }));

  const trends = db.prepare(`
    SELECT substr(r.completed_at, 1, 10) AS day,
           COUNT(*) AS submissions,
           ROUND(AVG(r.percentage), 1) AS avg_score
    FROM results r
    JOIN users u ON u.id = r.student_id
    WHERE r.college_id = ? ${deptClause}
    GROUP BY day
    ORDER BY day ASC
    LIMIT 20
  `).all(...params);

  const weakStudents = students.filter(s => s.tests_attempted > 0 && s.avg_percentage < 60);
  const weakTopics = topicStats.filter(t => t.accuracy < 65).slice(0, 6);

  return {
    summary: {
      total_students: students.length,
      attempted_students: attemptedStudents,
      completion_rate: students.length > 0 ? Math.round((attemptedStudents / students.length) * 100) : 0,
      total_submissions: scoreRow.total_submissions || 0,
      avg_score: scoreRow.avg_score || 0,
      highest_score: scoreRow.highest_score || 0,
      lowest_score: scoreRow.lowest_score || 0,
    },
    students,
    deptStats,
    topicStats,
    weakTopics,
    weakStudents,
    trends,
  };
}

router.get('/faculty/analytics', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const u = req.user;
  const collegeId = u.role === 'super_admin' && req.query.college_id
    ? parseIntId(req.query.college_id, 'college ID')
    : u.college_id;
  if (!collegeId) throw httpError(400, 'Select a college to inspect analytics');
  const deptId = req.query.department_id && req.query.department_id !== 'all'
    ? parseIntId(req.query.department_id, 'department ID')
    : (u.role === 'faculty' && req.query.scope === 'mine' ? u.department_id : null);

  const analytics = buildCollegeAnalytics(collegeId, deptId);
  const db = getDb();
  const departments = db.prepare('SELECT id, name, code FROM departments WHERE college_id = ? ORDER BY name').all(collegeId);
  const batches = db.prepare('SELECT id, name, department_id, academic_year FROM academic_batches WHERE college_id = ? ORDER BY name').all(collegeId);
  res.json({ ...analytics, departments, batches });
});

router.get('/faculty/export/:format', requireAuth('faculty', 'college_admin', 'super_admin'), (req, res) => {
  const u = req.user;
  const format = req.params.format;
  const collegeId = u.role === 'super_admin' && req.query.college_id
    ? parseIntId(req.query.college_id, 'college ID')
    : u.college_id;
  if (!collegeId) throw httpError(400, 'Select a college');

  const analytics = buildCollegeAnalytics(collegeId);
  const db = getDb();
  const college = db.prepare('SELECT name, code FROM colleges WHERE id = ?').get(collegeId);

  if (format === 'xlsx') {
    return sendWorkbook(res, `AptiPro-${college?.code || 'College'}-Analytics.xlsx`, [
      ['Students', analytics.students.map(s => ({
        Name: s.name,
        RegisterNo: s.register_no,
        Department: s.department_name,
        Batch: s.batch_name,
        TestsAttempted: s.tests_attempted,
        AvgScorePct: s.avg_percentage,
        HighestPct: s.highest_percentage,
        AccuracyPct: s.avg_accuracy,
        StreakDays: s.streak_days,
        Status: s.active ? 'Active' : 'Pending',
      }))],
      ['Departments', analytics.deptStats],
      ['Topics', analytics.topicStats],
    ]);
  }

  return generateAnalyticsPdf(res, {
    title: `${college?.name || 'College'} — Aptitude Analytics`,
    subtitle: `Generated by ${u.name} (${u.role.replace('_', ' ')}) • ${new Date().toLocaleDateString()}`,
    summary: [
      ['Total Students', analytics.summary.total_students],
      ['Completion Rate', `${analytics.summary.completion_rate}%`],
      ['Avg Score', `${analytics.summary.avg_score}%`],
      ['Highest Score', `${analytics.summary.highest_score}%`],
      ['Submissions', analytics.summary.total_submissions],
    ],
    headers: ['Student', 'Reg No', 'Department', 'Tests', 'Avg %', 'Accuracy %', 'Streak'],
    rows: analytics.students.map(s => [
      s.name, s.register_no || '—', s.department_name || '—', s.tests_attempted, `${s.avg_percentage}%`, `${s.avg_accuracy}%`, `${s.streak_days}d`,
    ]),
  });
});

// ==================== ADMIN & SUPER ADMIN ====================
router.get('/admin/overview', requireAuth('super_admin', 'college_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;

  if (u.role === 'super_admin') {
    const totals = {
      colleges: db.prepare('SELECT COUNT(*) AS cnt FROM colleges').get().cnt,
      active_colleges: db.prepare('SELECT COUNT(*) AS cnt FROM colleges WHERE active = 1').get().cnt,
      pending_colleges: db.prepare('SELECT COUNT(*) AS cnt FROM colleges WHERE approved = 0').get().cnt,
      students: db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'student'`).get().cnt,
      faculty: db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'faculty'`).get().cnt,
      questions: db.prepare('SELECT COUNT(*) AS cnt FROM questions').get().cnt,
      pending_questions: db.prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE status = 'pending'`).get().cnt,
      tests: db.prepare('SELECT COUNT(*) AS cnt FROM tests').get().cnt,
      attempts: db.prepare('SELECT COUNT(*) AS cnt FROM results').get().cnt,
      avg_score: db.prepare('SELECT ROUND(COALESCE(AVG(percentage), 0), 1) AS avg FROM results').get().avg,
    };

    const collegeComparison = db.prepare(`
      SELECT c.id, c.code, c.name, c.city, c.subscription_plan, c.subscription_status, c.max_students,
             c.approved, c.active, c.created_at,
             (SELECT COUNT(*) FROM users u2 WHERE u2.college_id = c.id AND u2.role = 'student') AS student_count,
             (SELECT COUNT(*) FROM users u3 WHERE u3.college_id = c.id AND u3.role = 'faculty') AS faculty_count,
             (SELECT COUNT(*) FROM departments d WHERE d.college_id = c.id) AS dept_count,
             (SELECT COUNT(*) FROM results r WHERE r.college_id = c.id) AS test_submissions,
             (SELECT ROUND(COALESCE(AVG(r.percentage), 0), 1) FROM results r WHERE r.college_id = c.id) AS avg_score
      FROM colleges c
      ORDER BY c.active DESC, avg_score DESC, c.name ASC
    `).all();

    const auditLogs = db.prepare(`
      SELECT * FROM audit_logs ORDER BY at DESC, id DESC LIMIT 40
    `).all();

    return res.json({ totals, collegeComparison, auditLogs });
  }

  // College Admin Overview (scoped strictly to own college)
  const analytics = buildCollegeAnalytics(u.college_id);
  const departments = db.prepare(`
    SELECT d.*,
           (SELECT COUNT(*) FROM users u2 WHERE u2.department_id = d.id AND u2.role = 'student') AS student_count,
           (SELECT COUNT(*) FROM users u3 WHERE u3.department_id = d.id AND u3.role = 'faculty') AS faculty_count
    FROM departments d WHERE d.college_id = ? ORDER BY d.name
  `).all(u.college_id);
  const batches = db.prepare(`
    SELECT b.*, d.name AS department_name
    FROM academic_batches b LEFT JOIN departments d ON d.id = b.department_id
    WHERE b.college_id = ? ORDER BY b.name
  `).all(u.college_id);
  const users = db.prepare(`
    SELECT u2.id, u2.name, u2.email, u2.role, u2.active, u2.department_id, u2.last_login_at,
           d.name AS department_name, sp.register_no, sp.year, fp.designation
    FROM users u2
    LEFT JOIN departments d ON d.id = u2.department_id
    LEFT JOIN student_profiles sp ON sp.user_id = u2.id
    LEFT JOIN faculty_profiles fp ON fp.user_id = u2.id
    WHERE u2.college_id = ? AND u2.role IN ('student', 'faculty')
    ORDER BY u2.active ASC, u2.role ASC, u2.name ASC
  `).all(u.college_id);
  const auditLogs = db.prepare(`
    SELECT * FROM audit_logs WHERE college_id = ? ORDER BY at DESC, id DESC LIMIT 30
  `).all(u.college_id);

  res.json({
    totals: {
      ...analytics.summary,
      departments: departments.length,
      batches: batches.length,
      faculty: users.filter(x => x.role === 'faculty').length,
      pending_users: users.filter(x => !x.active).length,
      pending_questions: db.prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE college_id = ? AND status = 'pending'`).get(u.college_id).cnt,
    },
    departments,
    batches,
    users,
    analytics,
    auditLogs,
  });
});

// Super Admin: Platform Report Export
router.get('/admin/export/:format', requireAuth('super_admin'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT c.code, c.name, c.city, c.subscription_plan, c.subscription_status,
           CASE WHEN c.active = 1 THEN 'Active' ELSE 'Inactive' END AS status,
           (SELECT COUNT(*) FROM users u WHERE u.college_id = c.id AND u.role = 'student') AS students,
           (SELECT COUNT(*) FROM users u WHERE u.college_id = c.id AND u.role = 'faculty') AS faculty,
           (SELECT COUNT(*) FROM results r WHERE r.college_id = c.id) AS submissions,
           (SELECT ROUND(COALESCE(AVG(r.percentage), 0), 1) FROM results r WHERE r.college_id = c.id) AS avg_score
    FROM colleges c ORDER BY avg_score DESC
  `).all();

  if (req.params.format === 'xlsx') {
    return sendWorkbook(res, 'AptiPro-Platform-Report.xlsx', [['Colleges', rows]]);
  }

  return generateAnalyticsPdf(res, {
    title: 'AptiPro Multi-College Platform Report',
    subtitle: `Super Admin Executive Summary • ${new Date().toLocaleDateString()}`,
    summary: [
      ['Total Colleges', rows.length],
      ['Active', rows.filter(r => r.status === 'Active').length],
      ['Total Students', rows.reduce((s, r) => s + r.students, 0)],
      ['Submissions', rows.reduce((s, r) => s + r.submissions, 0)],
    ],
    headers: ['Code', 'College Name', 'City', 'Plan', 'Status', 'Students', 'Faculty', 'Avg %'],
    rows: rows.map(r => [r.code, r.name, r.city || '—', r.subscription_plan, r.status, r.students, r.faculty, `${r.avg_score}%`]),
  });
});

// Super Admin: Create College + College Admin account
router.post('/admin/colleges', requireAuth('super_admin'), (req, res) => {
  const db = getDb();
  const b = req.body;
  const name = reqText(b.name, 'College name', 140);
  const code = reqText(b.code || `COL-${Date.now().toString().slice(-4)}`, 'College code', 20).toUpperCase();
  const city = optText(b.city, 60);
  const plan = ['free', 'standard', 'enterprise'].includes(b.subscription_plan) ? b.subscription_plan : 'standard';
  const maxStudents = Math.max(50, Number(b.max_students) || 1000);
  const adminName = reqText(b.admin_name, 'Admin name', 100);
  const adminEmail = reqText(b.admin_email, 'Admin email', 120).toLowerCase();
  const adminPassword = reqText(b.admin_password, 'Admin password', 120);
  if (adminPassword.length < 8) throw httpError(400, 'Password must be at least 8 characters');

  const collegeId = withTransaction(() => {
    const cId = Number(db.prepare(`
      INSERT INTO colleges (code, name, city, subscription_plan, subscription_status, max_students, approved, active)
      VALUES (?, ?, ?, ?, 'active', ?, 1, 1)
    `).run(code, name, city, plan, maxStudents).lastInsertRowid);

    db.prepare(`
      INSERT INTO departments (college_id, name, code) VALUES (?, 'Computer Science', 'CSE')
    `).run(cId);

    db.prepare(`
      INSERT INTO users (college_id, department_id, role, name, email, password_hash, active, avatar_color)
      VALUES (?, NULL, 'college_admin', ?, ?, ?, 1, '#2948c8')
    `).run(cId, adminName, adminEmail, hashPassword(adminPassword));

    return cId;
  });

  logAudit(req.user, 'CREATE_COLLEGE', 'college', collegeId, `Created ${name} (${code})`, req.ip);
  res.status(201).json({ ok: true, id: collegeId });
});

router.post('/admin/colleges/:id/toggle', requireAuth('super_admin'), (req, res) => {
  const db = getDb();
  const cId = parseIntId(req.params.id, 'college ID');
  const col = db.prepare('SELECT * FROM colleges WHERE id = ?').get(cId);
  if (!col) throw httpError(404, 'College not found');
  const nextActive = col.active ? 0 : 1;
  db.prepare('UPDATE colleges SET active = ?, approved = CASE WHEN ? = 1 THEN 1 ELSE approved END WHERE id = ?')
    .run(nextActive, nextActive, cId);
  if (nextActive === 1) {
    // Also activate its college_admin accounts when approving college
    db.prepare(`UPDATE users SET active = 1 WHERE college_id = ? AND role = 'college_admin'`).run(cId);
  }
  logAudit(req.user, nextActive ? 'ACTIVATE_COLLEGE' : 'DEACTIVATE_COLLEGE', 'college', cId, col.name, req.ip);
  res.json({ ok: true, active: Boolean(nextActive) });
});

router.patch('/admin/colleges/:id/subscription', requireAuth('super_admin'), (req, res) => {
  const db = getDb();
  const cId = parseIntId(req.params.id, 'college ID');
  const plan = ['free', 'standard', 'enterprise'].includes(req.body.subscription_plan) ? req.body.subscription_plan : 'standard';
  const status = ['active', 'trial', 'expired', 'suspended'].includes(req.body.subscription_status) ? req.body.subscription_status : 'active';
  const maxStudents = Math.max(50, Math.min(50000, Number(req.body.max_students) || 1000));
  db.prepare(`
    UPDATE colleges SET subscription_plan = ?, subscription_status = ?, max_students = ? WHERE id = ?
  `).run(plan, status, maxStudents, cId);
  logAudit(req.user, 'UPDATE_SUBSCRIPTION', 'college', cId, `${plan} / ${status}`, req.ip);
  res.json({ ok: true });
});

// College Admin: Departments, Batches, Faculty & User toggles
router.post('/admin/departments', requireAuth('college_admin'), (req, res) => {
  const db = getDb();
  const name = reqText(req.body.name, 'Department name', 80);
  const code = reqText(req.body.code || name.slice(0, 4).toUpperCase(), 'Department code', 12).toUpperCase();
  const info = db.prepare('INSERT INTO departments (college_id, name, code) VALUES (?, ?, ?)').run(req.user.college_id, name, code);
  logAudit(req.user, 'CREATE_DEPARTMENT', 'department', info.lastInsertRowid, name, req.ip);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

router.post('/admin/batches', requireAuth('college_admin'), (req, res) => {
  const db = getDb();
  const name = reqText(req.body.name, 'Batch name', 80);
  const deptId = req.body.department_id ? parseIntId(req.body.department_id, 'department') : null;
  const academicYear = reqText(req.body.academic_year || '2023-2027', 'Academic year', 30);
  const info = db.prepare(`
    INSERT INTO academic_batches (college_id, department_id, name, academic_year)
    VALUES (?, ?, ?, ?)
  `).run(req.user.college_id, deptId, name, academicYear);
  logAudit(req.user, 'CREATE_BATCH', 'batch', info.lastInsertRowid, name, req.ip);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

router.post('/admin/faculty', requireAuth('college_admin'), (req, res) => {
  const db = getDb();
  const b = req.body;
  const name = reqText(b.name, 'Faculty name', 100);
  const email = reqText(b.email, 'Email', 120).toLowerCase();
  const password = reqText(b.password, 'Password', 120);
  if (password.length < 8) throw httpError(400, 'Password must be at least 8 characters');
  const deptId = parseIntId(b.department_id, 'department');
  const dept = db.prepare('SELECT id FROM departments WHERE id = ? AND college_id = ?').get(deptId, req.user.college_id);
  if (!dept) throw httpError(400, 'Department does not belong to your college');

  const fId = withTransaction(() => {
    const id = Number(db.prepare(`
      INSERT INTO users (college_id, department_id, role, name, email, password_hash, active, avatar_color)
      VALUES (?, ?, 'faculty', ?, ?, ?, 1, '#6d35b5')
    `).run(req.user.college_id, deptId, name, email, hashPassword(password)).lastInsertRowid);
    db.prepare(`
      INSERT INTO faculty_profiles (user_id, college_id, designation, specialization)
      VALUES (?, ?, ?, ?)
    `).run(id, req.user.college_id, optText(b.designation, 80) || 'Assistant Professor', optText(b.specialization, 80) || 'Aptitude Training');
    return id;
  });
  logAudit(req.user, 'CREATE_FACULTY', 'user', fId, `${name} (${email})`, req.ip);
  res.status(201).json({ ok: true, id: fId });
});

router.post('/admin/users/:id/toggle', requireAuth('college_admin', 'super_admin'), (req, res) => {
  const db = getDb();
  const u = req.user;
  const targetId = parseIntId(req.params.id, 'user ID');
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) throw httpError(404, 'User not found');
  if (target.role === 'super_admin') throw httpError(403, 'Cannot deactivate Super Admin');
  if (u.role === 'college_admin' && (target.college_id !== u.college_id || target.role === 'college_admin')) {
    throw httpError(403, 'You can only manage students and faculty inside your college');
  }
  const nextActive = target.active ? 0 : 1;
  db.prepare('UPDATE users SET active = ? WHERE id = ?').run(nextActive, targetId);
  logAudit(u, nextActive ? 'APPROVE_USER' : 'DEACTIVATE_USER', 'user', targetId, `${target.name} (${target.role})`, req.ip);
  res.json({ ok: true, active: Boolean(nextActive) });
});

module.exports = router;
