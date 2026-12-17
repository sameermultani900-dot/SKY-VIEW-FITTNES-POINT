
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const MEMBER_AUTH_FUNCTION = 'member-auth';

  const state = {
    mode: 'admin',
    client: null,
    session: null,
    profile: null
  };

  const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);

  function message(text = '', kind = 'error') {
    const el = $('error');
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind;
  }

  function busy(button, active, label = 'Please wait...', normal = 'Submit') {
    if (!button) return;
    button.disabled = active;
    button.textContent = active ? label : normal;
  }

  function errText(e) {
    return [
      e?.message,
      e?.code,
      e?.details,
      e?.hint
    ].filter(Boolean).join(' | ') || 'Unknown error';
  }

  function today() {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 10);
  }

  function dateText(value) {
    return value
      ? new Date(value + 'T00:00:00').toLocaleDateString('en-IN')
      : '—';
  }

  function setMode(mode) {
    state.mode = mode;

    $('adminMode').classList.toggle('selected', mode === 'admin');
    $('memberMode').classList.toggle('selected', mode === 'member');

    $('identityLabel').childNodes[0].textContent =
      mode === 'admin' ? 'Admin email' : 'Member ID';

    $('identity').type = mode === 'admin' ? 'email' : 'text';
    $('identity').value = '';
    $('identity').placeholder = mode === 'admin' ? 'Admin email' : 'SVFP001';

    $('password').value = '';
    $('password').inputMode = mode === 'member' ? 'numeric' : 'text';

    $('loginHint').textContent = mode === 'admin'
      ? 'Use your Supabase admin email and password.'
      : 'Use your Member ID and 4-digit PIN.';

    message('');
  }

  async function loadProfile(userId) {
    const { data, error } = await state.client
      .from('profiles')
      .select('id,role,full_name,member_code')
      .eq('id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Profile not found.');

    if (!['admin', 'member'].includes(data.role)) {
      throw new Error('Invalid account role.');
    }

    return data;
  }

  async function enterApp(session) {
    if (!session?.user?.id) {
      throw new Error('Login session not found. Please login again.');
    }

    state.session = session;
    state.profile = await loadProfile(session.user.id);

    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');

    $('role').textContent = state.profile.role.toUpperCase();
    $('welcome').textContent =
      state.profile.full_name || state.profile.member_code || 'Welcome';

    $('adminPanel').classList.toggle(
      'hidden',
      state.profile.role !== 'admin'
    );

    $('memberPanel').classList.toggle(
      'hidden',
      state.profile.role !== 'member'
    );

    if (state.profile.role === 'admin') {
      await loadAdmin();
    } else {
      await loadMember();
    }
  }

  async function invokeMemberAuth(payload) {
    if (!state.session?.access_token) {
      throw new Error('Admin session expired. Please login again.');
    }

    const { data, error } = await state.client.functions.invoke(
      MEMBER_AUTH_FUNCTION,
      {
        body: payload,
        headers: {
          Authorization: `Bearer ${state.session.access_token}`
        }
      }
    );

    if (error) {
      let detail = error.message || 'Edge Function failed';

      try {
        const body = await error.context?.json?.();
        if (body?.error) detail = body.error;
      } catch (_) {}

      throw new Error(detail);
    }

    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function loadAdmin() {
    $('members').textContent = 'Loading members...';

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
      const error = 'Dashboard error: ' + errText(failed.error);
      $('members').textContent = error;
      $('fees').textContent = error;
      $('attendance').textContent = error;
      return;
    }

    const profiles = p.data || [];
    const members = profiles.filter(x => x.role === 'member');

    const names = Object.fromEntries(
      profiles.map(x => [
        x.id,
        x.full_name || x.member_code || x.id
      ])
    );

    $('members').innerHTML = members.map(x => `
      <div class="row">
        <b>${escapeHTML(x.full_name)}</b>
        <small>${escapeHTML(x.member_code || 'No ID')}</small>
      </div>
    `).join('') || '<p>No members yet.</p>';

    const options = members.map(x => `
      <option value="${escapeHTML(x.id)}">
        ${escapeHTML(x.full_name)} (${escapeHTML(x.member_code || '')})
      </option>
    `).join('');

    $('feeMember').innerHTML =
      '<option value="">Select member</option>' + options;

    $('planMember').innerHTML =
      '<option value="">Select member</option>' + options;

    $('fees').innerHTML = (f.data || []).map(x => `
      <div class="row">
        <b>${escapeHTML(names[x.member_id] || x.member_id)}</b>
        <small>
          ₹${escapeHTML(x.amount)}
          · Due ${dateText(x.due_on)}
          · ${x.paid_on ? 'Paid ' + dateText(x.paid_on) : 'Unpaid'}
        </small>
      </div>
    `).join('') || '<p>No fee records.</p>';

    $('attendance').innerHTML = (a.data || []).map(x => `
      <div class="row">
        <b>${escapeHTML(names[x.member_id] || x.member_id)}</b>
        <small>${dateText(x.attended_on)}</small>
      </div>
    `).join('') || '<p>No attendance records.</p>';

    $('today').textContent = 'Today: ' + dateText(today());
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
    ]);

    $('myProfile').innerHTML = `
      <p>
        <b>${escapeHTML(state.profile.full_name)}</b><br>
        Member ID: ${escapeHTML(state.profile.member_code || '—')}
      </p>
    `;

    $('myFees').innerHTML = f.error
      ? escapeHTML(errText(f.error))
      : (f.data || []).map(x => `
        <div class="row">
          <b>₹${escapeHTML(x.amount)}</b>
          <small>
            Due ${dateText(x.due_on)} ·
            ${x.paid_on ? 'Paid ' + dateText(x.paid_on) : 'Unpaid'}
          </small>
        </div>
      `).join('') || '<p>No fee records.</p>';

    $('myPlans').innerHTML = p.error
      ? escapeHTML(errText(p.error))
      : (p.data || []).map(x => `
        <div class="row">
          <b>${escapeHTML(x.plan_type)}</b>
          <div class="plan">${escapeHTML(x.plan_text)}</div>
        </div>
      `).join('') || '<p>No plans assigned.</p>';

    $('myAttendance').innerHTML = a.error
      ? escapeHTML(errText(a.error))
      : (a.data || []).map(x => `
        <div class="row">${dateText(x.attended_on)}</div>
      `).join('') || '<p>No attendance records.</p>';
  }

  async function handleLogin(event) {
    event.preventDefault();
    message('');

    const identity = $('identity').value.trim();
    const password = $('password').value;

    if (!identity || !password) {
      return message('Enter your login details.');
    }

    const button = $('loginForm').querySelector(
      'button[type="submit"]'
    );

    busy(button, true, 'Please wait...', 'Login');

    try {
      if (state.mode === 'admin') {
        const { data, error } =
          await state.client.auth.signInWithPassword({
            email: identity,
            password
          });

        if (error) throw error;
        await enterApp(data.session);

      } else {
        const { data, error } =
          await state.client.functions.invoke(
            MEMBER_AUTH_FUNCTION,
            {
              body: {
                action: 'login',
                member_id: identity.toUpperCase(),
                pin: password
              }
            }
          );

        if (error) {
          let detail = error.message || 'Member login failed';
          try {
            const body = await error.context?.json?.();
            if (body?.error) detail = body.error;
          } catch (_) {}
          throw new Error(detail);
        }

        if (data?.error) throw new Error(data.error);

        if (!data?.token_hash) {
          throw new Error('Member login token missing.');
        }

        const result = await state.client.auth.verifyOtp({
          token_hash: data.token_hash,
          type: 'email'
        });

        if (result.error) throw result.error;
        await enterApp(result.data.session);
      }

    } catch (e) {
      message('Login failed: ' + errText(e));

    } finally {
      busy(button, false, '', 'Login');
    }
  }

  async function createMember(event) {
    event.preventDefault();
    message('');

    const form = $('memberForm');
    const resultBox = $('memberResult');
    const button = form.querySelector('button[type="submit"]');

    resultBox.textContent = '';

    const fullName = $('memberName').value.trim();
    const pin = $('memberPin').value;

    if (!fullName) {
      resultBox.textContent = 'Enter member name.';
      return;
    }

    if (!/^\d{4}$/.test(pin)) {
      resultBox.textContent = 'PIN must be exactly 4 digits.';
      return;
    }

    busy(button, true, 'Please wait...', '＋ Create member');
    resultBox.textContent = 'Creating member...';

    try {
      const result = await invokeMemberAuth({
        action: 'create_member',
        full_name: fullName,
        pin
      });

      if (!result?.success || !result.member?.member_code) {
        throw new Error('Server did not confirm member creation.');
      }

      resultBox.dataset.kind = 'success';
      resultBox.textContent =
        `Member created: ${result.member.member_code} — ${result.member.full_name}`;

      form.reset();
      await loadAdmin();

      message('Member created successfully.', 'success');

    } catch (e) {
      console.error('Create Member Error:', e);

      resultBox.dataset.kind = 'error';
      resultBox.textContent = 'Create failed: ' + errText(e);

      message('Create failed: ' + errText(e));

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

    const button = $('feeForm').querySelector('button[type="submit"]');
    busy(button, true, 'Saving...', 'Save fee payment');

    try {
      const { error } = await state.client.from('fees').insert(payload);
      if (error) throw error;

      message('Fee saved successfully.', 'success');
      await loadAdmin();

    } catch (e) {
      message('Fee save failed: ' + errText(e));

    } finally {
      busy(button, false, '', 'Save fee payment');
    }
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

    const button = $('planForm').querySelector('button[type="submit"]');
    busy(button, true, 'Saving...', 'Save plan');

    try {
      const { error } = await state.client.from('plans').insert(payload);
      if (error) throw error;

      $('planText').value = '';
      message('Plan saved successfully.', 'success');
      await loadAdmin();

    } catch (e) {
      message('Plan save failed: ' + errText(e));

    } finally {
      busy(button, false, '', 'Save plan');
    }
  }

  async function markAttendance() {
    message('');

    const button = $('markAttendance');
    busy(button, true, 'Marking...', 'Mark present today');

    try {
      const { error } = await state.client.from('attendance').upsert(
        {
          member_id: state.profile.id,
          attended_on: today()
        },
        {
          onConflict: 'member_id,attended_on'
        }
      );

      if (error) throw error;

      message('Attendance marked for today.', 'success');
      await loadMember();

    } catch (e) {
      message('Attendance failed: ' + errText(e));

    } finally {
      busy(button, false, '', 'Mark present today');
    }
  }

  async function logout() {
    try {
      await state.client.auth.signOut();
    } catch (e) {
      console.error('Logout error:', e);
    }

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
        document.querySelectorAll('[data-page]').forEach(b => {
          b.classList.toggle('active', b === button);
        });

        [
          'membersPage',
          'feesPage',
          'attendancePage',
          'plansPage'
        ].forEach(id => {
          $(id).classList.toggle(
            'hidden',
            id !== button.dataset.page
          );
        });
      });
    });
  }

  async function init() {
    const url = window.SVFP_SUPABASE_URL;
    const key = window.SVFP_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !key || !window.supabase?.createClient) {
      message('Supabase configuration missing. Check config.js.');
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
    $('markAttendance').addEventListener('click', markAttendance);

    $('paidOn').value = today();
    $('dueOn').value = today();

    wireNavigation();
    setMode('admin');

    const { data, error } = await state.client.auth.getSession();

    if (error) {
      message('Session error: ' + errText(error));

    } else if (data.session) {
      try {
        await enterApp(data.session);
      } catch (e) {
        message('Dashboard error: ' + errText(e));
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
