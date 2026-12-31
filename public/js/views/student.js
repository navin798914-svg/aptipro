import { api, downloadFile } from '../api.js';
import { h, toast, kpiCard, badgeForDifficulty, formatDate, formatDuration, icon } from '../ui.js';
import { lineChart, barChart, donutChart } from '../charts.js';
import { showTestInstructions, launchExam } from './exam.js';

export async function renderStudentDashboard(container, ctx) {
  const data = await api('/student/dashboard');
  const { me, profile, stats, recentResults, scoreTrend, categoryPerf, weakTopics, strongTopics, upcomingTests, announcements, recommended } = data;

  const welcome = h('div', { class: 'welcome-banner' },
    h('div', {},
      h('h2', {}, `Welcome back, ${me.name.split(' ')[0]}!`),
      h('p', {}, `${me.college_name} • ${me.department_name || 'Student'} • Register No: ${profile?.register_no || '—'} • ${profile?.batch_name || ''}`)
    ),
    h('div', { class: 'row-gap' },
      h('span', { class: 'hero-pill', style: 'display:inline-flex;align-items:center;gap:6px' }, icon('flame'), `${stats.streak_days} Day Streak`),
      h('button', { class: 'btn btn-white', onclick: () => ctx.navigate('#/practice') }, 'Daily Challenge')
    )
  );

  const kpis = h('div', { class: 'grid-kpi' },
    kpiCard('Tests Attempted', stats.total_tests, `${stats.total_correct} correct answers`, 'test', 'icon-blue'),
    kpiCard('Average Score', `${stats.avg_score}%`, `Highest: ${stats.highest_score}%`, 'chart', 'icon-purple'),
    kpiCard('Overall Accuracy', `${stats.overall_accuracy}%`, `Practice acc: ${stats.practice_accuracy}%`, 'target', 'icon-teal'),
    kpiCard('Practice Completed', stats.total_practice, `${stats.bookmarks_count} bookmarked`, 'practice', 'icon-amber'),
    kpiCard('College Rank', stats.college_rank ? `#${stats.college_rank}` : '—', `of ${stats.college_students_ranked} students`, 'trophy', 'icon-blue')
  );

  const chartsRow = h('div', { class: 'grid-2-1' },
    h('div', { class: 'card' },
      h('div', { class: 'card-header' },
        h('div', {}, h('div', { class: 'card-title' }, 'Performance Improvement'), h('div', { class: 'card-sub' }, 'Test score trend across recent attempts')),
        h('button', { class: 'btn btn-outline btn-sm', onclick: () => ctx.navigate('#/results') }, 'All Results')
      ),
      lineChart(scoreTrend.map(r => ({ label: r.title.split(' ').slice(0, 2).join(' '), value: r.percentage })), { color: '#2948c8' })
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', {}, h('div', { class: 'card-title' }, 'Category Accuracy'), h('div', { class: 'card-sub' }, 'Accuracy across core aptitude sections'))),
      barChart(categoryPerf.map(c => ({ label: c.category_name.replace('Quantitative Aptitude', 'Quant').replace('Logical Reasoning', 'Reasoning').replace('Verbal Ability', 'Verbal').replace('Data Interpretation', 'DI'), value: c.accuracy })))
    )
  );

  const topicRow = h('div', { class: 'grid-2' },
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Weak Topics to Focus')),
      weakTopics.length
        ? weakTopics.map(t => h('div', { class: 'mb-12' },
            h('div', { class: 'row-between text-sm mb-12', style: 'margin-bottom:4px' },
              h('strong', {}, `${t.topic} (${t.category_name})`),
              h('span', { class: 'badge badge-danger' }, `${t.accuracy}%`)
            ),
            h('div', { class: 'progress' }, h('span', { style: `width:${t.accuracy}%;background:var(--danger)` }))
          ))
        : h('div', { class: 'text-sm text-muted' }, 'No weak topics flagged yet — great consistency!')
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Strong Topics')),
      strongTopics.length
        ? strongTopics.map(t => h('div', { class: 'mb-12' },
            h('div', { class: 'row-between text-sm', style: 'margin-bottom:4px' },
              h('strong', {}, `${t.topic} (${t.category_name})`),
              h('span', { class: 'badge badge-teal' }, `${t.accuracy}%`)
            ),
            h('div', { class: 'progress' }, h('span', { style: `width:${t.accuracy}%;background:var(--teal)` }))
          ))
        : h('div', { class: 'text-sm text-muted' }, 'Attempt more tests to highlight your strongest topics.')
    )
  );

  const bottomRow = h('div', { class: 'grid-2-1' },
    h('div', { class: 'card' },
      h('div', { class: 'card-header' },
        h('div', { class: 'card-title' }, 'Upcoming & Assigned Tests'),
        h('button', { class: 'btn btn-outline btn-sm', onclick: () => ctx.navigate('#/tests') }, 'View All')
      ),
      upcomingTests.length
        ? upcomingTests.map(t => h('div', { class: 'row-between mb-12', style: 'padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--surface-alt)' },
            h('div', {},
              h('strong', {}, t.title),
              h('div', { class: 'text-sm text-muted' }, `${t.total_questions} Qs • ${t.duration_min} mins • ${t.is_global ? 'Global' : 'College Assigned'}`)
            ),
            h('button', {
              class: 'btn btn-teal btn-sm',
              onclick: () => showTestInstructions(t, (id) => launchExam(id, (attId) => ctx.navigate(`#/results/${attId}`))),
            }, t.attempt_status === 'in_progress' ? 'Resume' : 'Start Test')
          ))
        : h('div', { class: 'empty-state' }, h('strong', {}, 'All caught up!'), 'Try unlimited topic-wise practice in Practice Mode.')
    ),
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Recommended Practice')),
      recommended.map(r => h('div', { class: 'row-between mb-12', style: 'padding:11px;border:1px solid var(--border);border-radius:10px' },
        h('div', {}, h('strong', { class: 'text-sm' }, r.topic), h('div', { class: 'text-sm text-muted' }, r.reason)),
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => ctx.navigate(`#/practice?category=${encodeURIComponent(r.category_name)}&topic=${encodeURIComponent(r.topic)}`) }, 'Practice')
      )),
      announcements.length ? h('div', { class: 'mt-16' },
        h('div', { class: 'card-title mb-12' }, 'Announcements'),
        announcements.slice(0, 2).map(a => h('div', { style: 'padding:10px 12px;border-left:3px solid var(--purple);background:var(--purple-soft);border-radius:8px;margin-bottom:8px' },
          h('strong', { class: 'text-sm' }, a.title),
          h('div', { class: 'text-sm text-muted' }, a.body.slice(0, 95) + (a.body.length > 95 ? '…' : ''))
        ))
      ) : null
    )
  );

  const recentCard = h('div', { class: 'card' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Recent Test Results')),
    h('div', { class: 'table-wrap' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Test'), h('th', {}, 'Score'), h('th', {}, 'Accuracy'), h('th', {}, 'Time'), h('th', {}, 'Date'), h('th', {}, 'Action'))),
        h('tbody', {}, recentResults.length
          ? recentResults.map(r => h('tr', {},
              h('td', {}, h('strong', {}, r.test_title), h('div', { class: 'text-sm text-muted' }, r.category_name)),
              h('td', {}, h('strong', {}, `${r.score}/${r.total_marks}`), ` (${r.percentage}%)`),
              h('td', {}, h('span', { class: `badge ${r.accuracy >= 70 ? 'badge-teal' : 'badge-amber'}` }, `${r.accuracy}%`)),
              h('td', {}, formatDuration(r.time_seconds)),
              h('td', {}, formatDate(r.completed_at)),
              h('td', {}, h('button', { class: 'btn btn-outline btn-sm', onclick: () => ctx.navigate(`#/results/${r.attempt_id}`) }, 'Analyze'))
            ))
          : h('tr', {}, h('td', { colspan: 6, style: 'text-align:center;color:var(--ink-muted)' }, 'No test results yet.'))
        )
      )
    )
  );

  // Privacy setting card
  const privacyCard = h('div', { class: 'card mt-16' },
    h('div', { class: 'card-header' }, h('div', {}, h('div', { class: 'card-title' }, 'Leaderboard Privacy & Display Name'), h('div', { class: 'card-sub' }, 'Control how your identity appears on multi-college rankings'))),
    (() => {
      const nameInput = h('input', { class: 'input', value: profile?.display_name || '', placeholder: 'e.g. Aarav S. or CodeNinja' });
      const hideChk = h('input', { type: 'checkbox', checked: Boolean(profile?.privacy_hide_name) });
      const form = h('form', {
        class: 'row-gap',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            await api('/student/profile', { method: 'PATCH', body: { display_name: nameInput.value, privacy_hide_name: hideChk.checked } });
            toast('Privacy settings updated', 'success');
          } catch (err) { toast(err.message, 'error'); }
        },
      },
        h('div', { style: 'flex:1;min-width:220px' }, nameInput),
        h('label', { class: 'row-gap text-sm' }, hideChk, 'Hide full name on leaderboard'),
        h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Save Privacy')
      );
      return form;
    })()
  );

  container.replaceChildren(welcome, kpis, chartsRow, topicRow, bottomRow, recentCard, privacyCard);
}

export async function renderStudentTests(container, ctx) {
  const { tests } = await api('/tests');
  let filter = 'all';
  const listWrap = h('div', { class: 'grid-auto' });

  const renderList = () => {
    const filtered = tests.filter(t => {
      if (filter === 'global') return t.is_global;
      if (filter === 'college') return !t.is_global;
      if (filter === 'pending') return t.attempt_status !== 'submitted' && t.attempt_status !== 'auto_submitted';
      if (filter === 'completed') return t.attempt_status === 'submitted' || t.attempt_status === 'auto_submitted';
      return true;
    });
    listWrap.replaceChildren(...(filtered.length
      ? filtered.map(t => {
          const done = t.attempt_status === 'submitted' || t.attempt_status === 'auto_submitted';
          return h('div', { class: 'card card-hover', style: 'display:flex;flex-direction:column;gap:12px' },
            h('div', { class: 'row-between' },
              h('span', { class: `badge ${t.is_global ? 'badge-purple' : 'badge-teal'}` }, t.is_global ? 'Global Test' : 'College Assigned'),
              badgeForDifficulty(t.difficulty)
            ),
            h('div', {},
              h('h3', { style: 'font-size:16px;font-weight:700;margin-bottom:4px' }, t.title),
              h('p', { class: 'text-sm text-muted' }, t.description || '')
            ),
            h('div', { class: 'row-gap text-sm text-muted' },
              h('span', {}, `${t.total_questions} Qs`), '•',
              h('span', {}, `${t.duration_min} mins`), '•',
              h('span', {}, `${t.total_marks} marks`),
              t.negative_marking_enabled ? h('span', { class: 'badge badge-danger' }, `-${t.negative_marks_value} neg`) : null
            ),
            h('div', { class: 'row-between', style: 'margin-top:auto;padding-top:8px;border-top:1px solid var(--border)' },
              done
                ? h('span', { class: 'badge badge-blue' }, `Completed: ${t.latest_percentage ?? 0}%`)
                : h('span', { class: 'text-sm text-muted' }, t.attempt_status === 'in_progress' ? 'In progress' : 'Not started'),
              done
                ? h('div', { class: 'row-gap' },
                    h('button', { class: 'btn btn-outline btn-sm', onclick: () => ctx.navigate(`#/results/${t.latest_attempt_id}`) }, 'View Result'),
                    t.allow_retake ? h('button', { class: 'btn btn-teal btn-sm', onclick: () => showTestInstructions(t, id => launchExam(id, a => ctx.navigate(`#/results/${a}`))) }, 'Retake') : null
                  )
                : h('button', { class: 'btn btn-teal btn-sm', onclick: () => showTestInstructions(t, id => launchExam(id, a => ctx.navigate(`#/results/${a}`))) }, t.attempt_status === 'in_progress' ? 'Resume Test' : 'Start Test')
            )
          );
        })
      : [h('div', { class: 'empty-state card' }, h('strong', {}, 'No matching tests'), 'Try another filter tab.')]
    ));
  };

  const tabs = h('div', { class: 'pill-tabs' },
    [['all', 'All Tests'], ['pending', 'Available / Pending'], ['completed', 'Completed'], ['college', 'College Assigned'], ['global', 'Global Mocks']].map(([k, lbl]) => {
      const b = h('button', {
        class: `pill-tab ${filter === k ? 'active' : ''}`,
        onclick: () => {
          filter = k;
          tabs.querySelectorAll('.pill-tab').forEach(el => el.classList.remove('active'));
          b.classList.add('active');
          renderList();
        },
      }, lbl);
      return b;
    })
  );

  renderList();
  container.replaceChildren(tabs, listWrap);
}

export async function renderPracticeView(container, ctx, query) {
  const { grouped } = await api('/categories');
  const catNames = Object.keys(grouped);

  let mode = 'topic';
  let catSel = query.get('category') || 'all';
  let topicSel = query.get('topic') || 'all';
  let diffSel = 'all';
  let questions = [];
  let qIdx = 0;
  let checkedMap = new Map();

  const stage = h('div', { class: 'card' });
  const catSelect = h('select', { class: 'select' },
    h('option', { value: 'all' }, 'All Categories'),
    catNames.map(c => h('option', { value: c, selected: c === catSel }, c))
  );
  const topicSelect = h('select', { class: 'select' });
  const diffSelect = h('select', { class: 'select' },
    [['all', 'All Levels'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']].map(([v, l]) => h('option', { value: v }, l))
  );

  const syncTopics = () => {
    topicSelect.innerHTML = '';
    topicSelect.appendChild(h('option', { value: 'all' }, 'All Topics'));
    const list = catSelect.value === 'all' ? Object.values(grouped).flat() : (grouped[catSelect.value] || []);
    list.forEach(t => topicSelect.appendChild(h('option', { value: t.topic, selected: t.topic === topicSel }, t.topic)));
  };
  catSelect.addEventListener('change', () => { catSel = catSelect.value; topicSel = 'all'; syncTopics(); });
  topicSelect.addEventListener('change', () => { topicSel = topicSelect.value; });
  diffSelect.addEventListener('change', () => { diffSel = diffSelect.value; });
  syncTopics();

  async function loadQuestions(selectedMode = mode) {
    mode = selectedMode;
    checkedMap.clear();
    qIdx = 0;
    if (mode === 'history') return renderHistory();
    stage.replaceChildren(h('div', { class: 'empty-state' }, 'Loading practice questions…'));
    try {
      const qs = new URLSearchParams({
        category: mode === 'topic' ? catSel : 'all',
        topic: mode === 'topic' ? topicSel : 'all',
        difficulty: mode === 'topic' ? diffSel : 'all',
        mode,
        limit: mode === 'daily' ? '5' : '12',
      });
      const data = await api(`/practice/questions?${qs.toString()}`);
      questions = data.questions;
      renderQuestion();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function renderHistory() {
    const { history } = await api('/practice/history');
    stage.replaceChildren(
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Recent Practice History')),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'Topic'), h('th', {}, 'Level'), h('th', {}, 'Result'), h('th', {}, 'Date'))),
          h('tbody', {}, history.length
            ? history.map(r => h('tr', {},
                h('td', {}, r.body.slice(0, 72) + (r.body.length > 72 ? '…' : '')),
                h('td', {}, `${r.topic}`),
                h('td', {}, badgeForDifficulty(r.difficulty)),
                h('td', {}, h('span', { class: `badge ${r.is_correct ? 'badge-teal' : 'badge-danger'}` }, r.is_correct ? 'Correct' : 'Incorrect')),
                h('td', {}, formatDate(r.practiced_at))
              ))
            : h('tr', {}, h('td', { colspan: 5, style: 'text-align:center' }, 'No practice history yet.'))
          )
        )
      )
    );
  }

  function renderQuestion() {
    if (!questions.length) {
      stage.replaceChildren(h('div', { class: 'empty-state' }, h('strong', {}, 'No questions found for this mode'), 'Try selecting another topic or practice mode.'));
      return;
    }
    const q = questions[qIdx];
    const check = checkedMap.get(q.id);
    const letters = ['A', 'B', 'C', 'D'];
    const startMs = Date.now();

    stage.replaceChildren(
      h('div', { class: 'row-between mb-12' },
        h('div', { class: 'row-gap' },
          h('span', { class: 'badge badge-blue' }, `${qIdx + 1} / ${questions.length}`),
          h('span', { class: 'badge badge-muted' }, `${q.category_name} • ${q.topic}`),
          badgeForDifficulty(q.difficulty)
        ),
        h('button', {
          class: `btn btn-sm ${q.bookmarked ? 'btn-purple' : 'btn-outline'}`,
          onclick: async () => {
            const res = await api('/bookmarks/toggle', { body: { question_id: q.id } });
            q.bookmarked = res.bookmarked;
            toast(res.bookmarked ? 'Added to bookmarks' : 'Removed from bookmarks', 'success');
            renderQuestion();
          },
        }, q.bookmarked ? '★ Bookmarked' : '☆ Bookmark')
      ),
      h('div', { class: 'exam-q-text' }, q.body),
      h('div', { class: 'option-list' },
        q.options.map((text, idx) => {
          let cls = 'option-card';
          if (check) {
            if (idx === check.correct) cls += ' correct';
            else if (idx === check.selected && !check.is_correct) cls += ' wrong';
          }
          return h('button', {
            class: cls,
            disabled: Boolean(check),
            onclick: async () => {
              const sec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
              try {
                const res = await api('/practice/check', {
                  body: { question_id: q.id, selected: idx, seconds: sec, is_daily: mode === 'daily' },
                });
                checkedMap.set(q.id, { ...res, selected: idx });
                renderQuestion();
              } catch (err) {
                toast(err.message, 'error');
              }
            },
          },
            h('span', { class: 'option-letter' }, letters[idx]),
            h('span', {}, text)
          );
        })
      ),
      check ? h('div', { class: `explanation-box ${check.is_correct ? '' : 'wrong'}` },
        h('strong', {}, check.is_correct ? 'Correct! Great work. ' : `Incorrect — Correct Answer is Option ${letters[check.correct]}. `),
        h('div', { class: 'mt-12', style: 'margin-top:4px' }, check.explanation)
      ) : null,
      h('div', { class: 'exam-actions' },
        h('button', { class: 'btn btn-outline', disabled: qIdx === 0, onclick: () => { qIdx -= 1; renderQuestion(); } }, '← Previous'),
        qIdx < questions.length - 1
          ? h('button', { class: 'btn btn-primary', onclick: () => { qIdx += 1; renderQuestion(); } }, 'Next Question →')
          : h('button', { class: 'btn btn-teal', onclick: () => loadQuestions(mode) }, 'Load Fresh Set')
      )
    );
  }

  const modeTabs = h('div', { class: 'pill-tabs' },
    [['topic', 'Topic-Wise Practice'], ['daily', 'Daily Challenge (5 Qs)'], ['incorrect', 'Retry Incorrect'], ['bookmarked', 'Bookmarked'], ['history', 'Practice History']].map(([k, lbl]) => {
      const b = h('button', {
        class: `pill-tab ${mode === k ? 'active' : ''}`,
        onclick: () => {
          modeTabs.querySelectorAll('.pill-tab').forEach(el => el.classList.remove('active'));
          b.classList.add('active');
          loadQuestions(k);
        },
      }, lbl);
      return b;
    })
  );

  const filterBar = h('div', { class: 'filter-bar card', style: 'padding:14px' },
    catSelect, topicSelect, diffSelect,
    h('button', { class: 'btn btn-primary', onclick: () => loadQuestions('topic') }, 'Start Practice Set')
  );

  container.replaceChildren(modeTabs, filterBar, stage);
  await loadQuestions(mode);
}

export async function renderResultsList(container, ctx) {
  const { results } = await api('/results');
  container.replaceChildren(
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', {}, h('div', { class: 'card-title' }, 'My Test Results'), h('div', { class: 'card-sub' }, 'Immutable verified test scores with downloadable PDF reports'))),
      h('div', { class: 'table-wrap' },
        h('table', {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Test Title'), h('th', {}, 'Score'), h('th', {}, 'Percentage'), h('th', {}, 'Accuracy'), h('th', {}, 'Rank'), h('th', {}, 'Time'), h('th', {}, 'Actions'))),
          h('tbody', {}, results.length
            ? results.map(r => h('tr', {},
                h('td', {}, h('strong', {}, r.test_title), h('div', { class: 'text-sm text-muted' }, `${r.category_name} • ${formatDate(r.completed_at)}`)),
                h('td', {}, `${r.score} / ${r.total_marks}`),
                h('td', {}, h('span', { class: `badge ${r.percentage >= 70 ? 'badge-teal' : r.percentage >= 50 ? 'badge-amber' : 'badge-danger'}` }, `${r.percentage}%`)),
                h('td', {}, `${r.accuracy}%`),
                h('td', {}, h('strong', {}, `#${r.rank}`)),
                h('td', {}, formatDuration(r.time_seconds)),
                h('td', {},
                  h('div', { class: 'row-gap' },
                    h('button', { class: 'btn btn-primary btn-sm', onclick: () => ctx.navigate(`#/results/${r.attempt_id}`) }, 'Analysis'),
                    h('button', { class: 'btn btn-outline btn-sm', onclick: () => downloadFile(`/results/${r.attempt_id}/pdf`, `AptiPro-Report-${r.attempt_id}.pdf`).catch(e => toast(e.message, 'error')) }, 'PDF')
                  )
                )
              ))
            : h('tr', {}, h('td', { colspan: 7, style: 'text-align:center' }, 'You have not completed any tests yet.'))
          )
        )
      )
    )
  );
}

export async function renderResultDetail(container, ctx, attemptId) {
  const { result, answers } = await api(`/results/${attemptId}`);
  const letters = ['A', 'B', 'C', 'D'];

  const header = h('div', { class: 'welcome-banner' },
    h('div', {},
      h('h2', {}, result.test_title),
      h('p', {}, `${result.student_name} (${result.register_no || '—'}) • ${result.college_name} • Rank #${result.rank} of ${result.total_participants}`)
    ),
    h('div', { class: 'row-gap' },
      h('button', { class: 'btn btn-white', onclick: () => downloadFile(`/results/${attemptId}/pdf`, `AptiPro-Result-${attemptId}.pdf`).catch(e => toast(e.message, 'error')) }, icon('download'), 'Download PDF Report'),
      h('button', { class: 'btn btn-outline', style: 'color:#fff;border-color:rgba(255,255,255,.4);background:rgba(255,255,255,.12)', onclick: () => ctx.navigate('#/results') }, '← Back')
    )
  );

  const summary = h('div', { class: 'grid-2-1' },
    h('div', { class: 'grid-kpi', style: 'margin:0' },
      kpiCard('Marks Obtained', `${result.score}/${result.total_marks}`, `${result.percentage}% overall`, 'target', 'icon-blue'),
      kpiCard('Accuracy', `${result.accuracy}%`, `${result.answered_count}/${result.total_questions} answered`, 'chart', 'icon-teal'),
      kpiCard('Rank', `#${result.rank}`, `Out of ${result.total_participants}`, 'trophy', 'icon-purple'),
      kpiCard('Time Taken', formatDuration(result.time_seconds), `Allowed: ${result.duration_min} mins`, 'clock', 'icon-amber')
    ),
    h('div', { class: 'card', style: 'display:grid;place-items:center' },
      donutChart([
        { label: 'Correct', value: result.correct_count, color: '#0b7f79' },
        { label: 'Incorrect', value: result.wrong_count, color: '#c53030' },
        { label: 'Skipped', value: result.skipped_count, color: '#94a3b8' },
      ], { centerValue: `${result.percentage}%`, centerLabel: 'SCORE' })
    )
  );

  const reviewCard = h('div', { class: 'card mt-16' },
    h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, 'Detailed Question-wise Analysis')),
    answers.map((a, idx) => h('div', { style: 'padding:16px;border:1px solid var(--border);border-radius:12px;margin-bottom:12px' },
      h('div', { class: 'row-between mb-12' },
        h('div', { class: 'row-gap' },
          h('strong', {}, `Q${idx + 1}.`),
          h('span', { class: 'badge badge-muted' }, `${a.category_name} • ${a.topic}`),
          badgeForDifficulty(a.difficulty)
        ),
        h('div', { class: 'row-gap' },
          h('span', { class: 'text-sm text-muted' }, `Time: ${a.seconds || 0}s`),
          h('span', { class: `badge ${a.selected === null ? 'badge-muted' : a.is_correct ? 'badge-teal' : 'badge-danger'}` },
            a.selected === null ? 'Skipped' : a.is_correct ? 'Correct' : 'Incorrect'
          )
        )
      ),
      h('div', { style: 'font-weight:600;margin-bottom:10px' }, a.body),
      h('div', { class: 'grid-2', style: 'gap:8px;margin-bottom:10px' },
        a.options.map((opt, oi) => {
          const isRight = oi === a.correct;
          const isPicked = oi === a.selected;
          const style = isRight
            ? 'border:1.5px solid var(--teal);background:var(--teal-soft);font-weight:600'
            : (isPicked ? 'border:1.5px solid var(--danger);background:var(--danger-soft)' : 'border:1px solid var(--border)');
          return h('div', { style: `padding:8px 12px;border-radius:8px;font-size:13px;${style}` },
            `${letters[oi]}. ${opt} ${isRight ? '✓' : isPicked ? '✗ (Your Answer)' : ''}`
          );
        })
      ),
      a.explanation ? h('div', { class: 'explanation-box' }, h('strong', {}, 'Explanation: '), a.explanation) : null
    ))
  );

  container.replaceChildren(header, summary, reviewCard);
}

export async function renderMaterialsView(container) {
  const { materials } = await api('/materials');
  let activeCat = 'all';
  const cats = ['all', ...new Set(materials.map(m => m.category_name))];
  const grid = h('div', { class: 'grid-2' });

  const renderGrid = () => {
    const list = activeCat === 'all' ? materials : materials.filter(m => m.category_name === activeCat);
    grid.replaceChildren(...list.map(m => h('div', { class: 'card' },
      h('div', { class: 'row-between mb-12' },
        h('span', { class: 'badge badge-blue' }, `${m.category_name} • ${m.topic}`),
        badgeForDifficulty(m.difficulty)
      ),
      h('h3', { style: 'font-size:16px;font-weight:700;margin-bottom:6px' }, m.title),
      h('p', { class: 'text-sm text-muted mb-12' }, m.summary),
      h('p', { class: 'text-sm', style: 'line-height:1.6' }, m.content),
      m.formulas ? h('div', { class: 'formula-box' }, m.formulas) : null
    )));
  };

  const tabs = h('div', { class: 'pill-tabs' },
    cats.map(c => {
      const b = h('button', {
        class: `pill-tab ${activeCat === c ? 'active' : ''}`,
        onclick: () => {
          activeCat = c;
          tabs.querySelectorAll('.pill-tab').forEach(el => el.classList.remove('active'));
          b.classList.add('active');
          renderGrid();
        },
      }, c === 'all' ? 'All Categories' : c);
      return b;
    })
  );

  renderGrid();
  container.replaceChildren(tabs, grid);
}

export async function renderBookmarksView(container) {
  const { bookmarks } = await api('/bookmarks');
  const letters = ['A', 'B', 'C', 'D'];
  container.replaceChildren(
    h('div', { class: 'card' },
      h('div', { class: 'card-header' }, h('div', { class: 'card-title' }, `Bookmarked Questions (${bookmarks.length})`)),
      bookmarks.length
        ? bookmarks.map(b => h('div', { style: 'padding:14px;border:1px solid var(--border);border-radius:12px;margin-bottom:12px' },
            h('div', { class: 'row-between mb-12' },
              h('div', { class: 'row-gap' }, h('span', { class: 'badge badge-purple' }, `${b.category_name} • ${b.topic}`), badgeForDifficulty(b.difficulty)),
              h('button', {
                class: 'btn btn-outline btn-sm',
                onclick: async () => {
                  await api('/bookmarks/toggle', { body: { question_id: b.id } });
                  toast('Bookmark removed', 'success');
                  renderBookmarksView(container);
                },
              }, 'Remove')
            ),
            h('strong', { style: 'display:block;margin-bottom:8px' }, b.body),
            h('div', { class: 'text-sm text-muted' }, `Correct Answer: ${letters[b.correct]}. ${b.options[b.correct]}`),
            b.explanation ? h('div', { class: 'explanation-box' }, b.explanation) : null
          ))
        : h('div', { class: 'empty-state' }, h('strong', {}, 'No bookmarks saved yet'), 'Bookmark tricky questions inside Practice Mode to revise them here.')
    )
  );
}
