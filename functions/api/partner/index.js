import { getUser, json, isPaystackKeyAllowed } from "../../_lib/billing.js";
import { partnerUser, logPartner, originAllowed, sha256Hex } from "../../_lib/partner.js";

const FEE_NGN_KOBO = 1500000; // $10 at DEVPAGES' configured planning rate of ₦1,500/USD.

export async function onRequestGet({request,env}) {
  const {user,error}=await partnerUser(request,env);
  if(error)return error;
  const profile=await env.DB.prepare("SELECT status,fee_status,fee_usd_cents,portfolio_hostname,terms_version,terms_accepted_at,approved_at,created_at,agreement_full_name,agreement_phone,agreement_location,agreement_signature,agreement_version,agreement_signed_at,admin_granted FROM partner_profiles WHERE user_id=?").bind(user.id).first();
  const invitation=new URL(request.url).searchParams.get("invite");
  return json({user:{id:user.id,email:user.email},profile:profile||null,invite_present:Boolean(invitation)});
}
export async function onRequestPost({request,env}) {
  if(!originAllowed(request))return json({error:"Request origin rejected."},403);
  const {user,error}=await partnerUser(request,env);
  if(error)return error;
  try {
    const body=await request.json();
    const existing=await env.DB.prepare("SELECT * FROM partner_profiles WHERE user_id=?").bind(user.id).first();
    if(body.action==="update_portfolio") {
      if(!existing)return json({error:"Complete your partner agreement and application before adding a portfolio."},409);
      const input=String(body.portfolio_hostname||"").trim();
      if(input.length>300)return json({error:"Portfolio website must be 300 characters or fewer."},400);
      let portfolioUrl;
      try { portfolioUrl=new URL(input); } catch { return json({error:"Enter a complete portfolio URL starting with https:// or http://."},400); }
      if(!["https:","http:"].includes(portfolioUrl.protocol)||!portfolioUrl.hostname||portfolioUrl.username||portfolioUrl.password)
        return json({error:"Enter a valid public portfolio website URL."},400);
      const portfolio=portfolioUrl.toString();
      await env.DB.prepare("UPDATE partner_profiles SET portfolio_hostname=?,portfolio_verified_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(portfolio,user.id).run();
      await logPartner(env,user,"portfolio_added",{portfolio},user.id,null,"partner");
      return json({success:true,portfolio_hostname:portfolio,message:"Portfolio saved. Your Partner Developer lead access is now unlocked."});
    }
    if(body.action==="sign_agreement") {
      const fullName=String(body.full_name||"").trim().replace(/\s+/g," ").slice(0,120);
      const phone=String(body.phone||"").trim().slice(0,40);
      const location=String(body.location||"").trim().slice(0,120);
      const signature=String(body.signature||"").trim().replace(/\s+/g," ").slice(0,120);
      if(fullName.length<3||!phone||location.length<2||signature!==fullName||body.confirmed!==true)
        return json({error:"Complete your details, type your full legal name as your signature, and confirm the agreement."},400);
      if(existing) {
        await env.DB.prepare("UPDATE partner_profiles SET email=?,agreement_full_name=?,agreement_phone=?,agreement_location=?,agreement_signature=?,agreement_version='2026-12-01-v2',agreement_signed_at=CURRENT_TIMESTAMP,terms_version='2026-12-01-v2',terms_accepted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE user_id=?")
          .bind(user.email.toLowerCase(),fullName,phone,location,signature,user.id).run();
      } else {
        await env.DB.prepare("INSERT INTO partner_profiles(user_id,email,status,fee_status,fee_usd_cents,agreement_full_name,agreement_phone,agreement_location,agreement_signature,agreement_version,agreement_signed_at,terms_version,terms_accepted_at) VALUES(?,?,'pending','unpaid',1000,?,?,?,?,'2026-12-01-v2',CURRENT_TIMESTAMP,'2026-12-01-v2',CURRENT_TIMESTAMP)")
          .bind(user.id,user.email.toLowerCase(),fullName,phone,location,signature).run();
      }
      await logPartner(env,user,"agreement_signed",{agreement_version:"2026-12-01-v2"},user.id,null,"partner");
      return json({success:true,agreement_signed:true,signed_at:new Date().toISOString(),message:"Agreement signed and saved to your DEVPAGES account."});
    }
    if(body.action==="verify") {
      const reference=String(body.reference||"").trim();
      if(!reference||!env.PAYSTACK_SECRET_KEY||!isPaystackKeyAllowed(env))return json({error:"Payment verification is unavailable."},503);
      const response=await fetch("https://api.paystack.co/transaction/verify/"+encodeURIComponent(reference),{headers:{Authorization:"Bearer "+env.PAYSTACK_SECRET_KEY,Accept:"application/json"}});
      const data=await response.json();
      const txn=data.data;
      const pendingPayment=await env.DB.prepare("SELECT reference FROM partner_payments WHERE reference=? AND user_id=? AND status='pending'").bind(reference,user.id).first();
      if(!response.ok||!data.status||!pendingPayment||txn?.status!=="success"||txn.reference!==reference||Number(txn.amount)!==FEE_NGN_KOBO||txn.currency!=="NGN"||txn.metadata?.user_id!==user.id||txn.metadata?.purpose!=="partner_developer_fee")return json({error:"The partnership payment could not be verified."},400);
      await env.DB.batch([
        env.DB.prepare("UPDATE partner_payments SET status='success',paid_at=CURRENT_TIMESTAMP,provider_payload_json=? WHERE reference=? AND user_id=?").bind(JSON.stringify({channel:txn.channel,paid_at:txn.paid_at}),reference,user.id),
        env.DB.prepare("UPDATE partner_profiles SET fee_status='paid',fee_paid_minor=?,fee_currency='NGN',updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND status IN ('pending','approved')").bind(FEE_NGN_KOBO,user.id)
      ]);
      await logPartner(env,user,"partnership_fee_paid",{reference,amount_minor:FEE_NGN_KOBO},user.id,null,"partner");
      return json({success:true,message:"Payment verified. Your application is awaiting DEVPAGES approval."});
    }
    if(body.action!=="apply")return json({error:"Unsupported action."},400);
    if(existing&&["approved","pending"].includes(existing.status)&&["paid","waived"].includes(existing.fee_status))return json({error:"Your partnership application already exists.",status:existing.status,fee_status:existing.fee_status},409);
    if(!existing?.agreement_signed_at||existing.agreement_version!=="2026-12-01-v2")return json({error:"Please read and sign the current Partner Developer Agreement before applying."},400);
    const portfolioInput=String(body.portfolio_hostname||"").trim();
    let portfolio="";
    if(portfolioInput) {
      if(portfolioInput.length>300)return json({error:"Portfolio website must be 300 characters or fewer."},400);
      let portfolioUrl;
      try { portfolioUrl=new URL(portfolioInput); } catch { return json({error:"Enter a complete portfolio URL starting with https:// or http://."},400); }
      if(!["https:","http:"].includes(portfolioUrl.protocol)||!portfolioUrl.hostname||portfolioUrl.username||portfolioUrl.password)
        return json({error:"Enter a valid public portfolio website URL."},400);
      portfolio=portfolioUrl.toString();
    }
    const inviteCode=String(body.invite_code||new URL(request.url).searchParams.get("invite")||"").trim();
    let invite=null;
    if(inviteCode) {
      invite=await env.DB.prepare("SELECT * FROM partner_invitations WHERE token_hash=? AND revoked_at IS NULL AND (expires_at IS NULL OR datetime(expires_at)>datetime('now')) AND uses_count<max_uses").bind(await sha256Hex(inviteCode)).first();
      if(!invite)return json({error:"This personal invitation is invalid, expired or has reached its usage limit."},400);
    }
    if(invite?.fee_waived) {
      const consumed=await env.DB.prepare("UPDATE partner_invitations SET uses_count=uses_count+1 WHERE id=? AND revoked_at IS NULL AND uses_count<max_uses AND (expires_at IS NULL OR datetime(expires_at)>datetime('now'))").bind(invite.id).run();
      if(!consumed.meta?.changes)return json({error:"This invitation link has reached its usage limit or expired."},409);
      await env.DB.prepare("INSERT INTO partner_profiles(user_id,email,status,fee_status,fee_usd_cents,invitation_id,portfolio_hostname,portfolio_verified_at,terms_version,terms_accepted_at) VALUES(?,?,'pending','waived',1000,?,?,NULL,?,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,status='pending',fee_status='waived',invitation_id=excluded.invitation_id,portfolio_hostname=excluded.portfolio_hostname,portfolio_verified_at=NULL,terms_version=excluded.terms_version,terms_accepted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP").bind(user.id,user.email.toLowerCase(),invite.id,portfolio,"2026-12-01").run();
      await logPartner(env,user,"application_submitted",{fee_status:"waived",portfolio},user.id,null,"partner");
      return json({success:true,fee_waived:true,status:"pending",message:"Application submitted. DEVPAGES will review it."});
    }
    if(!env.PAYSTACK_SECRET_KEY||!isPaystackKeyAllowed(env))return json({error:"Partnership payments are temporarily unavailable. Please try again later."},503);
    const reference="DPARTNER-"+crypto.randomUUID().replace(/-/g,"").slice(0,20).toUpperCase();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO partner_profiles(user_id,email,status,fee_status,fee_usd_cents,portfolio_hostname,portfolio_verified_at,terms_version,terms_accepted_at) VALUES(?,?,'pending','pending',1000,?,NULL,?,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,status='pending',fee_status='pending',portfolio_hostname=excluded.portfolio_hostname,portfolio_verified_at=NULL,terms_version=excluded.terms_version,terms_accepted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP").bind(user.id,user.email.toLowerCase(),portfolio,"2026-12-01"),
      env.DB.prepare("INSERT INTO partner_payments(reference,user_id,amount_minor,currency,status) VALUES(?,?,?,'NGN','pending')").bind(reference,user.id,FEE_NGN_KOBO)
    ]);
    const response=await fetch("https://api.paystack.co/transaction/initialize",{method:"POST",headers:{Authorization:"Bearer "+env.PAYSTACK_SECRET_KEY,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({email:user.email,amount:FEE_NGN_KOBO,reference,callback_url:new URL("/account.html#partner",request.url).toString(),metadata:{user_id:user.id,purpose:"partner_developer_fee",fee_usd_cents:1000}})});
    const data=await response.json();
    if(!response.ok||!data.status||!data.data?.authorization_url)throw new Error(data.message||"Could not initialize partnership payment.");
    await logPartner(env,user,"application_payment_started",{reference,amount_minor:FEE_NGN_KOBO},user.id,null,"partner");
    return json({success:true,authorization_url:data.data.authorization_url,reference,amount_minor:FEE_NGN_KOBO,currency:"NGN"});
  } catch(e) { return json({error:e.message||"Could not submit partnership application."},400); }
}
