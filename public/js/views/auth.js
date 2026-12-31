import { api } from '../api.js';
import { h, toast, openModal, closeModal } from '../ui.js';

export async function renderAuthView(container, onSuccess) {
  let mode = 'login';
  let opts = { colleges: [], departments: [], batches: [] };
  try {
    opts = await api('/signup-options');
  } catch (e) {
    toast(e.message, 'error');
  }

  const cardInner = h('div');

  function renderForm() {
    cardInner.innerHTML = '';
    const tabs = h('div', { class: 'tab-switch' },
      h('button', { type: 'button', class: mode === 'login' ? 'active' : '', onclick: () => { mode = 'login'; renderForm(); } }, 'Sign In'),
      h('button', { type: 'button', class: mode === 'register' ? 'active' : '', onclick: () => { mode = 'register'; renderForm(); } }, 'Student Register')
    );
    cardInner.appendChild(tabs);

    if (mode === 'login') {
      const emailInput = h('input', { class: 'input', type: 'email', name: 'email', placeholder: 'you@college.edu', required: true });
      const pwInput = h('input', { class: 'input', type: 'password', name: 'password', placeholder: 'Enter password', required: true });
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'submit', style: 'width:100%;padding:11px' }, 'Sign In to AptiPro');

      const form = h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          submitBtn.disabled = true;
          submitBtn.textContent = 'Signing in…';
          try {
            await api('/login', { body: { email: emailInput.value.trim(), password: pwInput.value } });
            toast('Welcome back to AptiPro!', 'success');
            await onSuccess();
          } catch (err) {
            toast(err.message, 'error');
            submitBtn.disabled = false;
            submitBtn.textContent = 'Sign In to AptiPro';
          }
        },
      },
        h('div', { class: 'field' }, h('label', {}, 'Email Address'), emailInput),
        h('div', { class: 'field' }, h('label', {}, 'Password'), pwInput),
        submitBtn
      );

      const openStaffGate = () => {
        const passInput = h('input', { class: 'input', type: 'password', placeholder: 'Enter staff access passcode', required: true });
        const content = h('div');
        const btn = h('button', { class: 'btn btn-primary', type: 'submit', style: 'width:100%' }, 'Unlock Account Directory');
        const gateForm = h('form', {
          onsubmit: async (e) => {
            e.preventDefault();
            btn.disabled = true;
            try {
              const res = await api('/staff-portal-unlock', { body: { passcode: passInput.value } });
              const roleLabel = (r) => r.replace('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
              content.replaceChildren(
                h('p', { class: 'text-sm text-muted mb-12' }, 'Click any account below to fill its email in the Sign In form:'),
                h('div', { class: 'demo-grid', style: 'margin-top:0' },
                  res.accounts.map(acc =>
                    h('button', {
                      type: 'button',
                      class: 'demo-btn',
                      onclick: () => {
                        emailInput.value = acc.email;
                        pwInput.focus();
                        closeModal();
                        toast(`Selected ${acc.name} (${roleLabel(acc.role)})`, 'info');
                      },
                    },
                      h('strong', {}, `${roleLabel(acc.role)} • ${acc.code}`),
                      h('span', {}, `${acc.name}`),
                      h('span', { style: 'opacity:.75' }, acc.email)
                    )
                  )
                )
              );
            } catch (err) {
              toast(err.message, 'error');
              btn.disabled = false;
            }
          },
        },
          h('p', { class: 'text-sm text-muted mb-12' }, 'Enter the administrator passcode to view faculty, college admin, and super admin login accounts.'),
          h('div', { class: 'field' }, h('label', {}, 'Access Passcode'), passInput),
          btn
        );
        content.appendChild(gateForm);
        openModal('Protected Staff Access', content);
      };

      cardInner.appendChild(form);
      cardInner.appendChild(h('div', { style: 'text-align:center;margin-top:16px' },
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          style: 'font-size:12px;color:var(--ink-subtle)',
          onclick: openStaffGate,
        }, '🔒 Staff / Admin Access')
      ));
    } else {
      const colSelect = h('select', { class: 'select', name: 'college_id', required: true },
        opts.colleges.length
          ? opts.colleges.map(c => h('option', { value: c.id }, `${c.name} (${c.code})`))
          : h('option', { value: '' }, 'No active colleges available — ask Super Admin to approve')
      );
      const deptSelect = h('select', { class: 'select', name: 'department_id', required: true });
      const batchSelect = h('select', { class: 'select', name: 'batch_id' });

      const syncDepts = () => {
        const cid = Number(colSelect.value);
        const ds = opts.departments.filter(d => d.college_id === cid);
        deptSelect.innerHTML = '';
        ds.forEach(d => deptSelect.appendChild(h('option', { value: d.id }, `${d.name} (${d.code})`)));
        const bs = opts.batches.filter(b => b.college_id === cid);
        batchSelect.innerHTML = '';
        batchSelect.appendChild(h('option', { value: '' }, 'Select batch (optional)'));
        bs.forEach(b => batchSelect.appendChild(h('option', { value: b.id }, b.name)));
      };
      colSelect.addEventListener('change', syncDepts);
      syncDepts();

      const btn = h('button', { class: 'btn btn-teal', type: 'submit', style: 'width:100%;padding:11px' }, 'Create Student Account');
      const form = h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          const fd = Object.fromEntries(new FormData(form));
          btn.disabled = true;
          try {
            const res = await api('/register', {
              body: {
                name: fd.name,
                email: fd.email,
                password: fd.password,
                college_id: Number(fd.college_id),
                department_id: Number(fd.department_id),
                batch_id: fd.batch_id ? Number(fd.batch_id) : null,
                register_no: fd.register_no,
                year: Number(fd.year),
              },
            });
            toast(res.message, 'success');
            mode = 'login';
            renderForm();
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
        h('div', { class: 'field' }, h('label', {}, 'Full Name'), h('input', { class: 'input', name: 'name', placeholder: 'e.g. Riya Verma', required: true })),
        h('div', { class: 'form-row' },
          h('div', { class: 'field' }, h('label', {}, 'Email'), h('input', { class: 'input', type: 'email', name: 'email', required: true })),
          h('div', { class: 'field' }, h('label', {}, 'Password (8+ chars)'), h('input', { class: 'input', type: 'password', name: 'password', minlength: 8, required: true }))
        ),
        h('div', { class: 'field' }, h('label', {}, 'Select Registered College'), colSelect),
        h('div', { class: 'form-row' },
          h('div', { class: 'field' }, h('label', {}, 'Department'), deptSelect),
          h('div', { class: 'field' }, h('label', {}, 'Academic Batch'), batchSelect)
        ),
        h('div', { class: 'form-row' },
          h('div', { class: 'field' }, h('label', {}, 'Register Number'), h('input', { class: 'input', name: 'register_no', placeholder: 'e.g. REC23CSE099', required: true })),
          h('div', { class: 'field' }, h('label', {}, 'Year (1–5)'), h('select', { class: 'select', name: 'year', required: true }, [1, 2, 3, 4, 5].map(y => h('option', { value: y, selected: y === 3 }, `Year ${y}`))))
        ),
        btn
      );
      cardInner.appendChild(form);
    }
  }

  renderForm();

  const shell = h('div', { class: 'auth-shell' },
    h('section', { class: 'auth-hero' },
      h('div', { class: 'brand-lockup' },
        h('div', { class: 'brand-mark' }, 'A'),
        h('div', {},
          h('div', { class: 'brand-name' }, 'AptiPro'),
          h('div', { class: 'brand-sub' }, 'Campus Aptitude Platform')
        )
      ),
      h('div', { class: 'hero-copy' },
        h('h1', {}, 'Learn. Practice. Test. Improve. Get Placed.'),
        h('p', {}, 'A secure multi-college aptitude assessment and campus placement preparation ecosystem connecting students, faculty coordinators, and college administrators.'),
        h('div', { class: 'hero-pills' },
          h('span', { class: 'hero-pill' }, 'Quantitative Aptitude'),
          h('span', { class: 'hero-pill' }, 'Logical Reasoning'),
          h('span', { class: 'hero-pill' }, 'Verbal Ability'),
          h('span', { class: 'hero-pill' }, 'Data Interpretation')
        ),
        h('div', { class: 'hero-stats' },
          h('div', { class: 'hero-stat' }, h('strong', {}, '3+'), h('span', {}, 'Active Colleges')),
          h('div', { class: 'hero-stat' }, h('strong', {}, '43'), h('span', {}, 'Aptitude Topics')),
          h('div', { class: 'hero-stat' }, h('strong', {}, '100%'), h('span', {}, 'Tenant Isolated'))
        )
      ),
      h('div', { class: 'text-sm', style: 'opacity:.78' }, 'Works on Android • Desktop • Tablet • Installable PWA')
    ),
    h('section', { class: 'auth-panel' },
      h('div', { class: 'auth-card' }, cardInner)
    )
  );

  container.replaceChildren(shell);
}
