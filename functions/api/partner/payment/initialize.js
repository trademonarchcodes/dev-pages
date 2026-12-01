import { json, getUser, isPaystackKeyAllowed } from "../../../_lib/billing.js";
import { originAllowed } from "../../../_lib/partner.js";

const AMOUNT_KOBO = 1500000; // USD $10 equivalent at the DEVPAGES reference rate of ₦1,500/$1.
export async function onRequestPost({request,env}) {
  if (!originAllowed(request)) return json({error:"Request origin rejected."},403);
  if (!env.DB || !isPaystackKeyAllowed(env)) return json({error:"Partner payments are temporarily unavailable. Please try again later."},503);
  const user=await getUser(request,env);
  if (!user?.id || !user.email || !user.email_confirmed_at) return json({error:"Sign in with a verified DEVPAGES account before applying."},401);
  try {
    const body=await request.json().catch(()=>({}));
    const inviteCode=String(body.invite_code||"").trim();
    if (inviteCode) {
      const {sha256Hex}=await import("../../../_lib/partner.js");
      const invite=await env.DB.prepare("SELECT id,fee_waived FROM partner_invitations WHERE token_hash=? AND revoked_at IS NULL AND (expires_at IS NULL OR datetime(expires_at)>datetime('now')) AND uses_count<max_uses").bind(await sha256Hex(inviteCode)).first();
      if (invite?.fee_waived===1) return json({fee_waived:true,message:"Your personal invitation waives the application fee. Continue to submit your application."});
    }
    const profile=await env.DB.prepare("SELECT status,fee_status,agreement_signed_at,agreement_version FROM partner_profiles WHERE user_id=?").bind(user.id).first();
    if (!profile?.agreement_signed_at || profile.agreement_version!=="2026-12-01-v2") return json({error:"Please sign the current Partner Developer Agreement before paying."},409);
    if (profile.status==="approved") return json({error:"Your Partner Developer account is already approved."},409);
    if (profile.fee_status==="paid" || profile.fee_status==="waived") return json({error:"Your application fee is already covered. Submit your application instead."},409);
    const reference="dp_partner_"+crypto.randomUUID().replace(/-/g,"");
    await env.DB.prepare("INSERT INTO partner_payments(reference,user_id,amount_kobo,currency,status) VALUES(?,?,?,'NGN','pending')").bind(reference,user.id,AMOUNT_KOBO).run();
    await env.DB.prepare("UPDATE partner_profiles SET fee_status='pending',updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(user.id).run();
    const callback=new URL("/partner-apply.html",new URL(request.url).origin);
    callback.searchParams.set("reference",reference);
    if(inviteCode) callback.searchParams.set("partner_invite",inviteCode);
    const response=await fetch("https://api.paystack.co/transaction/initialize",{
      method:"POST",
      headers:{Authorization:"Bearer "+env.PAYSTACK_SECRET_KEY,"Content-Type":"application/json",Accept:"application/json"},
      body:JSON.stringify({email:user.email,amount:AMOUNT_KOBO,currency:"NGN",reference,callback_url:callback.toString(),metadata:{user_id:user.id,purpose:"partner_developer_application",fee_usd_cents:1000}})
    });
    const data=await response.json();
    if(!response.ok || !data.status || !data.data?.authorization_url) {
      await env.DB.prepare("UPDATE partner_payments SET status='failed' WHERE reference=? AND status='pending'").bind(reference).run();
      throw new Error(data.message||"Could not start Paystack checkout.");
    }
    return json({authorization_url:data.data.authorization_url,reference,amount_kobo:AMOUNT_KOBO,currency:"NGN"});
  } catch(error) { return json({error:error.message||"Could not start partner payment."},400); }
}