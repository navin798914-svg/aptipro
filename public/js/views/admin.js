import { api, downloadFile } from '../api.js';
import { h, toast, kpiCard, openModal, closeModal, formatDate, icon } from '../ui.js';
import { barChart } from '../charts.js';

export async function renderSuperAdminView(container, ctx, tab = 'overview') {
  const data = await api('/admin/overview');
  const { totals, collegeComparison, auditLogs } = data;

  const banner = h('div', { class: 'welcome-banner' },
    h('div', {},
      h('h2', {}, 'Super Admin Control Center'),
      h('p', {}, 'Multi-college tenant governance, global question bank, subscriptions, and platform-wide analytics')
    ),
    h('div', { class: 'row-gap' },
      h('button', { class: 'btn btn-white btn-sm', onclick: () => downloadFile('/admin/export/pdf', 'AptiPro-Platform-Report.pdf').catch(e => toast(e.message, 'error')) }, icon('download'), 'Platform PDF'),
      h('button', { class: 'btn btn-outline btn-sm', style: 'color:#fff;border-color:rgba(255,255,255,.4);background:rgba(255,255,255,.12)', onclick: () => downloadFile('/admin/export/xlsx', 'AptiPro-Platform-Report.xlsx').catch(e => toast(e.message, 'error')) }, icon('download'), 'Platform Excel')
    )
  );

  const openAddCollege = () => {
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(form));
        try {
          await api('/admin/colleges', { body: { ...fd, max_students: Number(fd.max_students) } });
          closeModal();
          toast('College & College Admin account created!', 'success');
          renderSuperAdminView(container, ctx, tab);
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'College Name'), h('input', { class: 'input', name: 'name', required: true })),
        h('div', { class: 'field' }, h('label', {}, 'Unique College Code'), h('input', { class: 'input', name: 'code', placeholder: 'e.g. MIT-005', required: true }))
      ),
      h('div', { class: 'form-row-3' },
        h('div', { class: 'field' }, h('label', {}, 'City'), h('input', { class: 'input', name: 'city', placeholder: 'e.g. Hyderabad' })),
        h('div', { class: 'field' }, h('label', {}, 'Plan'), h('select', { class: 'select', name: 'subscription_plan' }, ['free', 'standard', 'enterprise'].map(p => h('option', { value: p, selected: p === 'standard' }, p)))),
        h('div', { class: 'field' }, h('label', {}, 'Max Students'), h('input', { class: 'input', type: 'number', name: 'max_students', value: '1000' }))
      ),
      h('hr', { style: 'border:0;border-top:1px solid var(--border);margin:14px 0' }),
      h('div', { class: 'card-title mb-12' }, 'College Administrator Credentials'),
      h('div', { class: 'field' }, h('label', {}, 'Admin Name'), h('input', { class: 'input', name: 'admin_name', required: true })),
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Admin Email'), h('input', { class: 'input', type: 'email', name: 'admin_email', required: true })),
        h('div', { class: 'field' }, h('label', {}, 'Temp Password (8+ chars)'), h('input', { class: 'input', type: 'password', name: 'admin_password', minlength: 8, required: true }))
      ),
      h('button', { class: 'btn btn-teal', type: 'submit' }, 'Register College & Activate')
    );
    openModal('Register New College', form);
  };

  const openSubModal = (col) => {
    const planSel = h('select', { class: 'select' }, ['free', 'standard', 'enterprise'].map(p => h('option', { value: p, selected: col.subscription_plan === p }, p)));
    const statusSel = h('select', { class: 'select' }, ['active', 'trial', 'expired', 'suspended'].map(s => h('option', { value: s, selected: col.subscription_status === s }, s)));
    const maxInp = h('input', { class: 'input', type: 'number', value: col.max_students });
    openModal(`Subscription — ${col.name}`, h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        await api(`/admin/colleges/${col.id}/subscription`, {
          method: 'PATCH',
          body: { subscription_plan: planSel.value, subscription_status: statusSel.value, max_students: Number(maxInp.value) },
        });
        closeModal();
        toast('Subscription updated!', 'success');
        renderSuperAdminView(container, ctx, tab);
      },
    },
      h('div', { class: 'field' }, h('label', {}, 'Plan Tier'), planSel),
      h('div', { class: 'field' }, h('label', {}, 'Subscription Status'), statusSel),
      h('div', { class: 'field' }, h('label', {}, 'Max Student Seats'), maxInp),
      h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save Subscription')
    ));
  };

  const kpis = h('div', { class: 'grid-kpi' },
    kpiCard('Registered Colleges', totals.colleges, `${totals.active_colleges} active • ${totals.pending_colleges} pending`, 'building', 'icon-blue'),
    kpiCard('Total Students', totals.students, `${totals.faculty} faculty members`, 'users', 'icon-purple'),
    kpiCard('Question Bank', totals.questions, `${totals.pending_questions} pending review`, 'bank', 'icon-teal'),
    kpiCard('Platform Submissions', totals.attempts, `Avg Score: ${totals.avg_score}%`, 'chart', 'icon-amber')
  );

  const collegesCard = h('div', { class: 'card mb-16' },
    h('div', { class: 'card-header' },
      h('div', { class: 'card-title' }, 'Registered Colleges & Tenant Controls'),
      h('button', { class: 'btn btn-primary btn-sm', onclick: openAddCollege }, icon('plus'), 'Register College')
    ),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'College'), h('th', {}, 'City'), h('th', {}, 'Plan / Seats'), h('th', {}, 'Users'), h('th', {}, 'Avg Score'), h('th', {}, 'Status'), h('th', {}, 'Actions'))),
        h('tbody', {}, collegeComparison.map(c => h('tr', {},
          h('td', {}, h('strong', {}, c.name), h('div', { class: 'text-sm text-muted' }, c.code)),
          h('td', {}, c.city || '—'),
          h('td', {}, h('span', { class: 'badge badge-purple' }, c.subscription_plan), h('div', { class: 'text-sm text-muted' }, `${c.subscription_status} • ${c.max_students} seats`)),
          h('td', {}, `${c.student_count} students`, h('div', { class: 'text-sm text-muted' }, `${c.faculty_count} faculty • ${c.dept_count} depts`)),
          h('td', {}, h('strong', {}, `${c.avg_score}%`), h('div', { class: 'text-sm text-muted' }, `${c.test_submissions} tests`)),
          h('td', {}, h('span', { class: `badge ${c.active ? 'badge-teal' : 'badge-amber'}` }, c.active ? 'Active' : (c.approved ? 'Suspended' : 'Pending Approval'))),
          h('td', {},
            h('div', { class: 'row-gap' },
              h('button', {
                class: `btn btn-sm ${c.active ? 'btn-danger' : 'btn-teal'}`,
                onclick: async () => {
                  await api(`/admin/colleges/${c.id}/toggle`, { body: {} });
                  toast(c.active ? 'College deactivated' : 'College approved & activated!', 'success');
                  renderSuperAdminView(container, ctx, tab);
                },
              }, c.active ? 'Deactivate' : 'Approve'),
              h('button', { class: 'btn btn-outline btn-sm', onclick: () => openSubModal(c) }, 'Plan')
            )
          )
        )))
      )
    )
  );

  const compChart = h('div', { class: 'card mb-16' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Cross-College Average Score Comparison')),
    barChart(collegeComparison.filter(c => c.active).map(c => ({ label: c.code, value: c.avg_score })))
  );

  const auditCard = h('div', { class: 'card' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Security Audit Logs')),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Action'), h('th', {}, 'Actor'), h('th', {}, 'Role'), h('th', {}, 'Details'), h('th', {}, 'Time'))),
        h('tbody', {}, auditLogs.map(l => h('tr', {},
          h('td', {}, h('span', { class: 'badge badge-blue' }, l.action)),
          h('td', {}, h('strong', {}, l.actor_name || 'System')),
          h('td', {}, l.actor_role || '—'),
          h('td', {}, l.details || '—'),
          h('td', {}, formatDate(l.at))
        )))
      )
    )
  );

  if (tab === 'audit') return container.replaceChildren(auditCard);
  if (tab === 'colleges') return container.replaceChildren(banner, collegesCard, compChart);
  container.replaceChildren(banner, kpis, compChart, collegesCard, auditCard);
}

export async function renderCollegeAdminView(container, ctx, tab = 'overview') {
  const data = await api('/admin/overview');
  const { totals, departments, batches, users, auditLogs } = data;

  const banner = h('div', { class: 'welcome-banner' },
    h('div', {},
      h('h2', {}, ctx.user.college_name || 'College Administration'),
      h('p', {}, `College Code: ${ctx.user.college_code || '—'} • Isolated tenant workspace for students, faculty, departments & batches`)
    ),
    h('div', { class: 'row-gap' },
      h('button', { class: 'btn btn-white btn-sm', onclick: () => downloadFile('/faculty/export/pdf', 'AptiPro-College-Report.pdf').catch(e => toast(e.message, 'error')) }, icon('download'), 'College PDF'),
      h('button', { class: 'btn btn-outline btn-sm', style: 'color:#fff;border-color:rgba(255,255,255,.4);background:rgba(255,255,255,.12)', onclick: () => downloadFile('/faculty/export/xlsx', 'AptiPro-College-Report.xlsx').catch(e => toast(e.message, 'error')) }, icon('download'), 'College Excel')
    )
  );

  const kpis = h('div', { class: 'grid-kpi' },
    kpiCard('Total Students', totals.total_students, `${totals.pending_users} awaiting approval`, 'users', 'icon-blue'),
    kpiCard('Faculty Members', totals.faculty, `${totals.departments} departments`, 'shield', 'icon-purple'),
    kpiCard('Completion Rate', `${totals.completion_rate}%`, `Avg score: ${totals.avg_score}%`, 'chart', 'icon-teal'),
    kpiCard('Pending Questions', totals.pending_questions, `${totals.batches} academic batches`, 'bank', 'icon-amber')
  );

  const openAddDept = () => {
    const nameEl = h('input', { class: 'input', required: true, placeholder: 'e.g. Artificial Intelligence' });
    const codeEl = h('input', { class: 'input', required: true, placeholder: 'e.g. AI' });
    openModal('Add Department', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('/admin/departments', { body: { name: nameEl.value, code: codeEl.value } });
          closeModal(); toast('Department added!', 'success');
          renderCollegeAdminView(container, ctx, tab);
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'field' }, h('label', {}, 'Department Name'), nameEl),
      h('div', { class: 'field' }, h('label', {}, 'Department Code'), codeEl),
      h('button', { class: 'btn btn-teal', type: 'submit' }, 'Add Department')
    ));
  };

  const openAddBatch = () => {
    const nameEl = h('input', { class: 'input', required: true, placeholder: 'e.g. CSE 2024-2028' });
    const yrEl = h('input', { class: 'input', required: true, value: '2024-2028' });
    const deptSel = h('select', { class: 'select' }, departments.map(d => h('option', { value: d.id }, d.name)));
    openModal('Add Academic Batch', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('/admin/batches', { body: { name: nameEl.value, department_id: Number(deptSel.value), academic_year: yrEl.value } });
          closeModal(); toast('Batch created!', 'success');
          renderCollegeAdminView(container, ctx, tab);
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'field' }, h('label', {}, 'Batch Name'), nameEl),
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Department'), deptSel),
        h('div', { class: 'field' }, h('label', {}, 'Academic Year'), yrEl)
      ),
      h('button', { class: 'btn btn-teal', type: 'submit' }, 'Create Batch')
    ));
  };

  const openAddFaculty = () => {
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(form));
        try {
          await api('/admin/faculty', { body: { ...fd, department_id: Number(fd.department_id) } });
          closeModal(); toast('Faculty account created!', 'success');
          renderCollegeAdminView(container, ctx, tab);
        } catch (err) { toast(err.message, 'error'); }
      },
    },
      h('div', { class: 'field' }, h('label', {}, 'Faculty Full Name'), h('input', { class: 'input', name: 'name', required: true })),
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Email'), h('input', { class: 'input', type: 'email', name: 'email', required: true })),
        h('div', { class: 'field' }, h('label', {}, 'Password (8+ chars)'), h('input', { class: 'input', type: 'password', name: 'password', minlength: 8, required: true }))
      ),
      h('div', { class: 'form-row' },
        h('div', { class: 'field' }, h('label', {}, 'Department'), h('select', { class: 'select', name: 'department_id' }, departments.map(d => h('option', { value: d.id }, d.name)))),
        h('div', { class: 'field' }, h('label', {}, 'Designation'), h('input', { class: 'input', name: 'designation', value: 'Assistant Professor' }))
      ),
      h('button', { class: 'btn btn-teal', type: 'submit' }, 'Create Faculty Account')
    );
    openModal('Add Faculty Member', form);
  };

  const usersCard = h('div', { class: 'card mb-16' },
    h('div', { class: 'card-header' },
      h('div', { class: 'card-title' }, `College Users (${users.length})`),
      h('button', { class: 'btn btn-primary btn-sm', onclick: openAddFaculty }, icon('plus'), 'Add Faculty')
    ),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Role'), h('th', {}, 'Department'), h('th', {}, 'Reg / Designation'), h('th', {}, 'Status'), h('th', {}, 'Action'))),
        h('tbody', {}, users.map(u => h('tr', {},
          h('td', {}, h('strong', {}, u.name), h('div', { class: 'text-sm text-muted' }, u.email)),
          h('td', {}, h('span', { class: `badge ${u.role === 'faculty' ? 'badge-purple' : 'badge-blue'}` }, u.role)),
          h('td', {}, u.department_name || '—'),
          h('td', {}, u.register_no || u.designation || '—'),
          h('td', {}, h('span', { class: `badge ${u.active ? 'badge-teal' : 'badge-amber'}` }, u.active ? 'Active' : 'Pending')),
          h('td', {}, h('button', {
            class: `btn btn-sm ${u.active ? 'btn-danger' : 'btn-teal'}`,
            onclick: async () => {
              await api(`/admin/users/${u.id}/toggle`, { body: {} });
              toast(u.active ? 'Account deactivated' : 'Account approved!', 'success');
              renderCollegeAdminView(container, ctx, tab);
            },
          }, u.active ? 'Deactivate' : 'Approve'))
        )))
      )
    )
  );

  const deptBatchGrid = h('div', { class: 'grid-2 mb-16' },
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Departments'), h('button', { class: 'btn btn-outline btn-sm', onclick: openAddDept }, icon('plus'), 'Add')),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Code'), h('th', {}, 'Students'), h('th', {}, 'Faculty'))),
          h('tbody', {}, departments.map(d => h('tr', {}, h('td', {}, d.name), h('td', {}, d.code), h('td', {}, d.student_count), h('td', {}, d.faculty_count))))
        )
      )
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Academic Batches'), h('button', { class: 'btn btn-outline btn-sm', onclick: openAddBatch }, icon('plus'), 'Add')),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Batch'), h('th', {}, 'Department'), h('th', {}, 'Year'))),
          h('tbody', {}, batches.map(b => h('tr', {}, h('td', {}, b.name), h('td', {}, b.department_name || '—'), h('td', {}, b.academic_year))))
        )
      )
    )
  );

  const auditCard = h('div', { class: 'card' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'College Audit Logs')),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Action'), h('th', {}, 'Actor'), h('th', {}, 'Details'), h('th', {}, 'Time'))),
        h('tbody', {}, auditLogs.map(l => h('tr', {},
          h('td', {}, h('span', { class: 'badge badge-blue' }, l.action)),
          h('td', {}, l.actor_name || 'System'),
          h('td', {}, l.details || '—'),
          h('td', {}, formatDate(l.at))
        )))
      )
    )
  );

  if (tab === 'users') return container.replaceChildren(usersCard, deptBatchGrid);
  if (tab === 'audit') return container.replaceChildren(auditCard);
  container.replaceChildren(banner, kpis, usersCard, deptBatchGrid, auditCard);
}
