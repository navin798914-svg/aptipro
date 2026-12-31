import { api } from '../api.js';
import { h, toast, openModal, closeModal, formatClock, badgeForDifficulty, icon } from '../ui.js';

export function showTestInstructions(test, onStart) {
  const box = h('div', {},
    h('div', { class: 'row-gap mb-12' },
      h('span', { class: 'badge badge-blue' }, test.category_name || 'Mixed'),
      badgeForDifficulty(test.difficulty),
      test.is_global ? h('span', { class: 'badge badge-purple' }, 'Global Test') : h('span', { class: 'badge badge-teal' }, test.college_name)
    ),
    h('p', { class: 'text-muted mb-16' }, test.description || 'Complete the test within the allotted time limit.'),
    h('div', { class: 'grid-2 mb-16', style: 'gap:10px' },
      h('div', { class: 'card', style: 'padding:12px' }, h('div', { class: 'text-sm text-muted' }, 'Questions'), h('strong', { style: 'font-size:18px' }, `${test.total_questions} MCQs`)),
      h('div', { class: 'card', style: 'padding:12px' }, h('div', { class: 'text-sm text-muted' }, 'Duration'), h('strong', { style: 'font-size:18px' }, `${test.duration_min} mins`)),
      h('div', { class: 'card', style: 'padding:12px' }, h('div', { class: 'text-sm text-muted' }, 'Total Marks'), h('strong', { style: 'font-size:18px' }, `${test.total_marks}`)),
      h('div', { class: 'card', style: 'padding:12px' }, h('div', { class: 'text-sm text-muted' }, 'Negative Marking'), h('strong', { style: 'font-size:18px' }, test.negative_marking_enabled ? `-${test.negative_marks_value} / wrong` : 'None'))
    ),
    h('div', { class: 'card mb-16', style: 'background:var(--surface-alt);padding:14px' },
      h('strong', { class: 'text-sm' }, 'Instructions'),
      h('p', { class: 'text-sm text-muted mt-12' }, test.instructions || 'One question is displayed at a time. Answers save automatically. Switching tabs may be logged. The exam submits automatically when the timer reaches 00:00.')
    ),
    h('div', { class: 'row-between' },
      h('button', { class: 'btn btn-outline', onclick: closeModal }, 'Cancel'),
      h('button', {
        class: 'btn btn-teal',
        onclick: async () => {
          closeModal();
          await onStart(test.id);
        },
      }, 'Start Examination Now')
    )
  );
  openModal(test.title, box);
}

export async function launchExam(testId, onSubmitted) {
  let session;
  try {
    session = await api(`/tests/${testId}/start`, { body: {} });
  } catch (err) {
    toast(err.message, 'error');
    return;
  }

  let currentIdx = 0;
  let remaining = session.remaining_seconds;
  let tabWarnings = 0;
  let submitted = false;
  let qEnterTime = Date.now();
  const state = session.questions.map(q => ({ ...q }));

  const overlay = h('div', { class: 'exam-overlay' });
  const timerEl = h('div', { class: 'exam-timer' }, icon('clock'), h('span', { id: 'exam-clock' }, formatClock(remaining)));
  const saveIndicator = h('span', { class: 'text-sm text-muted' }, 'All answers auto-saved');
  const qContainer = h('div', { class: 'exam-question-card' });
  const paletteEl = h('div', { class: 'palette-card' });

  const commitQuestionTime = () => {
    const q = state[currentIdx];
    if (!q) return;
    const elapsed = Math.max(0, Math.round((Date.now() - qEnterTime) / 1000));
    q.seconds = (q.seconds || 0) + elapsed;
    qEnterTime = Date.now();
  };

  const saveAnswer = async (q) => {
    saveIndicator.textContent = 'Saving…';
    try {
      await api(`/attempts/${session.attempt_id}/answer`, {
        body: { question_id: q.id, selected: q.selected, marked: q.marked, seconds: q.seconds || 0 },
      });
      saveIndicator.textContent = 'Saved ✓';
    } catch (err) {
      saveIndicator.textContent = 'Save error';
      if (err.status === 409) {
        finishExam(true);
      }
    }
  };

  const finishExam = async (auto = false) => {
    if (submitted) return;
    submitted = true;
    clearInterval(timerId);
    document.removeEventListener('visibilitychange', onVisibility);
    commitQuestionTime();
    try {
      await api(`/attempts/${session.attempt_id}/submit`, { body: { auto } });
      overlay.remove();
      toast(auto ? 'Time expired! Exam auto-submitted.' : 'Exam submitted successfully!', 'success');
      onSubmitted(session.attempt_id);
    } catch (err) {
      overlay.remove();
      toast(err.message, 'error');
      onSubmitted(session.attempt_id);
    }
  };

  const onVisibility = () => {
    if (document.hidden && !submitted) {
      tabWarnings += 1;
      toast(`Focus warning #${tabWarnings}: Stay on the exam tab.`, 'error');
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const timerId = setInterval(() => {
    remaining -= 1;
    const clockSpan = timerEl.querySelector('#exam-clock');
    if (clockSpan) clockSpan.textContent = formatClock(remaining);
    if (remaining <= 120) timerEl.classList.add('urgent');
    if (remaining <= 0) finishExam(true);
  }, 1000);

  const confirmSubmit = () => {
    const answered = state.filter(q => q.selected !== null && q.selected !== undefined).length;
    const marked = state.filter(q => q.marked).length;
    const skipped = state.length - answered;
    openModal('Submit Examination?', h('div', {},
      h('p', { class: 'text-muted mb-16' }, 'Once submitted, your answers are locked and your score cannot be modified.'),
      h('div', { class: 'grid-3 mb-16', style: 'gap:10px' },
        h('div', { class: 'card', style: 'padding:12px;text-align:center' }, h('strong', { style: 'font-size:20px;color:var(--teal)' }, answered), h('div', { class: 'text-sm text-muted' }, 'Answered')),
        h('div', { class: 'card', style: 'padding:12px;text-align:center' }, h('strong', { style: 'font-size:20px;color:var(--purple)' }, marked), h('div', { class: 'text-sm text-muted' }, 'Marked')),
        h('div', { class: 'card', style: 'padding:12px;text-align:center' }, h('strong', { style: 'font-size:20px;color:var(--danger)' }, skipped), h('div', { class: 'text-sm text-muted' }, 'Unanswered'))
      ),
      h('div', { class: 'row-between' },
        h('button', { class: 'btn btn-outline', onclick: closeModal }, 'Resume Test'),
        h('button', { class: 'btn btn-teal', onclick: () => { closeModal(); finishExam(false); } }, 'Confirm & Submit')
      )
    ));
  };

  function renderPalette() {
    const answeredCount = state.filter(q => q.selected !== null && q.selected !== undefined).length;
    const markedCount = state.filter(q => q.marked).length;
    const unansweredCount = state.length - answeredCount;

    paletteEl.replaceChildren(
      h('div', { class: 'row-between' },
        h('strong', {}, 'Question Palette'),
        h('span', { class: 'text-sm text-muted' }, `${answeredCount}/${state.length}`)
      ),
      h('div', { class: 'palette-grid' },
        state.map((q, idx) => {
          const classes = ['palette-btn'];
          if (q.marked) classes.push('marked');
          else if (q.selected !== null && q.selected !== undefined) classes.push('answered');
          if (idx === currentIdx) classes.push('current');
          return h('button', {
            type: 'button',
            class: classes.join(' '),
            onclick: () => { commitQuestionTime(); currentIdx = idx; renderQuestion(); renderPalette(); },
          }, String(idx + 1));
        })
      ),
      h('div', { class: 'legend-row mb-16' },
        h('span', {}, h('i', { class: 'legend-dot', style: 'background:var(--teal)' }), `Answered (${answeredCount})`),
        h('span', {}, h('i', { class: 'legend-dot', style: 'background:var(--purple)' }), `Marked (${markedCount})`),
        h('span', {}, h('i', { class: 'legend-dot', style: 'background:var(--surface-alt);border:1px solid var(--border)' }), `Unanswered (${unansweredCount})`)
      ),
      h('button', { class: 'btn btn-teal', style: 'width:100%', onclick: confirmSubmit }, 'Submit Test')
    );
  }

  function renderQuestion() {
    const q = state[currentIdx];
    const letters = ['A', 'B', 'C', 'D'];
    qContainer.replaceChildren(
      h('div', { class: 'row-between' },
        h('div', { class: 'row-gap' },
          h('span', { class: 'badge badge-blue' }, `Question ${currentIdx + 1} of ${state.length}`),
          h('span', { class: 'badge badge-muted' }, `${q.category_name} • ${q.topic}`),
          badgeForDifficulty(q.difficulty)
        ),
        h('div', { class: 'text-sm text-muted' }, `+${q.marks} mark${q.marks > 1 ? 's' : ''}${q.negative_marks > 0 ? ` • -${q.negative_marks} wrong` : ''}`)
      ),
      h('div', { class: 'exam-q-text' }, q.body),
      q.image_url ? h('img', { src: q.image_url, alt: 'Question attachment', style: 'max-width:100%;max-height:220px;border-radius:10px;margin-bottom:14px' }) : null,
      h('div', { class: 'option-list' },
        q.options.map((opt, idx) =>
          h('button', {
            type: 'button',
            class: `option-card ${q.selected === opt.origIdx ? 'selected' : ''}`,
            onclick: () => {
              commitQuestionTime();
              q.selected = opt.origIdx;
              saveAnswer(q);
              renderQuestion();
              renderPalette();
            },
          },
            h('span', { class: 'option-letter' }, letters[idx]),
            h('span', {}, opt.text)
          )
        )
      ),
      h('div', { class: 'exam-actions' },
        h('div', { class: 'row-gap' },
          h('button', {
            type: 'button',
            class: `btn btn-sm ${q.marked ? 'btn-purple' : 'btn-outline'}`,
            onclick: () => {
              commitQuestionTime();
              q.marked = !q.marked;
              saveAnswer(q);
              renderQuestion();
              renderPalette();
            },
          }, q.marked ? '★ Marked for Review' : '☆ Mark for Review'),
          h('button', {
            type: 'button',
            class: 'btn btn-sm btn-ghost',
            onclick: () => {
              commitQuestionTime();
              q.selected = null;
              saveAnswer(q);
              renderQuestion();
              renderPalette();
            },
          }, 'Clear Response')
        ),
        h('div', { class: 'row-gap' },
          h('button', {
            type: 'button',
            class: 'btn btn-outline',
            disabled: currentIdx === 0,
            onclick: () => { commitQuestionTime(); currentIdx -= 1; renderQuestion(); renderPalette(); },
          }, '← Previous'),
          currentIdx < state.length - 1
            ? h('button', {
                type: 'button',
                class: 'btn btn-primary',
                onclick: () => { commitQuestionTime(); currentIdx += 1; renderQuestion(); renderPalette(); },
              }, 'Next →')
            : h('button', { type: 'button', class: 'btn btn-teal', onclick: confirmSubmit }, 'Review & Submit')
        )
      )
    );
  }

  overlay.append(
    h('div', { class: 'exam-topbar' },
      h('div', {},
        h('strong', { style: 'font-size:15.5px' }, session.test.title),
        h('div', {}, saveIndicator)
      ),
      h('div', { class: 'row-gap' }, timerEl)
    ),
    h('div', { class: 'exam-body' }, qContainer, paletteEl)
  );

  renderQuestion();
  renderPalette();
  document.body.appendChild(overlay);
}
