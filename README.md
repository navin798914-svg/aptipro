# AptiPro – Campus Aptitude Platform

**Learn. Practice. Test. Improve. Get Placed.**

A complete, multi-tenant, full-stack **Multi-College Aptitude Test & Placement Preparation Platform** built for Web, Tablet, Desktop, and Android (installable PWA + Capacitor Android wrapper config).

---

## Quick Start (Zero External Database Setup)

Requires **Node.js 22.5+** (uses Node's built-in `node:sqlite` for zero-config local persistence; also includes a complete production **PostgreSQL 15+ Row-Level Security** schema in [`schema.postgres.sql`](schema.postgres.sql)).

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser. On first launch, AptiPro automatically initializes all tables and seeds realistic data across **3 active colleges** (+ 1 pending college awaiting Super Admin approval), **43 aptitude topics**, **65+ verified questions**, **global & college-assigned tests**, **results**, **practice logs**, **bookmarks**, **announcements**, **notifications**, and **audit logs**.

To reset and re-seed the demo database:
```bash
npm run seed
```

To run the automated security, RBAC, tenant-isolation, and workflow test suite:
```bash
npm run test:security
```

---

## Demo Accounts

All seeded accounts share the password: **`AptiPro@2026`** (one-click fill buttons are available directly on the Sign In page).

| Role | Email | College / Scope |
| --- | --- | --- |
| **Super Admin** | `super@aptipro.edu` | All Colleges & Global Platform |
| **College Admin** | `admin@riverside.edu` | Riverside Engineering College (`REC-001`) |
| **Faculty** | `faculty@riverside.edu` | Prof. Arjun Menon (CSE, Riverside) |
| **Student** | `student@riverside.edu` | Aarav Sharma (`REC23CSE001`) |
| **Student** | `student@hillview.edu` | Ananya Patel (`HAS23CS001`, Hillview) |
| **Student** | `student@lakeside.edu` | Siddharth Rao (`LIT23IT001`, Lakeside) |
| **Pending College Admin** | `admin@valley.edu` | Valley College (`VCT-004`, blocked until approved) |

---

## Modules Implemented (Phases 1–9)

1. **Authentication & RBAC** — `scrypt` password hashing with random salt + `timingSafeEqual`, SHA-256 hashed HTTP-only session cookies, login rate limiting, student self-registration with college admin approval workflow, and 4 strict roles (`student`, `faculty`, `college_admin`, `super_admin`).
2. **Multi-College Tenant Isolation** — Independent colleges, codes, departments, academic batches, subscriptions, and seat limits. Every query enforces `college_id` isolation server-side; `schema.postgres.sql` provides full PostgreSQL Row-Level Security (RLS) policies for production Postgres deployment.
3. **43 Aptitude Topics Across 4 Categories** — Quantitative Aptitude (15), Logical Reasoning (12), Verbal Ability (10), and Data Interpretation (6), plus formula-rich Learning Materials.
4. **Question Bank Management** — Global & college-specific questions, search/filter, add/edit/delete, duplicate detection via normalized content hash, approval workflow, downloadable Excel template, and bulk **Excel / CSV import**.
5. **CBT Examination Engine** — Single-question focus view, randomized question & option ordering, countdown timer, question palette (Answered / Marked / Unanswered / Current), auto-save on every action, tab-switch warning, duplicate attempt prevention (with faculty retake toggle), and auto-submit on expiry.
6. **Automatic Scoring & PDF Reports** — Exact negative-marking scoring, immutable submitted results enforced via SQL triggers, detailed question-wise analysis with time per question and explanations, and downloadable **PDF performance reports**.
7. **Practice Mode** — Topic-wise unlimited practice, difficulty filter, instant answer checking with explanations, Daily Challenge (5 Qs), Retry Incorrect, Bookmarks, and Practice History.
8. **Faculty Analytics & Exports** — Assigned student progress, completion rate, department comparison, score trends, weak topic & weak student detection, live test participation monitor, and **PDF + Excel exports**.
9. **Leaderboards, Notifications & Audit Logs** — College-wise, department-wise, batch-wise, overall multi-college, weekly, and monthly rankings with privacy display names and deterministic tie-breaking; in-app notifications & announcements; immutable security audit logs.
10. **Android & Mobile Integration** — Responsive mobile bottom navigation bar, safe-area support, dark/light themes, installable **PWA** (`manifest.webmanifest` + `sw.js` with push notification listener), and [`capacitor.config.json`](capacitor.config.json) for wrapping into an Android APK:
    ```bash
    npm install @capacitor/core @capacitor/cli @capacitor/android
    npx cap add android
    npx cap sync android
    npx cap open android
    ```

---

## Project Structure

```
server.js                  # Express 5 API, auth, leaderboards, notifications, static SPA host
src/
  auth.js                  # scrypt hashing, SHA-256 tokens, duplicate hash, seeded shuffle
  db.js                    # SQLite (node:sqlite) schema (22 tables) + immutable results triggers
  catalog.js               # All 4 categories, 43 topics, learning materials
  questionBank.js          # Verified sample questions across all 4 sections
  seed.js                  # Multi-college seed script (3 active + 1 pending college)
  helpers.js               # Auth/RBAC middleware, audit logging, streak, scoring, leaderboards
  reports.js               # PDFKit performance/analytics reports + SheetJS Excel import/export
  routes/
    student.js             # Student dashboard, tests, exam engine, results, practice, bookmarks
    manage.js              # Question bank, bulk import, test builder, monitor, analytics, admin
public/
  index.html               # App shell & PWA meta tags
  manifest.webmanifest     # Android/Desktop installable PWA manifest
  sw.js                    # Offline app-shell service worker + push listener
  icons/icon.svg           # Vector app icon
  css/styles.css           # Royal Blue / Purple / Teal theme (light + dark, responsive)
  js/
    app.js                 # Hash router, sidebar, mobile bottom nav, theme & install prompt
    api.js                 # Fetch wrapper & binary PDF/Excel download helper
    ui.js                  # DOM helper, modals, toasts, icons, formatters
    charts.js              # Zero-dependency interactive SVG charts (line, bar, donut)
    views/
      auth.js              # Split-screen login, student registration, demo quick-fill
      student.js           # Dashboard, tests, practice mode, results, materials, bookmarks
      exam.js              # Full-screen CBT exam engine
      faculty.js           # Faculty analytics dashboard
      admin.js             # Super Admin & College Admin portals
      shared.js            # Leaderboards, notifications, announcements, question bank, tests
schema.postgres.sql        # Production PostgreSQL 15+ schema with RLS policies
capacitor.config.json      # Android Capacitor configuration
scripts/security-test.js   # Automated RBAC, tenant isolation, immutability & workflow tests
```
