'use strict';

const { getDb, withTransaction } = require('./db');
const { hashPassword, normalizeQuestionHash } = require('./auth');
const { CATEGORY_CATALOG, LEARNING_MATERIALS } = require('./catalog');
const { SAMPLE_QUESTIONS } = require('./questionBank');

const DEFAULT_PASSWORD = process.env.SEED_PASSWORD || 'AptiPro@2026';

function daysAgoIso(days, hour = 10, min = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hour, min, 0, 0);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function daysFromNowIso(days, hour = 23, min = 59) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hour, min, 0, 0);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function seedDatabase({ reset = false } = {}) {
  const db = getDb();

  if (!reset) {
    const existing = db.prepare('SELECT COUNT(*) AS cnt FROM users').get();
    if (existing && existing.cnt > 0) {
      return { seeded: false, message: 'Database already populated' };
    }
  }

  const pwHash = hashPassword(DEFAULT_PASSWORD);

  withTransaction(() => {
    if (reset) {
      // Clear tables in safe dependency order (temporarily drop immutable triggers on results for clean reset)
      db.exec(`
        DROP TRIGGER IF EXISTS trg_results_no_update;
        DROP TRIGGER IF EXISTS trg_results_no_delete;
        DELETE FROM sessions;
        DELETE FROM audit_logs;
        DELETE FROM practice_logs;
        DELETE FROM bookmarks;
        DELETE FROM announcements;
        DELETE FROM notifications;
        DELETE FROM leaderboards;
        DELETE FROM results;
        DELETE FROM student_answers;
        DELETE FROM test_attempts;
        DELETE FROM test_assignments;
        DELETE FROM test_questions;
        DELETE FROM tests;
        DELETE FROM questions;
        DELETE FROM learning_materials;
        DELETE FROM question_categories;
        DELETE FROM faculty_profiles;
        DELETE FROM student_profiles;
        DELETE FROM users;
        DELETE FROM academic_batches;
        DELETE FROM departments;
        DELETE FROM colleges;
        DELETE FROM sqlite_sequence;
        CREATE TRIGGER trg_results_no_update BEFORE UPDATE ON results
        BEGIN SELECT RAISE(ABORT, 'Submitted test results are immutable and cannot be modified'); END;
        CREATE TRIGGER trg_results_no_delete BEFORE DELETE ON results
        BEGIN SELECT RAISE(ABORT, 'Submitted test results are immutable and cannot be deleted'); END;
      `);
    }

    // 1. Categories (all 4 main categories, all 43 required topics)
    const insertCat = db.prepare(
      'INSERT INTO question_categories (name, topic, description) VALUES (?, ?, ?)'
    );
    const catMap = new Map();
    for (const [catName, topics] of Object.entries(CATEGORY_CATALOG)) {
      for (const topic of topics) {
        const res = insertCat.run(catName, topic, `${topic} problems under ${catName} for campus placements`);
        catMap.set(`${catName}::${topic}`, Number(res.lastInsertRowid));
      }
    }

    // 2. Learning Materials
    const insertMat = db.prepare(`
      INSERT INTO learning_materials (college_id, category_name, topic, title, summary, content, formulas, difficulty)
      VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const m of LEARNING_MATERIALS) {
      insertMat.run(m.category_name, m.topic, m.title, m.summary, m.content, m.formulas, m.difficulty);
    }

    // 3. Super Admin
    const insertUser = db.prepare(`
      INSERT INTO users (college_id, department_id, role, name, email, password_hash, active, avatar_color, last_login_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const superId = Number(insertUser.run(
      null, null, 'super_admin', 'Platform Super Admin', 'super@aptipro.edu', pwHash, 1, '#6d35b5', daysAgoIso(0, 8, 30)
    ).lastInsertRowid);

    // 4. Three realistic colleges (+ 1 pending college awaiting approval)
    const insertCollege = db.prepare(`
      INSERT INTO colleges (code, name, city, subscription_plan, subscription_status, max_students, approved, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertDept = db.prepare('INSERT INTO departments (college_id, name, code) VALUES (?, ?, ?)');
    const insertBatch = db.prepare(`
      INSERT INTO academic_batches (college_id, department_id, name, academic_year, start_year, end_year)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertStudentProfile = db.prepare(`
      INSERT INTO student_profiles (user_id, college_id, register_no, year, batch_id, display_name, privacy_hide_name, streak_days, longest_streak, last_active_date, total_practice)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertFacultyProfile = db.prepare(`
      INSERT INTO faculty_profiles (user_id, college_id, designation, employee_id, assigned_batch_ids, specialization)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const collegesSeed = [
      {
        code: 'REC-001',
        name: 'Riverside Engineering College',
        city: 'Chennai',
        plan: 'enterprise',
        status: 'active',
        maxStudents: 2500,
        approved: 1,
        active: 1,
        admin: { name: 'Dr. Kavitha Raman', email: 'admin@riverside.edu' },
        depts: [
          { name: 'Computer Science', code: 'CSE', batch: 'CSE 2023-2027' },
          { name: 'Electronics & Communication', code: 'ECE', batch: 'ECE 2023-2027' },
          { name: 'Mechanical Engineering', code: 'MECH', batch: 'MECH 2022-2026' },
        ],
        faculty: [
          { name: 'Prof. Arjun Menon', email: 'faculty@riverside.edu', dept: 0, desig: 'Placement Coordinator & Asst. Prof', spec: 'Quantitative Aptitude' },
          { name: 'Dr. Sneha Iyer', email: 'sneha@riverside.edu', dept: 1, desig: 'Associate Professor', spec: 'Logical Reasoning' },
        ],
        students: [
          { name: 'Aarav Sharma', email: 'student@riverside.edu', dept: 0, reg: 'REC23CSE001', year: 3, streak: 12, longest: 18, practice: 145, display: 'Aarav S.', hide: 0 },
          { name: 'Priya Nair', email: 'priya@riverside.edu', dept: 0, reg: 'REC23CSE002', year: 3, streak: 9, longest: 14, practice: 118, display: 'Priya N.', hide: 0 },
          { name: 'Karthik Raj', email: 'karthik@riverside.edu', dept: 0, reg: 'REC23CSE003', year: 3, streak: 5, longest: 8, practice: 72, display: 'Karthik R.', hide: 0 },
          { name: 'Divya Krishnan', email: 'divya@riverside.edu', dept: 1, reg: 'REC23ECE004', year: 3, streak: 7, longest: 11, practice: 94, display: 'Divya K.', hide: 1 },
          { name: 'Rohan Verma', email: 'rohan@riverside.edu', dept: 2, reg: 'REC22MECH005', year: 4, streak: 3, longest: 6, practice: 48, display: 'Rohan V.', hide: 0 },
        ],
      },
      {
        code: 'HAS-002',
        name: 'Hillview Arts and Science College',
        city: 'Coimbatore',
        plan: 'standard',
        status: 'active',
        maxStudents: 1000,
        approved: 1,
        active: 1,
        admin: { name: 'Dr. Mahesh Babu', email: 'admin@hillview.edu' },
        depts: [
          { name: 'Computer Science', code: 'CS', batch: 'CS 2023-2026' },
          { name: 'Data Science', code: 'DS', batch: 'DS 2024-2027' },
        ],
        faculty: [
          { name: 'Prof. Lakshmi Devi', email: 'faculty@hillview.edu', dept: 0, desig: 'Training & Placement Officer', spec: 'Verbal Ability' },
        ],
        students: [
          { name: 'Ananya Patel', email: 'student@hillview.edu', dept: 0, reg: 'HAS23CS001', year: 3, streak: 15, longest: 20, practice: 186, display: 'Ananya P.', hide: 0 },
          { name: 'Vikram Singh', email: 'vikram@hillview.edu', dept: 0, reg: 'HAS23CS002', year: 3, streak: 6, longest: 9, practice: 81, display: 'Vikram S.', hide: 0 },
          { name: 'Meera Joshi', email: 'meera@hillview.edu', dept: 1, reg: 'HAS24DS003', year: 2, streak: 8, longest: 10, practice: 96, display: 'Meera J.', hide: 0 },
          { name: 'Suresh Kumar', email: 'suresh@hillview.edu', dept: 1, reg: 'HAS24DS004', year: 2, streak: 2, longest: 5, practice: 34, display: 'Suresh K.', hide: 0 },
        ],
      },
      {
        code: 'LIT-003',
        name: 'Lakeside Institute of Technology',
        city: 'Bengaluru',
        plan: 'enterprise',
        status: 'active',
        maxStudents: 3000,
        approved: 1,
        active: 1,
        admin: { name: 'Dr. Nitin Kulkarni', email: 'admin@lakeside.edu' },
        depts: [
          { name: 'Information Technology', code: 'IT', batch: 'IT 2023-2027' },
          { name: 'AI & Machine Learning', code: 'AIML', batch: 'AIML 2023-2027' },
        ],
        faculty: [
          { name: 'Prof. Deepa Rao', email: 'faculty@lakeside.edu', dept: 0, desig: 'Senior Placement Mentor', spec: 'Data Interpretation' },
        ],
        students: [
          { name: 'Siddharth Rao', email: 'student@lakeside.edu', dept: 0, reg: 'LIT23IT001', year: 3, streak: 11, longest: 15, practice: 132, display: 'Siddharth R.', hide: 0 },
          { name: 'Neha Gupta', email: 'neha@lakeside.edu', dept: 0, reg: 'LIT23IT002', year: 3, streak: 14, longest: 19, practice: 164, display: 'Neha G.', hide: 0 },
          { name: 'Aditya Reddy', email: 'aditya@lakeside.edu', dept: 1, reg: 'LIT23AIML003', year: 3, streak: 4, longest: 7, practice: 62, display: 'Aditya R.', hide: 0 },
          { name: 'Ishita Das', email: 'ishita@lakeside.edu', dept: 1, reg: 'LIT23AIML004', year: 3, streak: 10, longest: 12, practice: 110, display: 'Ishita D.', hide: 0 },
        ],
      },
      {
        code: 'VCT-004',
        name: 'Valley College of Technology',
        city: 'Pune',
        plan: 'free',
        status: 'trial',
        maxStudents: 250,
        approved: 0,
        active: 0,
        admin: { name: 'Prof. Sanjay Deshmukh', email: 'admin@valley.edu' },
        depts: [
          { name: 'Computer Engineering', code: 'CE', batch: 'CE 2024-2028' },
        ],
        faculty: [],
        students: [],
      },
    ];

    const avatarPalette = ['#2948c8', '#6d35b5', '#0b7f79', '#2563eb', '#7c3aed', '#0d9488'];
    const seededColleges = [];
    const allStudents = [];

    collegesSeed.forEach((cData, ci) => {
      const collegeId = Number(insertCollege.run(
        cData.code, cData.name, cData.city, cData.plan, cData.status, cData.maxStudents, cData.approved, cData.active
      ).lastInsertRowid);

      const deptIds = [];
      const batchIds = [];
      for (const d of cData.depts) {
        const dId = Number(insertDept.run(collegeId, d.name, d.code).lastInsertRowid);
        const startYr = Number(d.batch.match(/(\d{4})/)?.[1] || 2023);
        const endYr = startYr + 4;
        const bId = Number(insertBatch.run(collegeId, dId, d.batch, `${startYr}-${endYr}`, startYr, endYr).lastInsertRowid);
        deptIds.push(dId);
        batchIds.push(bId);
      }

      const adminId = Number(insertUser.run(
        collegeId, null, 'college_admin', cData.admin.name, cData.admin.email, pwHash, cData.active, avatarPalette[ci % avatarPalette.length], daysAgoIso(1, 9, 0)
      ).lastInsertRowid);

      const facultyIds = [];
      cData.faculty.forEach((f, fi) => {
        const deptId = deptIds[f.dept];
        const fId = Number(insertUser.run(
          collegeId, deptId, 'faculty', f.name, f.email, pwHash, 1, avatarPalette[(ci + fi + 1) % avatarPalette.length], daysAgoIso(0, 9, 15)
        ).lastInsertRowid);
        insertFacultyProfile.run(fId, collegeId, f.desig, `EMP-${cData.code}-${fi + 1}`, JSON.stringify([batchIds[f.dept]]), f.spec);
        facultyIds.push({ id: fId, deptId, batchId: batchIds[f.dept] });
      });

      const studentRows = [];
      cData.students.forEach((s, si) => {
        const deptId = deptIds[s.dept];
        const batchId = batchIds[s.dept];
        const sId = Number(insertUser.run(
          collegeId, deptId, 'student', s.name, s.email, pwHash, 1, avatarPalette[(ci + si + 2) % avatarPalette.length], daysAgoIso(si % 3, 14, 0)
        ).lastInsertRowid);
        insertStudentProfile.run(
          sId, collegeId, s.reg, s.year, batchId, s.display, s.hide, s.streak, s.longest, new Date().toISOString().slice(0, 10), s.practice
        );
        const info = { id: sId, collegeId, deptId, batchId, name: s.name, email: s.email, ci, si };
        studentRows.push(info);
        allStudents.push(info);
      });

      seededColleges.push({ id: collegeId, name: cData.name, code: cData.code, active: cData.active, adminId, deptIds, batchIds, facultyIds, students: studentRows });
    });

    // 5. Global Question Bank (from SAMPLE_QUESTIONS)
    const insertQ = db.prepare(`
      INSERT INTO questions (college_id, category_id, difficulty, body, options, correct, explanation, marks, negative_marks, status, created_by, approved_by, content_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const globalQIds = [];
    const qMeta = new Map();
    for (const [catName, topic, diff, body, opts, correct, exp, marks, neg] of SAMPLE_QUESTIONS) {
      const catId = catMap.get(`${catName}::${topic}`);
      const h = normalizeQuestionHash(body, opts);
      const qId = Number(insertQ.run(
        null, catId, diff, body, JSON.stringify(opts), correct, exp, marks, neg, 'approved', superId, superId, h
      ).lastInsertRowid);
      globalQIds.push(qId);
      qMeta.set(qId, { catName, topic, catId, diff, correct, marks, neg });
    }

    // Add 3 college-specific questions for Riverside Engineering College
    const rec = seededColleges[0];
    const extraQ = [
      ['Quantitative Aptitude', 'Percentages', 'medium',
        'In Riverside College\'s mock drive, 60% of 250 students cleared Round 1. Of those, 40% cleared Round 2. How many cleared Round 2?',
        ['50', '60', '70', '80'], 1,
        'Round 1 = 0.60 × 250 = 150. Round 2 = 0.40 × 150 = 60 students.', 1, 0.25],
      ['Logical Reasoning', 'Number Series', 'easy',
        'Complete the series: 5, 10, 20, 40, 80, ?',
        ['120', '140', '160', '180'], 2,
        'Each term doubles the previous term: 80 × 2 = 160.', 1, 0.25],
      ['Verbal Ability', 'Vocabulary', 'medium',
        'Choose the best word meaning "to make an error less severe":',
        ['Aggravate', 'Mitigate', 'Amplify', 'Ignore'], 1,
        'Mitigate means to make less severe, serious, or painful.', 1, 0.25],
    ];
    const recQIds = [];
    for (const [catName, topic, diff, body, opts, correct, exp, marks, neg] of extraQ) {
      const catId = catMap.get(`${catName}::${topic}`);
      const qId = Number(insertQ.run(
        rec.id, catId, diff, body, JSON.stringify(opts), correct, exp, marks, neg, 'approved', rec.facultyIds[0].id, rec.adminId, normalizeQuestionHash(body, opts)
      ).lastInsertRowid);
      recQIds.push(qId);
      qMeta.set(qId, { catName, topic, catId, diff, correct, marks, neg });
    }

    // Add 1 pending question awaiting approval for demo workflow
    const pendCat = catMap.get('Quantitative Aptitude::Probability');
    insertQ.run(
      rec.id, pendCat, 'hard',
      'Three coins are tossed simultaneously. What is the probability of getting at least two heads?',
      JSON.stringify(['1/4', '3/8', '1/2', '5/8']), 2,
      'Favorable outcomes: HHT, HTH, THH, HHH = 4 out of 8 = 1/2.', 2, 0.5, 'pending', rec.facultyIds[0].id, null,
      normalizeQuestionHash('Three coins are tossed simultaneously. What is the probability of getting at least two heads?', ['1/4', '3/8', '1/2', '5/8'])
    );

    // 6. Tests (Global + College-specific)
    const insertTest = db.prepare(`
      INSERT INTO tests (college_id, created_by, title, description, category_name, topic, difficulty, total_questions, total_marks, duration_min, starts_at, ends_at, negative_marking_enabled, negative_marks_value, shuffle_questions, shuffle_options, instructions, is_global, status, allow_retake)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertTQ = db.prepare('INSERT INTO test_questions (test_id, question_id, college_id, position) VALUES (?, ?, ?, ?)');
    const insertAssign = db.prepare(`
      INSERT INTO test_assignments (college_id, test_id, department_id, batch_id, student_id, assigned_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const pickByCat = (catName, limit) =>
      globalQIds.filter(id => qMeta.get(id).catName === catName).slice(0, limit);

    const createTestWithQuestions = (cfg, qIds) => {
      const totalMarks = qIds.reduce((sum, id) => sum + (qMeta.get(id)?.marks || 1), 0);
      const tId = Number(insertTest.run(
        cfg.collegeId, cfg.createdBy, cfg.title, cfg.description, cfg.categoryName, cfg.topic, cfg.difficulty,
        qIds.length, totalMarks, cfg.duration, cfg.startsAt, cfg.endsAt, cfg.negEnabled ? 1 : 0, cfg.negVal || 0,
        1, 1, cfg.instructions, cfg.isGlobal ? 1 : 0, cfg.status || 'published', cfg.allowRetake ? 1 : 0
      ).lastInsertRowid);
      qIds.forEach((qid, idx) => insertTQ.run(tId, qid, cfg.collegeId, idx + 1));
      return tId;
    };

    const quantQs = pickByCat('Quantitative Aptitude', 12);
    const logicQs = pickByCat('Logical Reasoning', 10);
    const verbalQs = pickByCat('Verbal Ability', 10);
    const diQs = pickByCat('Data Interpretation', 8);

    const testGlobalFull = createTestWithQuestions({
      collegeId: null,
      createdBy: superId,
      title: 'All-India Placement Readiness Mock #1',
      description: 'Full-spectrum campus placement simulation spanning Quant, Reasoning, Verbal, and Data Interpretation.',
      categoryName: 'Mixed',
      topic: 'All Topics',
      difficulty: 'mixed',
      duration: 45,
      startsAt: daysAgoIso(20),
      endsAt: daysFromNowIso(30),
      negEnabled: true,
      negVal: 0.25,
      instructions: 'Read every question carefully. Each incorrect answer carries -0.25 negative marking. Auto-submits when the timer hits 00:00.',
      isGlobal: true,
    }, [...quantQs.slice(0, 5), ...logicQs.slice(0, 4), ...verbalQs.slice(0, 3), ...diQs.slice(0, 3)]);

    const testGlobalQuant = createTestWithQuestions({
      collegeId: null,
      createdBy: superId,
      title: 'Quantitative Aptitude Sprint',
      description: 'Fast-paced 30-minute assessment focused on Percentages, Profit & Loss, Time & Work, and Probability.',
      categoryName: 'Quantitative Aptitude',
      topic: 'Mixed Quant',
      difficulty: 'medium',
      duration: 30,
      startsAt: daysAgoIso(14),
      endsAt: daysFromNowIso(20),
      negEnabled: true,
      negVal: 0.25,
      instructions: 'Calculator is not allowed. Aim for at least 80% accuracy within 30 minutes.',
      isGlobal: true,
    }, quantQs);

    const testGlobalLogic = createTestWithQuestions({
      collegeId: null,
      createdBy: superId,
      title: 'Logical Reasoning & Puzzles Drill',
      description: 'Assess analytical speed across series, coding, blood relations, syllogisms, and seating arrangements.',
      categoryName: 'Logical Reasoning',
      topic: 'All Reasoning',
      difficulty: 'medium',
      duration: 15,
      startsAt: daysAgoIso(10),
      endsAt: daysFromNowIso(25),
      negEnabled: false,
      negVal: 0,
      instructions: 'No negative marking. Attempt all 10 questions before submitting.',
      isGlobal: true,
    }, logicQs);

    const testRecDrive = createTestWithQuestions({
      collegeId: rec.id,
      createdBy: rec.facultyIds[0].id,
      title: 'Riverside TCS NQT Prep Assessment',
      description: 'Exclusive Riverside Engineering College assessment tailored for upcoming TCS & Infosys campus drives.',
      categoryName: 'Mixed',
      topic: 'Placement Drive Prep',
      difficulty: 'mixed',
      duration: 30,
      startsAt: daysAgoIso(7),
      endsAt: daysFromNowIso(15),
      negEnabled: false,
      negVal: 0,
      instructions: 'Mandatory for CSE and ECE 3rd-year students. Keep browser tab focused during the exam.',
      isGlobal: false,
    }, [...recQIds, ...verbalQs.slice(0, 4), ...diQs.slice(0, 3)]);

    const testHasVerbal = createTestWithQuestions({
      collegeId: seededColleges[1].id,
      createdBy: seededColleges[1].facultyIds[0].id,
      title: 'Hillview Verbal Mastery Quiz',
      description: 'Grammar, vocabulary, synonyms, error detection, and reading comprehension practice test.',
      categoryName: 'Verbal Ability',
      topic: 'All Verbal',
      difficulty: 'easy',
      duration: 15,
      startsAt: daysAgoIso(5),
      endsAt: daysFromNowIso(20),
      negEnabled: false,
      negVal: 0,
      instructions: 'Complete all 10 verbal questions calmly and check grammar agreement rules.',
      isGlobal: false,
    }, verbalQs);

    const testLitDI = createTestWithQuestions({
      collegeId: seededColleges[2].id,
      createdBy: seededColleges[2].facultyIds[0].id,
      title: 'Lakeside Data Interpretation Challenge',
      description: 'Interpret tables, bar graphs, pie charts, and placement case studies accurately under time pressure.',
      categoryName: 'Data Interpretation',
      topic: 'All DI',
      difficulty: 'hard',
      duration: 30,
      startsAt: daysAgoIso(4),
      endsAt: daysFromNowIso(18),
      negEnabled: true,
      negVal: 0.25,
      instructions: 'Use quick approximation tricks. Negative marking of 0.25 applies.',
      isGlobal: false,
    }, diQs);

    // Upcoming assessment assigned to Riverside students (not attempted yet!)
    const testRecUpcoming = createTestWithQuestions({
      collegeId: rec.id,
      createdBy: rec.facultyIds[0].id,
      title: 'Weekly Aptitude Checkpoint #4',
      description: 'Upcoming faculty-assigned checkpoint covering Quant & Logical Reasoning fundamentals.',
      categoryName: 'Mixed',
      topic: 'Weekly Checkpoint',
      difficulty: 'easy',
      duration: 15,
      startsAt: daysAgoIso(1),
      endsAt: daysFromNowIso(7),
      negEnabled: false,
      negVal: 0,
      instructions: 'Attempt once before the deadline. Detailed solutions unlock immediately upon submission.',
      isGlobal: false,
    }, [...quantQs.slice(0, 4), ...logicQs.slice(0, 4)]);

    // Assignments
    insertAssign.run(rec.id, testRecDrive, null, null, null, rec.facultyIds[0].id);
    insertAssign.run(rec.id, testRecUpcoming, rec.deptIds[0], rec.batchIds[0], null, rec.facultyIds[0].id);
    insertAssign.run(seededColleges[1].id, testHasVerbal, null, null, null, seededColleges[1].facultyIds[0].id);
    insertAssign.run(seededColleges[2].id, testLitDI, null, null, null, seededColleges[2].facultyIds[0].id);

    // 7. Realistic Historical Attempts, Answers & Frozen Results
    const insertAttempt = db.prepare(`
      INSERT INTO test_attempts (college_id, test_id, student_id, attempt_no, question_order, option_orders, started_at, expires_at, submitted_at, status)
      VALUES (?, ?, ?, 1, ?, '{}', ?, ?, ?, 'submitted')
    `);
    const insertAns = db.prepare(`
      INSERT INTO student_answers (attempt_id, question_id, college_id, selected, marked, seconds, saved_at)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `);
    const insertResult = db.prepare(`
      INSERT INTO results (attempt_id, college_id, test_id, student_id, total_questions, answered_count, correct_count, wrong_count, skipped_count, total_marks, score, percentage, accuracy, time_seconds, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const getTestQs = (testId) =>
      db.prepare('SELECT question_id FROM test_questions WHERE test_id = ? ORDER BY position').all(testId).map(r => r.question_id);

    const testQsCache = new Map([
      [testGlobalFull, getTestQs(testGlobalFull)],
      [testGlobalQuant, getTestQs(testGlobalQuant)],
      [testGlobalLogic, getTestQs(testGlobalLogic)],
      [testRecDrive, getTestQs(testRecDrive)],
      [testHasVerbal, getTestQs(testHasVerbal)],
      [testLitDI, getTestQs(testLitDI)],
    ]);

    const recordAttempt = (student, testId, negEnabled, negVal, targetRate, daysAgo) => {
      const qIds = testQsCache.get(testId);
      const started = daysAgoIso(daysAgo, 10, 0);
      const expires = daysAgoIso(daysAgo, 10, 45);
      const submitted = daysAgoIso(daysAgo, 10, 20 + (student.si * 3) % 15);
      const attId = Number(insertAttempt.run(
        student.collegeId, testId, student.id, JSON.stringify(qIds), started, expires, submitted
      ).lastInsertRowid);

      let correct = 0, wrong = 0, skipped = 0, score = 0, totalMarks = 0, totalSec = 0;
      qIds.forEach((qid, idx) => {
        const meta = qMeta.get(qid);
        totalMarks += meta.marks;
        const sec = 35 + ((student.id * 7 + idx * 13) % 55);
        totalSec += sec;
        const roll = ((student.id * 17 + idx * 29 + testId * 11) % 100) / 100;
        let selected = null;
        if (roll < 0.08 && targetRate < 0.85) {
          skipped++;
        } else if (roll < targetRate) {
          selected = meta.correct;
          correct++;
          score += meta.marks;
        } else {
          selected = (meta.correct + 1 + (idx % 3)) % 4;
          wrong++;
          if (negEnabled) score -= negVal;
        }
        insertAns.run(attId, qid, student.collegeId, selected, sec, submitted);
      });

      score = Math.max(0, Number(score.toFixed(2)));
      const answered = correct + wrong;
      const pct = totalMarks > 0 ? Number(((score / totalMarks) * 100).toFixed(2)) : 0;
      const acc = answered > 0 ? Number(((correct / answered) * 100).toFixed(2)) : 0;
      insertResult.run(
        attId, student.collegeId, testId, student.id,
        qIds.length, answered, correct, wrong, skipped,
        totalMarks, score, pct, acc, totalSec, submitted
      );
    };

    // Performance matrix giving realistic score variation across students & colleges
    const rateFor = (ci, si, base) => Math.max(0.32, Math.min(0.95, base + (ci === 2 ? 0.06 : ci === 1 ? 0.03 : 0.02) - si * 0.08));

    allStudents.forEach((st) => {
      // Every student attempted Global Mock #1 and Quant Sprint
      recordAttempt(st, testGlobalFull, true, 0.25, rateFor(st.ci, st.si, 0.78), 16 - (st.si % 4));
      recordAttempt(st, testGlobalQuant, true, 0.25, rateFor(st.ci, st.si, 0.82), 10 - (st.si % 3));
      if (st.si < 3) {
        recordAttempt(st, testGlobalLogic, false, 0, rateFor(st.ci, st.si, 0.86), 4 - (st.si % 2));
      }
      if (st.ci === 0 && st.si !== 0) {
        // Leave Riverside drive unattempted for primary demo student Aarav so they can test it live!
        recordAttempt(st, testRecDrive, false, 0, rateFor(st.ci, st.si, 0.80), 3);
      }
      if (st.ci === 1) {
        recordAttempt(st, testHasVerbal, false, 0, rateFor(st.ci, st.si, 0.84), 2);
      }
      if (st.ci === 2) {
        recordAttempt(st, testLitDI, true, 0.25, rateFor(st.ci, st.si, 0.81), 2);
      }
    });

    // 8. Practice Logs & Bookmarks
    const insertPractice = db.prepare(`
      INSERT INTO practice_logs (college_id, user_id, question_id, category_id, selected, is_correct, seconds, is_daily_challenge, practiced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertBookmark = db.prepare('INSERT INTO bookmarks (user_id, question_id, college_id, note) VALUES (?, ?, ?, ?)');

    allStudents.forEach((st) => {
      for (let i = 0; i < 12; i++) {
        const qid = globalQIds[(st.id * 3 + i * 2) % globalQIds.length];
        const meta = qMeta.get(qid);
        const isCorrect = ((st.id + i) % 4) !== 0 ? 1 : 0;
        const selected = isCorrect ? meta.correct : (meta.correct + 1) % 4;
        insertPractice.run(
          st.collegeId, st.id, qid, meta.catId, selected, isCorrect, 25 + (i * 5), i === 0 ? 1 : 0, daysAgoIso(i % 7, 18, i * 3)
        );
      }
      insertBookmark.run(st.id, globalQIds[st.si % globalQIds.length], st.collegeId, 'Revise shortcut formula before placements');
      insertBookmark.run(st.id, globalQIds[(st.si + 5) % globalQIds.length], st.collegeId, 'Tricky edge case question');
    });

    // 9. Announcements
    const insertAnn = db.prepare(`
      INSERT INTO announcements (college_id, author_id, department_id, title, body, priority, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertAnn.run(null, superId, null, 'All-India Placement Mock Series Live', 'Attempt Mock #1 before the end of the month to appear on the national multi-college leaderboard.', 'high', daysAgoIso(5));
    insertAnn.run(rec.id, rec.facultyIds[0].id, rec.deptIds[0], 'TCS NQT Prep Assessment Deadline', 'All 3rd-year CSE students must complete the Riverside TCS NQT Prep Assessment and Weekly Checkpoint #4.', 'urgent', daysAgoIso(2));
    insertAnn.run(rec.id, rec.adminId, null, 'Campus Placement Bootcamp', 'Hands-on workshops on Data Interpretation and Probability start this Monday at 2:00 PM in Seminar Hall B.', 'normal', daysAgoIso(1));
    insertAnn.run(seededColleges[1].id, seededColleges[1].facultyIds[0].id, null, 'Verbal Mastery Week', 'Complete the Verbal Mastery Quiz to unlock your communication readiness badge.', 'high', daysAgoIso(3));
    insertAnn.run(seededColleges[2].id, seededColleges[2].facultyIds[0].id, null, 'DI & Case Study Marathon', 'Top 10 performers in the DI Challenge qualify for mock HR interviews.', 'high', daysAgoIso(2));

    // 10. Notifications
    const insertNotif = db.prepare(`
      INSERT INTO notifications (college_id, user_id, type, title, body, link, read_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const primaryStudent = allStudents[0];
    insertNotif.run(primaryStudent.collegeId, primaryStudent.id, 'test', 'New Test Assigned', 'Riverside TCS NQT Prep Assessment is live and ready to attempt.', '#/tests', null, daysAgoIso(2));
    insertNotif.run(primaryStudent.collegeId, primaryStudent.id, 'challenge', 'Daily Aptitude Challenge', 'Keep your 12-day learning streak alive! Today\'s challenge is ready.', '#/practice', null, daysAgoIso(0, 7, 0));
    insertNotif.run(primaryStudent.collegeId, primaryStudent.id, 'result', 'Result Published', 'Your score for Quantitative Aptitude Sprint is published with full explanations.', '#/results', daysAgoIso(1), daysAgoIso(3));
    insertNotif.run(rec.id, rec.facultyIds[0].id, 'analytics', 'Batch Participation Update', '4 out of 5 Riverside students completed the TCS NQT Prep Assessment.', '#/faculty/analytics', null, daysAgoIso(1));
    insertNotif.run(null, superId, 'college', 'College Approval Pending', 'Valley College of Technology (VCT-004) has requested platform onboarding.', '#/admin/colleges', null, daysAgoIso(1));

    // 11. Audit Logs
    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (college_id, actor_id, actor_name, actor_role, action, target_type, target_id, details, ip_address, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertAudit.run(null, superId, 'Platform Super Admin', 'super_admin', 'SEED_PLATFORM', 'system', 'init', 'Initialized 3 active colleges, 1 pending college, 43 topics, and question bank', '127.0.0.1', daysAgoIso(20));
    insertAudit.run(rec.id, rec.adminId, 'Dr. Kavitha Raman', 'college_admin', 'APPROVE_FACULTY', 'user', String(rec.facultyIds[0].id), 'Approved Prof. Arjun Menon as Placement Coordinator', '127.0.0.1', daysAgoIso(12));
    insertAudit.run(rec.id, rec.facultyIds[0].id, 'Prof. Arjun Menon', 'faculty', 'PUBLISH_TEST', 'test', String(testRecDrive), 'Published Riverside TCS NQT Prep Assessment', '127.0.0.1', daysAgoIso(7));
    insertAudit.run(null, superId, 'Platform Super Admin', 'super_admin', 'PUBLISH_GLOBAL_TEST', 'test', String(testGlobalFull), 'Published All-India Placement Readiness Mock #1', '127.0.0.1', daysAgoIso(20));
  });

  return { seeded: true, password: DEFAULT_PASSWORD };
}

if (require.main === module) {
  const reset = process.argv.includes('--reset');
  const out = seedDatabase({ reset });
  console.log('Seed complete:', out);
}

module.exports = { seedDatabase, DEFAULT_PASSWORD };
