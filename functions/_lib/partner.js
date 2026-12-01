import { getUser, json } from "./billing.js";

export const ADMIN_EMAIL = "devlyonofficial@gmail.com";
export async function partnerUser(request, env) {
  const user = await getUser(request, env);
  if (!user?.id || !user.email_confirmed_at) return { error: json({error:"Please sign in with a verified email address."},401) };
  return { user };
}
export async function requirePartner(request, env) {
  const auth = await partnerUser(request, env);
  if (auth.error) return auth;
  const profile = await env.DB.prepare("SELECT * FROM partner_profiles WHERE user_id=?").bind(auth.user.id).first();
  if (!profile || profile.status !== "approved" || !["paid","waived"].includes(profile.fee_status)) {
    return { user: auth.user, profile, error: json({error:"An approved, active Partner Developer account is required.",partner_status:profile?.status||"not_applied"},403) };
  }
  return { user: auth.user, profile };
}
export async function requirePartnerAdmin(request, env) {
  const user = await getUser(request, env);
  if (!user?.id || !user.email_confirmed_at || String(user.email||"").toLowerCase() !== ADMIN_EMAIL) return null;
  return user;
}
export async function logPartner(env, actor, action, details = {}, partnerUserId = null, leadId = null, role = "system") {
  await env.DB.prepare("INSERT INTO partner_activity(id,partner_user_id,lead_id,actor_user_id,actor_role,action,details_json) VALUES(?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),partnerUserId,leadId,actor?.id||"system",role,action,JSON.stringify(details)).run();
}
export async function notifyPartnerAdmin(env, eventType, payload = {}) {
  const admin = await env.DB.prepare("SELECT user_id FROM partner_profiles WHERE lower(user_id) IN (SELECT id FROM users WHERE lower(email)=?) LIMIT 1").bind(ADMIN_EMAIL).first().catch(()=>null);
  if (admin?.user_id) {
    await env.DB.prepare("INSERT INTO partner_notifications(id,recipient_user_id,event_type,payload_json) VALUES(?,?,?,?)")
      .bind(crypto.randomUUID(),admin.user_id,eventType,JSON.stringify(payload)).run();
  }
  await env.DB.prepare("INSERT INTO admin_activity(id,admin_email,action,details_json) VALUES(?,?,?,?)")
    .bind(crypto.randomUUID(),ADMIN_EMAIL,"partner_"+eventType,JSON.stringify(payload)).run().catch(()=>{});
}
export function originAllowed(request) {
  try { return request.headers.get("Origin") === new URL(request.url).origin; } catch { return false; }
}
export async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
export function normalizePhone(value) { return String(value||"").replace(/[^0-9+]/g,"").replace(/^00/,"+"); }
export function cleanText(value,max=500) { return String(value||"").trim().slice(0,max); }
