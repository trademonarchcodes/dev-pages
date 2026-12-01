import { json } from "../../_lib/billing.js";
import { requirePartnerAdmin, logPartner, originAllowed, normalizePhone } from "../../_lib/partner.js";
const validOutcomes=["contacted","interested","converted","no_response","not_interested","invalid"];
function parseRaw(raw) {
 const lines=String(raw||"").replace(/\r/g,"").split("\n").map(x=>x.trim()).filter(Boolean);
 if(!lines.length)return [];
 const header=lines[0].split(/[\t,|;]/).map(x=>x.trim().toLowerCase());
 const aliases={name:["business name","business","company","name"],phone:["phone","phone number","mobile","telephone"],whatsapp:["whatsapp","whatsapp number"],email:["email","email address"],website:["website","website url","url"],location:["location","address","city"],category:["category","industry","business category"],notes:["notes","description"]};
 const find=(row,keys)=>{const i=header.findIndex(h=>keys.includes(h));return i>=0?row[i]||"":"";};
 const hasHeader=header.some(h=>Object.values(aliases).flat().includes(h));
 if(hasHeader) return lines.slice(1).map(line=>{const c=line.split(/[\t,|;]/).map(x=>x.trim().replace(/^"|"$/g,""));return {business_name:find(c,aliases.name),phone:find(c,aliases.phone),whatsapp:find(c,aliases.whatsapp),email:find(c,aliases.email),website_url:find(c,aliases.website),location:find(c,aliases.location),category:find(c,aliases.category),notes:find(c,aliases.notes)};}).filter(x=>x.business_name||x.phone);
 return lines.map(line=>{
  const cols=line.split(/[\t|;]/).map(x=>x.trim());
  const text=line;
  const email=text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]||"";
  const website=text.match(/https?:\/\/[^\s,;|]+|www\.[^\s,;|]+/i)?.[0]||"";
  const phone=text.match(/(?:\+?\d[\d\s().-]{6,}\d)/)?.[0]||"";
  const cleaned=cols.filter(x=>x!==email&&x!==website&&x!==phone);
  return {business_name:cleaned[0]||"",phone,whatsapp:"",email,website_url:website,location:cleaned[1]||"",category:cleaned[2]||"",notes:cleaned.slice(3).join(" ")};
 }).filter(x=>x.business_name||x.phone);
}
export async function onRequestGet({request,env}) {
 const admin=await requirePartnerAdmin(request,env); if(!admin)return json({error:"Administrator access required."},403);
 const [leads,partners,reports]=await Promise.all([
  env.DB.prepare("SELECT l.*,p.email AS partner_email FROM leads l LEFT JOIN partner_profiles p ON p.user_id=l.claimed_by ORDER BY l.created_at DESC LIMIT 1000").all(),
  env.DB.prepare("SELECT p.user_id,p.email,p.status,p.fee_status,p.portfolio_hostname,p.created_at FROM partner_profiles p ORDER BY p.created_at DESC").all(),
  env.DB.prepare("SELECT r.*,l.business_name,p.email AS partner_email FROM lead_reports r JOIN leads l ON l.id=r.lead_id LEFT JOIN partner_profiles p ON p.user_id=r.partner_user_id ORDER BY r.submitted_at DESC LIMIT 300").all(),
 ]);
 const evidence=await env.DB.prepare("SELECT id,report_id,lead_id,partner_user_id,object_key,mime_type,byte_size,uploaded_at FROM lead_evidence ORDER BY uploaded_at DESC LIMIT 1000").all();
 return json({leads:leads.results||[],partners:partners.results||[],reports:reports.results||[],evidence:evidence.results||[]});
}
export async function onRequestPost({request,env}) {
 if(!originAllowed(request))return json({error:"Request origin rejected."},403);
 const admin=await requirePartnerAdmin(request,env); if(!admin)return json({error:"Administrator access required."},403);
 try {
  const b=await request.json();
  if(b.action==="parse")return json({leads:parseRaw(b.raw_text||"")});
  if(b.action==="import") {
   const items=Array.isArray(b.leads)?b.leads.slice(0,1000):[];
   if(!items.length)return json({error:"No leads were supplied."},400);
   const added=[],duplicates=[];
   for(const item of items) {
    const name=String(item.business_name||"").trim().slice(0,180),phone=String(item.phone||"").trim(),norm=normalizePhone(phone);
    if(!name&&!phone)continue;
    const dup=await env.DB.prepare("SELECT id,business_name FROM leads WHERE (?<>'' AND phone_normalized=?) OR lower(business_name)=lower(?) LIMIT 1").bind(norm,norm,name).first();
    if(dup){duplicates.push({business_name:name||dup.business_name,existing_id:dup.id});continue;}
    const website=String(item.website_url||"").trim();
    const id=crypto.randomUUID();
    await env.DB.prepare("INSERT INTO leads(id,business_name,category,phone,phone_normalized,whatsapp,email,website_url,website_status,location,notes,source_label,source_date,record_status,status,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'draft','available',?)")
      .bind(id,name||"Unidentified business",String(item.category||"").slice(0,120),phone,norm,String(item.whatsapp||"").slice(0,80),String(item.email||"").slice(0,180),website,String(item.website_status||(website?"has_website":"unknown")),String(item.location||"").slice(0,180),String(item.notes||"").slice(0,1000),String(b.source_label||"Manual import").slice(0,120),b.source_date||new Date().toISOString().slice(0,10),admin.id).run();
    added.push(id);
   }
   await logPartner(env,admin,"leads_imported",{added:added.length,duplicates:duplicates.length},null,null,"admin");
   return json({success:true,added,duplicates});
  }
  if(b.action==="publish") {
   const ids=(Array.isArray(b.ids)?b.ids:[]).slice(0,1000);
   if(!ids.length)return json({error:"Select at least one lead."},400);
   const results=await env.DB.batch(ids.map(id=>env.DB.prepare("UPDATE leads SET record_status='published',updated_at=CURRENT_TIMESTAMP WHERE id=? AND record_status='draft'").bind(String(id))));
   const count=results.reduce((n,x)=>n+Number(x.meta?.changes||0),0);
   await logPartner(env,admin,"leads_published",{count},null,null,"admin");
   return json({success:true,published:count});
  }
  if(b.action==="release"||b.action==="assign") {
   const id=String(b.lead_id||"");
   const lead=await env.DB.prepare("SELECT * FROM leads WHERE id=?").bind(id).first(); if(!lead)return json({error:"Lead not found."},404);
   await env.DB.prepare("UPDATE lead_claims SET claim_state='released',released_at=CURRENT_TIMESTAMP,released_by=?,release_reason=? WHERE lead_id=? AND claim_state='active'").bind(admin.id,String(b.reason||"Admin reassignment").slice(0,300),id).run();
   if(b.action==="assign") {
    const partner=await env.DB.prepare("SELECT user_id FROM partner_profiles WHERE user_id=? AND status='approved' AND fee_status IN ('paid','waived')").bind(String(b.partner_user_id||"")).first();
    if(!partner)return json({error:"Selected partner is not active."},400);
    const claimId=crypto.randomUUID();
    await env.DB.batch([
     env.DB.prepare("INSERT INTO lead_claims(id,lead_id,partner_user_id,claim_state) VALUES(?,?,?,'active')").bind(claimId,id,partner.user_id),
     env.DB.prepare("UPDATE leads SET status='claimed',claimed_by=?,claimed_at=CURRENT_TIMESTAMP,last_activity_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(partner.user_id,id)
    ]);
   } else await env.DB.prepare("UPDATE leads SET status='available',claimed_by=NULL,claimed_at=NULL,last_activity_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(id).run();
   await logPartner(env,admin,"lead_"+b.action,{lead_id:id,partner_user_id:b.partner_user_id||null,reason:b.reason||null},lead.claimed_by,id,"admin");
   return json({success:true});
  }
  if(b.action==="review_report") {
   const id=String(b.report_id||""),decision=String(b.decision||"");
   if(!["accepted","rejected","needs_more_proof"].includes(decision))return json({error:"Invalid report review decision."},400);
   const report=await env.DB.prepare("SELECT * FROM lead_reports WHERE id=?").bind(id).first(); if(!report)return json({error:"Report not found."},404);
   await env.DB.prepare("UPDATE lead_reports SET review_status=?,reviewed_at=CURRENT_TIMESTAMP,reviewed_by=? WHERE id=?").bind(decision,admin.id,id).run();
   await env.DB.prepare("INSERT INTO partner_notifications(id,recipient_user_id,event_type,payload_json) VALUES(?,?,?,?)").bind(crypto.randomUUID(),report.partner_user_id,"report_"+decision,JSON.stringify({report_id:id,lead_id:report.lead_id})).run();
   await logPartner(env,admin,"report_"+decision,{report_id:id},report.partner_user_id,report.lead_id,"admin");
   return json({success:true});
  }
  if(b.action==="archive") {
   await env.DB.prepare("UPDATE leads SET record_status='archived',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(String(b.lead_id||"")).run();
   await logPartner(env,admin,"lead_archived",{lead_id:b.lead_id},null,b.lead_id,"admin");
   return json({success:true});
  }
  return json({error:"Unsupported lead action."},400);
 } catch(e) { return json({error:e.message||"Lead operation failed."},400); }
}
