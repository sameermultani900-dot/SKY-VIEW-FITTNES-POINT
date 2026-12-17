
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const state = { mode: 'admin', client: null, session: null, profile: null };

  const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  function message(text = '', kind = 'error') {
    const el = $('error');
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind;
  }

  function busy(button, yes, label = 'Please wait…', normal = 'Submit') {
    if (!button) return;
    if (yes) {
      button.dataset.oldText = button.textContent;
      button.disabled = true;
      button.textContent = label;
    } else {
      button.disabled = false;
      button.textContent = button.dataset.oldText || normal;
      delete button.dataset.oldText;
    }
  }

  const errText = (e) =>
    [e?.message, e?.code, e?.details, e?.hint].filter(Boolean).join(' | ') || 'Unknown error';

  const today = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 10);
  };

  const dateText = (v) =>
    v ? new Date(`${v}T00:00:00`).toLocaleDateString('en-IN') : '—';

  function setMode(mode) {
    state.mode = mode;
    $('adminMode').classList.toggle('selected', mode === 'admin');
    $('memberMode').classList.toggle('selected', mode === 'member');
    $('identityLabel').childNodes[0].textContent =
      mode === 'admin' ? 'Admin email' : 'Member ID';
    $('identity').type = mode === 'admin' ? 'email' : 'text';
    $('identity').value = '';
    $('identity').placeholder = mode === 'admin' ? 'Admin email' : 'SVFP001';
    $('password').inputMode = mode === 'member' ? 'numeric' : 'text';
    $('loginHint').textContent = mode === 'admin'
      ? 'Use your Supabase admin email and password.'
      : 'Use your Member ID and 4-digit PIN.';
    message('');
  }

  async function loadProfile(userId) {
    const { data, error } = await state.client
      .from('profiles')
      .select('id, role, full_name, member_code')
      .eq('id', userId)
      .maybeSingle();

    if (error) throw new Error(`Profile load failed: ${errText(error)}`);
    if (!data) {
      throw new Error('Auth user का public.profiles में profile नहीं मिला। Admin ID जाँचें।');
    }
    if (!['admin', 'member'].includes(data.role)) {
      throw new Error(`Invalid profile role: ${data.role}`);
    }
    return data;
  }

  async function enterApp(session) {
    state.session = session;
    state.profile = await loadProfile(session.user.id);

    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');
    $('role').textContent = state.profile.role.toUpperCase();
    $('welcome').textContent =
      state.profile.full_name || state.profile.member_code || 'Welcome';

    $('adminPanel').classList.toggle('hidden', state.profile.role !== 'admin');
    $('memberPanel').classList.toggle('hidden', state.profile.role !== 'member');

    if (state.profile.role === 'admin') await loadAdmin();
    else await loadMember();
  }

  async function invokeMemberAuth(payload) {
    const token = state.session?.access_token;
    if (!token) throw new Error('Admin session expired. Please log in again.');

    const { data, error } = await state.client.functions.invoke(
      window.SVFP_MEMBER_AUTH_FUNCTION || 'member-auth',
      {
        body: payload,
        headers: { Authorization: `Bearer ${token}` }
      }
    );

    if (error) {
      let detail = error.message || 'Edge Function request failed';
      try {
        const context = error.context;
        if (context && typeof context.json === 'function') {
          const body = await context.json();
          if (body?.error) detail = body.error;
        }
      } catch (_) {}
      throw new Error(detail);
    }

    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function loadAdmin() {
    $('members').textContent = 'Loading members…';
    $('fees').textContent = 'Loading fees…';
    $('attendance').textContent = 'Loading attendance…';

    const [p, f, a] = await Promise.all([
      state.client.from('profiles')
        .select('id,full_name,member_code,role,created_at')
        .order('created_at', { ascending: false }),

      state.client.from('fees')
        .select('member_id,amount,paid_on,due_on')
        .order('due_on', { ascending: true }),

      state.client.from('attendance')
        .select('member_id,attended_on')
        .order('attended_on', { ascending: false })
        .limit(150)
    ]);

    const failed = [p, f, a].find(x => x.error);
    if (failed) {
      const msg = `Dashboard load error: ${errText(failed.error)}. Check table names and admin SELECT policies.`;
      $('members').textContent = msg;
      $('fees').textContent = msg;
      $('attendance').textContent = msg;
      return;
    }

    const profiles = p.data || [];
    const names = Object.fromEntries(
      profiles.map(x => [x.id, x.full_name || x.member_code || x.id])
    );

    $('members').innerHTML = profiles
      .filter(x => x.role === 'member')
      .map(x => `
        <div class="row">
          <div class="rowmain">
            <b>${escapeHTML(x.full_name)}</b>
            <small>${escapeHTML(x.member_code || 'No ID')}</small>
          </div>
        </div>
      `).join('') || '<p>No members yet.</p>';

    $('fees').innerHTML = (f.data || []).map(x => `
      <div class="row">
        <div class="rowmain">
          <b>${escapeHTML(names[x.member_id] || x.member_id)}</b>
          <small>₹${escapeHTML(x.amount)} · Due ${dateText(x.due_on)} ·
          ${x.paid_on ? `Paid ${dateText(x.paid_on)}` : 'Unpaid'}</small>
        </div>
      </div>
    `).join('') || '<p>No fee records.</p>';

    $('attendance').innerHTML = (a.data || []).map(x => `
      <div class="row">
        <div class="rowmain">
          <b>${escapeHTML(names[x.member_id] || x.member_id)}</b>
          <small>${dateText(x.attended_on)}</small>
        </div>
      </div>
    `).join('') || '<p>No attendance records.</p>';

    if ($('today')) $('today').textContent = `Today: ${dateText(today())}`;
  }

  async function loadMember() {
    const id = state.profile.id;

    const [f, p, a] = await Promise.all([
      state.client.from('fees')
        .select('amount,paid_on,due_on')
        .eq('member_id', id)
        .order('due_on', { ascending: false }),

      state.client.from('plans')
        .select('plan_type,plan_text,created_at')
        .eq('member_id', id)
        .order('created_at', { ascending: false }),

      state.client.from('attendance')
        .select('attended_on')
        .eq('member_id', id)
        .order('attended_on', { ascending: false })
        .limit(100)
    ]);

    $('myProfile').innerHTML = `
      <p><b>${escapeHTML(state.profile.full_name)}</b><br>
      Member ID: ${escapeHTML(state.profile.member_code || '—')}</p>
    `;

    $('myFees').innerHTML = f.error
      ? escapeHTML(errText(f.error))
      : (f.data || []).map(x => `
          <div class="row">
            <b>₹${escapeHTML(x.amount)}</b>
            <small>Due ${dateText(x.due_on)} ·
            ${x.paid_on ? `Paid ${dateText(x.paid_on)}` : 'Unpaid'}</small>
          </div>
        `).join('') || '<p>No fee records.</p>';

    $('myPlans').innerHTML = p.error
      ? escapeHTML(errText(p.error))
      : (p.data || []).map(x => `
          <div class="row">
            <b>${escapeHTML(x.plan_type)}</b>
            <div>${escapeHTML(x.plan_text)}</div>
          </div>
        `).join('') || '<p>No plans assigned.</p>';

    $('myAttendance').innerHTML = a.error
      ? escapeHTML(errText(a.error))
      : (a.data || []).map(x =>
          `<div class="row">${dateText(x.attended_on)}</div>`
        ).join('') || '<p>No attendance records.</p>';
  }

  async function handleLogin(event) {
    event.preventDefault();
    message('');

    const identity = $('identity').value.trim();
    const password = $('password').value;

    if (!identity || !password) return message('Enter your login details.');

    const button = $('loginForm').querySelector('button[type="submit"]');
    busy(button, true, 'Please wait…', 'Login');

    try {
      if (state.mode === 'admin') {
        const { data, error } = await state.client.auth.signInWithPassword({
          email: identity,
          password
        });

        if (error) throw error;
        await enterApp(data.session);

      } else {
        const result = await state.client.functions.invoke(
          window.SVFP_MEMBER_AUTH_FUNCTION || 'member-auth',
          {
            body: {
              action: 'login',
              member_id: identity.toUpperCase(),
              pin: password
            }
          }
        );

        if (result.error) throw new Error(result.error.message || 'Member login failed');
        if (result.data?.error) throw new Error(result.data.error);

        const { data, error } = await state.client.auth.verifyOtp({
          token_hash: result.data.token_hash,
          type: 'email'
        });

        if (error) throw error;
        await enterApp(data.session);
      }
    } catch (e) {
      message(`Login failed: ${errText(e)}`);
    } finally {
      busy(button, false, '', 'Login');
    }
  }

  async function createMember(event) {
    event.preventDefault();
    message('');

    $('memberResult').textContent = '';

    const fullName = $('memberName').value.trim();
    const pin = $('memberPin').value;

    if (!fullName) return message('Member name is required.');
    if (!/^\d{4}$/.test(pin)) return message('PIN must be exactly 4 digits.');

    const button = $('memberForm').querySelector('button[type="submit"]');
    busy(button, true, 'Please wait…', '＋ Create member');

    try {
      const result = await invokeMemberAuth({
        action: 'create_member',
        full_name: fullName,
        pin
      });

      if (!result?.success || !result.member?.member_code) {
        throw new Error('Server did not confirm member creation.');
      }

      $('memberResult').textContent =
        `Member created successfully: ${result.member.member_code} — ${result.member.full_name}`;
      $('memberResult').dataset.kind = 'success';

      $('memberForm').reset();
      await loadAdmin();
      message('Member created successfully.', 'success');

    } catch (e) {
      message(`Create member failed: ${errText(e)}`);
    } finally {
      busy(button, false, '', '＋ Create member');
    }
  }

  async function saveFee(event) {
    event.preventDefault();
    message('');

    const payload = {
      member_id: $('feeMember').value,
      amount: Number($('feeAmount').value),
      paid_on: $('paidOn').value || null,
      due_on: $('dueOn').value
    };

    if (!payload.member_id || !payload.amount || !payload.due_on) {
      return message('Fill all fee details.');
    }

    const { error } = await state.client.from('fees').insert(payload);
    if (error) return message(`Fee save failed: ${errText(error)}`);

    message('Fee saved.', 'success');
    await loadAdmin();
  }

  async function savePlan(event) {
    event.preventDefault();
    message('');

    const payload = {
      member_id: $('planMember').value,
      plan_type: $('planType').value,
      plan_text: $('planText').value.trim()
    };

    if (!payload.member_id || !payload.plan_text) {
      return message('Select member and enter plan details.');
    }

    const { error } = await state.client.from('plans').insert(payload);
    if (error) return message(`Plan save failed: ${errText(error)}`);

    $('planText').value = '';
    message('Plan saved.', 'success');
    await loadAdmin();
  }

  async function markAttendance() {
    message('');

    const { error } = await state.client.from('attendance').upsert(
      { member_id: state.profile.id, attended_on: today() },
      { onConflict: 'member_id,attended_on' }
    );

    if (error) return message(`Attendance failed: ${errText(error)}`);

    message('Attendance marked for today.', 'success');
    await loadMember();
  }

  async function logout() {
    await state.client.auth.signOut();
    state.session = null;
    state.profile = null;

    $('app').classList.add('hidden');
    $('login').classList.remove('hidden');
    $('password').value = '';
    message('');
  }

  function wireNavigation() {
    document.querySelectorAll('[data-page]').forEach(button => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-page]').forEach(b =>
          b.classList.toggle('active', b === button)
        );

        ['membersPage', 'feesPage', 'attendancePage', 'plansPage'].forEach(id => {
          $(id).classList.toggle('hidden', id !== button.dataset.page);
        });
      });
    });
  }

  async function init() {
    const url = window.SVFP_SUPABASE_URL;
    const key = window.SVFP_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !key || !window.supabase?.createClient) {
      message('Supabase setup missing. Check config.js and Supabase JS script.');
      return;
    }

    state.client = window.supabase.createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });

    $('adminMode').addEventListener('click', () => setMode('admin'));
    $('memberMode').addEventListener('click', () => setMode('member'));
    $('loginForm').addEventListener('submit', handleLogin);
    $('memberForm').addEventListener('submit', createMember);
    $('feeForm').addEventListener('submit', saveFee);
    $('planForm').addEventListener('submit', savePlan);
    $('logout').addEventListener('click', logout);
    $('markAttendance')?.addEventListener('click', markAttendance);

    $('paidOn').value = today();
    $('dueOn').value = today();

    wireNavigation();
    setMode('admin');

    state.client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        state.session = null;
        state.profile = null;
      }

      if (event === 'SIGNED_IN' && session) {
        Promise.resolve().then(async () => {
          if (!state.profile) {
            try {
              await enterApp(session);
            } catch (e) {
              message(`Dashboard error: ${errText(e)}`);
            }
          }
        });
      }
    });

    const { data, error } = await state.client.auth.getSession();

    if (error) {
      message(`Session error: ${errText(error)}`);
    } else if (data.session) {
      try {
        await enterApp(data.session);
      } catch (e) {
        message(`Dashboard error: ${errText(e)}`);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
      
