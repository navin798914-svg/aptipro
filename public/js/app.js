import { api } from './api.js';
import { h, toast, initials, icon, openModal, closeModal } from './ui.js';
import { renderAuthView } from './views/auth.js';
import {
  renderStudentDashboard,
  renderStudentTests,
  renderPracticeView,
  renderResultsList,
  renderResultDetail,
  renderMaterialsView,
  renderBookmarksView,
} from './views/student.js';
import { renderFacultyAnalytics } from './views/faculty.js';
import { renderSuperAdminView, renderCollegeAdminView } from './views/admin.js';
import {
  renderLeaderboardsView,
  renderNotificationsView,
  renderAnnouncementsView,
  renderQuestionBankView,
  renderManageTestsView,
} from './views/shared.js';

const appRoot = document.getElementById('app');

let currentUser = null;
let unreadCount = 0;
let sidebarOpen = false;
let deferredInstallPrompt = null;

// Theme initialization
const savedTheme = localStorage.getItem('aptipro_theme')
  || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
document.documentElement.setAttribute('data-theme', savedTheme);

// PWA install prompt listener (Android Chrome / Desktop Edge & Chrome)
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

function getNavForRole(role) {
  if (role === 'student') {
    return [
      { section: 'Learning' },
      { hash: '#/dashboard', label: 'Dashboard', icon: 'home', mobile: true },
      { hash: '#/tests', label: 'Aptitude Tests', icon: 'test', mobile: true },
      { hash: '#/practice', label: 'Practice Mode', icon: 'practice', mobile: true },
      { hash: '#/results', label: 'My Results', icon: 'results', mobile: true },
      { section: 'Prep & Community' },
      { hash: '#/leaderboards', label: 'Leaderboards', icon: 'trophy', mobile: true },
      { hash: '#/materials', label: 'Learning Materials', icon: 'book' },
      { hash: '#/bookmarks', label: 'Bookmarks', icon: 'bookmark' },
      { hash: '#/announcements', label: 'Announcements', icon: 'megaphone' },
      { hash: '#/notifications', label: 'Notifications', icon: 'bell', badge: unreadCount },
    ];
  }
  if (role === 'faculty') {
    return [
      { section: 'Faculty Portal' },
      { hash: '#/faculty/analytics', label: 'Analytics Dashboard', icon: 'chart', mobile: true },
      { hash: '#/manage/tests', label: 'Tests & Live Monitor', icon: 'test', mobile: true },
      { hash: '#/questions', label: 'Question Bank', icon: 'bank', mobile: true },
      { section: 'Campus' },
      { hash: '#/leaderboards', label: 'Leaderboards', icon: 'trophy', mobile: true },
      { hash: '#/announcements', label: 'Announcements', icon: 'megaphone' },
      { hash: '#/materials', label: 'Study Materials', icon: 'book' },
      { hash: '#/notifications', label: 'Notifications', icon: 'bell', badge: unreadCount, mobile: true },
    ];
  }
  if (role === 'college_admin') {
    return [
      { section: 'College Admin' },
      { hash: '#/admin', label: 'Overview', icon: 'home', mobile: true },
      { hash: '#/admin/users', label: 'Users & Depts', icon: 'users', mobile: true },
      { hash: '#/faculty/analytics', label: 'College Analytics', icon: 'chart', mobile: true },
      { section: 'Assessments' },
      { hash: '#/manage/tests', label: 'Tests & Monitor', icon: 'test', mobile: true },
      { hash: '#/questions', label: 'Question Bank', icon: 'bank' },
      { hash: '#/leaderboards', label: 'Leaderboards', icon: 'trophy', mobile: true },
      { hash: '#/announcements', label: 'Announcements', icon: 'megaphone' },
      { hash: '#/admin/audit', label: 'Audit Logs', icon: 'shield' },
      { hash: '#/notifications', label: 'Notifications', icon: 'bell', badge: unreadCount },
    ];
  }
  return [
    { section: 'Super Admin' },
    { hash: '#/admin', label: 'Platform Overview', icon: 'home', mobile: true },
    { hash: '#/admin/colleges', label: 'Colleges & Plans', icon: 'building', mobile: true },
    { hash: '#/questions', label: 'Global Question Bank', icon: 'bank', mobile: true },
    { hash: '#/manage/tests', label: 'Global Tests', icon: 'test', mobile: true },
    { section: 'Governance' },
    { hash: '#/leaderboards', label: 'Global Leaderboard', icon: 'trophy', mobile: true },
    { hash: '#/announcements', label: 'Broadcasts', icon: 'megaphone' },
    { hash: '#/admin/audit', label: 'Audit Logs', icon: 'shield' },
    { hash: '#/notifications', label: 'Notifications', icon: 'bell', badge: unreadCount },
  ];
}

function defaultHomeForRole(role) {
  if (role === 'student') return '#/dashboard';
  if (role === 'faculty') return '#/faculty/analytics';
  return '#/admin';
}

function titleForRoute(routePath) {
  const map = {
    '/dashboard': ['Student Dashboard', 'Track progress, streaks, and placement readiness'],
    '/tests': ['Aptitude Tests', 'Attempt assigned assessments & global mocks'],
    '/practice': ['Practice Mode', 'Unlimited topic-wise practice with instant explanations'],
    '/results': ['Test Results', 'Verified scores, rankings, and PDF reports'],
    '/leaderboards': ['Leaderboards', 'College, department, batch, and multi-college rankings'],
    '/materials': ['Learning Materials', 'Concept guides and formula sheets'],
    '/bookmarks': ['Bookmarks', 'Saved aptitude questions for quick revision'],
    '/announcements': ['Announcements', 'Latest placement and test updates'],
    '/notifications': ['Notifications', 'Alerts for tests, results, and daily challenges'],
    '/questions': ['Question Bank', 'Manage, review, and bulk-import questions'],
    '/manage/tests': ['Test Management', 'Create assessments and monitor live participation'],
    '/faculty/analytics': ['Faculty Analytics', 'Monitor cohort performance and weak topics'],
    '/admin': ['Administration', 'Manage tenants, users, assessments, and reports'],
    '/admin/colleges': ['Colleges & Subscriptions', 'Onboard, approve, and compare colleges'],
    '/admin/users': ['Users, Departments & Batches', 'Approve students and manage faculty'],
    '/admin/audit': ['Security Audit Logs', 'Immutable log of administrative actions'],
  };
  if (routePath.startsWith('/results/')) return ['Detailed Result Analysis', 'Question-wise review and downloadable PDF report'];
  return map[routePath] || ['AptiPro', 'Campus Aptitude Platform'];
}

function navigate(hash) {
  sidebarOpen = false;
  if (window.location.hash === hash) {
    renderCurrentRoute();
  } else {
    window.location.hash = hash;
  }
}

function updateNotifBadge(count) {
  unreadCount = count;
  const dot = document.getElementById('topbar-notif-dot');
  if (dot) {
    dot.textContent = String(count);
    dot.style.display = count > 0 ? 'grid' : 'none';
  }
}

async function renderCurrentRoute() {
  if (!currentUser) {
    await renderAuthView(appRoot, boot);
    return;
  }

  let rawHash = window.location.hash || defaultHomeForRole(currentUser.role);
  if (!rawHash.startsWith('#/')) rawHash = defaultHomeForRole(currentUser.role);
  const [routePath, qs] = rawHash.slice(1).split('?');
  const query = new URLSearchParams(qs || '');

  const navItems = getNavForRole(currentUser.role);
  const [pageTitle, pageSub] = titleForRoute(routePath);

  const sidebarEl = h('aside', { class: `sidebar ${sidebarOpen ? 'open' : ''}` },
    h('div', { class: 'sidebar-header' },
      h('div', { class: 'brand-mark', style: 'width:34px;height:34px;font-size:15px' }, 'A'),
      h('div', {},
        h('div', { class: 'brand-name', style: 'font-size:17px' }, 'AptiPro'),
        h('div', { class: 'brand-sub' }, currentUser.college_code || 'Super Admin')
      )
    ),
    h('nav', { class: 'sidebar-nav' },
      navItems.map(item => {
        if (item.section) return h('div', { class: 'nav-section-label' }, item.section);
        const itemPath = item.hash.slice(1);
        const active = routePath === itemPath || (itemPath === '/results' && routePath.startsWith('/results/'));
        return h('button', {
          type: 'button',
          class: `nav-item ${active ? 'active' : ''}`,
          onclick: () => navigate(item.hash),
        },
          icon(item.icon),
          h('span', {}, item.label),
          item.badge > 0 ? h('span', { class: 'nav-badge' }, String(item.badge)) : null
        );
      })
    ),
    h('div', { class: 'sidebar-footer' },
      h('div', { class: 'user-chip' },
        h('div', { class: 'avatar', style: `background:${currentUser.avatar_color || '#2948c8'}` }, initials(currentUser.name)),
        h('div', { class: 'user-meta' },
          h('strong', {}, currentUser.name),
          h('span', {}, currentUser.role.replace('_', ' '))
        ),
        h('button', {
          class: 'btn btn-ghost btn-icon',
          title: 'Change email / password',
          onclick: () => {
            const curPw = h('input', { class: 'input', type: 'password', placeholder: 'Enter current password', required: true });
            const newEmail = h('input', { class: 'input', type: 'email', value: currentUser.email, required: true });
            const newPw = h('input', { class: 'input', type: 'password', minlength: 8, placeholder: 'Leave blank to keep current password' });
            const confirmPw = h('input', { class: 'input', type: 'password', minlength: 8, placeholder: 'Confirm new password' });
            const saveBtn = h('button', { class: 'btn btn-teal', type: 'submit', style: 'width:100%' }, 'Save Changes');

            const form = h('form', {
              onsubmit: async (e) => {
                e.preventDefault();
                if (newPw.value && newPw.value !== confirmPw.value) {
                  return toast('New passwords do not match.', 'error');
                }
                saveBtn.disabled = true;
                try {
                  const res = await api('/account/credentials', {
                    body: {
                      current_password: curPw.value,
                      new_email: newEmail.value.trim(),
                      new_password: newPw.value || undefined,
                    },
                  });
                  currentUser.email = res.email;
                  closeModal();
                  toast(res.message, 'success');
                } catch (err) {
                  toast(err.message, 'error');
                  saveBtn.disabled = false;
                }
              },
            },
              h('div', { class: 'field' }, h('label', {}, 'Email / Login ID'), newEmail),
              h('div', { class: 'field' }, h('label', {}, 'Current Password (required)'), curPw),
              h('div', { class: 'form-row' },
                h('div', { class: 'field' }, h('label', {}, 'New Password (8+ chars)'), newPw),
                h('div', { class: 'field' }, h('label', {}, 'Confirm New Password'), confirmPw)
              ),
              saveBtn
            );
            openModal('Account Security — Email & Password', form);
          },
        }, icon('shield')),
        h('button', {
          class: 'btn btn-ghost btn-icon',
          title: 'Sign out',
          onclick: async () => {
            await api('/logout', { body: {} });
            currentUser = null;
            window.location.hash = '';
            await renderAuthView(appRoot, boot);
          },
        }, icon('logout'))
      )
    )
  );

  const scrim = h('div', {
    class: `sidebar-scrim ${sidebarOpen ? 'open' : ''}`,
    onclick: () => { sidebarOpen = false; sidebarEl.classList.remove('open'); scrim.classList.remove('open'); },
  });

  const themeBtn = h('button', {
    class: 'btn btn-outline btn-icon',
    title: 'Toggle light/dark theme',
    onclick: () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('aptipro_theme', next);
      renderCurrentRoute();
    },
  }, icon(document.documentElement.getAttribute('data-theme') === 'dark' ? 'sun' : 'moon'));

  const installBtn = deferredInstallPrompt
    ? h('button', {
        class: 'btn btn-outline btn-sm',
        onclick: async () => {
          deferredInstallPrompt.prompt();
          const res = await deferredInstallPrompt.userChoice;
          if (res.outcome === 'accepted') toast('AptiPro installed on your device!', 'success');
          deferredInstallPrompt = null;
          renderCurrentRoute();
        },
      }, 'Install App')
    : null;

  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'topbar-left' },
      h('button', {
        class: 'btn btn-outline btn-icon menu-btn',
        onclick: () => { sidebarOpen = !sidebarOpen; sidebarEl.classList.toggle('open', sidebarOpen); scrim.classList.toggle('open', sidebarOpen); },
      }, icon('menu')),
      h('div', {},
        h('div', { class: 'topbar-title' }, pageTitle),
        h('div', { class: 'topbar-sub' }, pageSub)
      )
    ),
    h('div', { class: 'topbar-actions' },
      installBtn,
      themeBtn,
      h('button', {
        class: 'btn btn-outline btn-icon',
        title: 'Notifications',
        onclick: () => navigate('#/notifications'),
      },
        icon('bell'),
        h('span', { id: 'topbar-notif-dot', class: 'notif-dot', style: `display:${unreadCount > 0 ? 'grid' : 'none'}` }, String(unreadCount))
      )
    )
  );

  const content = h('main', { class: 'content' },
    h('div', { class: 'empty-state' }, 'Loading…')
  );

  const mobileNav = h('nav', { class: 'bottom-nav' },
    navItems.filter(i => i.mobile).slice(0, 5).map(item => {
      const active = routePath === item.hash.slice(1);
      return h('button', {
        type: 'button',
        class: `bottom-nav-btn ${active ? 'active' : ''}`,
        onclick: () => navigate(item.hash),
      }, icon(item.icon), h('span', {}, item.label.split(' ')[0]));
    })
  );

  appRoot.replaceChildren(h('div', { class: 'app-layout' }, sidebarEl, scrim, h('div', { class: 'main-area' }, topbar, content), mobileNav));

  const ctx = { user: currentUser, navigate, updateNotifBadge };

  try {
    if (routePath === '/dashboard' && currentUser.role === 'student') return await renderStudentDashboard(content, ctx);
    if (routePath === '/tests' && currentUser.role === 'student') return await renderStudentTests(content, ctx);
    if (routePath === '/practice' && currentUser.role === 'student') return await renderPracticeView(content, ctx, query);
    if (routePath === '/results' && currentUser.role === 'student') return await renderResultsList(content, ctx);
    if (routePath.startsWith('/results/')) return await renderResultDetail(content, ctx, routePath.split('/')[2]);
    if (routePath === '/materials') return await renderMaterialsView(content, ctx);
    if (routePath === '/bookmarks' && currentUser.role === 'student') return await renderBookmarksView(content, ctx);
    if (routePath === '/leaderboards') return await renderLeaderboardsView(content, ctx);
    if (routePath === '/notifications') return await renderNotificationsView(content, ctx);
    if (routePath === '/announcements') return await renderAnnouncementsView(content, ctx);
    if (routePath === '/questions' && currentUser.role !== 'student') return await renderQuestionBankView(content, ctx);
    if (routePath === '/manage/tests' && currentUser.role !== 'student') return await renderManageTestsView(content, ctx);
    if (routePath === '/faculty/analytics' && currentUser.role !== 'student') return await renderFacultyAnalytics(content, ctx);
    if (routePath.startsWith('/admin') && currentUser.role === 'super_admin') {
      return await renderSuperAdminView(content, ctx, routePath.split('/')[2] || 'overview');
    }
    if (routePath.startsWith('/admin') && currentUser.role === 'college_admin') {
      return await renderCollegeAdminView(content, ctx, routePath.split('/')[2] || 'overview');
    }
    navigate(defaultHomeForRole(currentUser.role));
  } catch (err) {
    if (err.status === 401) {
      currentUser = null;
      return renderAuthView(appRoot, boot);
    }
    content.replaceChildren(h('div', { class: 'card empty-state' }, h('strong', {}, 'Unable to load view'), err.message));
  }
}

async function boot() {
  try {
    const data = await api('/me');
    currentUser = data.user;
    unreadCount = data.unread_notifications || 0;
    if (!window.location.hash || window.location.hash === '#/') {
      window.location.hash = defaultHomeForRole(currentUser.role);
    }
  } catch {
    currentUser = null;
  }
  await renderCurrentRoute();
}

window.addEventListener('hashchange', renderCurrentRoute);
boot();
