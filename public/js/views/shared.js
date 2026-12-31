import { api, downloadFile } from '../api.js';
import { h, toast, openModal, closeModal, badgeForDifficulty, formatDate, formatDuration, initials, icon } from '../ui.js';

// ==================== LEADERBOARDS ====================
export async function renderLeaderboardsView(container, ctx) {
  let scope = ctx.user.role === 'super_admin' ? 'overall' : 'college';
  let period = 'all';
  const boardWrap = h('div', { class: 'card' });

  async function loadBoard() {
    const data = await api(`/leaderboards?scope=${scope}&period=${period}`);
    const top3 = data.leaderboard.slice(0, 3);
    boardWrap.replaceChildren(
      h('div', { class: 'card-header' },
        h('div', {},
          h('div', { class: 'card-title' }, `${scope.charAt(0).toUpperCase() + scope.slice(1)} Leaderboard (${period === 'all' ? 'All Time' : period})`),
          h('div', { class: 'card-sub' }, data.tie_breaker_rule)
        ),
        data.my_entry ? h('span', { class: 'badge badge-blue' }, `Your Rank: #${data.my_entry.rank}`) : null
      ),
      top3.length ? h('div', { class: 'grid-3 mb-16' },
        top3.map((row, idx) => {
          const medal = idx === 0 ? '#f59e0b' : idx === 1 ? '#94a3b8' : '#b45309';
          return h('div', { class: 'card', style: `text-align:center;border-top:4px solid ${medal};background:var(--surface-alt)` },
            h('div', { class: 'avatar', style: `background:${row.avatar_color};margin:0 auto 10px;width:48px;height:48px;font-size:16px` }, initials(row.display_name)),
            h('span', { class: 'badge badge-purple mb-12' }, `Rank #${row.rank}`),
            h('div', { style: 'font-weight:800;font-size:15px' }, row.display_name),
            h('div', { class: 'text-sm text-muted' }, `${row.college_code} • ${row.department_name}`),
            h('div', { style: 'margin-top:8px;font-size:20px;font-weight:800;color:var(--blue)' }, `${row.total_score} pts`),
            h('div', { class: 'text-sm text-muted' }, `${row.avg_accuracy}% accuracy • ${row.tests_count} tests`)
          );
        })
      ) : null,
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Rank'), h('th', {}, 'Student'), h('th', {}, 'College'), h('th', {}, 'Dept / Batch'), h('th', {}, 'Tests'), h('th', {}, 'Total Score'), h('th', {}, 'Avg %'), h('th', {}, 'Accuracy'), h('th', {}, 'Avg Time'))),
          h('tbody', {}, data.leaderboard.length
            ? data.leaderboard.map(r => h('tr', { style: r.student_id === ctx.user.id ? 'background:var(--blue-soft)' : '' },
                h('td', {}, h('strong', {}, `#${r.rank}`)),
                h('td', {}, h('div', { class: 'row-gap' }, h('div', { class: 'avatar', style: `width:28px;height:28px;font-size:11px;background:${r.avatar_color}` }, initials(r.display_name)), h('strong', {}, r.display_name, r.full_name_hidden ? ' 🔒' : ''))),
                h('td', {}, `${r.college_name} (${r.college_code})`),
                h('td', {}, `${r.department_name}`, h('div', { class: 'text-sm text-muted' }, r.batch_name)),
                h('td', {}, r.tests_count),
                h('td', {}, h('strong', {}, r.total_score)),
                h('td', {}, `${r.avg_percentage}%`),
                h('td', {}, h('span', { class: `badge ${r.avg_accuracy >= 70 ? 'badge-teal' : 'badge-amber'}` }, `${r.avg_accuracy}%`)),
                h('td', {}, formatDuration(r.avg_time_seconds))
              ))
            : h('tr', {}, h('td', { colspan: 9, style: 'text-align:center' }, 'No verified test scores for this filter yet.'))
          )
        )
      )
    );
  }

  const scopeTabs = h('div', { class: 'pill-tabs' },
    (ctx.user.role === 'super_admin'
      ? [['overall', 'Overall Multi-College']]
      : [['college', 'College-Wise'], ['department', 'Department-Wise'], ['batch', 'Batch-Wise'], ['overall', 'Overall Multi-College']]
    ).map(([k, lbl]) => {
      const b = h('button', {
        class: `pill-tab ${scope === k ? 'active' : ''}`,
        onclick: () => {
          scope = k;
          scopeTabs.querySelectorAll('.pill-tab').forEach(el => el.classList.remove('active'));
          b.classList.add('active');
          loadBoard();
        },
      }, lbl);
      return b;
    })
  );

  const periodTabs = h('div', { class: 'pill-tabs' },
    [['all', 'All Time'], ['monthly', 'Monthly'], ['weekly', 'Weekly']].map(([k, lbl]) => {
      const b = h('button', {
        class: `pill-tab ${period === k ? 'active' : ''}`,
        onclick: () => {
          period = k;
          periodTabs.querySelectorAll('.pill-tab').forEach(el => el.classList.remove('active'));
          b.classList.add('active');
          loadBoard();
        },
      }, lbl);
      return b;
    })
  );

  container.replaceChildren(h('div', { class: 'row-between' }, scopeTabs, periodTabs), boardWrap);
  await loadBoard();
}

// ==================== NOTIFICATIONS ====================
export async function renderNotificationsView(container, ctx) {
  const data = await api('/notifications');
  ctx.updateNotifBadge(data.unread_count);

  const header = h('div', { class: 'row-between mb-16' },
    h('div', {}, h('h2', { style: 'font-size:18px;font-weight:800' }, 'Notifications'), h('div', { class: 'text-sm text-muted' }, `${data.unread_count} unread`)),
    h('div', { class: 'row-gap' },
      'Notification' in window && Notification.permission === 'default'
        ? h('button', {
            class: 'btn btn-outline btn-sm',
            onclick: async () => {
              const perm = await Notification.requestPermission();
              toast(perm === 'granted' ? 'Device push alerts enabled!' : 'Browser notifications blocked', perm === 'granted' ? 'success' : 'info');
            },
          }, 'Enable Push Alerts')
        : null,
      h('button', {
        class: 'btn btn-primary btn-sm',
        onclick: async () => {
          await api('/notifications/read-all', { body: {} });
          toast('All notifications marked read', 'success');
          renderNotificationsView(container, ctx);
        },
      }, 'Mark All Read')
    )
  );

  const list = h('div', { class: 'card' },
    data.notifications.length
      ? data.notifications.map(n => h('div', {
          class: 'row-between',
          style: `padding:14px;border-bottom:1px solid var(--border);background:${n.read_at ? 'transparent' : 'var(--blue-soft)'};border-radius:8px;margin-bottom:4px`,
        },
          h('div', {},
            h('div', { class: 'row-gap' }, h('strong', {}, n.title), !n.read_at ? h('span', { class: 'badge badge-blue' }, 'New') : null),
            h('div', { class: 'text-sm text-muted mt-12', style: 'margin-top:3px' }, n.body),
            h('div', { class: 'text-sm text-muted', style: 'font-size:11px;margin-top:3px' }, formatDate(n.created_at))
          ),
          h('div', { class: 'row-gap' },
            n.link ? h('button', { class: 'btn btn-outline btn-sm', onclick: () => ctx.navigate(n.link) }, 'Open') : null,
            !n.read_at ? h('button', {
              class: 'btn btn-ghost btn-sm',
              onclick: async () => {
                await api(`/notifications/${n.id}/read`, { body: {} });
                renderNotificationsView(container, ctx);
              },
            }, 'Read') : null
          )
        ))
      : h('div', { class: 'empty-state' }, 'No notifications yet.')
  );

  container.replaceChildren(header, list);
}

// ==================== ANNOUNCEMENTS ====================
export async function renderAnnouncementsView(container, ctx) {
  const { announcements } = await api('/announcements');
  const canPost = ['faculty', 'college_admin', 'super_admin'].includes(ctx.user.role);

  const openPostModal = () => {
    const titleEl = h('input', { class: 'input', name: 'title', required: true });
    const bodyEl = h('textarea', { class: 'textarea', name: 'body', required: true });
    const prioEl = h('select', { class: 'select', name: 'priority' },
      ['normal', 'high', 'urgent'].map(p => h('option', { value: p }, p))
    );
    const isGlobalChk = ctx.user.role === 'super_admin' ? h('input', { type: 'checkbox', checked: true }) : null;

    openModal('Post Announcement', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('/announcements', {
            body: { title: titleEl.value, body: bodyEl.value, priority: prioEl.value, is_global: isGlobalChk ? isGlobalChk.checked : false },
          });
          closeModal();
          toast('Announcement published & students notified!', 'success');
          renderAnnouncementsView(container, ctx);
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'field' }, h('label', {}, 'Title'), titleEl),
      h('div', { class: 'field' }, h('label', {}, 'Message'), bodyEl),
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Priority'), prioEl),
        isGlobalChk ? h('div', { class: 'field', style: 'display:flex;align-items:center;padding-top:22px;gap:8px' }, isGlobalChk, h('span', {}, 'Broadcast globally to all colleges')) : null
      ),
      h('button', { class: 'btn btn-teal', type: 'submit' }, 'Publish Announcement')
    ));
  };

  container.replaceChildren(
    h('div', { class: 'row-between mb-16' },
      h('h2', { style: 'font-size:18px;font-weight:800' }, 'Announcements & Updates'),
      canPost ? h('button', { class: 'btn btn-primary', onclick: openPostModal }, icon('plus'), 'New Announcement') : null
    ),
    h('div', { class: 'grid-2' },
      announcements.length
        ? announcements.map(a => h('div', { class: 'card' },
            h('div', { class: 'row-between mb-12' },
              h('span', { class: `badge ${a.priority === 'urgent' ? 'badge-danger' : a.priority === 'high' ? 'badge-amber' : 'badge-blue'}` }, a.priority),
              h('span', { class: 'text-sm text-muted' }, formatDate(a.created_at))
            ),
            h('h3', { style: 'font-size:16px;font-weight:700;margin-bottom:6px' }, a.title),
            h('p', { class: 'text-sm text-muted', style: 'line-height:1.55' }, a.body),
            h('div', { class: 'text-sm mt-12', style: 'font-size:11.5px;color:var(--ink-subtle)' }, `By ${a.author_name || 'Admin'} • ${a.college_name || 'All Colleges (Global)'}`)
          ))
        : h('div', { class: 'empty-state card' }, 'No announcements posted yet.')
    )
  );
}

// ==================== QUESTION BANK MANAGER ====================
export async function renderQuestionBankView(container, ctx) {
  const { categories, grouped } = await api('/categories');
  const canModerate = ['college_admin', 'super_admin'].includes(ctx.user.role);

  let filters = { category: 'all', difficulty: 'all', status: 'all', scope: 'all', search: '' };
  const tableWrap = h('div', { class: 'card' });

  const openQuestionModal = (existing = null) => {
    const catSel = h('select', { class: 'select', required: true },
      categories.map(c => h('option', { value: c.id, selected: existing && existing.category_id === c.id }, `${c.name} — ${c.topic}`))
    );
    const diffSel = h('select', { class: 'select' }, ['easy', 'medium', 'hard'].map(d => h('option', { value: d, selected: existing?.difficulty === d }, d)));
    const bodyEl = h('textarea', { class: 'textarea', required: true, value: existing?.body || '' });
    const opts = existing?.options || ['', '', '', ''];
    const optInputs = opts.map((v, i) => h('input', { class: 'input', placeholder: `Option ${['A', 'B', 'C', 'D'][i]}`, value: v, required: true }));
    const correctSel = h('select', { class: 'select' }, ['Option A', 'Option B', 'Option C', 'Option D'].map((l, i) => h('option', { value: i, selected: existing?.correct === i }, l)));
    const expEl = h('textarea', { class: 'textarea', value: existing?.explanation || '', placeholder: 'Step-by-step solution explanation' });
    const marksEl = h('input', { class: 'input', type: 'number', step: '0.5', min: '0.5', value: existing?.marks || 1 });
    const negEl = h('input', { class: 'input', type: 'number', step: '0.25', min: '0', value: existing?.negative_marks ?? 0.25 });
    const isGlobalChk = ctx.user.role === 'super_admin' && !existing ? h('input', { type: 'checkbox', checked: true }) : null;

    openModal(existing ? 'Edit Question' : 'Add New Question', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const payload = {
          category_id: Number(catSel.value),
          difficulty: diffSel.value,
          body: bodyEl.value,
          options: optInputs.map(el => el.value),
          correct: Number(correctSel.value),
          explanation: expEl.value,
          marks: Number(marksEl.value),
          negative_marks: Number(negEl.value),
          is_global: isGlobalChk ? isGlobalChk.checked : false,
        };
        try {
          if (existing) await api(`/questions/${existing.id}`, { method: 'PUT', body: payload });
          else await api('/questions', { body: payload });
          closeModal();
          toast(existing ? 'Question updated!' : 'Question saved to bank!', 'success');
          loadQuestions();
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Category & Topic'), catSel),
        h('div', { class: 'field' }, h('label', {}, 'Difficulty'), diffSel)
      ),
      h('div', { class: 'field' }, h('label', {}, 'Question Text'), bodyEl),
      h('div', { class: 'form-row' }, optInputs.map((inp, i) => h('div', { class: 'field' }, h('label', {}, `Option ${['A', 'B', 'C', 'D'][i]}`), inp))),
      h('div', { class: 'form-row-3' },
        h('div', { class: 'field' }, h('label', {}, 'Correct Answer'), correctSel),
        h('div', { class: 'field' }, h('label', {}, 'Marks'), marksEl),
        h('div', { class: 'field' }, h('label', {}, 'Negative Marks'), negEl)
      ),
      h('div', { class: 'field' }, h('label', {}, 'Explanation'), expEl),
      isGlobalChk ? h('label', { class: 'row-gap text-sm mb-12' }, isGlobalChk, 'Add to Global Question Bank (available to all colleges)') : null,
      h('button', { class: 'btn btn-teal', type: 'submit' }, existing ? 'Save Changes' : 'Save Question')
    ), { wide: true });
  };

  const openImportModal = () => {
    const fileInput = h('input', { type: 'file', accept: '.xlsx,.xls,.csv', class: 'input', required: true });
    const isGlobalChk = ctx.user.role === 'super_admin' ? h('input', { type: 'checkbox', checked: true }) : null;
    openModal('Bulk Import Questions (Excel / CSV)', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const file = fileInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const res = await api('/questions/import', {
              body: { fileBase64: reader.result, is_global: isGlobalChk ? isGlobalChk.checked : false },
            });
            closeModal();
            toast(`Imported ${res.inserted} questions (${res.skipped_duplicates} duplicates skipped, ${res.errors.length} errors)`, 'success');
            loadQuestions();
          } catch (err) { toast(err.message, 'error'); }
        };
        reader.readAsDataURL(file);
      },
    },
      h('p', { class: 'text-sm text-muted mb-12' }, 'Upload an .xlsx or .csv file matching the AptiPro template. Duplicate questions are automatically skipped.'),
      h('div', { class: 'mb-16' },
        h('button', { type: 'button', class: 'btn btn-outline btn-sm', onclick: () => downloadFile('/questions/template', 'AptiPro-Question-Template.xlsx').catch(e => toast(e.message, 'error')) }, icon('download'), 'Download Excel Template')
      ),
      h('div', { class: 'field' }, h('label', {}, 'Select Excel or CSV File'), fileInput),
      isGlobalChk ? h('label', { class: 'row-gap text-sm mb-16' }, isGlobalChk, 'Import into Global Question Bank') : null,
      h('button', { class: 'btn btn-teal', type: 'submit' }, icon('upload'), 'Upload & Import')
    ));
  };

  async function loadQuestions() {
    const qs = new URLSearchParams(filters).toString();
    const { questions } = await api(`/questions?${qs}`);
    tableWrap.replaceChildren(
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, `Questions (${questions.length})`)),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'ID'), h('th', {}, 'Question'), h('th', {}, 'Category / Topic'), h('th', {}, 'Difficulty'), h('th', {}, 'Scope'), h('th', {}, 'Status'), h('th', {}, 'Actions'))),
          h('tbody', {}, questions.length
            ? questions.map(q => h('tr', {},
                h('td', {}, `#${q.id}`),
                h('td', { style: 'max-width:340px' }, q.body.slice(0, 95) + (q.body.length > 95 ? '…' : '')),
                h('td', {}, h('strong', {}, q.topic), h('div', { class: 'text-sm text-muted' }, q.category_name)),
                h('td', {}, badgeForDifficulty(q.difficulty)),
                h('td', {}, h('span', { class: `badge ${q.college_id === null ? 'badge-purple' : 'badge-blue'}` }, q.scope_label)),
                h('td', {}, h('span', { class: `badge ${q.status === 'approved' ? 'badge-teal' : q.status === 'pending' ? 'badge-amber' : 'badge-danger'}` }, q.status)),
                h('td', {},
                  h('div', { class: 'row-gap' },
                    (ctx.user.role === 'super_admin' || q.college_id === ctx.user.college_id)
                      ? h('button', { class: 'btn btn-outline btn-sm', onclick: () => openQuestionModal(q) }, 'Edit')
                      : null,
                    canModerate && q.status === 'pending' && (ctx.user.role === 'super_admin' || q.college_id === ctx.user.college_id)
                      ? h('button', { class: 'btn btn-teal btn-sm', onclick: async () => { await api(`/questions/${q.id}/status`, { body: { status: 'approved' } }); toast('Approved!', 'success'); loadQuestions(); } }, 'Approve')
                      : null,
                    canModerate && (ctx.user.role === 'super_admin' || q.college_id === ctx.user.college_id)
                      ? h('button', { class: 'btn btn-danger btn-sm', onclick: async () => { try { await api(`/questions/${q.id}`, { method: 'DELETE' }); toast('Deleted', 'success'); loadQuestions(); } catch (e) { toast(e.message, 'error'); } } }, 'Del')
                      : null
                  )
                )
              ))
            : h('tr', {}, h('td', { colspan: 7, style: 'text-align:center' }, 'No questions match your filter.'))
          )
        )
      )
    );
  }

  const searchInp = h('input', { class: 'input', placeholder: 'Search question text…', style: 'min-width:220px' });
  const catSel = h('select', { class: 'select' }, h('option', { value: 'all' }, 'All Categories'), Object.keys(grouped).map(c => h('option', { value: c }, c)));
  const diffSel = h('select', { class: 'select' }, [['all', 'All Levels'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']].map(([v, l]) => h('option', { value: v }, l)));
  const statusSel = h('select', { class: 'select' }, [['all', 'All Status'], ['approved', 'Approved'], ['pending', 'Pending'], ['rejected', 'Rejected']].map(([v, l]) => h('option', { value: v }, l)));

  const filterBar = h('div', { class: 'filter-bar' },
    searchInp, catSel, diffSel, statusSel,
    h('button', { class: 'btn btn-outline', onclick: () => { filters = { ...filters, search: searchInp.value, category: catSel.value, difficulty: diffSel.value, status: statusSel.value }; loadQuestions(); } }, 'Filter'),
    h('div', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' },
      canModerate ? h('button', { class: 'btn btn-outline', onclick: openImportModal }, icon('upload'), 'Import Excel/CSV') : null,
      h('button', { class: 'btn btn-primary', onclick: () => openQuestionModal(null) }, icon('plus'), 'Add Question')
    )
  );

  container.replaceChildren(filterBar, tableWrap);
  await loadQuestions();
}

// ==================== TEST MANAGEMENT & LIVE MONITOR ====================
export async function renderManageTestsView(container, ctx) {
  const { tests } = await api('/manage/tests');
  const { grouped } = await api('/categories');
  let departments = [];
  let batches = [];
  if (ctx.user.role !== 'super_admin') {
    try {
      const an = await api('/faculty/analytics');
      departments = an.departments || [];
      batches = an.batches || [];
    } catch {}
  }

  const openCreateModal = () => {
    const titleEl = h('input', { class: 'input', required: true, placeholder: 'e.g. Campus Mock Assessment #5' });
    const descEl = h('textarea', { class: 'textarea', placeholder: 'Short description visible to students' });
    const catSel = h('select', { class: 'select' }, ['Mixed', ...Object.keys(grouped)].map(c => h('option', { value: c }, c)));
    const diffSel = h('select', { class: 'select' }, ['mixed', 'easy', 'medium', 'hard'].map(d => h('option', { value: d }, d)));
    const countEl = h('input', { class: 'input', type: 'number', min: '3', max: '40', value: '10', required: true });
    const durSel = h('select', { class: 'select' }, [15, 30, 45, 60].map(m => h('option', { value: m, selected: m === 30 }, `${m} minutes`)));
    const negChk = h('input', { type: 'checkbox' });
    const negVal = h('input', { class: 'input', type: 'number', step: '0.25', value: '0.25', min: '0', max: '5' });
    const deptSel = departments.length ? h('select', { class: 'select' }, h('option', { value: '' }, 'All Departments'), departments.map(d => h('option', { value: d.id }, d.name))) : null;
    const batchSel = batches.length ? h('select', { class: 'select' }, h('option', { value: '' }, 'All Batches'), batches.map(b => h('option', { value: b.id }, b.name))) : null;
    const isGlobalChk = ctx.user.role === 'super_admin' ? h('input', { type: 'checkbox', checked: true }) : null;

    openModal('Create Aptitude Test', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const res = await api('/manage/tests', {
            body: {
              title: titleEl.value,
              description: descEl.value,
              category_name: catSel.value,
              difficulty: diffSel.value,
              total_questions: Number(countEl.value),
              duration_min: Number(durSel.value),
              negative_marking_enabled: negChk.checked,
              negative_marks_value: Number(negVal.value),
              department_id: deptSel?.value || null,
              batch_id: batchSel?.value || null,
              is_global: isGlobalChk ? isGlobalChk.checked : false,
              shuffle_questions: true,
              shuffle_options: true,
            },
          });
          closeModal();
          toast(`Test created with ${res.total_questions} randomized questions!`, 'success');
          renderManageTestsView(container, ctx);
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'field' }, h('label', {}, 'Test Title'), titleEl),
      h('div', { class: 'field' }, h('label', {}, 'Description'), descEl),
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Category'), catSel),
        h('div', { class: 'field' }, h('label', {}, 'Difficulty'), diffSel)
      ),
      h('div', { class: 'form-row-3' },
        h('div', { class: 'field' }, h('label', {}, 'Total Questions'), countEl),
        h('div', { class: 'field' }, h('label', {}, 'Duration'), durSel),
        h('div', { class: 'field' }, h('label', {}, 'Negative Penalty'), negVal)
      ),
      h('label', { class: 'row-gap text-sm mb-16' }, negChk, 'Enable negative marking'),
      deptSel ? h('div', { class: 'form-row mb-12' },
        h('div', { class: 'field' }, h('label', {}, 'Assign to Department'), deptSel),
        batchSel ? h('div', { class: 'field' }, h('label', {}, 'Assign to Batch'), batchSel) : null
      ) : null,
      isGlobalChk ? h('label', { class: 'row-gap text-sm mb-16' }, isGlobalChk, 'Publish as Global Multi-College Test') : null,
      h('button', { class: 'btn btn-teal', type: 'submit' }, 'Publish Test & Notify Students')
    ));
  };

  const openMonitor = async (testId) => {
    const data = await api(`/manage/tests/${testId}/monitor`);
    const safeName = String(data.test.title || `test-${testId}`).replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48);
    openModal(`Live Monitor — ${data.test.title}`, h('div', {},
      h('div', { class: 'row-between mb-12' },
        h('div', { class: 'text-sm text-muted' }, `${data.attempts.length} total attempt(s) recorded`),
        h('div', { class: 'row-gap' },
          h('button', {
            class: 'btn btn-teal btn-sm',
            disabled: !data.attempts.length,
            onclick: () => downloadFile(`/manage/tests/${testId}/monitor/export/xlsx`, `AptiPro-${safeName}-Results.xlsx`)
              .then(() => toast('Excel file downloaded!', 'success'))
              .catch(e => toast(e.message, 'error')),
          }, icon('download'), 'Export Excel'),
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: !data.attempts.length,
            onclick: () => downloadFile(`/manage/tests/${testId}/monitor/export/pdf`, `AptiPro-${safeName}-Results.pdf`)
              .then(() => toast('PDF report downloaded!', 'success'))
              .catch(e => toast(e.message, 'error')),
          }, icon('download'), 'Export PDF')
        )
      ),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'College / Dept'), h('th', {}, 'Status'), h('th', {}, 'Score'), h('th', {}, 'Accuracy'), h('th', {}, 'Action'))),
          h('tbody', {}, data.attempts.length
            ? data.attempts.map(a => h('tr', {},
                h('td', {}, h('strong', {}, a.student_name), h('div', { class: 'text-sm text-muted' }, a.register_no || a.email)),
                h('td', {}, `${a.college_name || ''}`, h('div', { class: 'text-sm text-muted' }, a.department_name || '')),
                h('td', {}, h('span', { class: `badge ${a.status === 'in_progress' ? 'badge-amber' : 'badge-teal'}` }, a.status === 'in_progress' ? `Live (${a.answered_live} answered)` : a.status)),
                h('td', {}, a.score !== null ? `${a.score}/${a.total_marks} (${a.percentage}%)` : '—'),
                h('td', {}, a.accuracy !== null ? `${a.accuracy}%` : '—'),
                h('td', {}, a.status !== 'in_progress' ? h('button', { class: 'btn btn-outline btn-sm', onclick: () => { closeModal(); ctx.navigate(`#/results/${a.attempt_id}`); } }, 'Review') : '—')
              ))
            : h('tr', {}, h('td', { colspan: 6, style: 'text-align:center' }, 'No students have attempted this test yet.'))
          )
        )
      )
    ), { wide: true });
  };

  container.replaceChildren(
    h('div', { class: 'row-between mb-16' },
      h('div', {}, h('h2', { style: 'font-size:18px;font-weight:800' }, 'Test Management & Live Monitoring'), h('div', { class: 'text-sm text-muted' }, 'Create randomized aptitude assessments and monitor live student participation')),
      h('button', { class: 'btn btn-primary', onclick: openCreateModal }, icon('plus'), 'Create Aptitude Test')
    ),
    h('div', { class: 'card' },
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Test'), h('th', {}, 'Scope'), h('th', {}, 'Config'), h('th', {}, 'Live / Done'), h('th', {}, 'Avg Score'), h('th', {}, 'Actions'))),
          h('tbody', {}, tests.map(t => h('tr', {},
            h('td', {}, h('strong', {}, t.title), h('div', { class: 'text-sm text-muted' }, `${t.category_name} • ${t.difficulty}`)),
            h('td', {}, h('span', { class: `badge ${t.college_id === null ? 'badge-purple' : 'badge-teal'}` }, t.college_id === null ? 'Global' : (t.college_name || 'College'))),
            h('td', {}, `${t.total_questions} Qs • ${t.duration_min}m`),
            h('td', {}, h('span', { class: 'badge badge-amber' }, `${t.live_count || 0} live`), ' ', h('span', { class: 'badge badge-blue' }, `${t.completed_count || 0} done`)),
            h('td', {}, t.avg_percentage !== null ? `${t.avg_percentage}%` : '—'),
            h('td', {},
              h('div', { class: 'row-gap' },
                h('button', { class: 'btn btn-primary btn-sm', onclick: () => openMonitor(t.id) }, 'Monitor'),
                (ctx.user.role === 'super_admin' || t.college_id === ctx.user.college_id)
                  ? h('button', { class: 'btn btn-outline btn-sm', onclick: async () => { await api(`/manage/tests/${t.id}/toggle-retake`, { body: {} }); toast('Retake policy updated', 'success'); renderManageTestsView(container, ctx); } }, t.allow_retake ? 'Lock Retake' : 'Allow Retake')
                  : null
              )
            )
          )))
        )
      )
    )
  );
}
