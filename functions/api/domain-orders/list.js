import { json, getUser } from "../../_lib/billing.js";

// Fast, read-only member view. Registrar reconciliation is handled by the
// payment verification/webhook workflow; a dashboard GET must never wait on
// one or more external Hostinger requests before it can render saved orders.
export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Please sign in again." }, 401);
    if (!env.DB) return json({ error: "Domain-order storage is unavailable." }, 503);
    const rows = await env.DB.prepare(
      "SELECT id,domain_name,status,registration_status,dns_status,created_at,paid_at,expires_at FROM domain_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 50"
    ).bind(user.id).all();
    return json({ orders: rows.results || [] });
  } catch (error) {
    return json({ error: error?.message || "Could not load domain orders." }, 500);
  }
}
