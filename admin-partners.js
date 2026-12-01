import {createClient} from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.0/+esm";
const supabase=createClient("https://xkkczzhjffocfywjlukr.supabase.co","sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN",{auth:{persistSession:true,autoRefreshToken:true}});
const $=id=>document.getElementById(id),esc=v=>String(v??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let token="",cache={};
async function auth(){const {data}=await supabase.auth.getSession();if(!data.session)throw new Error("Administrator session expired.");token=data.session.access_token;}
async function api(path,body){const r=await fetch(path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,cache:"no-store"});const d=await r.json();if(!r.ok)throw new Error(d.error||"Request failed.");return d;}
function message(id,s,bad=false){const e=$(id);if(e){e.textContent=s;e.style.color=bad?"#ff9aaa":"#91e4bd";}}
async function load(){
 await auth();const [leadData,partnerData]=await Promise.all([api("/api/admin/leads"),api("/api/admin/partners")]);cache=leadData;
 const partners=partnerData.partners||[];
 renderInvitations(partnerData.invitations||[]);
 $("admin-partner-notifications").innerHTML=(partnerData.notifications||[]).map(n=>"<p>"+esc(n.event_type.replace(/_/g," "))+" · "+esc(n.created_at)+" · "+esc(n.payload_json)+"</p>").join("")||"<p>No new partner events.</p>";
 $("admin-partners-list").innerHTML=partners.map(p=>'<article class="admin-site-card"><div class="admin-site-card-top"><strong>'+esc(p.email||p.user_id)+'</strong><span class="admin-status '+esc(p.status)+'">'+esc(p.status)+'</span></div><p>Payment: <b>'+esc(p.fee_status)+'</b> · Admin-granted: <b>'+(Number(p.admin_granted)===1?"Yes":"No")+'</b></p><p>Agreement: <b>'+(p.agreement_signed_at?"Signed":"Not signed") +'</b> · Portfolio: '+esc(p.portfolio_hostname||"—")+'</p>'+(p.agreement_signed_at?'<p>Signed by: '+esc(p.agreement_full_name||"—")+' · '+esc(p.agreement_phone||"—")+' · '+esc(p.agreement_location||"—")+' · '+esc(p.agreement_signed_at)+'</p>':'')+'<p>Applied: '+esc(p.created_at||"—")+'</p><div class="admin-devcloud-controls">'+(p.status!=="approved"?'<button class="admin-action" data-partner-action="approve" data-user="'+esc(p.user_id)+'">Approve</button>':'')+'<button class="admin-action" data-partner-action="set_fee_status" data-fee-status="paid" data-user="'+esc(p.user_id)+'">Mark paid</button><button class="admin-action" data-partner-action="set_fee_status" data-fee-status="unpaid" data-user="'+esc(p.user_id)+'">Mark unpaid</button><button class="admin-action" data-partner-action="suspend" data-user="'+esc(p.user_id)+'">Suspend</button><button class="admin-action" data-partner-action="revoke_access" data-user="'+esc(p.user_id)+'">Revoke partner access</button><button class="admin-action" data-partner-action="ban" data-user="'+esc(p.user_id)+'">Ban</button>'+(p.status!=="approved"?'<button class="admin-action" data-partner-action="reinstate" data-user="'+esc(p.user_id)+'">Reinstate</button>':'')+'<button class="admin-action" data-partner-action="reject" data-user="'+esc(p.user_id)+'">Reject</button></div></article>').join("")||"<p>No partner applications yet.</p>";
 $("admin-leads-list").innerHTML=(cache.leads||[]).map(l=>'<article class="admin-site-card"><div class="admin-site-card-top"><strong>'+esc(l.business_name)+'</strong><span class="admin-status">'+esc(l.record_status)+' · '+esc(l.status)+'</span></div><p>'+esc([l.phone,l.email,l.location].filter(Boolean).join(" · "))+'</p><p>Assigned: '+esc(l.partner_email||"Unclaimed")+'</p><div class="admin-devcloud-controls">'+(l.record_status==="draft"?'<button class="admin-action" data-lead-action="publish" data-id="'+esc(l.id)+'">Publish</button>':'')+(l.claimed_by?'<button class="admin-action" data-lead-action="release" data-id="'+esc(l.id)+'">Release claim</button>':'')+'<button class="admin-action" data-lead-action="assign" data-id="'+esc(l.id)+'">Assign / reassign</button><button class="admin-action" data-lead-action="archive" data-id="'+esc(l.id)+'">Archive</button></div></article>').join("")||"<p>No leads imported yet.</p>";
 const evidence=cache.evidence||[];
 $("admin-reports-list").innerHTML=await Promise.all((cache.reports||[]).map(async r=>{
  const files=evidence.filter(f=>f.report_id===r.id),links=[];
  for(const f of files){const {data,error}=await supabase.storage.from("devpages-partner-evidence").createSignedUrl(f.object_key,600);if(!error&&data?.signedUrl)links.push('<a href="'+esc(data.signedUrl)+'" target="_blank" rel="noopener">View screenshot ('+Math.ceil(f.byte_size/1024)+' KB)</a>');}
  return '<article class="admin-site-card"><div class="admin-site-card-top"><strong>'+esc(r.business_name)+'</strong><span class="admin-status">'+esc(r.review_status)+'</span></div><p>Partner: '+esc(r.partner_email||r.partner_user_id)+' · Outcome: '+esc(r.outcome)+'</p><p>'+esc(r.notes||"No notes supplied")+'</p><p>Contact: '+esc(r.contact_method||"—")+' · Hosting: '+esc(r.project_hostname||"—")+'</p><p>'+links.join(" · ")+'</p><div class="admin-devcloud-controls"><button class="admin-action" data-review="accepted" data-id="'+esc(r.id)+'">Accept report</button><button class="admin-action" data-review="needs_more_proof" data-id="'+esc(r.id)+'">Request more proof</button><button class="admin-action" data-review="rejected" data-id="'+esc(r.id)+'">Reject report</button></div></article>';
 })).then(x=>x.join(""))||"<p>No partner reports yet.</p>";
}
document.addEventListener("click",async e=>{
 const p=e.target.closest("[data-partner-action]"),l=e.target.closest("[data-lead-action]"),r=e.target.closest("[data-review]");
 try{
  if(p){if(p.dataset.partnerAction==="set_fee_status"){if(!confirm("Mark this member as "+p.dataset.feeStatus+"?"))return;p.disabled=true;await api("/api/admin/partners",{action:"set_fee_status",user_id:p.dataset.user,fee_status:p.dataset.feeStatus});await load();}else{const reason=["ban","suspend","revoke_access"].includes(p.dataset.partnerAction)?prompt("Reason for this action?")||"Admin decision":"Admin decision";if(!confirm("Confirm "+p.dataset.partnerAction+"?"))return;p.disabled=true;await api("/api/admin/partners",{action:p.dataset.partnerAction,user_id:p.dataset.user,reason});await load();}}
  if(l){let reason="Admin release";let partner_user_id="";if(l.dataset.leadAction==="release")reason=prompt("Reason for releasing this lead?")||"Admin release";if(l.dataset.leadAction==="assign"){partner_user_id=prompt("Enter the approved partner user ID to assign this lead:")||"";if(!partner_user_id)return;}if(!confirm("Confirm "+l.dataset.leadAction+"?"))return;l.disabled=true;await api("/api/admin/leads",{action:l.dataset.leadAction,lead_id:l.dataset.id,reason,partner_user_id});await load();}
  if(r){r.disabled=true;await api("/api/admin/leads",{action:"review_report",report_id:r.dataset.id,decision:r.dataset.review});await load();}
 }catch(err){alert(err.message);if(e.target)e.target.disabled=false;}
});

let foundMember=null;
$("partner-member-search-form")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,button=form.querySelector("button[type=submit]"),email=new FormData(form).get("member_email").trim().toLowerCase();
 button.disabled=true;message("partner-member-result","Searching DEVPAGES members…");
 try{await auth();const d=await api("/api/admin/partners?member_email="+encodeURIComponent(email));foundMember=d.member;
  $("partner-member-result").innerHTML='<div class="admin-site-card"><strong>'+esc(foundMember.email)+'</strong><p>Member ID: '+esc(foundMember.user_id)+'</p><p>Account created: '+esc(foundMember.created_at||"—")+'</p><label style="display:block;margin:10px 0;color:#bdcbe0">Payment status <select id="partner-grant-fee" style="padding:10px;border-radius:8px;background:#0b1220;color:#fff;border:1px solid #304563"><option value="unpaid">Unpaid</option><option value="paid">Paid</option></select></label><button type="button" class="admin-action" id="partner-member-grant">Make Developer Partner →</button></div>';
 }catch(err){message("partner-member-result",err.message,true);}finally{button.disabled=false;}
});
document.addEventListener("click",async e=>{
 if(e.target.id!=="partner-member-grant"||!foundMember)return;
 const button=e.target;button.disabled=true;
 try{await auth();const feeStatus=$("partner-grant-fee").value;await api("/api/admin/partners",{action:"grant_access",user_id:foundMember.user_id,email:foundMember.email,fee_status:feeStatus});message("partner-member-result","Partner access granted. Payment status: "+feeStatus+". The member must sign the agreement before accessing partner leads.");foundMember=null;await load();}
 catch(err){message("partner-member-result",err.message,true);button.disabled=false;}
});
function invitationState(invite){
 const expired=invite.expires_at&&new Date(invite.expires_at).getTime()<=Date.now();
 if(invite.revoked_at)return {label:"Revoked",className:"revoked"};
 if(expired)return {label:"Expired",className:"expired"};
 if(Number(invite.uses_count)>=Number(invite.max_uses))return {label:"Fully used",className:"used"};
 return {label:"Active",className:"active"};
}
function renderInvitations(items){
 const list=$("partner-invite-history");if(!list)return;
 $("partner-invite-count").textContent=items.length+" link"+(items.length===1?"":"s");
 list.innerHTML=items.map(invite=>{
  const state=invitationState(invite),expiry=invite.expires_at?new Date(invite.expires_at).toLocaleString():"No expiry";
  return '<article class="partner-invite-record"><div class="partner-invite-record-top"><strong>'+esc(invite.label||"Personal invitation")+'</strong><span class="partner-invite-state '+state.className+'">'+state.label+'</span></div><p>Uses: '+Number(invite.uses_count||0)+' / '+Number(invite.max_uses||1)+' · Fee waiver: '+(Number(invite.fee_waived)===1?"Yes":"No")+'</p><p>Expires: '+esc(expiry)+'<br>Created: '+esc(invite.created_at||"—")+'</p>'+(state.className==="active"?'<button class="admin-action" type="button" data-invite-revoke="'+esc(invite.id)+'">Revoke link</button>':"")+'</article>';
 }).join("")||'<div class="admin-empty">No invitation links created yet.</div>';
}
async function copyInviteLink(){
 const field=$("partner-invite-url"),button=$("partner-invite-copy");if(!field||!button)return;
 try{
  if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(field.value);}catch{field.focus();field.select();if(!document.execCommand("copy"))throw new Error("Copy is not supported on this browser. Select and copy the link manually.");}}
  else{field.focus();field.select();if(!document.execCommand("copy"))throw new Error("Copy is not supported on this browser. Select and copy the link manually.");}
  button.textContent="✓ Copied";message("partner-invite-copy-status","Invitation link copied. You can now share it with your invitee.");
 }catch(err){message("partner-invite-copy-status",err.message,true);}
}
$("partner-invite-form")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,button=form.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Creating secure link…";
 try{
  await auth();const f=new FormData(form),localExpiry=String(f.get("expires_at")||"");
  const expires_at=localExpiry?new Date(localExpiry).toISOString():null;
  const d=await api("/api/admin/partners",{action:"create_invite",label:f.get("label"),max_uses:Number(f.get("max_uses")),expires_at});
  const result=$("partner-invite-result");result.hidden=false;
  result.innerHTML='<div class="partner-invite-success"><span class="partner-invite-success-mark">✓</span> Invitation link created successfully</div><div class="partner-invite-url-row"><input class="partner-invite-url" id="partner-invite-url" aria-label="Generated invitation URL" readonly value="'+esc(d.invite_url)+'"><button class="partner-invite-copy" id="partner-invite-copy" type="button">Copy link</button></div><div class="partner-invite-details"><span>Label: '+esc(d.label)+'</span><span>Maximum uses: '+Number(d.max_uses)+'</span><span>Fee waiver: Active</span><span>Expiry: '+esc(d.expires_at?new Date(d.expires_at).toLocaleString():"No expiry")+'</span></div><p id="partner-invite-copy-status" class="admin-message" role="status"></p>';
  $("partner-invite-copy").addEventListener("click",copyInviteLink);
  form.reset();form.elements.max_uses.value="1";
  try{await load();}catch(refreshError){message("partner-invite-copy-status","Link created. Invitation history could not refresh: "+refreshError.message,true);}
 }catch(err){message("partner-invite-result",err.message,true);$("partner-invite-result").hidden=false;}
 finally{button.disabled=false;button.innerHTML="<span>＋</span> Create invitation link";}
});
document.addEventListener("click",async e=>{
 const button=e.target.closest("[data-invite-revoke]");if(!button)return;
 if(!confirm("Revoke this invitation link? Anyone who has not used it yet will no longer be able to apply through it."))return;
 button.disabled=true;
 try{await auth();await api("/api/admin/partners",{action:"revoke_invite",invitation_id:button.dataset.inviteRevoke});await load();}
 catch(err){alert(err.message);button.disabled=false;}
});
$("lead-import-form")?.addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{await auth();const parsed=await api("/api/admin/leads",{action:"parse",raw_text:f.get("raw_text")});if(!parsed.leads.length)throw new Error("No usable leads found. Check the column headers and format.");const result=await api("/api/admin/leads",{action:"import",leads:parsed.leads,source_label:f.get("source_label")});message("lead-import-message","Imported "+result.added.length+" leads. Skipped "+result.duplicates.length+" possible duplicates. New leads remain drafts until published.");$("lead-import-preview").textContent="Imported "+result.added.length+" · duplicates "+result.duplicates.length;await load();}catch(err){message("lead-import-message",err.message,true);}});
$("partner-admin-refresh")?.addEventListener("click",()=>load().catch(e=>alert(e.message)));
$("lead-admin-refresh")?.addEventListener("click",()=>load().catch(e=>alert(e.message)));
if($("admin-partners-list"))load().catch(e=>alert(e.message));
