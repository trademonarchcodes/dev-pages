import { json } from "../../_lib/billing.js";
import { requirePartner } from "../../_lib/partner.js";
export async function onRequestGet({request,env}) {
  const {user,error}=await requirePartner(request,env);
  if(error)return error;
  const profile=await env.DB.prepare("SELECT portfolio_hostname FROM partner_profiles WHERE user_id=?").bind(user.id).first();
  if(!profile?.portfolio_hostname)return json({error:"Add your portfolio website in your Partner Dashboard before accessing business leads."},403);
  const [available,mine,activity,claims,reports,hosted]=await Promise.all([
    env.DB.prepare("SELECT id,business_name,category,phone,whatsapp,email,website_url,website_status,location,notes,source_date,created_at FROM leads WHERE record_status='published' AND status='available' ORDER BY created_at DESC LIMIT 250").all(),
    env.DB.prepare("SELECT l.*,c.claimed_at AS my_claimed_at FROM leads l LEFT JOIN lead_claims c ON c.lead_id=l.id AND c.partner_user_id=? AND c.claim_state='active' WHERE l.claimed_by=? ORDER BY l.last_activity_at DESC LIMIT 250").bind(user.id,user.id).all(),
    env.DB.prepare("SELECT id,lead_id,action,details_json,created_at FROM partner_activity WHERE partner_user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all(),
    env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN claim_state='active' THEN 1 ELSE 0 END) AS active FROM lead_claims WHERE partner_user_id=?").bind(user.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS reports,SUM(CASE WHEN outcome='converted' THEN 1 ELSE 0 END) AS won FROM lead_reports WHERE partner_user_id=?").bind(user.id).first(),
    env.DB.prepare("SELECT COUNT(*) AS sites FROM managed_domains WHERE user_id=? AND status='active' AND deleted_at IS NULL").bind(user.id).first()
  ]);
  return json({available:available.results||[],mine:mine.results||[],activity:activity.results||[],stats:{claims:claims?.total||0,active_claims:claims?.active||0,reports:reports?.reports||0,projects_won:reports?.won||0,hosted_sites:hosted?.sites||0}});
}
