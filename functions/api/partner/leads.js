import { json } from "../../_lib/billing.js";
import { requirePartner } from "../../_lib/partner.js";
export async function onRequestGet({request,env}) {
  const {user,error}=await requirePartner(request,env);
  if(error)return error;
  const [available,mine,activity]=await Promise.all([
    env.DB.prepare("SELECT id,business_name,category,phone,whatsapp,email,website_url,website_status,location,notes,source_date,created_at FROM leads WHERE record_status='published' AND status='available' ORDER BY created_at DESC LIMIT 250").all(),
    env.DB.prepare("SELECT l.*,c.claimed_at AS my_claimed_at FROM leads l LEFT JOIN lead_claims c ON c.lead_id=l.id AND c.partner_user_id=? AND c.claim_state='active' WHERE l.claimed_by=? ORDER BY l.last_activity_at DESC LIMIT 250").bind(user.id,user.id).all(),
    env.DB.prepare("SELECT id,lead_id,action,details_json,created_at FROM partner_activity WHERE partner_user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all()
  ]);
  return json({available:available.results||[],mine:mine.results||[],activity:activity.results||[]});
}
