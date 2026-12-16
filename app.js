(() => {
'use strict';
const $ = id => document.getElementById(id);
const state = { mode:'admin', db:null, session:null, profile:null, members:[] };
const today = () => { const d=new Date(); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const msg = (s,k='error') => { $('error').textContent=s||''; $('error').dataset.kind=k; };
const err = e => [e?.message,e?.code,e?.details,e?.hint].filter(Boolean).join(' | ') || 'Unknown error';
const dateLabel = d => d ? new Date(d+'T00:00:00').toLocaleDateString('en-IN') : '—';

function mode(m){
 state.mode=m;
 $('adminMode').classList.toggle('selected',m==='admin');
 $('memberMode').classList.toggle('selected',m==='member');
 $('identityLabel').childNodes[0].textContent=m==='admin'?'Admin email':'Member ID';
 $('identity').type=m==='admin'?'email':'text';
 $('identity').value=m==='admin'?'sameermultani900@gmail.com':'';
 $('identity').placeholder=m==='admin'?'Admin email':'e.g. SKY001';
 $('password').setAttribute('autocomplete',m==='admin'?'current-password':'off');
 $('loginHint').textContent=m==='admin'?'Use your Supabase admin email and password.':'Use your Member ID and 4-digit PIN.';
 msg('');
}
function busy(v){const b=$('loginForm').querySelector('button[type=submit]');b.disabled=v;b.textContent=v?'Please wait…':'Login';}

async function callMemberAuth(body, token){
 const {data,error}=await state.db.functions.invoke(window.SVFP_MEMBER_AUTH_FUNCTION||'member-auth',{body,headers:token?{Authorization:'Bearer '+token}:{}});
 if(error) throw new Error(error.message||'Member authentication function failed');
 if(data?.error) throw new Error(data.error);
 return data;
}
async function getProfile(uid){
 const {data,error}=await state.db.from('profiles').select('id,role,full_name,member_code').eq('id',uid).maybeSingle();
 if(error) throw new Error('Profile read failed: '+err(error));
 if(!data) throw new Error('Login successful, but public.profiles row is missing for this Auth user.');
 if(!['admin','member'].includes(data.role)) throw new Error('Profile role must be admin or member.');
 return data;
}
async function afterLogin(session){
 state.session=session;
 const p=await getProfile(session.user.id);
 state.profile=p;
 $('login').classList.add('hidden');$('app').classList.remove('hidden');
 $('role').textContent=p.role.toUpperCase();$('welcome').textContent=p.full_name||p.member_code||'Welcome';
 if(p.role==='admin'){ $('adminPanel').classList.remove('hidden');$('memberPanel').classList.add('hidden'); await adminLoad(); }
 else { $('memberPanel').classList.remove('hidden');$('adminPanel').classList.add('hidden'); await memberLoad(); }
}
async function login(e){
 e.preventDefault();msg('');
 const identity=$('identity').value.trim(), password=$('password').value;
 if(!identity||!password){msg('Enter your login details.');return;}
 busy(true);
 try{
  if(state.mode==='admin'){
   const {data,error}=await state.db.auth.signInWithPassword({email:identity,password});
   if(error) throw error;
   await afterLogin(data.session);
  }else{
   const result=await callMemberAuth({action:'login',member_id:identity,pin:password});
   if(!result.token_hash) throw new Error('Member login did not return a session token.');
   const {data,error}=await state.db.auth.verifyOtp({token_hash:result.token_hash,type:'magiclink'});
   if(error) throw error;
   await afterLogin(data.session);
  }
 }catch(e){msg('Login failed: '+err(e));}
 finally{busy(false);}
}
async function logout(){
 try{await state.db.auth.signOut();}catch(e){}
 state.session=null;state.profile=null;
 $('app').classList.add('hidden');$('login').classList.remove('hidden');$('password').value='';msg('Logged out.','success');
}
async function adminLoad(){
 const [m,f,a,p]=await Promise.all([
  state.db.from('profiles').select('id,full_name,member_code,role,created_at').eq('role','member').order('created_at',{ascending:false}),
  state.db.from('fees').select('member_id,amount,paid_on,due_on').order('due_on',{ascending:false}).limit(200),
  state.db.from('attendance').select('member_id,attended_on').order('attended_on',{ascending:false}).limit(200),
  state.db.from('plans').select('member_id,plan_type,plan_text,created_at').order('created_at',{ascending:false}).limit(200)
 ]);
 const failed=[m,f,a,p].find(x=>x.error); if(failed) throw new Error('Dashboard load failed: '+err(failed.error));
 state.members=m.data||[];
 const names=Object.fromEntries(state.members.map(x=>[x.id,x.full_name+' ('+x.member_code+')']));
 $('members').innerHTML=state.members.map(x=>`<div class="row"><b>${esc(x.full_name)}</b><small>${esc(x.member_code)}</small></div>`).join('')||'<p>No members added yet.</p>';
 const opts=state.members.map(x=>`<option value="${esc(x.id)}">${esc(x.full_name)} — ${esc(x.member_code)}</option>`).join('');
 $('feeMember').innerHTML=opts;$('planMember').innerHTML=opts;
 $('fees').innerHTML=(f.data||[]).map(x=>`<div class="row"><b>${esc(names[x.member_id]||x.member_id)}</b><small>₹${esc(x.amount)} · Due ${dateLabel(x.due_on)} · ${x.paid_on?'Paid '+dateLabel(x.paid_on):'Unpaid'}</small></div>`).join('')||'<p>No fee records.</p>';
 $('today').textContent='Today: '+dateLabel(today());
 $('attendance').innerHTML=(a.data||[]).map(x=>`<div class="row"><b>${esc(names[x.member_id]||x.member_id)}</b><small>${dateLabel(x.attended_on)}</small></div>`).join('')||'<p>No attendance yet.</p>';
 $('plans').innerHTML=(p.data||[]).map(x=>`<div class="row"><b>${esc(names[x.member_id]||x.member_id)} · ${esc(x.plan_type)}</b><div class="plan">${esc(x.plan_text)}</div></div>`).join('')||'<p>No plans assigned.</p>';
}
async function createMember(e){
 e.preventDefault();msg('');
 try{
  const result=await callMemberAuth({action:'create_member',full_name:$('memberName').value.trim(),member_id:$('memberCode').value.trim(),pin:$('memberPin').value},state.session.access_token);
  $('memberForm').reset();msg('Member created: '+result.member.member_code,'success');await adminLoad();
 }catch(e){msg('Create member failed: '+err(e));}
}
async function saveFee(e){
 e.preventDefault();msg('');
 try{
  const member_id=$('feeMember').value,amount=Number($('feeAmount').value),paid_on=$('paidOn').value,due_on=$('dueOn').value;
  if(!member_id||!paid_on||!due_on) throw new Error('Fill all fee fields.');
  const {error}=await state.db.from('fees').insert({member_id,amount,paid_on,due_on});
  if(error) throw error;
  msg('Fee payment saved.','success');await adminLoad();
 }catch(e){msg('Fee save failed: '+err(e));}
}
async function savePlan(e){
 e.preventDefault();msg('');
 try{
  const {error}=await state.db.from('plans').insert({member_id:$('planMember').value,plan_type:$('planType').value,plan_text:$('planText').value.trim()});
  if(error) throw error;
  $('planText').value='';msg('Plan saved.','success');await adminLoad();
 }catch(e){msg('Plan save failed: '+err(e));}
}
async function memberLoad(){
 const id=state.profile.id;
 const [f,p,a]=await Promise.all([
  state.db.from('fees').select('amount,paid_on,due_on').eq('member_id',id).order('due_on',{ascending:false}),
  state.db.from('plans').select('plan_type,plan_text,created_at').eq('member_id',id).order('created_at',{ascending:false}),
  state.db.from('attendance').select('attended_on').eq('member_id',id).order('attended_on',{ascending:false}).limit(100)
 ]);
 $('myProfile').innerHTML=`<b>${esc(state.profile.full_name)}</b><p>Member ID: ${esc(state.profile.member_code)}</p>`;
 $('myFees').innerHTML=f.error?esc(err(f.error)):(f.data||[]).map(x=>`<div class="row"><b>₹${esc(x.amount)}</b><small>Due ${dateLabel(x.due_on)} · ${x.paid_on?'Paid '+dateLabel(x.paid_on):'Unpaid'}</small></div>`).join('')||'<p>No fee records.</p>';
 $('myPlans').innerHTML=p.error?esc(err(p.error)):(p.data||[]).map(x=>`<div class="row"><b>${esc(x.plan_type)}</b><div class="plan">${esc(x.plan_text)}</div></div>`).join('')||'<p>No plans assigned.</p>';
 $('myAttendance').innerHTML=a.error?esc(err(a.error)):(a.data||[]).map(x=>`<div class="row">${dateLabel(x.attended_on)}</div>`).join('')||'<p>No attendance yet.</p>';
}
async function markAttendance(){
 msg('');
 try{
  const {error}=await state.db.from('attendance').upsert({member_id:state.profile.id,attended_on:today()},{onConflict:'member_id,attended_on'});
  if(error) throw error;
  msg('Attendance marked for today.','success');await memberLoad();
 }catch(e){msg('Attendance failed: '+err(e));}
}
function init(){
 const missing=['error','adminMode','memberMode','identityLabel','identity','loginHint','loginForm','password','login','app','role','welcome','adminPanel','memberPanel','members','fees','attendance','myProfile','myFees','myPlans','myAttendance','logout'].filter(x=>!$(x));
 if(missing.length){console.error('Missing HTML IDs:',missing);return;}
 const lib=window.supabase,url=window.SVFP_SUPABASE_URL,key=window.SVFP_SUPABASE_PUBLISHABLE_KEY;
 if(!lib?.createClient||!url||!key){msg('Supabase setup missing. Check config.js and Supabase CDN script.');return;}
 state.db=lib.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 $('adminMode').onclick=()=>mode('admin');$('memberMode').onclick=()=>mode('member');
 $('loginForm').onsubmit=login;$('logout').onclick=logout;
 $('memberForm').onsubmit=createMember;$('feeForm').onsubmit=saveFee;$('planForm').onsubmit=savePlan;$('markAttendance').onclick=markAttendance;
 document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x===b));
  ['membersPage','feesPage','attendancePage','plansPage'].forEach(id=>$(id).classList.toggle('hidden',id!==b.dataset.page));
 });
 $('paidOn').value=today();const due=new Date();due.setMonth(due.getMonth()+1);$('dueOn').value=new Date(due.getTime()-due.getTimezoneOffset()*60000).toISOString().slice(0,10);
 mode('admin');
 state.db.auth.getSession().then(({data,error})=>{if(error)msg(err(error));else if(data.session)afterLogin(data.session).catch(e=>msg('Dashboard error: '+err(e)));});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
