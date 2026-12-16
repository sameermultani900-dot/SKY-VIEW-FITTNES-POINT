(() => {
'use strict';
const $ = id => document.getElementById(id);
const state = { mode:'admin', db:null, session:null, profile:null, members:[] };

function msg(text, kind='error') {
  const el=$('error'); if(el){el.textContent=text||'';el.dataset.kind=kind;}
}
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function dateLabel(v) {
  if(!v) return '—';
  const d=new Date(`${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-IN');
}
function today() {
  const d=new Date(); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function busy(formId, yes, label) {
  const b=$(formId)?.querySelector('button[type="submit"]');
  if(b){b.disabled=yes;b.textContent=yes?'Please wait…':label;}
}
function friendly(e){return [e?.message,e?.details,e?.hint,e?.code?`Code: ${e.code}`:''].filter(Boolean).join(' | ')||String(e||'Unknown error');}

function setMode(mode) {
  state.mode=mode;
  $('adminMode').classList.toggle('selected',mode==='admin');
  $('memberMode').classList.toggle('selected',mode==='member');
  $('identityLabel').childNodes[0].textContent=mode==='admin'?'Admin email':'Member ID';
  $('identity').type=mode==='admin'?'email':'text';
  $('identity').value=mode==='admin'?'sameermultani900@gmail.com':'';
  $('identity').placeholder=mode==='admin'?'Admin email':'SVFP001';
  $('loginHint').textContent=mode==='admin'?'Use your Supabase admin email and password.':'Use your Member ID and 4-digit PIN.';
  $('password').value=''; msg('');
}

async function invokeMemberAuth(body, token) {
  const {data,error}=await state.db.functions.invoke(
    window.SVFP_MEMBER_AUTH_FUNCTION || 'member-auth',
    {body, headers: token ? {Authorization:`Bearer ${token}`} : {}}
  );
  if(error) {
    let detail=friendly(error);
    try { if(error.context?.json) { const j=await error.context.json(); detail=j.error||j.message||detail; } } catch(_){}
    throw new Error(detail);
  }
  if(data?.error) throw new Error(data.error);
  return data;
}

async function getProfile(uid) {
  const {data,error}=await state.db.from('profiles').select('id,role,full_name,member_code').eq('id',uid).maybeSingle();
  if(error) throw new Error(`Profile read failed: ${friendly(error)}`);
  if(!data) throw new Error('Login successful, but public.profiles has no row for this Auth user.');
  if(!['admin','member'].includes(data.role)) throw new Error('Profile role must be admin or member.');
  return data;
}
async function enterApp(session) {
  state.session=session;
  try {
    state.profile=await getProfile(session.user.id);
    $('login').classList.add('hidden'); $('app').classList.remove('hidden');
    $('role').textContent=state.profile.role.toUpperCase();
    $('welcome').textContent=state.profile.full_name||state.profile.member_code||'Welcome';
    if(state.profile.role==='admin') {
      $('adminPanel').classList.remove('hidden'); $('memberPanel').classList.add('hidden');
      await adminLoad();
    } else {
      $('memberPanel').classList.remove('hidden'); $('adminPanel').classList.add('hidden');
      await memberLoad();
    }
    msg('');
  } catch(e) { msg(friendly(e)); }
}

async function adminLoad() {
  $('members').textContent='Loading…'; $('fees').textContent='Loading…'; $('attendance').textContent='Loading…'; $('plans').textContent='Loading…';
  const [m,f,a,p]=await Promise.all([
    state.db.from('profiles').select('id,full_name,member_code,role,created_at').eq('role','member').order('created_at',{ascending:false}),
    state.db.from('fees').select('member_id,amount,paid_on,due_on').order('due_on',{ascending:false}).limit(200),
    state.db.from('attendance').select('member_id,attended_on').order('attended_on',{ascending:false}).limit(200),
    state.db.from('plans').select('member_id,plan_type,plan_text,created_at').order('created_at',{ascending:false}).limit(200)
  ]);
  const failed=[m,f,a,p].find(x=>x.error);
  if(failed) throw new Error(`Dashboard load failed: ${friendly(failed.error)}`);
  state.members=m.data||[];
  const names=Object.fromEntries(state.members.map(x=>[x.id,x.full_name||x.member_code||x.id]));
  $('members').innerHTML=state.members.map(x=>`<div class="row"><b>${esc(x.full_name)}</b><small>Member ID: ${esc(x.member_code)}</small></div>`).join('')||'<p>No members added yet.</p>';
  const opts=state.members.map(x=>`<option value="${esc(x.id)}">${esc(x.full_name)} — ${esc(x.member_code)}</option>`).join('');
  $('feeMember').innerHTML=opts; $('planMember').innerHTML=opts;
  $('fees').innerHTML=(f.data||[]).map(x=>`<div class="row"><b>${esc(names[x.member_id]||x.member_id)}</b><small>₹${esc(x.amount)} · Due ${dateLabel(x.due_on)} · ${x.paid_on?'Paid '+dateLabel(x.paid_on):'Unpaid'}</small></div>`).join('')||'<p>No fee records.</p>';
  $('today').textContent=`Today: ${dateLabel(today())}`;
  $('attendance').innerHTML=(a.data||[]).map(x=>`<div class="row"><b>${esc(names[x.member_id]||x.member_id)}</b><small>${dateLabel(x.attended_on)}</small></div>`).join('')||'<p>No attendance records.</p>';
  $('plans').innerHTML=(p.data||[]).map(x=>`<div class="row"><b>${esc(names[x.member_id]||x.member_id)} · ${esc(x.plan_type)}</b><div class="plan">${esc(x.plan_text)}</div></div>`).join('')||'<p>No plans assigned.</p>';
}

async function createMember(e) {
  e.preventDefault(); msg(''); $('memberResult').textContent='';
  const full_name=$('memberName').value.trim(), pin=$('memberPin').value.trim();
  if(!full_name) return msg('Enter member full name.');
  if(!/^\d{4}$/.test(pin)) return msg('PIN exactly 4 digits ka hona chahiye.');
  if(!state.session?.access_token) return msg('Admin session missing. Please log out and log in again.');
  busy('memberForm',true,'＋ Create member');
  try {
    const result=await invokeMemberAuth({action:'create_member',full_name,pin},state.session.access_token);
    const code=result?.member?.member_code;
    if(!code) throw new Error('Member created response did not include Member ID. Check Edge Function response.');
    $('memberResult').textContent=`Member created successfully. Member ID: ${code}`;
    $('memberForm').reset();
    $('memberCodePreview').value='Auto generated after saving';
    await adminLoad();
    msg(`Member created: ${code}`,'success');
  } catch(e) { msg(`Create member failed: ${friendly(e)}`); }
  finally { busy('memberForm',false,'＋ Create member'); }
}

async function saveFee(e) {
  e.preventDefault(); msg('');
  try {
    const member_id=$('feeMember').value, amount=Number($('feeAmount').value), paid_on=$('paidOn').value, due_on=$('dueOn').value;
    if(!member_id||!amount||!paid_on||!due_on) throw new Error('Fill all fee fields.');
    const {error}=await state.db.from('fees').insert({member_id,amount,paid_on,due_on});
    if(error) throw error;
    msg('Fee payment saved.','success'); await adminLoad();
  } catch(e){msg(`Fee save failed: ${friendly(e)}`);}
}
async function savePlan(e) {
  e.preventDefault(); msg('');
  try {
    const member_id=$('planMember').value, plan_type=$('planType').value, plan_text=$('planText').value.trim();
    if(!member_id||!plan_text) throw new Error('Select a member and enter plan details.');
    const {error}=await state.db.from('plans').insert({member_id,plan_type,plan_text});
    if(error) throw error;
    $('planText').value=''; msg('Plan saved.','success'); await adminLoad();
  } catch(e){msg(`Plan save failed: ${friendly(e)}`);}
}
async function memberLoad() {
  const id=state.profile.id;
  const [f,p,a]=await Promise.all([
    state.db.from('fees').select('amount,paid_on,due_on').eq('member_id',id).order('due_on',{ascending:false}),
    state.db.from('plans').select('plan_type,plan_text,created_at').eq('member_id',id).order('created_at',{ascending:false}),
    state.db.from('attendance').select('attended_on').eq('member_id',id).order('attended_on',{ascending:false}).limit(100)
  ]);
  $('myProfile').innerHTML=`<b>${esc(state.profile.full_name)}</b><p>Member ID: ${esc(state.profile.member_code)}</p>`;
  $('myFees').innerHTML=f.error?esc(friendly(f.error)):(f.data||[]).map(x=>`<div class="row">₹${esc(x.amount)} · Due ${dateLabel(x.due_on)} · ${x.paid_on?'Paid':'Unpaid'}</div>`).join('')||'<p>No fee records.</p>';
  $('myPlans').innerHTML=p.error?esc(friendly(p.error)):(p.data||[]).map(x=>`<div class="row"><b>${esc(x.plan_type)}</b><div class="plan">${esc(x.plan_text)}</div></div>`).join('')||'<p>No plans assigned.</p>';
  $('myAttendance').innerHTML=a.error?esc(friendly(a.error)):(a.data||[]).map(x=>`<div class="row">${dateLabel(x.attended_on)}</div>`).join('')||'<p>No attendance yet.</p>';
}
async function markAttendance() {
  msg('');
  try {
    const {error}=await state.db.from('attendance').upsert({member_id:state.profile.id,attended_on:today()},{onConflict:'member_id,attended_on'});
    if(error) throw error;
    msg('Attendance marked for today.','success'); await memberLoad();
  } catch(e){msg(`Attendance failed: ${friendly(e)}`);}
}
async function login(e) {
  e.preventDefault(); msg('');
  const identity=$('identity').value.trim(), password=$('password').value;
  if(!identity||!password) return msg('Enter login ID and password / PIN.');
  busy('loginForm',true,'Login');
  try {
    if(state.mode==='admin') {
      const {data,error}=await state.db.auth.signInWithPassword({email:identity,password});
      if(error) throw error;
      await enterApp(data.session);
    } else {
      const result=await invokeMemberAuth({action:'login',member_id:identity,pin:password});
      if(!result?.token_hash) throw new Error('Member login did not return a session token.');
      const {data,error}=await state.db.auth.verifyOtp({token_hash:result.token_hash,type:'magiclink'});
      if(error) throw error;
      await enterApp(data.session);
    }
  } catch(e){msg(`Login failed: ${friendly(e)}`);}
  finally{busy('loginForm',false,'Login');}
}
async function logout() {
  try { await state.db.auth.signOut(); } catch(_){}
  state.session=null;state.profile=null;
  $('app').classList.add('hidden');$('login').classList.remove('hidden');$('password').value='';
  msg('Logged out.','success');
}
function init() {
  const required=['error','adminMode','memberMode','identityLabel','identity','loginHint','loginForm','password','login','app','role','welcome','adminPanel','memberPanel','members','fees','attendance','myProfile','myFees','myPlans','myAttendance','logout','memberForm','memberName','memberPin','memberCodePreview','feeForm','planForm','markAttendance'];
  const missing=required.filter(id=>!$(id));
  if(missing.length){msg(`App HTML missing: ${missing.join(', ')}`);return;}
  const lib=window.supabase, url=window.SVFP_SUPABASE_URL, key=window.SVFP_SUPABASE_PUBLISHABLE_KEY;
  if(!lib?.createClient||!url||!key){msg('Supabase setup missing. Check config.js and Supabase JS script.');return;}
  state.db=lib.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  $('adminMode').addEventListener('click',()=>setMode('admin'));
  $('memberMode').addEventListener('click',()=>setMode('member'));
  $('loginForm').addEventListener('submit',login);
  $('memberForm').addEventListener('submit',createMember);
  $('feeForm').addEventListener('submit',saveFee);
  $('planForm').addEventListener('submit',savePlan);
  $('markAttendance').addEventListener('click',markAttendance);
  $('logout').addEventListener('click',logout);
  document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{
    document.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x===b));
    ['membersPage','feesPage','attendancePage','plansPage'].forEach(id=>$(id).classList.toggle('hidden',id!==b.dataset.page));
  }));
  setMode('admin');
  state.db.auth.getSession().then(({data,error})=>{
    if(error) msg(friendly(error)); else if(data.session) enterApp(data.session);
  });
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true}); else init();
})();