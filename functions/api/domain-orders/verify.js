import { json, getUser, isPaystackKeyAllowed } from "../../_lib/billing.js";
import { processDomainOrderReference } from "../../_lib/domain-orders.js";

export async function onRequestPost({ request, env }) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);
  if (!env.DB || !isPaystackKeyAllowed(env)) return json({ error: "Payment verification is temporarily unavailable." }, 503);
  try {
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Please sign in again." }, 401);
    const { reference } = await request.json();
    if (typeof reference !== "string" || !reference.startsWith("dpdom_")) return json({ error: "Invalid domain payment reference." }, 400);
    const order = await env.DB.prepare("SELECT id FROM domain_orders WHERE paystack_reference=? AND user_id=?").bind(reference,user.id).first();
    if (!order) return json({ error: "Domain order not found." }, 404);
    const result = await processDomainOrderReference(env,reference);
    return json({ success: true, ...result });
  } catch (error) {
    return json({ error: error.message || "Could not verify domain payment." }, 400);
  }
}
