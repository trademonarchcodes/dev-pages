import { json } from "../../_lib/billing.js";
import { requirePartnerAdmin, logPartner, sha256Hex, originAllowed } from "../../_lib/partner.js";

async function findMemberByEmail(env,email) {
 const key=env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key||!env.SUPABASE_URL)return {error:"Member search is not configured. Add the Supabase service-role key as SUPABASE_SERVICE_ROLE_KEY in the DEVPAGES Pages environment."};
 const url=env.SUPABASE_URL.replace(/\/$/,"")+"/auth/v1/admin/users?page=1&per_page=1000";
 const response=await fetch(url,{headers:{apikey:key,Authorization:"Bearer "+key,Accept:"application/json"}});
 const data=await response.json();
 if(!response.ok)return {error:"Could not search DEVPAGES members. Check the Supabase admin API configuration."};
 const users=Array.isArray(data.users)?data.users:[];
 const user=users.find(x=>String(x.email||"").toLowerCase()===email);
 return user?{member:{user_id:user.id,email:user.email,created_at:user.created_at,email_confirmed_at:user.email_confirmed_at}}:{error:"No DEVPAGES member was found with that email address."};
}

export async function onRequestGet({request,env}) {
 const admin=await requirePartnerAdmin(request,env); if(!admin)return json({error:"Administrator access required."},403);
 const url=new URL(request.url),memberEmail=String(url.searchParams.get("member_email")||"").trim().toLowerCase();
 if(memberEmail) {
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(memberEmail))return json({error:"Enter a valid member email address."},400);
  const found=await findMemberByEmail(env,memberEmail);
  return found.error?json({error:found.error},found.error.startsWith("Member search")?503:404):json(found);
 }
 const [rows,notifications,invitations]=await Promise.all([
  env.DB.prepare("SELECT p.* FROM partner_profiles p ORDER BY p.created_at DESC LIMIT 500").all(),
  env.DB.prepare("SELECT id,event_type,payload_json,read_at,created_at FROM partner_notifications WHERE recipient_user_id=? ORDER BY created_at DESC LIMIT 100").bind(admin.email.toLowerCase()).all(),
  env.DB.prepare("SELECT id,label,fee_waived,max_uses,uses_count,expires_at,revoked_at,created_at FROM partner_invitations ORDER BY created_at DESC LIMIT 30").all()
 ]);
 return json({partners:rows.results||[],notifications:notifications.results||[],invitations:invitations.results||[]});
}
export async function onRequestPost({request,env}) {
 if(!originAllowed(request))return json({error:"Request origin rejected."},403);
 const admin=await requirePartnerAdmin(request,env); if(!admin)return json({error:"Administrator access required."},403);
 try {
  const b=await request.json();
  if(b.action==="create_invite") {
   const token=[...crypto.getRandomValues(new Uint8Array(24))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const id=crypto.randomUUID(),max=Number(b.max_uses);
   if(!Number.isInteger(max)||max<1||max>1000)return json({error:"Maximum uses must be a whole number between 1 and 1,000."},400);
   const label=String(b.label||"Personal invitation").trim().slice(0,100)||"Personal invitation";
   let expiresAt=null;
   if(b.expires_at) {
    const parsed=new Date(b.expires_at);
    if(!Number.isFinite(parsed.getTime())||parsed.getTime()<=Date.now())return json({error:"Invitation expiry must be a valid future date and time."},400);
    expiresAt=parsed.toISOString();
   }
   await env.DB.prepare("INSERT INTO partner_invitations(id,token_hash,label,fee_waived,max_uses,expires_at,created_by) VALUES(?,?,?,?,?,?,?)")
    .bind(id,await sha256Hex(token),label,1,max,expiresAt,admin.id).run();
   await logPartner(env,admin,"invitation_created",{id,label,fee_waived:true,max_uses:max,expires_at:expiresAt},null,null,"admin");
   return json({success:true,id,label,max_uses:max,expires_at:expiresAt,invite_url:new URL("/partner-apply.html?partner_invite="+token,request.url).toString()});
  }
  if(b.action==="revoke_invite") {
   const id=String(b.invitation_id||"").trim();
   if(!id)return json({error:"Invitation ID is required."},400);
   const result=await env.DB.prepare("UPDATE partner_invitations SET revoked_at=CURRENT_TIMESTAMP WHERE id=? AND revoked_at IS NULL").bind(id).run();
   if(!result.meta?.changes)return json({error:"Invitation not found or already revoked."},404);
   await logPartner(env,admin,"invitation_revoked",{id},null,null,"admin");
   return json({success:true});
  }
  if(b.action==="grant_access") {
   const userId=String(b.user_id||"").trim(),email=String(b.email||"").trim().toLowerCase();
   const feeStatus=["paid","unpaid"].includes(b.fee_status)?b.fee_status:"unpaid";
   if(!userId||!/^[-a-f0-9]{20,}$/i.test(userId)||!/^\S+@\S+\.\S+$/.test(email))return json({error:"Select a valid DEVPAGES member before granting access."},400);
   await env.DB.prepare("INSERT INTO partner_profiles(user_id,email,status,fee_status,fee_usd_cents,admin_granted,approved_by,approved_at) VALUES(?,?,'approved',?,1000,1,?,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,status='approved',fee_status=excluded.fee_status,admin_granted=1,approved_by=excluded.approved_by,approved_at=CURRENT_TIMESTAMP,suspended_reason=NULL,updated_at=CURRENT_TIMESTAMP")
    .bind(userId,email,feeStatus,admin.id).run();
   await env.DB.prepare("INSERT INTO partner_notifications(id,recipient_user_id,event_type,payload_json) VALUES(?,?,?,?)")
    .bind(crypto.randomUUID(),userId,"partner_admin_granted",JSON.stringify({fee_status:feeStatus})).run();
   await logPartner(env,admin,"partner_admin_granted",{user_id:userId,email,fee_status:feeStatus,admin_granted:true},userId,null,"admin");
   return json({success:true,status:"approved",fee_status:feeStatus,admin_granted:true});
  }
  const userId=String(b.user_id||"").trim(); if(!userId)return json({error:"Partner user ID is required."},400);
  if(b.action==="set_fee_status") {
   const feeStatus=String(b.fee_status||"");
   if(!["paid","unpaid"].includes(feeStatus))return json({error:"Payment status must be Paid or Unpaid."},400);
   const result=await env.DB.prepare("UPDATE partner_profiles SET fee_status=?,fee_paid_minor=CASE WHEN ?='unpaid' THEN NULL ELSE fee_paid_minor END,updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(feeStatus,feeStatus,userId).run();
   if(!result.meta?.changes)return json({error:"Partner record not found."},404);
   await logPartner(env,admin,"partner_fee_status_changed",{user_id:userId,fee_status:feeStatus},userId,null,"admin");
   return json({success:true,fee_status:feeStatus});
  }
  const allowed=["approve","reject","suspend","ban","reinstate","revoke_access"];
  if(!allowed.includes(b.action))return json({error:"Unsupported partner action."},400);
  const row=await env.DB.prepare("SELECT * FROM partner_profiles WHERE user_id=?").bind(userId).first();
  if(!row)return json({error:"Partner application not found."},404);
  if(b.action==="approve"&&(!row.agreement_signed_at||!row.application_submitted_at))return json({error:"The applicant must sign the current agreement and submit the application before approval."},409);
  if(b.action==="reinstate"&&!row.agreement_signed_at)return json({error:"The partner must have a signed agreement before reinstatement."},409);
  if(["approve","reinstate"].includes(b.action)&&!["paid","waived"].includes(row.fee_status)&&(b.action==="reinstate"||Number(row.admin_granted)!==1))return json({error:"Payment must be marked Paid before approval or reinstatement. Admin-granted unpaid access can be granted directly, but cannot be reinstated after suspension."},409);
  const status={approve:"approved",reject:"rejected",suspend:"suspended",ban:"banned",reinstate:"approved",revoke_access:"suspended"}[b.action];
  const adminGranted=b.action==="revoke_access"?0:Number(row.admin_granted||0);
  await env.DB.prepare("UPDATE partner_profiles SET status=?,admin_granted=?,approved_by=?,approved_at=CASE WHEN ?='approved' THEN CURRENT_TIMESTAMP ELSE approved_at END,suspended_reason=?,updated_at=CURRENT_TIMESTAMP WHERE user_id=?")
   .bind(status,adminGranted,admin.id,status,String(b.reason||"").slice(0,500)||null,userId).run();
  if(status!=="approved") {
   await env.DB.prepare("UPDATE lead_claims SET claim_state='released',released_at=CURRENT_TIMESTAMP,released_by=?,release_reason=? WHERE partner_user_id=? AND claim_state='active'").bind(admin.id,"Partner "+status,userId).run();
   await env.DB.prepare("UPDATE leads SET status='available',claimed_by=NULL,claimed_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE claimed_by=? AND status NOT IN ('converted','invalid')").bind(userId).run();
  }
  await env.DB.prepare("INSERT INTO partner_notifications(id,recipient_user_id,event_type,payload_json) VALUES(?,?,?,?)")
   .bind(crypto.randomUUID(),userId,"partner_"+status,JSON.stringify({reason:b.reason||null})).run();
  await logPartner(env,admin,"partner_"+b.action,{user_id:userId,reason:b.reason||null,admin_granted:adminGranted},userId,null,"admin");
  return json({success:true,status,admin_granted:adminGranted});
 } catch(e) { return json({error:e.message||"Partner update failed."},400); }
}
