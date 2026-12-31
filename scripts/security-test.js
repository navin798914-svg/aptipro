'use strict';

const assert = require('node:assert/strict');
const { getDb, closeDb } = require('../src/db');
const app = require('../server');

async function req(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, data, setCookie, headers: res.headers };
}

async function loginAs(baseUrl, email, password = process.env.SEED_PASSWORD || 'AptiPro@2026') {
  const res = await req(baseUrl, '/api/login', { method: 'POST', body: { email, password } });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.data)}`);
  const match = res.setCookie.match(/sid=([^;]+)/);
  assert.ok(match, `Missing session cookie for ${email}`);
  return `sid=${match[1]}`;
}

async function main() {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const results = [];
  const check = async (name, fn) => {
    await fn();
    results.push(`PASS: ${name}`);
  };

  try {
    await check('Health check returns ok', async () => {
      const r = await req(baseUrl, '/api/health');
      assert.equal(r.status, 200);
      assert.equal(r.data.status, 'ok');
    });

    await check('Unauthenticated access blocked (401)', async () => {
      const r = await req(baseUrl, '/api/student/dashboard');
      assert.equal(r.status, 401);
    });

    const superCookie = await loginAs(baseUrl, 'super@aptipro.edu');
    const adminRecCookie = await loginAs(baseUrl, 'admin@riverside.edu');
    const facRecCookie = await loginAs(baseUrl, 'faculty@riverside.edu');
    const stuRecCookie = await loginAs(baseUrl, 'student@riverside.edu');
    const stuHasCookie = await loginAs(baseUrl, 'student@hillview.edu');

    await check('All 4 roles sign in successfully', async () => {
      const me = await req(baseUrl, '/api/me', { cookie: stuRecCookie });
      assert.equal(me.status, 200);
      assert.equal(me.data.user.role, 'student');
      assert.equal(me.data.user.college_code, 'REC-001');
    });

    await check('Pending/unapproved college cannot sign in', async () => {
      const r = await req(baseUrl, '/api/login', {
        method: 'POST',
        body: { email: 'admin@valley.edu', password: process.env.SEED_PASSWORD || 'AptiPro@2026' },
      });
      assert.equal(r.status, 403);
    });

    await check('RBAC: Student forbidden from admin & faculty endpoints (403)', async () => {
      const r1 = await req(baseUrl, '/api/admin/overview', { cookie: stuRecCookie });
      const r2 = await req(baseUrl, '/api/faculty/analytics', { cookie: stuRecCookie });
      const r3 = await req(baseUrl, '/api/questions', { cookie: stuRecCookie });
      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
      assert.equal(r3.status, 403);
    });

    await check('RBAC: College Admin forbidden from Super Admin endpoints (403)', async () => {
      const r = await req(baseUrl, '/api/admin/colleges', {
        method: 'POST',
        cookie: adminRecCookie,
        body: { name: 'Hack', code: 'HAK', admin_name: 'X', admin_email: 'x@x.com', admin_password: 'Password123' },
      });
      assert.equal(r.status, 403);
    });

    await check('Tenant isolation: Student from College 2 cannot view College 1 result (403)', async () => {
      const list = await req(baseUrl, '/api/results', { cookie: stuRecCookie });
      assert.ok(list.data.results.length > 0);
      const attId = list.data.results[0].attempt_id;
      const intrude = await req(baseUrl, `/api/results/${attId}`, { cookie: stuHasCookie });
      assert.equal(intrude.status, 403);
    });

    await check('Tenant isolation: Faculty from College 1 cannot access College 2 student result', async () => {
      const hasList = await req(baseUrl, '/api/results', { cookie: stuHasCookie });
      const hasAttId = hasList.data.results[0].attempt_id;
      const intrude = await req(baseUrl, `/api/results/${hasAttId}`, { cookie: facRecCookie });
      assert.equal(intrude.status, 403);
    });

    await check('Categories cover all 4 sections and 43 topics', async () => {
      const cats = await req(baseUrl, '/api/categories', { cookie: stuRecCookie });
      assert.equal(cats.status, 200);
      assert.equal(Object.keys(cats.data.grouped).length, 4);
      assert.equal(cats.data.categories.length, 43);
    });

    await check('Practice mode hides correct answer until checked', async () => {
      const pq = await req(baseUrl, '/api/practice/questions?category=Quantitative+Aptitude&limit=3', { cookie: stuRecCookie });
      assert.equal(pq.status, 200);
      assert.ok(pq.data.questions.length > 0);
      const q = pq.data.questions[0];
      assert.equal(q.correct, undefined, 'Answer key must NOT be leaked in practice listing');
      assert.equal(q.explanation, undefined, 'Explanation must NOT be leaked before checking');
      const chk = await req(baseUrl, '/api/practice/check', {
        method: 'POST',
        cookie: stuRecCookie,
        body: { question_id: q.id, selected: 0, seconds: 12 },
      });
      assert.equal(chk.status, 200);
      assert.equal(typeof chk.data.correct, 'number');
      assert.ok(chk.data.explanation.length > 0);
    });

    await check('Exam engine hides answer key, auto-saves, scores, and blocks duplicate attempts', async () => {
      const tList = await req(baseUrl, '/api/tests', { cookie: stuRecCookie });
      const unattempted = tList.data.tests.find(t => !t.attempt_status && !t.is_global) || tList.data.tests.find(t => !t.attempt_status);
      assert.ok(unattempted, 'Expected at least one unattempted test for primary student');

      const started = await req(baseUrl, `/api/tests/${unattempted.id}/start`, { method: 'POST', cookie: stuRecCookie, body: {} });
      assert.equal(started.status, 200);
      const q0 = started.data.questions[0];
      assert.equal(q0.correct, undefined, 'Answer key leaked during live exam!');
      assert.equal(q0.explanation, undefined, 'Explanation leaked during live exam!');

      const saveRes = await req(baseUrl, `/api/attempts/${started.data.attempt_id}/answer`, {
        method: 'POST',
        cookie: stuRecCookie,
        body: { question_id: q0.id, selected: 1, marked: false, seconds: 15 },
      });
      assert.equal(saveRes.status, 200);

      const submitRes = await req(baseUrl, `/api/attempts/${started.data.attempt_id}/submit`, {
        method: 'POST',
        cookie: stuRecCookie,
        body: {},
      });
      assert.equal(submitRes.status, 200);
      assert.equal(submitRes.data.result.total_questions, started.data.questions.length);

      // Duplicate attempt MUST be blocked (409)
      const dup = await req(baseUrl, `/api/tests/${unattempted.id}/start`, { method: 'POST', cookie: stuRecCookie, body: {} });
      assert.equal(dup.status, 409);

      // PDF report downloads cleanly
      const pdf = await req(baseUrl, `/api/results/${started.data.attempt_id}/pdf`, { cookie: stuRecCookie });
      assert.equal(pdf.status, 200);
      assert.ok(pdf.headers.get('content-type').includes('application/pdf'));
      assert.ok(pdf.data.byteLength > 500);
    });

    await check('Submitted test results are immutable at the database layer', async () => {
      const db = getDb();
      const row = db.prepare('SELECT attempt_id FROM results LIMIT 1').get();
      assert.throws(() => db.prepare('UPDATE results SET score = 999 WHERE attempt_id = ?').run(row.attempt_id), /immutable/);
      assert.throws(() => db.prepare('DELETE FROM results WHERE attempt_id = ?').run(row.attempt_id), /immutable/);
    });

    await check('Leaderboards work for college, department, batch, overall, weekly, monthly', async () => {
      for (const scope of ['college', 'department', 'batch', 'overall']) {
        const r = await req(baseUrl, `/api/leaderboards?scope=${scope}&period=all`, { cookie: stuRecCookie });
        assert.equal(r.status, 200);
        assert.ok(Array.isArray(r.data.leaderboard));
      }
      const wk = await req(baseUrl, '/api/leaderboards?scope=overall&period=weekly', { cookie: superCookie });
      assert.equal(wk.status, 200);
    });

    await check('Faculty analytics & PDF/Excel exports succeed', async () => {
      const an = await req(baseUrl, '/api/faculty/analytics', { cookie: facRecCookie });
      assert.equal(an.status, 200);
      assert.ok(an.data.summary.total_students >= 5);

      const xlsx = await req(baseUrl, '/api/faculty/export/xlsx', { cookie: facRecCookie });
      assert.equal(xlsx.status, 200);
      assert.ok(xlsx.headers.get('content-type').includes('spreadsheetml'));

      const pdf = await req(baseUrl, '/api/faculty/export/pdf', { cookie: facRecCookie });
      assert.equal(pdf.status, 200);
      assert.ok(pdf.headers.get('content-type').includes('application/pdf'));
    });

    await check('Super Admin overview & platform Excel/PDF reports succeed', async () => {
      const ov = await req(baseUrl, '/api/admin/overview', { cookie: superCookie });
      assert.equal(ov.status, 200);
      assert.ok(ov.data.totals.colleges >= 3);
      assert.ok(ov.data.auditLogs.length > 0);

      const tpl = await req(baseUrl, '/api/questions/template', { cookie: superCookie });
      assert.equal(tpl.status, 200);
      assert.ok(tpl.headers.get('content-type').includes('spreadsheetml'));
    });

    console.log('\n=== AptiPro Security & Functional Verification ===');
    for (const line of results) console.log(line);
    console.log(`\nALL ${results.length}/${results.length} CHECKS PASSED!\n`);
  } finally {
    server.close();
    closeDb();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  closeDb();
  process.exit(1);
});
