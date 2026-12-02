// Do not make Domain Centre depend on a second Supabase SDK download.
// The account page already maintains the authenticated session in browser storage.
const AUTH_STORAGE_KEY = "sb-xkkczzhjffocfywjlukr-auth-token";
const readStoredSession = () => {
  for (const getStorage of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      const raw = getStorage().getItem(AUTH_STORAGE_KEY);
      if (!raw) continue;
      const saved = JSON.parse(raw);
      const session = saved && (saved.currentSession || saved.session || saved);
      if (session && session.access_token) return session;
    } catch (error) {
      console.warn("DEVPAGES session storage area unavailable.", error);
    }
  }
  return null;
};
const supabase = { auth: { getSession: async () => ({ data: { session: readStoredSession() }, error: null }) } };
const USD_NGN=1500;
const money=(usd,currency)=>currency==="NGN"?"₦"+Math.round(usd*USD_NGN).toLocaleString("en-NG"):"$"+usd.toFixed(2).replace(/\.00$/,"");
const priceText=(price,currency)=>money(price.first_year_ngn/1500,currency)+" first year · "+money(price.renewal_year_ngn/1500,currency)+" annual renewal after year one";
const markup=(id)=>{
 const root=document.getElementById(id);if(!root)return;
 root.innerHTML=`
<style>
.domain-centre{color:#eaf3ff;max-width:100%}.dc-intro{color:#9bb0ca;line-height:1.65;font-size:13px;margin:0}.dc-topline{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:14px 0 18px}.dc-currency{display:inline-flex;gap:3px;padding:4px;border:1px solid #294363;border-radius:999px;background:#091626}.dc-currency button{border:0;border-radius:999px;padding:8px 13px;background:transparent;color:#9db4cf;font-size:12px;font-weight:800;cursor:pointer}.dc-currency button[aria-pressed=true]{background:#1769a9;color:#fff;box-shadow:0 2px 8px #0004}.dc-search{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;margin:14px 0}.dc-search input{width:100%;min-width:0;box-sizing:border-box;padding:14px;border:1px solid #294363;border-radius:11px;background:#091626;color:#f4f8ff;font:500 14px inherit}.dc-search button{border:1px solid #3989c8;border-radius:11px;background:linear-gradient(120deg,#1677bd,#2454a5);color:#fff;padding:13px 17px;font-weight:800;cursor:pointer}.dc-search button:disabled{opacity:.6}.dc-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0 15px}.dc-option{display:flex;align-items:center;gap:8px;padding:10px;border:1px solid #233b58;border-radius:10px;background:#0b192a;color:#dceaff;font-size:12px}.dc-option input{accent-color:#39a8ff}.dc-muted{color:#8fa8c5;font-size:10px;letter-spacing:.09em;font-weight:800}.dc-pricing{margin-top:24px}.dc-pricing-head{display:flex;align-items:end;justify-content:space-between;gap:10px;margin-bottom:11px}.dc-pricing-head p{margin:4px 0 0;color:#8fa8c5;font-size:11px}.dc-price-list{display:grid;grid-template-columns:1fr;gap:9px}.dc-price{padding:13px 14px;border:1px solid #263e5b;border-radius:12px;background:linear-gradient(145deg,#0d1d30,#0a1726)}.dc-price-main{display:flex;justify-content:space-between;align-items:center;gap:10px}.dc-price-name{font-size:13px;font-weight:800;color:#eaf3ff}.dc-price strong{font-size:16px;color:#fff;white-space:nowrap}.dc-price small{display:block;margin-top:5px;color:#91a9c4;font-size:11px;line-height:1.5}.dc-price details{margin-top:8px;border-top:1px solid #203650;padding-top:7px}.dc-price summary{cursor:pointer;color:#7dbcf0;font-size:11px;list-style:none}.dc-price summary::-webkit-details-marker{display:none}.dc-price summary:after{content:"＋";float:right}.dc-price details[open] summary:after{content:"−"}.dc-price details p{font-size:11px;color:#9bb0ca;line-height:1.6;margin:7px 0 0}.dc-results{margin-top:14px}.dc-result{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid #203650}.dc-result b{display:block;overflow-wrap:anywhere;font-size:13px}.dc-result small{display:block;margin-top:4px;color:#94abc5;font-size:11px;line-height:1.5}.dc-status{font-size:10px;font-weight:800;white-space:nowrap}.dc-yes{color:#72e4b0}.dc-no{color:#ff9eaa}.dc-pending{color:#f5c875}.dc-action{border:1px solid #3975a7;border-radius:9px;background:#132c46;color:#d9efff;padding:8px 11px;font-weight:700;cursor:pointer}.dc-selected{margin-top:13px;padding:12px;border:1px solid #285c87;border-radius:11px;background:#0c2034;color:#cfe9ff;font-size:12px;overflow-wrap:anywhere}.dc-note{margin-top:13px;padding:11px 12px;border-radius:10px;background:#101f31;color:#93abc5;font-size:10px;line-height:1.6}.dc-error{color:#ffabb6;font-size:12px;margin-top:10px}
@media(min-width:620px){.dc-options{grid-template-columns:repeat(4,minmax(0,1fr))}.dc-price-list{grid-template-columns:repeat(2,minmax(0,1fr))}.dc-price-pages{grid-column:1/-1}.dc-price-pages .dc-price-main{align-items:flex-start}.dc-price-pages .dc-price-columns{display:grid;grid-template-columns:1fr 1fr;gap:12px}.dc-search{grid-template-columns:minmax(0,1fr) auto}}
@media(max-width:430px){.dc-search{grid-template-columns:1fr}.dc-search button{width:100%}.dc-result{align-items:flex-start;flex-direction:column}.dc-price-main{align-items:flex-start;flex-direction:column;gap:5px}.dc-price strong{font-size:17px}}
</style>
<div class="domain-centre">
<p class="dc-intro">Find your domain, compare extensions and see the full cost before choosing. Switch currency at any time.</p>
<div class="dc-topline"><span class="dc-muted">DISPLAY PRICES IN</span><div class="dc-currency" role="group" aria-label="Currency"><button type="button" data-currency="USD" aria-pressed="true">USD ($)</button><button type="button" data-currency="NGN" aria-pressed="false">NGN (₦)</button></div></div>
<form class="dc-search"><input maxlength="63" autocomplete="off" placeholder="Enter a name, e.g. brightstudio" required><button type="submit">Check availability →</button></form>
<div class="dc-muted">CHOOSE EXTENSIONS TO CHECK</div>
<div class="dc-options">${["pages.dev","com","net","org","online","shop","io","com.ng"].map((t,i)=>'<label class="dc-option"><input type="checkbox" value="'+t+'" '+(i<6?'checked':'')+'> .'+t+'</label>').join("")}</div>
<div class="dc-results" aria-live="polite"></div><div class="dc-selected" hidden></div><section class="dc-orders"><div class="dc-muted" style="margin:20px 0 8px">YOUR DOMAIN ORDERS</div><div class="dc-order-list" aria-live="polite"><small style="color:#91a9c4">Loading your orders…</small></div></section>
<section class="dc-pricing"><div class="dc-pricing-head"><div><div class="dc-muted">CLEAR, UPFRONT PRICING</div><p>Live Hostinger catalogue pricing, refreshed when you open Domain Centre.</p></div></div>
<div class="dc-price-list">
<article class="dc-price"><div class="dc-price-main"><span class="dc-price-name">.com</span><strong data-price="com">Loading live price…</strong></div><small data-renewal="com"></small></article>
<article class="dc-price"><div class="dc-price-main"><span class="dc-price-name">.net</span><strong data-price="net">Loading…</strong></div><small data-renewal="net"></small></article>
<article class="dc-price"><div class="dc-price-main"><span class="dc-price-name">.org</span><strong data-price="org">Loading…</strong></div><small data-renewal="org"></small></article>
<article class="dc-price"><div class="dc-price-main"><span class="dc-price-name">.online</span><strong data-price="online">Loading…</strong></div><small data-renewal="online"></small></article>
<article class="dc-price"><div class="dc-price-main"><span class="dc-price-name">.shop</span><strong data-price="shop">Loading…</strong></div><small data-renewal="shop"></small></article>
<article class="dc-price"><div class="dc-price-main"><span class="dc-price-name">Other extensions</span><strong>Price on request</strong></div><small>.io, .com.ng and premium names are quoted individually before checkout.</small></article>
<article class="dc-price dc-price-pages"><div class="dc-price-main"><span class="dc-price-name">.pages.dev · DEVPAGES hosting</span><strong data-price="pages"></strong></div><div class="dc-price-columns"><small data-renewal="pages"></small><small>Launch offer: setup is currently free through 15 January 2027. After the offer, a one-time setup fee applies.</small></div><details><summary>View billing details</summary><p>After the launch offer: one-time setup <b data-setup="pages"></b>, then <b data-cycle="pages"></b> every 30 days. This is hosting, not a registrar domain purchase. Your website remains hosted on a DEVPAGES subdomain.</p></details></article>
</div></section>
<div class="dc-note">Custom-domain prices are refreshed from Hostinger when you open Domain Centre and show the first-year price plus annual renewal. Prices shown are final totals. Renewal billing begins after the initial 12-month registration period. .pages.dev is a separate hosting service billed every 30 days. Currency conversion is displayed at $1 = ₦1,500. Premium registry prices may vary. Selecting a name does not register it. Payment is required before a custom domain is submitted for registration.</div>
</div>`;
 let currency="USD";
 const form=root.querySelector("form"),nameInput=form.querySelector("input"),search=form.querySelector("button"),results=root.querySelector(".dc-results"),selected=root.querySelector(".dc-selected");
 const livePrices={};
 const renderPrices=()=>{
 root.querySelectorAll("[data-currency]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.currency===currency)));
 ["com","net","org","online","shop"].forEach(tld=>{
 const p=livePrices[tld];
 const price=root.querySelector('[data-price="'+tld+'"]');
 const renewal=root.querySelector('[data-renewal="'+tld+'"]');
 if(!p||!p.first_year_ngn){price.textContent="Live quote unavailable";renewal.textContent=p?.note||"Registrar price unavailable. Please try again later.";return;}
 price.textContent=money(p.first_year_ngn/1500,currency)+" / year";
 renewal.textContent="Annual renewal: "+money(p.renewal_year_ngn/1500,currency);
 });
 root.querySelector('[data-price="pages"]').textContent="Free during launch offer";
 root.querySelector('[data-renewal="pages"]').textContent="Then "+(currency==="NGN"?"₦5,500":"$3.67")+" every 30 days after the offer";
 root.querySelector('[data-setup="pages"]').textContent=currency==="NGN"?"₦16,000":money(16000/1500,"USD");
 root.querySelector('[data-cycle="pages"]').textContent=currency==="NGN"?"₦5,500":money(5500/1500,"USD");
 };
 const refreshPrices=async()=>{
 try{
 const {data:{session}}=await supabase.auth.getSession();
 if(!session)throw new Error("Sign in to view live registrar prices.");
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),12000);
 let response,data;
 try{
  response=await fetch("/api/domains/pricing",{headers:{Authorization:"Bearer "+session.access_token},cache:"no-store",signal:controller.signal});
  data=await response.json();
 }finally{clearTimeout(timer);}
 if(!response.ok)throw new Error(data.error||"Could not refresh registrar prices.");
 Object.assign(livePrices,data.prices||{});
 root.querySelector("[data-retry-prices]")?.remove();
 }catch(error){
 ["com","net","org","online","shop"].forEach(tld=>{const p=root.querySelector('[data-price="'+tld+'"]');if(p)p.textContent="Price unavailable";const n=root.querySelector('[data-renewal="'+tld+'"]');if(n)n.textContent=error.name==="AbortError"?"Price request timed out.":error.message;});
 let retry=root.querySelector("[data-retry-prices]");
 if(!retry){
  retry=document.createElement("button");retry.type="button";retry.className="dc-action";retry.dataset.retryPrices="1";retry.textContent="Retry live prices ↻";
  root.querySelector(".dc-pricing-head")?.append(retry);
 }
 retry.disabled=false;
 retry.onclick=async()=>{retry.disabled=true;retry.textContent="Refreshing…";await refreshPrices();if(retry.isConnected){retry.disabled=false;retry.textContent="Retry live prices ↻";}};
 }
 renderPrices();
 };
 root.querySelectorAll("[data-currency]").forEach(b=>b.addEventListener("click",()=>{currency=b.dataset.currency;renderPrices();}));
 renderPrices();
 refreshPrices();
 const loadOrders=async()=>{
  const box=root.querySelector(".dc-order-list");
  box.replaceChildren();
  const loading=document.createElement("small");
  loading.style.color="#91a9c4";
  loading.textContent="Loading your domain orders…";
  box.append(loading);
  try{
   const {data:{session}}=await supabase.auth.getSession();
   if(!session){box.textContent="Sign in to view your domain orders.";return;}
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),12000);
   let response,data;
   try{
    response=await fetch("/api/domain-orders/list",{headers:{Authorization:"Bearer "+session.access_token},cache:"no-store",signal:controller.signal});
    data=await response.json();
   }finally{clearTimeout(timer);}
   if(!response.ok)throw new Error(data.error||"Could not load orders.");
   const orders=Array.isArray(data.orders)?data.orders:[];
   if(!orders.length){box.textContent="No custom domain orders yet.";return;}
   box.replaceChildren();
   for(const order of orders){
    const row=document.createElement("div");row.className="dc-result";
    const info=document.createElement("div");
    const name=document.createElement("b");name.textContent=order.domain_name||"Domain order";
    const meta=document.createElement("small");
    const created=order.created_at?new Date(String(order.created_at).replace(" ","T")+"Z"):null;
    meta.textContent="Order placed "+(created&&!Number.isNaN(created.getTime())?created.toLocaleDateString():"date unavailable")+" · DNS: "+String(order.dns_status||"not started").replace(/_/g," ");
    info.append(name,meta);
    const status=document.createElement("span");
    const registration=order.registration_status||"not_started";
    const isRegistered=registration==="registered";
    const isFailed=registration==="failed";
    status.className="dc-status "+(isRegistered?"dc-yes":isFailed?"dc-no":"dc-pending");
    status.textContent=isRegistered?"REGISTERED":["provider_processing","setup_submitted","processing"].includes(registration)?"REGISTRAR PROCESSING":isFailed?"NEEDS ATTENTION":order.status==="paid"?"PAYMENT CONFIRMED":"AWAITING PAYMENT";
    row.append(info,status);box.append(row);
   }
  }catch(error){
   box.replaceChildren();
   const message=document.createElement("small");
   message.style.color="#ffabb6";
   message.textContent=error.name==="AbortError"?"Loading domain orders timed out. Check your connection and retry.":(error.message||"Could not load domain orders.");
   const retry=document.createElement("button");
   retry.type="button";retry.className="dc-action";retry.textContent="Retry loading orders ↻";
   retry.addEventListener("click",()=>loadOrders());
   box.append(message,retry);
  }
 };
 loadOrders();
 form.addEventListener("submit",async e=>{e.preventDefault();const name=nameInput.value.trim().toLowerCase().replace(/\.(pages\.dev|com\.ng|com|net|org|online|shop|io)$/,"");const tlds=[...root.querySelectorAll(".dc-option input:checked")].map(x=>x.value);if(!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)||!tlds.length){results.innerHTML='<p class="dc-error">Enter a valid name and select at least one extension.</p>';return;}search.disabled=true;search.textContent="Checking…";results.textContent="Checking selected extensions…";selected.hidden=true;
 try{const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Please sign in again.");const response=await fetch("/api/domains/availability",{method:"POST",headers:{Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify({name,tlds})});const data=await response.json();if(!response.ok)throw new Error(data.error||"Availability check failed.");
 results.innerHTML=data.results.map((r,i)=>{const cost=r.tld==="pages.dev"?"DEVPAGES hosting plan":r.price.first_year_ngn!=null?priceText(r.price,currency):r.price.note||"Price to be confirmed";const safe=r.domain.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));return '<div class="dc-result"><div><b>'+safe+'</b><small>'+cost+(r.premium?' · Premium domain':'')+'</small></div><div style="display:flex;align-items:center;gap:9px"><span class="dc-status '+(r.available?'dc-yes':r.checked?'dc-no':'dc-pending')+'">'+(r.available?'AVAILABLE':r.checked?'TAKEN / UNAVAILABLE':'NOT CONFIRMED')+'</span>'+(r.available&&!r.premium&&(r.tld==="pages.dev"||r.price.first_year_ngn!=null)?'<button class="dc-action" type="button" data-select="'+i+'">Select</button>':r.available?'<span class="dc-status dc-pending">QUOTE REQUIRED</span>':'')+'</div></div>';}).join("");
 results.querySelectorAll("[data-select]").forEach(b=>b.addEventListener("click",async()=>{const r=data.results[Number(b.dataset.select)];selected.hidden=false;root.dataset.selectedDomain=r.domain;selected.innerHTML='<div style="font-weight:800;margin-bottom:10px">Selected domain: <span data-domain-label></span></div><div class="dc-checkout"></div>';selected.querySelector("[data-domain-label]").textContent=r.domain;const panel=selected.querySelector(".dc-checkout");if(r.tld==="pages.dev"){panel.innerHTML='<p style="margin:0 0 10px">Continue to create your DEVPAGES hosting address. Your launch offer and hosting billing will be applied at setup.</p><button class="dc-action" type="button" data-pages-continue>Continue to hosting setup →</button>';panel.querySelector("[data-pages-continue]").addEventListener("click",async()=>{const button=panel.querySelector("button");button.disabled=true;button.textContent="Preparing hosting…";try{const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Please sign in again.");const name=r.domain.replace(/\\.pages\\.dev$/,"");const response=await fetch("/api/domains/create",{method:"POST",headers:{Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify({name})});const result=await response.json();if(!response.ok)throw new Error(result.error||"Could not start hosting setup.");if(result.promo){panel.textContent="Your promotional hosting address "+result.domain.hostname+" has been created. Continue in My websites to publish your site.";}else if(result.already_existing&&["provisioning","active"].includes(result.domain.status)){panel.textContent="Your setup payment is already recorded and "+result.domain.hostname+" is already in your DEVPAGES account. Its hosting setup is in progress. Open My websites to continue.";loadOrders();}else{const pay=await fetch("/api/paystack/initialize",{method:"POST",headers:{Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify({domain_id:result.domain.id,purpose:"setup"})});const checkout=await pay.json();if(!pay.ok)throw new Error(checkout.error||"Could not start setup payment.");if(checkout.internal_complete){panel.textContent="Setup payment confirmed. "+result.domain.hostname+" is being prepared. Open My websites to continue.";loadOrders();}else if(checkout.authorization_url){location.assign(checkout.authorization_url);}else{throw new Error(checkout.error||"Could not start setup payment.");}}}catch(err){panel.insertAdjacentHTML("beforeend",'<p class="dc-error"></p>');panel.querySelector(".dc-error").textContent=err.message;button.disabled=false;button.textContent="Try again →";}});}else{panel.innerHTML='<p style="margin:0 0 12px;color:#c4d8ed;font-size:12px">Enter the domain owner contact details for registration. These details are used for the official domain ownership record.</p><form class="dc-owner-form" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px"><input name="first_name" required autocomplete="given-name" placeholder="First name"><input name="last_name" required autocomplete="family-name" placeholder="Last name"><input name="email" type="email" required autocomplete="email" placeholder="Contact email" style="grid-column:1/-1"><input name="phone" required autocomplete="tel" placeholder="Phone with country code" style="grid-column:1/-1"><input name="address" required autocomplete="street-address" placeholder="Street address" style="grid-column:1/-1"><input name="city" required autocomplete="address-level2" placeholder="City"><input name="state" required autocomplete="address-level1" placeholder="State / region"><input name="zip" required autocomplete="postal-code" placeholder="Postal / ZIP code"><input name="country" required maxlength="2" value="NG" placeholder="Country code (e.g. NG)"><select name="project_name" style="grid-column:1/-1;padding:11px;border-radius:9px;border:1px solid #294363;background:#091626;color:#eaf3ff"><option value="">Do not connect to a DEVPAGES website yet</option></select><select name="entity_type" style="grid-column:1/-1;padding:11px;border-radius:9px;border:1px solid #294363;background:#091626;color:#eaf3ff"><option value="individual">Individual owner</option><option value="organization">Registered organization</option></select><input name="company" placeholder="Registered company name (for organization)" style="grid-column:1/-1"><button class="dc-action" type="submit" style="grid-column:1/-1;padding:12px">Continue to secure payment →</button></form><p class="dc-note">Your contact details are submitted to the domain registrar to register and manage your domain. Use accurate details; domain registration rules may require verification.</p>';const ownerForm=panel.querySelector("form");ownerForm.querySelectorAll("input").forEach(input=>{input.style.cssText="width:100%;min-width:0;box-sizing:border-box;padding:11px;border-radius:9px;border:1px solid #294363;background:#091626;color:#eaf3ff;font:12px inherit";});const projectSelect=ownerForm.querySelector('select[name="project_name"]');try{const {data:{session:projectSession}}=await supabase.auth.getSession();if(projectSession){const pr=await fetch("/api/domain-orders/projects",{headers:{Authorization:"Bearer "+projectSession.access_token}});const pd=await pr.json();(pd.projects||[]).forEach(project=>{const option=document.createElement("option");option.value=project.project_name;option.textContent=project.hostname||project.project_name;projectSelect.append(option);});}}catch{}ownerForm.addEventListener("submit",async ev=>{ev.preventDefault();const button=ownerForm.querySelector("button");button.disabled=true;button.textContent="Preparing checkout…";try{const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Please sign in again.");const contact=Object.fromEntries(new FormData(ownerForm).entries());const project_name=contact.project_name||"";delete contact.project_name;if(contact.entity_type==="organization"&&!contact.company.trim())throw new Error("Enter the registered company name.");const response=await fetch("/api/domain-orders/initialize",{method:"POST",headers:{Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},body:JSON.stringify({domain:r.domain,contact,project_name})});const checkout=await response.json();if(!response.ok||!checkout.authorization_url)throw new Error(checkout.error||"Could not start domain checkout.");location.assign(checkout.authorization_url);}catch(err){let msg=panel.querySelector(".dc-error");if(!msg){msg=document.createElement("p");msg.className="dc-error";panel.append(msg);}msg.textContent=err.message;button.disabled=false;button.textContent="Try again →";}});}}));
 }catch(err){results.innerHTML='<p class="dc-error">'+String(err.message||"Could not check availability.")+'</p>';}finally{search.disabled=false;search.textContent="Check availability →";}});
};
markup("domain-centre-member");markup("domain-centre-admin");
