const SUPABASE_URL="https://xkkczzhjffocfywjlukr.supabase.co";
const SUPABASE_KEY="sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";
const AUTH_STORAGE_KEY="sb-xkkczzhjffocfywjlukr-auth-token";
function readPartnerSession(){
 for(const storage of [window.localStorage,window.sessionStorage]){
  try{const raw=storage.getItem(AUTH_STORAGE_KEY);if(!raw)continue;const saved=JSON.parse(raw);const session=saved&&(saved.currentSession||saved);if(session?.access_token)return session;}catch(error){console.warn("Could not read saved partner session.",error);}
 }
 return null;
}
async function uploadPartnerEvidence(key,file){
 const objectPath=key.split("/").map(encodeURIComponent).join("/");
 const response=await fetch(SUPABASE_URL+"/storage/v1/object/devpages-partner-evidence/"+objectPath,{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+token,"Content-Type":file.type,"x-upsert":"false"},body:file});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.message||data.error||"Could not upload screenshot evidence.");
 return data;
}
const $=id=>document.getElementById(id),esc=v=>String(v??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let token="",profile=null,leadData={available:[],mine:[],activity:[]};
async function auth(){const session=readPartnerSession();if(!session)throw new Error("Please sign in again.");token=session.access_token;return session;}
async function api(path,body){const r=await fetch(path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,cache:"no-store"});const d=await r.json();if(!r.ok)throw new Error(d.error||"Request failed.");return d;}
function msg(id,s,bad=false){const el=$(id);if(el){el.textContent=s;el.style.color=bad?"#ff9aaa":"#9bbcff";}}
function statusView(p,eligible=false){
 const card=$("partner-status-card"),app=$("partner-application-card"),workspace=$("partner-workspace");
 if(location.pathname==="/account.html"&&(!p||p.status!=="approved")){
  app.hidden=false;card.hidden=true;workspace.hidden=true;
  if(p?.application_submitted_at){app.innerHTML="<small>APPLICATION STATUS</small><h2>Application under review</h2><p>Your Partner Developer application has been submitted. Current status: "+esc(String(p.status||"pending").toUpperCase())+".</p>";}
  else{app.innerHTML="<small>DEVPAGES PARTNER NETWORK</small><h2>Apply to become a Partner Developer</h2><p>Continue to the dedicated application page to sign the agreement, pay the one-time $10 fee or use a valid personal invitation, and submit your application.</p><a class='auth-submit' href='/partner-apply.html' style='display:inline-block;text-decoration:none'>Open Partner Application →</a>";}
  return;
 }
 if(!p||(p.status==="pending"&&p.fee_status==="unpaid")){
  app.hidden=false;card.hidden=true;workspace.hidden=true;
  const form=$("partner-application-form"),notice=$("partner-eligibility-notice");
  if(form)form.hidden=!eligible;
  if(notice)notice.hidden=eligible;
  const agreement=$("partner-agreement-state");
  if(agreement){agreement.hidden=!eligible;agreement.innerHTML=p?.agreement_signed_at?"<strong style=\"color:#91e4bd\">Agreement signed ✓</strong><br>Signed by "+esc(p.agreement_full_name||"you")+" on "+esc(p.agreement_signed_at)+" UTC. You can now continue with your application. <a href=\"/partner-agreement.html\" target=\"_blank\" rel=\"noopener\">View signed agreement</a>":"Before applying, <a href=\"/partner-agreement.html\" style=\"color:#8bbaff\" target=\"_blank\" rel=\"noopener\">read and sign the Partner Developer Agreement</a>. Your signed copy will be saved to your account.";}
  return;
 }
 profile=p;app.hidden=true;card.hidden=false;const accessReady=p.status==="approved"&&p.agreement_signed_at&&(["paid","waived"].includes(p.fee_status)||Number(p.admin_granted)===1);const hasPortfolio=Boolean(String(p.portfolio_hostname||"").trim());const portfolioGate=$("partner-portfolio-gate");if(portfolioGate)portfolioGate.hidden=!accessReady||hasPortfolio;workspace.hidden=!accessReady||!hasPortfolio;
 card.innerHTML='<small>APPLICATION STATUS</small><h2>'+esc(p.status.toUpperCase())+'</h2><p>Payment status: <b>'+esc(p.fee_status)+'</b></p><p>Admin-granted access: <b>'+(Number(p.admin_granted)===1?"Yes":"No")+'</b></p><p>Agreement: <b>'+(p.agreement_signed_at?"Signed":"Not signed")+'</b></p><p>Portfolio: '+esc(p.portfolio_hostname||"Not submitted")+'</p><p>'+(!p.agreement_signed_at?'<a href="/partner-agreement.html">Read and sign your agreement</a>':"")+(p.status==="pending"?"Your application is awaiting DEVPAGES review.":"Contact DEVPAGES if you need help with your partner account.")+"</p>";
 if(accessReady&&hasPortfolio)loadLeads().catch(e=>msg("partner-application-message",e.message,true));
}
async function loadPartner(){
 await auth();
 const params=new URLSearchParams(location.search),invite=params.get("partner_invite")||sessionStorage.getItem("devpages_partner_invite")||"";
 if(invite){const inviteField=$("partner-invite-code");if(inviteField)inviteField.value=invite;sessionStorage.setItem("devpages_partner_invite",invite);}
 const cb=params.get("reference")||params.get("trxref");
 if(cb){try{const v=await api("/api/partner",{action:"verify",reference:cb});history.replaceState(null,"",location.pathname+"#partner");msg("partner-application-message",v.message);sessionStorage.removeItem("devpages_partner_invite");}catch(e){msg("partner-application-message",e.message,true);}}
 const d=await api("/api/partner"+(invite?"?invite="+encodeURIComponent(invite):""));
 if(location.pathname==="/partner-dashboard.html"){
  if(!d.profile||d.profile.status!=="approved"){location.replace(d.profile&&["suspended","banned","rejected"].includes(d.profile.status)?"/account.html":"/partner-apply.html");return;}
  if(!d.profile.agreement_signed_at||(!["paid","waived"].includes(d.profile.fee_status)&&Number(d.profile.admin_granted)!==1)){location.replace("/partner-apply.html");return;}
 }
 statusView(d.profile,d.eligible);
}
$("partner-portfolio-form")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,button=form.querySelector("button[type=submit]");button.disabled=true;button.textContent="Saving…";
 try{await auth();const d=await api("/api/partner",{action:"update_portfolio",portfolio_hostname:$("partner-portfolio-url").value.trim()});msg("partner-portfolio-message",d.message);const profileData=await api("/api/partner");statusView(profileData.profile);}
 catch(err){msg("partner-portfolio-message",err.message,true);}finally{button.disabled=false;button.textContent="Save portfolio & unlock leads →";}
});
$("partner-application-form")?.addEventListener("submit",async e=>{
 e.preventDefault();const b=e.currentTarget.querySelector("button[type=submit]");b.disabled=true;b.textContent="Submitting…";
 try{
  await auth();const invite=$("partner-invite-code").value.trim()||sessionStorage.getItem("devpages_partner_invite")||"";
  const d=await api("/api/partner",{action:"apply",portfolio_hostname:$("partner-portfolio-hostname").value.trim(),invite_code:invite,});
  if(d.authorization_url){location.href=d.authorization_url;return;}
  msg("partner-application-message",d.message);const refreshed=await api("/api/partner"+(invite?"?invite="+encodeURIComponent(invite):""));statusView(refreshed.profile,refreshed.eligible);
 }catch(err){msg("partner-application-message",err.message,true);}finally{b.disabled=false;b.textContent="Apply for partnership →";}
});
function leadCard(l,claimed=false){
 const contact=[l.phone?"<a href='tel:"+encodeURIComponent(l.phone)+"'>"+esc(l.phone)+"</a>":"",l.whatsapp?"<a href='https://wa.me/"+esc(l.whatsapp.replace(/\D/g,""))+"' target='_blank' rel='noopener'>WhatsApp</a>":"",l.email?"<a href='mailto:"+esc(l.email)+"'>"+esc(l.email)+"</a>":"",l.website_url?"<a href='"+esc(/^https?:/i.test(l.website_url)?l.website_url:"https://"+l.website_url)+"' target='_blank' rel='noopener'>Website</a>":""].filter(Boolean).join(" · ");
 return '<article class="dash-card" style="padding:18px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>'+esc(l.business_name)+'</strong><small>'+esc(l.website_status||"unknown")+'</small></div><p>'+esc([l.category,l.location].filter(Boolean).join(" · "))+'</p><p>'+contact+'</p><p>'+esc(l.notes||"")+'</p>'+(claimed?'<p><b>Claimed:</b> '+esc(l.my_claimed_at||l.claimed_at||"—")+' · <b>Status:</b> '+esc(l.status)+'</p><button class="auth-submit" data-report="'+esc(l.id)+'" type="button">Submit update & screenshot proof</button>':'<button class="auth-submit" data-claim="'+esc(l.id)+'" type="button">Claim this lead →</button>')+'</article>';
}
async function loadLeads(){
 leadData=await api("/api/partner/leads");
 const stats=leadData.stats||{};$("partner-projects-won").textContent=Number(stats.projects_won||0)+" projects won";$("partner-performance").textContent=Number(stats.claims||0)+" total claims · "+Number(stats.reports||0)+" reports · "+Number(stats.hosted_sites||0)+" active hosted websites";
 $("partner-available-count").textContent=leadData.available.length;$("partner-mine-count").textContent=leadData.mine.length;
 $("partner-available-leads").innerHTML=leadData.available.map(x=>leadCard(x)).join("")||"<p>No available leads right now.</p>";
 $("partner-my-leads").innerHTML=leadData.mine.map(x=>leadCard(x,true)).join("")||"<p>You have not claimed any leads.</p>";
 $("partner-activity").innerHTML=leadData.activity.map(x=>"<p>"+esc(x.action.replace(/_/g," "))+" · "+esc(x.created_at)+"</p>").join("")||"<p>No activity recorded yet.</p>";
 const notices=await api("/api/partner/notifications");
 $("partner-notifications").innerHTML=(notices.notifications||[]).map(n=>"<p>"+esc(n.event_type.replace(/_/g," "))+" · "+esc(n.created_at)+" "+(n.read_at?"":"<b>NEW</b>")+"</p>").join("")||"<p>No new notifications.</p>";
}
document.addEventListener("click",async e=>{
 const claim=e.target.closest("[data-claim]"),report=e.target.closest("[data-report]");
 if(claim){claim.disabled=true;try{await auth();await api("/api/partner/claim",{lead_id:claim.dataset.claim});await loadLeads();}catch(err){alert(err.message);claim.disabled=false;}}
 if(report){const lead=leadData.mine.find(x=>x.id===report.dataset.report);if(!lead)return;openReport(lead);}
});
function openReport(lead){
 const old=$("partner-report-modal");old?.remove();
 const wrap=document.createElement("div");wrap.id="partner-report-modal";wrap.style.cssText="position:fixed;inset:0;z-index:1000;background:#000b;display:grid;place-items:center;padding:16px";
 wrap.innerHTML='<form id="partner-report-form" class="dash-card" style="width:min(560px,100%);max-height:90vh;overflow:auto;padding:22px"><button type="button" id="partner-report-close" style="float:right">✕</button><small>LEAD REPORT</small><h2>'+esc(lead.business_name)+'</h2><label class="developer-form-field">Outcome<select name="outcome" required><option value="contacted">Contacted</option><option value="interested">Interested</option><option value="converted">Project won</option><option value="no_response">No response</option><option value="not_interested">Client declined</option><option value="invalid">Invalid contact</option></select></label><label class="developer-form-field">Contact method<input name="contact_method" placeholder="WhatsApp, email, phone…"></label><label class="developer-form-field">Notes<textarea name="notes" rows="3" maxlength="1500" placeholder="Briefly describe the interaction"></textarea></label><label class="developer-form-field">DEVPAGES hosting hostname (required if project won)<input name="project_hostname" placeholder="client-site.pages.dev"></label><label class="developer-form-field">Screenshot proof (required)<input name="evidence" type="file" accept="image/png,image/jpeg,image/webp" multiple required><small>Upload 1–5 screenshots. Images only, maximum 5 MB each.</small></label><button class="auth-submit" type="submit">Submit report & evidence →</button><p id="partner-report-message" role="status"></p></form>';
 document.body.append(wrap);$("partner-report-close").onclick=()=>wrap.remove();
 $("partner-report-form").addEventListener("submit",async e=>{
  e.preventDefault();const form=e.currentTarget,button=form.querySelector("button[type=submit]"),files=[...form.elements.evidence.files];if(!files.length||files.length>5){msg("partner-report-message","Choose 1–5 screenshot files.",true);return;}
  button.disabled=true;button.textContent="Uploading screenshots…";
  try{
   await auth();const evidence=[];
   for(const file of files){if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>5242880)throw new Error("Each screenshot must be PNG, JPG or WebP and no larger than 5 MB.");const key=tokenUserId+"/"+crypto.randomUUID()+"-"+file.name.replace(/[^a-zA-Z0-9._-]/g,"_");await uploadPartnerEvidence(key,file);evidence.push({object_key:key,mime_type:file.type,byte_size:file.size});}
   const fd=new FormData(form);const out=fd.get("outcome");await api("/api/partner/report",{lead_id:lead.id,outcome:out,contact_method:fd.get("contact_method"),notes:fd.get("notes"),project_hostname:fd.get("project_hostname"),evidence});
   wrap.remove();await loadLeads();
  }catch(err){msg("partner-report-message",err.message,true);button.disabled=false;button.textContent="Submit report & evidence →";}
 });
}
let tokenUserId="";
async function init(){try{const s=await auth();tokenUserId=s.user.id;await loadPartner();}catch(e){if(location.pathname==="/partner-dashboard.html")location.replace("/partner-login.html");else msg("partner-application-message",e.message,true);}}
$("partner-refresh")?.addEventListener("click",()=>loadLeads().catch(e=>msg("partner-application-message",e.message,true)));
if($("partner-programme-view"))init();
$("partner-signout")?.addEventListener("click",()=>{try{localStorage.removeItem(AUTH_STORAGE_KEY);}catch{}try{sessionStorage.removeItem(AUTH_STORAGE_KEY);}catch{}location.replace("/partner-login.html");});
