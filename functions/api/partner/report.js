import { json } from "../../_lib/billing.js";
import { requirePartner, logPartner, notifyPartnerAdmin, originAllowed } from "../../_lib/partner.js";
const outcomes=new Set(["contacted","interested","converted","no_response","not_interested","invalid"]);
export async function onRequestPost({request,env}) {
  if(!originAllowed(request))return json({error:"Request origin rejected."},403);
  const {user,error}=await requirePartner(request,env); if(error)return error;
  try {
    const body=await request.json(), leadId=String(body.lead_id||""), outcome=String(body.outcome||"");
    if(!leadId||!outcomes.has(outcome))return json({error:"Choose a valid lead and outcome."},400);
    const lead=await env.DB.prepare("SELECT id FROM leads WHERE id=? AND claimed_by=? AND status NOT IN ('converted','invalid')").bind(leadId,user.id).first();
    if(!lead)return json({error:"You can report only on your own active leads."},403);
    const evidence=Array.isArray(body.evidence)?body.evidence:[];
    if(!evidence.length||evidence.length>5)return json({error:"Upload at least one screenshot as proof. Up to five files are allowed per report."},400);
    for(const file of evidence) {
      if(!String(file.object_key||"").startsWith(user.id+"/")||!["image/jpeg","image/png","image/webp"].includes(file.mime_type)||Number(file.byte_size)>5242880||Number(file.byte_size)<1)return json({error:"One of the evidence files is invalid."},400);
    }
    let projectHostname=null;
    if(outcome==="converted") {
      projectHostname=String(body.project_hostname||"").trim().toLowerCase();
      if(!projectHostname)return json({error:"A successful project must include its DEVPAGES hosting hostname."},400);
      const hosted=await env.DB.prepare("SELECT id FROM managed_domains WHERE user_id=? AND lower(hostname)=? AND status='active' AND deleted_at IS NULL LIMIT 1").bind(user.id,projectHostname).first();
      if(!hosted)return json({error:"The converted client's website must be actively hosted on DEVPAGES before marking the lead converted."},400);
    }
    const reportId=crypto.randomUUID();
    const status=outcome;
    const stmts=[
      env.DB.prepare("INSERT INTO lead_reports(id,lead_id,partner_user_id,outcome,contact_method,notes,next_follow_up_at,client_confirmed,project_hostname) VALUES(?,?,?,?,?,?,?,?,?)").bind(reportId,leadId,user.id,outcome,String(body.contact_method||"").slice(0,40),String(body.notes||"").slice(0,1500),body.next_follow_up_at||null,body.client_confirmed?1:0,projectHostname),
      env.DB.prepare("UPDATE leads SET status=?,last_activity_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=?").bind(status,leadId,user.id),
      ...evidence.map(file=>env.DB.prepare("INSERT INTO lead_evidence(id,report_id,lead_id,partner_user_id,object_key,mime_type,byte_size,sha256) VALUES(?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),reportId,leadId,user.id,file.object_key,file.mime_type,Number(file.byte_size),file.sha256||null))
    ];
    await env.DB.batch(stmts);
    await logPartner(env,user,"lead_report_submitted",{report_id:reportId,outcome,evidence_count:evidence.length},user.id,leadId,"partner");
    await notifyPartnerAdmin(env,"lead_report_submitted",{report_id:reportId,lead_id:leadId,partner_user_id:user.id,outcome,evidence_count:evidence.length});
    return json({success:true,report_id:reportId,message:"Report and screenshot evidence submitted for review."});
  } catch(e) { return json({error:e.message||"Could not submit lead report."},400); }
}
