import { json } from "../../_lib/billing.js";
import { partnerUser, logPartner, originAllowed, sha256Hex } from "../../_lib/partner.js";

export async function onRequestGet({request,env}) {
  const {user,error}=await partnerUser(request,env);
  if(error)return error;
  const profile=await env.DB.prepare("SELECT status,fee_status,fee_usd_cents,fee_paid_minor,fee_currency,portfolio_hostname,terms_version,terms_accepted_at,approved_at,created_at,agreement_full_name,agreement_phone,agreement_location,agreement_signature,agreement_version,agreement_signed_at,admin_granted,application_submitted_at FROM partner_profiles WHERE user_id=?").bind(user.id).first();
  const inviteCode=String(new URL(request.url).searchParams.get("invite")||"").trim();
  let invitation=null;
  if(inviteCode&&inviteCode.length<=256) invitation=await env.DB.prepare("SELECT id,fee_waived FROM partner_invitations WHERE token_hash=? AND revoked_at IS NULL AND fee_waived=1 AND (expires_at IS NULL OR datetime(expires_at)>datetime('now')) AND uses_count<max_uses").bind(await sha256Hex(inviteCode)).first();
  const eligible=Boolean(invitation || profile&&(["paid","waived"].includes(profile.fee_status)||Number(profile.admin_granted)===1));
  return json({user:{id:user.id,email:user.email},profile:profile||null,invite_present:Boolean(invitation),eligible,application_fee_ngn:15000,application_fee_usd:10});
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
      const fullName=String(body.full_name||"").trim().replace(/\\s+/g," ").slice(0,120);
      const phone=String(body.phone||"").trim().slice(0,40);
      const location=String(body.location||"").trim().slice(0,120);
      const signature=String(body.signature||"").trim().replace(/\\s+/g," ").slice(0,120);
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
    if(body.action!=="apply")return json({error:"Unsupported action."},400);
    if(!existing?.agreement_signed_at||existing.agreement_version!=="2026-12-01-v2")return json({error:"Please read and sign the current Partner Developer Agreement before applying."},400);
    if(existing.status==="approved")return json({error:"Your Partner Developer account is already approved."},409);
    if(existing.application_submitted_at)return json({error:"Your application has already been submitted and is awaiting DEVPAGES review.",status:"pending"},409);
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
      invite=await env.DB.prepare("SELECT * FROM partner_invitations WHERE token_hash=? AND revoked_at IS NULL AND fee_waived=1 AND (expires_at IS NULL OR datetime(expires_at)>datetime('now')) AND uses_count<max_uses").bind(await sha256Hex(inviteCode)).first();
      if(!invite && !(["paid","waived"].includes(existing.fee_status)||Number(existing.admin_granted)===1))return json({error:"This personal invitation is invalid, expired or has reached its usage limit. Use a valid invitation or pay the application fee."},400);
    }
    const feeWaived=Boolean(invite);
    const feeCovered=["paid","waived"].includes(existing.fee_status)||Number(existing.admin_granted)===1;
    if(!feeWaived&&!feeCovered)return json({error:"Pay the $10 Partner Developer application fee before submitting, or use a valid personal invitation link."},403);
    if(invite) {
      const consumed=await env.DB.prepare("UPDATE partner_invitations SET uses_count=uses_count+1 WHERE id=? AND revoked_at IS NULL AND fee_waived=1 AND uses_count<max_uses AND (expires_at IS NULL OR datetime(expires_at)>datetime('now'))").bind(invite.id).run();
      if(!consumed.meta?.changes)return json({error:"This invitation link has reached its usage limit or expired."},409);
    }
    const feeStatus=feeWaived?"waived":existing.fee_status;
    await env.DB.prepare("UPDATE partner_profiles SET email=?,status='pending',fee_status=?,invitation_id=COALESCE(?,invitation_id),portfolio_hostname=?,portfolio_verified_at=NULL,terms_version='2026-12-01-v2',terms_accepted_at=CURRENT_TIMESTAMP,application_submitted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE user_id=?")
      .bind(user.email.toLowerCase(),feeStatus,invite?.id||null,portfolio,user.id).run();
    await logPartner(env,user,"application_submitted",{fee_status:feeStatus,fee_source:feeWaived?"personal_invitation":"verified_partner_payment",portfolio},user.id,null,"partner");
    return json({success:true,fee_status:feeStatus,status:"pending",message:"Your Partner Developer application has been submitted. DEVPAGES will review it and notify you after a decision."});
  } catch(e) { return json({error:e.message||"Could not submit partnership application."},400); }
}