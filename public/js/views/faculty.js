import { api, downloadFile } from '../api.js';
import { h, toast, kpiCard, icon } from '../ui.js';
import { barChart, lineChart } from '../charts.js';

export async function renderFacultyAnalytics(container, ctx, collegeIdParam = null) {
  const qs = collegeIdParam ? `?college_id=${collegeIdParam}` : '';
  const data = await api(`/faculty/analytics${qs}`);
  const { summary, students, deptStats, topicStats, weakTopics, weakStudents, trends } = data;

  const header = h('div', { class: 'welcome-banner' },
    h('div', {},
      h('h2', {}, 'Faculty Analytics Dashboard'),
      h('p', {}, `${ctx.user.college_name || 'College'} • ${ctx.user.department_name || 'All Departments'} • Monitor student readiness and weak areas`)
    ),
    h('div', { class: 'row-gap' },
      h('button', { class: 'btn btn-white btn-sm', onclick: () => downloadFile(`/faculty/export/pdf${qs}`, 'AptiPro-Faculty-Report.pdf').catch(e => toast(e.message, 'error')) }, icon('download'), 'Export PDF'),
      h('button', { class: 'btn btn-outline btn-sm', style: 'color:#fff;border-color:rgba(255,255,255,.4);background:rgba(255,255,255,.12)', onclick: () => downloadFile(`/faculty/export/xlsx${qs}`, 'AptiPro-Faculty-Report.xlsx').catch(e => toast(e.message, 'error')) }, icon('download'), 'Export Excel')
    )
  );

  const kpis = h('div', { class: 'grid-kpi' },
    kpiCard('Assigned Students', summary.total_students, `${summary.attempted_students} attempted`, 'users', 'icon-blue'),
    kpiCard('Completion Rate', `${summary.completion_rate}%`, `${summary.total_submissions} total submissions`, 'target', 'icon-teal'),
    kpiCard('Average Score', `${summary.avg_score}%`, 'Across completed tests', 'chart', 'icon-purple'),
    kpiCard('Score Range', `${summary.highest_score}%`, `Lowest: ${summary.lowest_score}%`, 'trophy', 'icon-amber')
  );

  const charts = h('div', { class: 'grid-2' },
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Department-wise Performance')),
      barChart(deptStats.map(d => ({ label: d.code || d.name, value: d.avg_score })))
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Participation & Score Trend')),
      lineChart(trends.map(t => ({ label: t.day.slice(5), value: t.avg_score })), { color: '#0b7f79' })
    )
  );

  const alerts = h('div', { class: 'grid-2' },
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Weak Topics (< 65% Accuracy)')),
      weakTopics.length
        ? weakTopics.map(t => h('div', { class: 'mb-12' },
            h('div', { class: 'row-between text-sm', style: 'margin-bottom:4px' },
              h('strong', {}, `${t.topic} (${t.category_name})`),
              h('span', { class: 'badge badge-danger' }, `${t.accuracy}%`)
            ),
            h('div', { class: 'progress' }, h('span', { style: `width:${t.accuracy}%;background:var(--danger)` }))
          ))
        : h('div', { class: 'text-sm text-muted' }, 'No weak topics flagged across this cohort.')
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Students Needing Support (< 60%)')),
      weakStudents.length
        ? weakStudents.map(s => h('div', { class: 'row-between mb-12', style: 'padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--danger-soft)' },
            h('div', {}, h('strong', { class: 'text-sm' }, s.name), h('div', { class: 'text-sm text-muted' }, `${s.register_no} • ${s.department_name}`)),
            h('span', { class: 'badge badge-danger' }, `${s.avg_percentage}%`)
          ))
        : h('div', { class: 'text-sm text-muted' }, 'All attempted students are currently scoring above 60%.')
    )
  );

  const topicBreakdown = h('div', { class: 'card mb-16' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Topic-wise Accuracy Overview')),
    h('div', { class: 'grid-3' },
      topicStats.slice(0, 9).map(t => h('div', { style: 'padding:10px 12px;border:1px solid var(--border);border-radius:10px' },
        h('div', { class: 'row-between text-sm', style: 'margin-bottom:4px' }, h('strong', {}, t.topic), h('span', {}, `${t.accuracy}%`)),
        h('div', { class: 'progress' }, h('span', { style: `width:${t.accuracy}%;background:${t.accuracy >= 70 ? 'var(--teal)' : t.accuracy >= 55 ? 'var(--amber)' : 'var(--danger)'}` }))
      ))
    )
  );

  const studentTable = h('div', { class: 'card' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Student Performance Comparison')),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'Reg No'), h('th', {}, 'Department / Batch'), h('th', {}, 'Tests'), h('th', {}, 'Avg %'), h('th', {}, 'Highest'), h('th', {}, 'Accuracy'), h('th', {}, 'Streak'))),
        h('tbody', {}, students.map(s => h('tr', {},
          h('td', {}, h('strong', {}, s.name), h('div', { class: 'text-sm text-muted' }, s.email)),
          h('td', {}, s.register_no || '—'),
          h('td', {}, s.department_name || '—', h('div', { class: 'text-sm text-muted' }, s.batch_name || '')),
          h('td', {}, s.tests_attempted),
          h('td', {}, h('span', { class: `badge ${s.avg_percentage >= 70 ? 'badge-teal' : s.avg_percentage >= 50 ? 'badge-amber' : 'badge-danger'}` }, `${s.avg_percentage}%`)),
          h('td', {}, `${s.highest_percentage}%`),
          h('td', {}, `${s.avg_accuracy}%`),
          h('td', {}, `${s.streak_days}d`)
        )))
      )
    )
  );

  container.replaceChildren(header, kpis, charts, alerts, topicBreakdown, studentTable);
}
