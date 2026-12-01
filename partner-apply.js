import {createClient} from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.0/+esm";
const supabase=createClient("https://xkkczzhjffocfywjlukr.supabase.co","sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN",{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
const invite=params.get("partner_invite")||sessionStorage.getItem("devpages_partner_invite")||"";
if(invite){sessionStorage.setItem("devpages_partner_invite",invite);$("apply-create-account").href="/partner-signup.html?partner_invite="+encodeURIComponent(invite);const loginLink=$("apply-partner-login");if(loginLink)loginLink.href="/partner-login.html?partner_invite="+encodeURIComponent(invite);}
let token="",profile=null,eligible=false;
function say(text,bad=false){const el=$("apply-message");el.textContent=text;el.style.color=bad?"#ff9aaa":"#9be2bf";}
async function auth(){const {data,error}=await supabase.auth.getSession();if(error)throw error;if(!data.session)return null;token=data.session.access_token;return data.session;}
async function api(path,body){const r=await fetch(path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,cache:"no-store"});const d=await r.json();if(!r.ok)throw new Error(d.error||"Request failed.");return d;}
async function refresh(){
 const session=await auth();if(!session){$("apply-auth-panel").hidden=false;$("apply-member-panel").hidden=true;return;}
 $("apply-auth-panel").hidden=true;$("apply-member-panel").hidden=false;$("apply-member-email").textContent=session.user.email||"Signed in to DEVPAGES";
 const d=await api("/api/partner"+(invite?"?invite="+encodeURIComponent(invite):""));profile=d.profile;eligible=d.eligible;
 if(profile?.status==="approved"&&profile.agreement_signed_at&&(["paid","waived"].includes(profile.fee_status)||Number(profile.admin_granted)===1)){location.replace("/partner-dashboard.html");return;}
 $("apply-agreement-required").hidden=Boolean(profile?.agreement_signed_at);
 $("apply-payment-required").hidden=true;$("apply-waiver-ready").hidden=true;$("apply-paid-ready").hidden=true;$("apply-submitted").hidden=true;$("apply-portfolio").hidden=false;
 if(!profile?.agreement_signed_at){$("apply-sign-agreement").href="/partner-agreement.html?return_to="+encodeURIComponent("/partner-apply.html"+(invite?"?partner_invite="+encodeURIComponent(invite):""));return;}
 if(profile?.application_submitted_at){$("apply-submitted").hidden=false;$("apply-current-status").textContent="Current status: "+String(profile.status||"pending").toUpperCase()+" · Payment: "+String(profile.fee_status||"unpaid").toUpperCase();return;}
 if(invite&&eligible){$("apply-waiver-ready").hidden=false;return;}
 if(profile?.fee_status==="paid"||Number(profile?.admin_granted)===1){$("apply-paid-ready").hidden=false;return;}
 $("apply-payment-required").hidden=false;
}
async function submitApplication(){
 try{const d=await api("/api/partner",{action:"apply",portfolio_hostname:$("apply-portfolio-url").value.trim(),invite_code:invite});sessionStorage.removeItem("devpages_partner_invite");say(d.message);await refresh();}
 catch(e){say(e.message,true);}
}
$("apply-login-form").addEventListener("submit",async e=>{e.preventDefault();const b=e.currentTarget.querySelector("button");b.disabled=true;b.textContent="Signing in…";try{const {data,error}=await supabase.auth.signInWithPassword({email:$("apply-email").value.trim().toLowerCase(),password:$("apply-password").value});if(error)throw error;token=data.session.access_token;const reference=params.get("reference");if(reference){const verified=await api("/api/partner/payment/verify",{reference});say(verified.message);params.delete("reference");history.replaceState(null,"",location.pathname+(invite?"?partner_invite="+encodeURIComponent(invite):""));}await refresh();}catch(err){$("apply-auth-status").textContent=err.message;}finally{b.disabled=false;b.textContent="Sign in and continue →";}});
$("apply-pay-button").addEventListener("click",async e=>{const b=e.currentTarget;b.disabled=true;b.textContent="Opening secure checkout…";try{await auth();const d=await api("/api/partner/payment/initialize",{invite_code:invite});if(d.fee_waived){await submitApplication();return;}location.href=d.authorization_url;}catch(err){say(err.message,true);b.disabled=false;b.textContent="Pay $10 (₦15,000) →";}});
$("apply-submit-button").addEventListener("click",submitApplication);$("apply-submit-paid").addEventListener("click",submitApplication);
$("apply-signout").addEventListener("click",async()=>{await supabase.auth.signOut();location.reload();});
async function init(){try{const session=await auth();if(session){const reference=params.get("reference");if(reference){const v=await api("/api/partner/payment/verify",{reference});say(v.message);params.delete("reference");history.replaceState(null,"",location.pathname+(invite?"?partner_invite="+encodeURIComponent(invite):""));}await refresh();}else if(params.has("reference"))say("Sign in with the same DEVPAGES account used for checkout to verify your payment.",true);}catch(e){say(e.message,true);}}
init();