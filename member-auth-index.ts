import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const encoder = new TextEncoder();
const ITERATIONS = 150000;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

function toBase64(bytes: Uint8Array): string {
  let binary = ""; for (const b of bytes) binary += String.fromCharCode(b); return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}
async function hashPin(pin: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name:"PBKDF2", salt, iterations:ITERATIONS, hash:"SHA-256" }, key, 256);
  return toBase64(new Uint8Array(bits));
}
async function verifyPin(pin: string, stored: string) {
  const parts=stored.split("$");
  if(parts.length!==4||parts[0]!=="pbkdf2"||Number(parts[1])!==ITERATIONS) return false;
  const a=encoder.encode(await hashPin(pin,fromBase64(parts[2]))), b=encoder.encode(parts[3]);
  if(a.length!==b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff|=a[i]^b[i]; return diff===0;
}
async function createPinHash(pin:string) {
  const salt=crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${toBase64(salt)}$${await hashPin(pin,salt)}`;
}
function randomPassword() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
}
async function nextMemberCode(db:any) {
  const {data,error}=await db.from("profiles").select("member_code").eq("role","member");
  if(error) throw new Error(`Could not generate Member ID: ${error.message}`);
  let max=0;
  for(const row of data||[]) {
    const match=String(row.member_code||"").match(/^SVFP(\d+)$/i);
    if(match) max=Math.max(max,Number(match[1]));
  }
  return `SVFP${String(max+1).padStart(3,"0")}`;
}

Deno.serve(async req=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
  if(req.method!=="POST") return json({error:"POST required"},405);
  try {
    const url=Deno.env.get("SUPABASE_URL"), serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!serviceKey) return json({error:"Server configuration missing"},500);
    const db=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const body=await req.json(), action=String(body.action||"");

    if(action==="create_member"||action==="set_pin") {
      const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
      if(!token) return json({error:"Admin login required. Please log in again."},401);
      const {data:authData,error:authError}=await db.auth.getUser(token);
      if(authError||!authData.user) return json({error:"Invalid admin session. Log out and log in again."},401);
      const {data:admin,error:adminError}=await db.from("profiles").select("role").eq("id",authData.user.id).maybeSingle();
      if(adminError||admin?.role!=="admin") return json({error:"Admin access required."},403);

      if(action==="create_member") {
        const fullName=String(body.full_name||"").trim(), pin=String(body.pin||"");
        if(!fullName||!/^\d{4}$/.test(pin)) return json({error:"Full name and exactly four-digit PIN are required."},400);
        const memberCode=await nextMemberCode(db);
        const email=`${memberCode.toLowerCase()}@members.skyview.invalid`;
        const {data:created,error:createError}=await db.auth.admin.createUser({
          email,password:randomPassword(),email_confirm:true,
          user_metadata:{full_name:fullName,member_code:memberCode}
        });
        if(createError||!created.user) return json({error:createError?.message||"Could not create member login."},500);
        const memberId=created.user.id;
        const {error:profileError}=await db.from("profiles").insert({id:memberId,full_name:fullName,member_code:memberCode,role:"member"});
        if(profileError) {
          await db.auth.admin.deleteUser(memberId);
          return json({error:`Could not save member profile: ${profileError.message}`},500);
        }
        const {error:pinError}=await db.from("member_pin_auth").insert({
          member_id:memberId,pin_hash:await createPinHash(pin),failed_attempts:0,locked_until:null,updated_at:new Date().toISOString()
        });
        if(pinError) {
          await db.from("profiles").delete().eq("id",memberId);
          await db.auth.admin.deleteUser(memberId);
          return json({error:`Could not save member PIN: ${pinError.message}`},500);
        }
        return json({success:true,message:"Member created",member:{id:memberId,full_name:fullName,member_code:memberCode}});
      }

      const memberCode=String(body.member_id||"").trim(), pin=String(body.pin||"");
      if(!memberCode||!/^\d{4}$/.test(pin)) return json({error:"Member ID and four-digit PIN required."},400);
      const {data:profile,error:profileError}=await db.from("profiles").select("id,role").eq("member_code",memberCode).eq("role","member").maybeSingle();
      if(profileError||!profile) return json({error:"Member not found."},404);
      const pinHash=await createPinHash(pin);
      const {error:saveError}=await db.from("member_pin_auth").upsert({
        member_id:profile.id,pin_hash:pinHash,failed_attempts:0,locked_until:null,updated_at:new Date().toISOString()
      },{onConflict:"member_id"});
      if(saveError) return json({error:`Could not save PIN: ${saveError.message}`},500);
      return json({success:true,message:"PIN saved"});
    }

    if(action!=="login") return json({error:"Invalid action"},400);
    const memberCode=String(body.member_id||"").trim(), pin=String(body.pin||"");
    if(!memberCode||!/^\d{4}$/.test(pin)) return json({error:"Enter Member ID and four-digit PIN."},400);
    const {data:profile}=await db.from("profiles").select("id,full_name,member_code,role").eq("member_code",memberCode).eq("role","member").maybeSingle();
    if(!profile) return json({error:"Invalid Member ID or PIN."},401);
    const {data:record}=await db.from("member_pin_auth").select("pin_hash,failed_attempts,locked_until").eq("member_id",profile.id).maybeSingle();
    if(!record) return json({error:"PIN not configured."},401);
    if(record.locked_until&&new Date(record.locked_until).getTime()>Date.now()) return json({error:"Too many attempts. Try again later."},429);
    const valid=await verifyPin(pin,record.pin_hash);
    if(!valid) {
      const attempts=(record.failed_attempts||0)+1;
      const lockedUntil=attempts>=MAX_FAILURES?new Date(Date.now()+LOCK_MINUTES*60000).toISOString():null;
      await db.from("member_pin_auth").update({failed_attempts:lockedUntil?0:attempts,locked_until:lockedUntil,updated_at:new Date().toISOString()}).eq("member_id",profile.id);
      return json({error:"Invalid Member ID or PIN."},401);
    }
    const {data:authUser,error:userError}=await db.auth.admin.getUserById(profile.id);
    if(userError||!authUser.user?.email) return json({error:"Member Auth account is not configured."},500);
    const {data:link,error:linkError}=await db.auth.admin.generateLink({type:"magiclink",email:authUser.user.email});
    if(linkError||!link.properties?.hashed_token) return json({error:"Could not create login session."},500);
    await db.from("member_pin_auth").update({failed_attempts:0,locked_until:null,updated_at:new Date().toISOString()}).eq("member_id",profile.id);
    return json({success:true,token_hash:link.properties.hashed_token,member:{id:profile.id,full_name:profile.full_name,member_code:profile.member_code}});
  } catch(error) {
    console.error("member-auth error:",error);
    return json({error:error instanceof Error?error.message:"Internal server error"},500);
  }
});
