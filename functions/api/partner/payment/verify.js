import { json, getUser, verifyPaystack, isPaystackKeyAllowed } from "../../../_lib/billing.js";
import { originAllowed, logPartner } from "../../../_lib/partner.js";
export async function onRequestPost({request,env}) {
  if (!originAllowed(request)) return json({error:"Request origin rejected."},403);
  if (!env.DB || !isPaystackKeyAllowed(env)) return json({error:"Partner payment verification is temporarily unavailable."},503);
  const user=await getUser(request,env);
  if (!user?.id || !user.email_confirmed_at) return json({error:"Please sign in again."},401);
  try {
    const {reference}=await request.json();
    if(typeof reference!=="string" || !reference.startsWith("dp_partner_")) return json({error:"A valid partner payment reference is required."},400);
    const payment=await env.DB.prepare("SELECT reference,user_id,amount_minor,currency,status FROM partner_payments WHERE reference=? AND user_id=?").bind(reference,user.id).first();
    if(!payment) return json({error:"Partner payment record not found."},404);
    if(payment.status==="success"){await env.DB.prepare("UPDATE partner_profiles SET fee_status='paid',fee_paid_minor=?,fee_currency='NGN',updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(payment.amount_minor,user.id).run();return json({success:true,already_verified:true,message:"Your $10 application fee is confirmed. Submit your application to continue."});}
    const transaction=await verifyPaystack(reference,env.PAYSTACK_SECRET_KEY);
    if(Number(transaction.amount)!==Number(payment.amount_minor) || transaction.currency!==payment.currency || transaction.reference!==payment.reference || String(transaction.customer?.email||"").toLowerCase()!==String(user.email||"").toLowerCase()) {
      return json({error:"The payment details do not match this application. Contact DEVPAGES support before retrying."},409);
    }
    await env.DB.prepare("UPDATE partner_payments SET status='success',paid_at=CURRENT_TIMESTAMP,provider_payload_json=? WHERE reference=? AND user_id=? AND status='pending'").bind(JSON.stringify({reference:transaction.reference,amount:transaction.amount,currency:transaction.currency,status:transaction.status}),reference,user.id).run();
    await env.DB.prepare("UPDATE partner_profiles SET fee_status='paid',fee_paid_minor=?,fee_currency='NGN',updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(payment.amount_minor,user.id).run();
    await logPartner(env,user,"application_fee_paid",{reference,amount_minor:payment.amount_minor,currency:"NGN"},user.id,null,"partner");
    return json({success:true,message:"Your $10 application fee is confirmed. Submit your application to continue."});
  } catch(error) { return json({error:error.message||"Partner payment verification failed."},400); }
}