import { json } from "../../_lib/billing.js";
import { requirePartner, logPartner, notifyPartnerAdmin, originAllowed } from "../../_lib/partner.js";
export async function onRequestPost({request,env}) {
  if(!originAllowed(request))return json({error:"Request origin rejected."},403);
  const {user,error}=await requirePartner(request,env); if(error)return error;
  const profile=await env.DB.prepare("SELECT portfolio_hostname FROM partner_profiles WHERE user_id=?").bind(user.id).first();
  if(!profile?.portfolio_hostname)return json({error:"Add your portfolio website in your Partner Dashboard before claiming business leads."},403);
  try {
    const {lead_id}=await request.json(); if(!lead_id)return json({error:"Lead ID is required."},400);
    const claimId=crypto.randomUUID();
    const results=await env.DB.batch([
      env.DB.prepare("INSERT INTO lead_claims(id,lead_id,partner_user_id,claim_state) SELECT ?,id,?,'active' FROM leads WHERE id=? AND record_status='published' AND status='available' AND claimed_by IS NULL AND NOT EXISTS(SELECT 1 FROM lead_claims WHERE lead_id=? AND claim_state='active')").bind(claimId,user.id,lead_id,lead_id),
      env.DB.prepare("UPDATE leads SET status='claimed',claimed_by=?,claimed_at=CURRENT_TIMESTAMP,last_activity_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='available' AND claimed_by IS NULL AND EXISTS(SELECT 1 FROM lead_claims WHERE id=? AND partner_user_id=? AND claim_state='active')").bind(user.id,lead_id,claimId,user.id)
    ]);
    if(!results[0]?.meta?.changes||!results[1]?.meta?.changes)return json({error:"This lead has already been claimed or is no longer available."},409);
    await logPartner(env,user,"lead_claimed",{claim_id:claimId},user.id,lead_id,"partner");
    await notifyPartnerAdmin(env,"lead_claimed",{lead_id,partner_user_id:user.id,claim_id:claimId});
    return json({success:true,claim_id:claimId});
  } catch(e) { return json({error:"Lead claim failed. Refresh and try again."},409); }
}
