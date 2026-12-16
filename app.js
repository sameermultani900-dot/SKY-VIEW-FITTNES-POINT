
(() => {
  'use strict';

  const $ = id => document.getElementById(id);

  const SUPABASE_FUNCTION_URL =
    'https://hvmbtlxuvlmlwkbcdtte.supabase.co/functions/v1/member-auth-';

  let mode = 'admin';
  let client = null;
  let session = null;
  let profile = null;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);

  function msg(text) {
    $('error').textContent = text || '';
  }

  function errorText(error) {
    if (!error) return 'Unknown error';
    return [
      error.message,
      error.code ? 'Code: ' + error.code : '',
      error.details || '',
      error.hint || ''
    ].filter(Boolean).join(' | ');
  }

  function setMode(m) {
    mode = m;

    $('adminMode').classList.toggle('selected', m === 'admin');
    $('memberMode').classList.toggle('selected', m === 'member');

    $('identityLabel').childNodes[0].textContent =
      m === 'admin' ? 'Admin email' : 'Member ID';

    $('identity').type = m === 'admin' ? 'email' : 'text';

    $('identity').value =
      m === 'admin' ? 'sameermultani900@gmail.com' : '';

    $('identity').placeholder =
      m === 'member' ? 'e.g. SKY001' : 'Admin email';

    $('loginHint').textContent =
      m === 'admin'
        ? 'Use your Supabase admin email and password.'
        : 'Use the Member ID and four-digit PIN issued by the gym admin.';

    $('password').value = '';
    msg('');
  }

  $('adminMode').onclick = () => setMode('admin');
  $('memberMode').onclick = () => setMode('member');

  async function getProfile(userId) {
    const { data, error } = await client
      .from('profiles')
      .select('id, role, full_name, member_code')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      throw new Error('Profile database error: ' + errorText(error));
    }

    if (!data) {
      throw new Error('Profile not found. Auth User ID: ' + userId);
    }

    if (!['admin', 'member'].includes(data.role)) {
      throw new Error('Invalid profile role: ' + data.role);
    }

    return data;
  }

  async function enter(s) {
    session = s;

    try {
      profile = await getProfile(s.user.id);
    } catch (error) {
      profile = null;
      msg(error.message);
      return;
    }

    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');

    $('role').textContent = profile.role.toUpperCase();

    $('welcome').textContent =
      profile.full_name || profile.member_code || 'Welcome';

    if (profile.role === 'admin') {
      $('adminPanel').classList.remove('hidden');
      $('memberPanel').classList.add('hidden');
      await adminLoad();
    } else {
      $('memberPanel').classList.remove('hidden');
      $('adminPanel').classList.add('hidden');
      await memberLoad();
    }
  }

  async function adminLoad() {
    $('members').textContent = 'Loading members...';
    $('fees').textContent = 'Loading fees...';
    $('attendance').textContent = 'Loading attendance...';

    const [p, f, a] = await Promise.all([
      client.from('profiles')
        .select('id, full_name, member_code, role')
        .order('created_at', { ascending: false }),

      client.from('fees')
        .select('member_id, amount, paid_on, due_on')
        .order('due_on'),

      client.from('attendance')
        .select('member_id, attended_on')
        .order('attended_on', { ascending: false })
        .limit(100)
    ]);

    const failed = [p, f, a].find(x => x.error);

    if (failed) {
      const error = errorText(failed.error);
      $('members').textContent = 'Database error: ' + error;
      $('fees').textContent = 'Database error: ' + error;
      $('attendance').textContent = 'Database error: ' + error;
      return;
    }

    const names = Object.fromEntries(
      (p.data || []).map(x => [
        x.id, x.full_name || x.member_code || x.id
      ])
    );

    $('members').innerHTML = (p.data || []).map(x => `
      <div class="row">
        <div class="rowmain">
          <b>${esc(x.full_name || 'Unnamed')}</b>
          <small>${esc(x.member_code || 'No ID')} · ${esc(x.role)}</small>
        </div>
      </div>
    `).join('') || '<p>No members found.</p>';

    $('fees').innerHTML = (f.data || []).map(x => `
      <div class="row">
        <div class="rowmain">
          <b>${esc(names[x.member_id] || x.member_id)}</b>
          <small>
            ₹${esc(x.amount)} · Due ${esc(x.due_on || '—')} ·
            ${x.paid_on ? 'Paid ' + esc(x.paid_on) : 'Unpaid'}
          </small>
        </div>
      </div>
    `).join('') || '<p>No fee records.</p>';

    $('attendance').innerHTML = (a.data || []).map(x => `
      <div class="row">
        <div class="rowmain">
          <b>${esc(names[x.member_id] || x.member_id)}</b>
          <small>${esc(x.attended_on || '—')}</small>
        </div>
      </div>
    `).join('') || '<p>No attendance records.</p>';
  }

  async function memberLoad() {
    const id = profile.id;

    const [f, p, a] = await Promise.all([
      client.from('fees')
        .select('amount, paid_on, due_on')
        .eq('member_id', id)
        .order('due_on', { ascending: false }),

      client.from('plans')
        .select('plan_type, plan_text, created_at')
        .eq('member_id', id)
        .order('created_at', { ascending: false }),

      client.from('attendance')
        .select('attended_on')
        .eq('member_id', id)
        .order('attended_on', { ascending: false })
        .limit(100)
    ]);

    $('myProfile').innerHTML = `
      <p>
        <b>${esc(profile.full_name || 'Member')}</b><br>
        Member ID: ${esc(profile.member_code || '—')}
      </p>
    `;

    $('myFees').innerHTML = f.error
      ? esc(errorText(f.error))
      : (f.data || []).map(x => `
        <div class="row">
          <div class="rowmain">
            <b>₹${esc(x.amount)}</b>
            <small>
              Due ${esc(x.due_on || '—')} ·
              ${x.paid_on ? 'Paid ' + esc(x.paid_on) : 'Unpaid'}
            </small>
          </div>
        </div>
      `).join('') || 'No fee records.';

    $('myPlans').innerHTML = p.error
      ? esc(errorText(p.error))
      : (p.data || []).map(x => `
        <div class="row">
          <div class="rowmain">
            <b>${esc(x.plan_type)}</b>
            <div class="plan">${esc(x.plan_text)}</div>
          </div>
        </div>
      `).join('') || 'No plans assigned.';

    $('myAttendance').innerHTML = a.error
      ? esc(errorText(a.error))
      : (a.data || []).map(x => `
        <div class="row">
          <div class="rowmain">${esc(x.attended_on)}</div>
        </div>
      `).join('') || 'No attendance records.';
  }

  async function memberLogin(memberCode, pin) {
    const response = await fetch(SUPABASE_FUNCTION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': window.SVFP_SUPABASE_PUBLISHABLE_KEY,
        'Authorization': 'Bearer ' + window.SVFP_SUPABASE_PUBLISHABLE_KEY
      },
      body: JSON.stringify({
        action: 'login',
        member_id: memberCode,
        pin: pin
      })
    });

    const result = await response.json();

    if (!response.ok || !result.success || !result.token_hash) {
      throw new Error(result.error || 'Member login failed.');
    }

    const { data, error } = await client.auth.verifyOtp({
      token_hash: result.token_hash,
      type: 'magiclink'
    });

    if (error) {
      throw new Error('Session verification failed: ' + errorText(error));
    }

    if (!data.session) {
      throw new Error('Login session was not created.');
    }

    await enter(data.session);
  }

  $('loginForm').onsubmit = async e => {
    e.preventDefault();
    msg('');

    if (!client) {
      msg('Supabase configuration is missing. Check config.js.');
      return;
    }

    const identity = $('identity').value.trim();
    const password = $('password').value;

    if (!identity || !password) {
      msg('Enter your Email/Member ID and Password/PIN.');
      return;
    }

    if (mode === 'member' && !/^\d{4}$/.test(password)) {
      msg('Member PIN must be exactly four digits.');
      return;
    }

    const button = $('loginForm').querySelector('button');
    button.disabled = true;
    button.textContent = 'Please wait...';

    try {
      if (mode === 'admin') {
        const { data, error } = await client.auth
          .signInWithPassword({
            email: identity,
            password
          });

        if (error) {
          msg('Login failed: ' + errorText(error));
          return;
        }

        await enter(data.session);
      } else {
        await memberLogin(identity, password);
      }
    } catch (error) {
      msg('Error: ' + error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Login';
    }
  };

  $('logout').onclick = async () => {
    if (client) {
      const { error } = await client.auth.signOut();
      if (error) msg('Logout error: ' + errorText(error));
    }

    session = null;
    profile = null;

    $('app').classList.add('hidden');
    $('login').classList.remove('hidden');
    $('password').value = '';

    msg('');
  };

  async function init() {
    const url = window.SVFP_SUPABASE_URL;
    const key = window.SVFP_SUPABASE_PUBLISHABLE_KEY;

    if (!window.supabase || !url || !key) {
      msg('Supabase configuration missing. Check config.js and Supabase library.');
      return;
    }

    try {
      client = window.supabase.createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
    } catch (error) {
      msg('Supabase initialization error: ' + error.message);
      return;
    }

    setMode('admin');

    const { data, error } = await client.auth.getSession();

    if (error) {
      msg('Session error: ' + errorText(error));
      return;
    }

    if (data.session) {
      await enter(data.session);
    }
  }

  init();
})();
async function createSkyViewMember(fullName, memberCode, pin) {
  const { data: { session } } = await client.auth.getSession();

  if (!session) {
    throw new Error("Admin login required");
  }

  const response = await fetch(SUPABASE_FUNCTION_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + session.access_token,
      "apikey": window.SUPABASE_ANON_KEY
    },
    body: JSON.stringify({
      action: "create_member",
      full_name: fullName,
      member_id: memberCode,
      pin: pin
    })
  });

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || "Member creation failed");
  }

  return result;
}
