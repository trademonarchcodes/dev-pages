import { json } from "../../_lib/billing.js";
import { requirePartnerAdmin, logPartner, sha256Hex, originAllowed } from "../../_lib/partner.js";
export async function onRequestGet({request,env}) {
 const admin=await requirePartnerAdmin(request,env); if(!admin)return json({error:"Administrator access required."},403);
 const [rows,notifications]=await Promise.all([
  env.DB.prepare("SELECT p.* FROM partner_profiles p ORDER BY p.created_at DESC LIMIT 500").all(),
  env.DB.prepare("SELECT id,event_type,payload_json,read_at,created_at FROM partner_notifications WHERE recipient_user_id=? ORDER BY created_at DESC LIMIT 100").bind(admin.email.toLowerCase()).all()
 ]);
 return json({partners:rows.results||[],notifications:notifications.results||[]});
}
export async function onRequestPost({request,env}) {
 if(!originAllowed(request))return json({error:"Request origin rejected."},403);
 const admin=await requirePartnerAdmin(request,env); if(!admin)return json({error:"Administrator access required."},403);
 try {
  const b=await request.json();
  if(b.action==="create_invite") {
   const token=[...crypto.getRandomValues(new Uint8Array(24))].map(x=>x.toString(16).padStart(2,"0")).join("");
   const id=crypto.randomUUID(),max=Math.min(1000,Math.max(1,Number(b.max_uses)||1));
   await env.DB.prepare("INSERT INTO partner_invitations(id,token_hash,label,fee_waived,max_uses,expires_at,created_by) VALUES(?,?,?,?,?,?,?)")
    .bind(id,await sha256Hex(token),String(b.label||"Personal invitation").slice(0,100),b.fee_waived===false?0:1,max,b.expires_at||null,admin.id).run();
   await logPartner(env,admin,"invitation_created",{id,label:b.label||"",fee_waived:b.fee_waived!==false,max_uses:max},null,null,"admin");
   return json({success:true,invite_url:new URL("/signup.html?partner_invite="+token,request.url).toString(),token});
  }
  const userId=String(b.user_id||""); if(!userId)return json({error:"Partner user ID is required."},400);
  const allowed=["approve","reject","suspend","ban","reinstate"];
  if(!allowed.includes(b.action))return json({error:"Unsupported partner action."},400);
  const row=await env.DB.prepare("SELECT * FROM partner_profiles WHERE user_id=?").bind(userId).first();
  if(!row)return json({error:"Partner application not found."},404);
  if(["approve","reinstate"].includes(b.action)&&!["paid","waived"].includes(row.fee_status))return json({error:"Partnership fee must be paid or waived before partner access can be activated."},409);
  const status={approve:"approved",reject:"rejected",suspend:"suspended",ban:"banned",reinstate:"approved"}[b.action];
  await env.DB.prepare("UPDATE partner_profiles SET status=?,approved_by=?,approved_at=CASE WHEN ?='approved' THEN CURRENT_TIMESTAMP ELSE approved_at END,suspended_reason=?,updated_at=CURRENT_TIMESTAMP WHERE user_id=?")
   .bind(status,admin.id,status,String(b.reason||"").slice(0,500)||null,userId).run();
  if(status!=="approved") {
   await env.DB.prepare("UPDATE lead_claims SET claim_state='released',released_at=CURRENT_TIMESTAMP,released_by=?,release_reason=? WHERE partner_user_id=? AND claim_state='active'").bind(admin.id,"Partner "+status,userId).run();
   await env.DB.prepare("UPDATE leads SET status='available',claimed_by=NULL,claimed_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE claimed_by=? AND status NOT IN ('converted','invalid')").bind(userId).run();
  }
  await env.DB.prepare("INSERT INTO partner_notifications(id,recipient_user_id,event_type,payload_json) VALUES(?,?,?,?)")
   .bind(crypto.randomUUID(),userId,"partner_"+status,JSON.stringify({reason:b.reason||null})).run();
  await logPartner(env,admin,"partner_"+b.action,{user_id:userId,reason:b.reason||null},userId,null,"admin");
  return json({success:true,status});
 } catch(e) { return json({error:e.message||"Partner update failed."},400); }
}
