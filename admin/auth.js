/* Sign-in, first-time setup, forgot / reset password, forced password change.
   The scene behind the card lives in login-stage.js and ghani/. Nothing here waits for it: the forms work the same without it. */
(function () {
  'use strict';
  const PA = window.PA; const { $, $$, esc, ic } = PA;

  const stage = PA.loginStage;
  PA.celebrateLogin = () => stage.celebrate();

  /* ---------- pages ---------- */
  const shell = (inner) => `<div class="pls-auth">${stage.html()}<div class="pls-formside"><div class="pls-authcard" id="authcard">${inner}</div></div></div>`;
  const logo = `<div class="pls-logo" style="--n:0"><img src="/assets/brand/logo-screen.webp" alt="Paramparik Life" width="728" height="316"></div>`;
  const n = (i) => `style="--n:${i}"`;
  const secure = `<p class="secure" ${n(8)}>${ic('lock')} Your connection and session are protected. Never share your password.</p>`;
  const meter = (id) => `<div class="pls-meter" data-s="0" data-for="${id}" aria-hidden="true"><i></i><i></i><i></i><i></i></div><p class="pls-meter-note" data-note-for="${id}">At least 10 characters, with a letter and a number.</p>`;

  const PAGES = {
    login: () => `${logo}<h1 ${n(1)}>Welcome Back</h1><p class="lead" ${n(2)}>Your Paramparik Life workspace, all in one place.</p>
      <div id="authmsg" aria-live="polite"></div>
      <form data-form="login" novalidate>
        <div class="field" data-f="email" ${n(3)}><label for="email">Email</label><input id="email" name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="off" spellcheck="false" required placeholder="you@paramparik.in"><div class="err" role="alert"></div></div>
        <div ${n(4)}>${PA.pwField('password', 'Password', { ph: 'Enter your password' })}</div>
        <div class="alt" ${n(5)}><label class="pls-check" for="remember"><input type="checkbox" id="remember" name="remember"><span class="pls-check-box" aria-hidden="true">${ic('check')}</span><span>Remember me</span></label><a href="#/forgot">Forgot password?</a></div>
        <button class="btn btn--lg btn--block" type="submit" ${n(6)}>Sign In to Dashboard</button>
      </form>${secure}`,
    setup: () => `${logo}<h1 ${n(1)}>Set up your admin panel</h1><p class="lead" ${n(2)}>You’re the first one here, so this account becomes the <b>owner</b>. You can add more admins afterwards.</p>
      <div class="notice info" ${n(3)}>${ic('info')}<span>${PA.state.setupPossible === false ? '<b>Setup is locked.</b> Add a <b>SETUP_KEY</b> environment variable in Vercel (any long secret you choose), redeploy, then enter it here.' : 'Enter the setup code: the <b>SETUP_KEY</b> value saved in Vercel (or, when running on your computer, the code printed in the terminal). It proves you control this server.'}</span></div>
      <form data-form="setup" novalidate>
        <div class="field" data-f="code" ${n(3)}><label for="code">Setup code</label><input id="code" name="code" autocomplete="off" autocapitalize="characters" required placeholder="e.g. 7D627FED"><div class="err" role="alert"></div></div>
        <div class="grid2"><div class="field" data-f="name" ${n(4)}><label for="name">Your name</label><input id="name" name="name" autocomplete="name" required><div class="err" role="alert"></div></div>
        <div class="field" data-f="email" ${n(4)}><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required><div class="err" role="alert"></div></div></div>
        <div ${n(5)}>${PA.pwField('password', 'Password', { auto: 'new-password' })}${meter('password')}</div>
        <div style="margin-top:14px" ${n(5)}>${PA.pwField('confirm', 'Confirm password', { auto: 'new-password' })}</div>
        <button class="btn btn--lg btn--block" type="submit" ${n(6)}>Create owner account</button>
      </form>${secure}`,
    forgot: (st) => `${logo}<h1 ${n(1)}>Forgot your password?</h1><p class="lead" ${n(2)}>Enter your admin email and we’ll send a link to choose a new one.</p>
      <div id="authmsg"></div>
      <form data-form="forgot" novalidate>
        <div class="field" data-f="email" ${n(3)}><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required><div class="err" role="alert"></div></div>
        <button class="btn btn--lg btn--block" type="submit" ${n(4)}>Send reset link</button>
      </form>
      ${st && st.mailConfigured === false ? `<div class="notice" style="margin-top:16px" ${n(5)}>${ic('info')}<span>Email isn’t set up on this server yet. Ask the owner to create a reset link for you (Admin users → Reset link), or run <b>npm run reset-password</b> on the server.</span></div>` : ''}
      <p style="margin-top:20px" ${n(6)}><a class="link" href="#/login">← Back to sign in</a></p>`,
    reset: () => `${logo}<h1 ${n(1)}>Choose a new password</h1><p class="lead" ${n(2)}>This link works once. After saving, every device is signed out.</p>
      <div id="authmsg"></div>
      <form data-form="reset" novalidate>
        <div ${n(3)}>${PA.pwField('password', 'New password', { auto: 'new-password' })}${meter('password')}</div>
        <div style="margin-top:14px" ${n(4)}>${PA.pwField('confirm', 'Confirm new password', { auto: 'new-password' })}</div>
        <button class="btn btn--lg btn--block" type="submit" ${n(5)}>Save password</button>
      </form>`,
    'must-change': () => `${logo}<h1 ${n(1)}>Choose your own password</h1><p class="lead" ${n(2)}>You signed in with a temporary password. Pick one only you know.</p>
      <div id="authmsg"></div>
      <form data-form="must-change" novalidate>
        <div ${n(3)}>${PA.pwField('current', 'Temporary password')}</div>
        <div style="margin-top:14px" ${n(4)}>${PA.pwField('password', 'New password', { auto: 'new-password' })}${meter('password')}</div>
        <div style="margin-top:14px" ${n(4)}>${PA.pwField('confirm', 'Confirm new password', { auto: 'new-password' })}</div>
        <button class="btn btn--lg btn--block" type="submit" ${n(5)}>Save and continue</button>
      </form>`
  };

  PA.renderAuth = async (r) => {
    let st = null;
    if (r.name === 'login' || r.name === 'setup' || r.name === 'forgot') {
      try { st = await PA.get('/auth/state'); } catch (e) { st = null; } if (PA.parse().name !== r.name) return; // moved on while waiting
      if (st) {
        PA.state.mailConfigured = st.mailConfigured; PA.state.shopUrl = st.shopUrl || ''; PA.state.setupPossible = st.setupPossible;
        if (st.admin) { PA.state.admin = st.admin; return PA.go('#/dashboard'); }
        if (st.needsSetup && r.name !== 'setup') return PA.go('#/setup');
        if (!st.needsSetup && r.name === 'setup') return PA.go('#/login');
      }
    }
    if (r.name === 'must-change' && !PA.state.admin) { try { const s = await PA.get('/auth/me'); PA.state.admin = s.admin; } catch (e) { return PA.go('#/login'); } }
    if (r.name === 'reset' && !r.q.get('token')) return PA.go('#/forgot');
    PA.stopPoll(); document.body.classList.remove('is-locked');
    const page = PAGES[r.name](st || { mailConfigured: PA.state.mailConfigured }); const open = $('.pls-auth');
    if (open) { // moving between sign-in pages: only the card changes, the scene behind it carries on
      const old = $('#authcard'); const card = old.cloneNode(false); card.classList.remove('pls-leaving', 'pls-shake'); card.innerHTML = page; old.replaceWith(card); stage.card();
    } else { $('#root').innerHTML = shell(page); stage.mount($('.pls-auth'), { film: r.name === 'login', intro: st ? st.loginIntro !== false : undefined }); }
    stage.whenCard(() => { const f = $('#authcard input:not([type=hidden])'); if (f && innerWidth > 860 && !$('#authcard').contains(document.activeElement)) f.focus({ preventScroll: true }); });
  };

  const msg = (html, kind = 'bad') => { const m = $('#authmsg'); if (m) m.innerHTML = html ? `<div class="notice ${kind}">${ic(kind === 'ok' ? 'check' : 'warn')}<span>${html}</span></div>` : ''; };
  const shake = () => { const c = $('#authcard'); c.classList.remove('pls-shake'); void c.offsetWidth; c.classList.add('pls-shake'); };
  const val = (f, k) => (f.elements[k] ? f.elements[k].value : '');
  const mismatch = (f) => { if (val(f, 'password') !== val(f, 'confirm')) { PA.fieldErr(f, 'confirm', 'The two passwords don’t match.'); return true; } PA.fieldErr(f, 'confirm', ''); return false; };

  PA.forms.login = (f) => {
    msg(''); const email = val(f, 'email').trim(); const password = val(f, 'password'); const emailOk = /.+@.+\..+/.test(email);
    PA.fieldErr(f, 'email', !email ? 'Enter your email.' : emailOk ? '' : 'Enter a valid email address.'); PA.fieldErr(f, 'password', password ? '' : 'Enter your password.');
    if (!emailOk || !password) return shake();
    const btn = $('button[type=submit]', f);
    // "Remember me" only asks the server for a longer session cookie on this device; nothing about the password is kept in the browser
    const remember = !!(f.elements.remember && f.elements.remember.checked);
    PA.busy(btn, async () => { // busy also disables the button, so a second click can't send a second sign-in
      stage.react('submit');
      try {
        const d = await PA.post('/auth/login', { email, password, remember }); PA.state.admin = d.admin;
        btn.classList.remove('busy'); btn.classList.add('pls-ok'); btn.innerHTML = `${ic('check')}<span>Signed in</span>`; // stays disabled until we leave
        await new Promise((r) => setTimeout(r, 420)); $('#authcard').classList.add('pls-leaving');
        await PA.celebrateLogin(); PA.go(d.admin.must_change ? '#/must-change' : '#/dashboard');
      }
      catch (e) { stage.react('fail'); msg(esc(e.message)); shake(); }
    });
  };
  PA.forms.setup = (f) => {
    msg(''); const email = val(f, 'email').trim(); const name = val(f, 'name').trim(); const code = val(f, 'code').trim();
    PA.fieldErr(f, 'code', code ? '' : 'Enter the setup code.'); PA.fieldErr(f, 'name', name.length > 1 ? '' : 'Enter your name.'); PA.fieldErr(f, 'email', /.+@.+\..+/.test(email) ? '' : 'Enter a valid email.');
    const bad = !code || name.length < 2 || !/.+@.+\..+/.test(email) || mismatch(f); if (bad) return shake();
    PA.busy($('button[type=submit]', f), async () => {
      try { const d = await PA.post('/auth/setup', { code, name, email, password: val(f, 'password') }); PA.state.admin = { ...d.admin, must_change: false }; PA.toast('Owner account created. Welcome!'); PA.go('#/dashboard'); }
      catch (e) { msg(esc(e.message)); shake(); }
    });
  };
  PA.forms.forgot = (f) => {
    msg(''); const email = val(f, 'email').trim(); if (!/.+@.+\..+/.test(email)) { PA.fieldErr(f, 'email', 'Enter a valid email.'); return shake(); } PA.fieldErr(f, 'email', '');
    PA.busy($('button[type=submit]', f), async () => {
      try { const d = await PA.post('/auth/forgot', { email }); msg(esc(d.message), 'ok'); f.querySelector('button[type=submit]').textContent = 'Send again'; }
      catch (e) { msg(esc(e.message)); }
    });
  };
  PA.forms.reset = (f) => {
    msg(''); if (mismatch(f)) return shake();
    PA.busy($('button[type=submit]', f), async () => {
      try { await PA.post('/auth/reset', { token: PA.parse().q.get('token'), password: val(f, 'password') }); PA.toast('Password updated. Sign in with your new password.'); PA.go('#/login'); }
      catch (e) { msg(esc(e.message)); shake(); }
    });
  };
  PA.forms['must-change'] = (f) => {
    msg(''); if (mismatch(f)) return shake();
    PA.busy($('button[type=submit]', f), async () => {
      try { await PA.post('/auth/change-password', { current: val(f, 'current'), password: val(f, 'password') }); PA.state.admin.must_change = false; PA.toast('Password saved'); PA.go('#/dashboard'); }
      catch (e) { msg(esc(e.message)); shake(); }
    });
  };

  document.addEventListener('input', (e) => {
    const i = e.target; if (!i.closest || !i.closest('.pls-authcard,.modal')) return;
    const m = document.querySelector(`[data-for="${i.id}"]`); if (!m) return;
    const s = i.value ? PA.score(i.value) : 0; m.dataset.s = s;
    const note = document.querySelector(`[data-note-for="${i.id}"]`);
    if (note) note.textContent = !i.value ? 'At least 10 characters, with a letter and a number.' : ['', 'Too weak — use 10+ characters with a letter and a number.', 'Okay. Longer is stronger.', 'Good.', 'Strong.'][s];
  });
})();
