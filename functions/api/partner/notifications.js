import { json } from "../../_lib/billing.js";
import { partnerUser, originAllowed } from "../../_lib/partner.js";
export async function onRequestGet({request,env}) {
 const {user,error}=await partnerUser(request,env);if(error)return error;
 const rows=await env.DB.prepare("SELECT id,event_type,payload_json,read_at,created_at FROM partner_notifications WHERE recipient_user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
 return json({notifications:rows.results||[]});
}
export async function onRequestPost({request,env}) {
 if(!originAllowed(request))return json({error:"Request origin rejected."},403);
 const {user,error}=await partnerUser(request,env);if(error)return error;
 const body=await request.json();
 if(body.action==="read_all")await env.DB.prepare("UPDATE partner_notifications SET read_at=CURRENT_TIMESTAMP WHERE recipient_user_id=? AND read_at IS NULL").bind(user.id).run();
 else if(body.id)await env.DB.prepare("UPDATE partner_notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND recipient_user_id=?").bind(body.id,user.id).run();
 else return json({error:"Notification ID required."},400);
 return json({success:true});
}
