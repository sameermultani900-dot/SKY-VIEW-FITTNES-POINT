
(() => {
"use strict";

const $ = id => document.getElementById(id);
const state = { client:null, session:null, profile:null, mode:"admin", members:[] };

const URL = window.SVFP_SUPABASE_URL;
const KEY = window.SVFP_SUPABASE_PUBLISHABLE_KEY;
const FUNCTION_URL = URL + "/functions/v1/member-auth";

function msg(t,kind="error") {
  $("error").textContent = t || "";
  $("error").dataset.kind = kind;
}
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g,c=>({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;',"'" :"&#39;"
  })[c]);
}
function dateNow() {
  const d=new Date();
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function dateFmt(v) {
  return v ? new Date(v+"T00:00:00").toLocaleDateString("en-IN") : "—";
}
function err(e) { return e?.message || String(e); }

async function functionCall(payload, token) {
  const response=await fetch(FUNCTION_URL,{
    method:"POST",
    headers:{
      "Content-Type":"application/json",
      "apikey":KEY,
      "Authorization":"Bearer "+(token || KEY)
    },
    body:JSON.stringify(payload)
  });
  const data=await response.json();
  if(!response.ok || data.error) throw new Error(data.error || "Function request failed");
  return data;
}

function setMode(mode) {
  state.mode=mode;
  $("adminMode").classList.toggle("selected",mode==="admin");
  $("memberMode").classList.toggle("selected",mode==="member");
  $("identityLabel").childNodes[0].textContent=mode==="admin"?"Admin email":"Member ID";
  $("identity").type=mode==="admin"?"email":"text";
  $("identity").value=mode==="admin"?"":"";
  $("identity").placeholder=mode==="admin"?"Admin email":"SKY001";
  $("password").value="";
  $("loginHint").textContent=mode==="admin"
    ?"Login using your Supabase admin email and password."
    :"Login using your Member ID and PIN.";
  msg("");
}

async function loadProfile(uid) {
  const {data,error}=await state.client.from("profiles")
    .select("id,role,full_name,member_code")
    .eq("id",uid).maybeSingle();
  if(error) throw error;
  if(!data) throw new Error("Profile not found. Check profiles table and RLS.");
  if(!["admin","member"].includes(data.role)) throw new Error("Invalid profile role.");
  return data;
}

async function enterApp(session) {
  state.session=session;
  state.profile=await loadProfile(session.user.id);
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("role").textContent=state.profile.role.toUpperCase();
  $("welcome").textContent=state.profile.full_name || "Welcome";

  if(state.profile.role==="admin") {
    $("adminPanel").classList.remove("hidden");
    $("memberPanel").classList.add("hidden");
    await loadAdmin();
  } else {
    $("memberPanel").classList.remove("hidden");
    $("adminPanel").classList.add("hidden");
    await loadMember();
  }
}

async function handleLogin(e) {
  e.preventDefault();
  msg("");
  const identity=$("identity").value.trim();
  const password=$("password").value;
  if(!identity || !password) return msg("Enter login details.");

  const button=$("loginForm").querySelector("button[type=submit]");
  button.disabled=true;
  try {
    if(state.mode==="admin") {
      const {data,error}=await state.client.auth.signInWithPassword({
        email:identity,password
      });
      if(error) throw error;
      await enterApp(data.session);
    } else {
      const result=await functionCall({
        action:"login",member_id:identity,pin:password
      });
      const {data,error}=await state.client.auth.verifyOtp({
        token_hash:result.token_hash,type:"magiclink"
      });
      if(error) throw error;
      await enterApp(data.session);
    }
  } catch(e) {
    msg("Login failed: "+err(e));
  } finally {
    button.disabled=false;
  }
}

async function loadAdmin() {
  $("members").textContent="Loading...";
  const [p,f,a]=await Promise.all([
    state.client.from("profiles")
      .select("id,full_name,member_code,role,created_at")
      .eq("role","member").order("created_at",{ascending:false}),
    state.client.from("fees")
      .select("member_id,amount,paid_on,due_on").order("due_on"),
    state.client.from("attendance")
      .select("member_id,attended_on").eq("attended_on",dateNow())
  ]);
  for(const r of [p,f,a]) if(r.error) throw r.error;

  state.members=p.data || [];
  const names=Object.fromEntries(state.members.map(m=>[
    m.id,m.full_name || m.member_code
  ]));

  $("total").textContent=state.members.length;
  $("present").textContent=(a.data||[]).length;
  $("feeCount").textContent=(f.data||[]).length;

  $("members").innerHTML=state.members.map(m=>`
    <div class="row">
      <div class="rowmain"><b>${esc(m.full_name)}</b>
      <small>${esc(m.member_code||"No ID")}</small></div>
      <button class="outline" data-attend="${esc(m.id)}">Present</button>
    </div>`).join("") || "<p>No members yet.</p>";

  $("fees").innerHTML=(f.data||[]).map(x=>`
    <div class="row"><div class="rowmain">
    <b>${esc(names[x.member_id]||x.member_id)}</b>
    <small>₹${esc(x.amount)} · Due ${dateFmt(x.due_on)} · ${x.paid_on?"Paid":"Unpaid"}</small>
    </div>
    ${!x.paid_on?`<button class="outline" data-paid="${esc(x.member_id)}" data-amount="${esc(x.amount)}">Mark paid</button>`:""}
    </div>`).join("") || "<p>No fee records.</p>";

  $("attendance").innerHTML=(a.data||[]).map(x=>`
    <div class="row">${esc(names[x.member_id]||x.member_id)} · Present</div>
  `).join("") || "<p>No attendance today.</p>";

  $("planMember").innerHTML=state.members.map(m=>`
    <option value="${esc(m.id)}">${esc(m.full_name)} (${esc(m.member_code)})</option>
  `).join("");
}

async function createMember(e) {
  e.preventDefault();
  const name=$("mName").value.trim();
  const pin=$("mPin").value;
  const fee=Number($("mFee").value);
  const due=$("mDue").value;
  if(!/^\d{4,8}$/.test(pin)) return msg("PIN must be 4 to 8 digits.");
  if(!name || !due || fee<0) return msg("Check member details.");

  try {
    const memberId="SKY"+Math.floor(100000+Math.random()*900000);
    const result=await functionCall({
      action:"create_member",
      full_name:name,
      member_id:memberId,
      pin
    },state.session.access_token);

    const member=result.member;
    const {error}=await state.client.from("fees").insert({
      member_id:member.id,amount:fee,due_on:due,paid_on:null
    });
    if(error) {
      $("newMemberResult").textContent=
        "Member created: "+memberId+". Initial fee record failed: "+err(error);
    } else {
      $("newMemberResult").textContent=
        "Member created successfully. ID: "+memberId+" | PIN: "+pin;
    }
    $("addMember").reset();
    $("mFee").value="600";
    await loadAdmin();
    msg("Member creation complete.","success");
  } catch(e) { msg("Create member failed: "+err(e)); }
}

async function markAttendance(id) {
  try {
    const {error}=await state.client.from("attendance").insert({
      member_id:id,attended_on:dateNow()
    });
    if(error) throw error;
    msg("Attendance saved.","success");
    await loadAdmin();
  } catch(e) { msg("Attendance failed: "+err(e)); }
}

async function markPaid(id,amount) {
  try {
    const {error}=await state.client.from("fees").insert({
      member_id:id,amount:Number(amount),paid_on:dateNow(),due_on:dateNow()
    });
    if(error) throw error;
    msg("Payment recorded.","success");
    await loadAdmin();
  } catch(e) { msg("Payment failed: "+err(e)); }
}

async function savePlan(e) {
  e.preventDefault();
  try {
    const {error}=await state.client.from("plans").insert({
      member_id:$("planMember").value,
      plan_type:$("planType").value,
      plan_text:$("planText").value.trim()
    });
    if(error) throw error;
    $("planText").value="";
    msg("Plan saved.","success");
  } catch(e) { msg("Plan save failed: "+err(e)); }
}

async function loadMember() {
  const id=state.profile.id;
  const [f,p,a]=await Promise.all([
    state.client.from("fees").select("amount,paid_on,due_on")
      .eq("member_id",id).order("due_on",{ascending:false}),
    state.client.from("plans").select("plan_type,plan_text,created_at")
      .eq("member_id",id).order("created_at",{ascending:false}),
    state.client.from("attendance").select("attended_on")
      .eq("member_id",id).order("attended_on",{ascending:false})
  ]);
  for(const r of [f,p,a]) if(r.error) throw r.error;

  $("myProfile").innerHTML=`<b>${esc(state.profile.full_name)}</b><p>Member ID: ${esc(state.profile.member_code)}</p>`;
  $("myFees").innerHTML=(f.data||[]).map(x=>`
    <div class="row">₹${esc(x.amount)} · Due ${dateFmt(x.due_on)} · ${x.paid_on?"Paid":"Unpaid"}</div>
  `).join("") || "<p>No fee records.</p>";
  $("myPlans").innerHTML=(p.data||[]).map(x=>`
    <div class="row"><b>${esc(x.plan_type)}</b><p>${esc(x.plan_text)}</p></div>
  `).join("") || "<p>No plans assigned.</p>";
  $("myAttendance").innerHTML=(a.data||[]).map(x=>`
    <div class="row">${dateFmt(x.attended_on)}</div>
  `).join("") || "<p>No attendance records.</p>";
}

async function logout() {
  await state.client.auth.signOut();
  state.session=null; state.profile=null;
  $("app").classList.add("hidden");
  $("login").classList.remove("hidden");
  $("password").value="";
  msg("");
}

function init() {
  if(!URL || !KEY || !window.supabase) {
    msg("Supabase config missing. Check config.js.");
    return;
  }
  state.client=window.supabase.createClient(URL,KEY,{
    auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
  });

  $("adminMode").onclick=()=>setMode("admin");
  $("memberMode").onclick=()=>setMode("member");
  $("loginForm").onsubmit=handleLogin;
  $("logout").onclick=logout;
  $("addMember").onsubmit=createMember;
  $("planForm").onsubmit=savePlan;

  document.querySelectorAll("[data-page]").forEach(b=>{
    b.onclick=()=>{
      document.querySelectorAll("[data-page]").forEach(x=>x.classList.remove("active"));
      b.classList.add("active");
      document.querySelectorAll("[id^='page-']").forEach(x=>x.classList.add("hidden"));
      $("page-"+b.dataset.page).classList.remove("hidden");
    };
  });

  $("members").addEventListener("click",e=>{
    const b=e.target.closest("[data-attend]");
    if(b) markAttendance(b.dataset.attend);
  });
  $("fees").addEventListener("click",e=>{
    const b=e.target.closest("[data-paid]");
    if(b) markPaid(b.dataset.paid,b.dataset.amount);
  });

  setMode("admin");
  state.client.auth.getSession().then(({data})=>{
    if(data.session) enterApp(data.session).catch(e=>msg(err(e)));
  });
}

document.readyState==="loading"
  ? document.addEventListener("DOMContentLoaded",init)
   if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .catch(error => console.error("Service Worker:", error));
  });
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .catch(error => console.error("Service Worker:", error));
  });
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .catch(error => console.error("Service Worker:", error));
  });
 if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .catch(error => console.error("Service Worker:", error));
  });
 } : init();
})();
                             
