import { verifyPaystack } from "./billing.js";

async function hostinger(path, token, options = {}) {
  const response = await fetch("https://developers.hostinger.com" + path, {
    ...options,
    headers: { Authorization: "Bearer " + token, Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}) }
  });
  const raw = await response.text();
  let data; try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (!response.ok) throw new Error(data.message || data.errors?.[0]?.message || "Hostinger registration request failed.");
  return { data, status: response.status };
}

export async function processDomainOrderPayment(env, order, transaction) {
  if (transaction.status !== "success" || transaction.reference !== order.paystack_reference || transaction.amount !== order.customer_amount_kobo || transaction.currency !== "NGN") {
    throw new Error("Payment details do not match this domain order.");
  }
  const current = await env.DB.prepare("SELECT * FROM domain_orders WHERE id=?").bind(order.id).first();
  if (!current) throw new Error("Domain order was not found.");
  if (current.status === "registered" || current.registration_status === "provider_processing") return { already_processed: true, status: current.registration_status };
  if (!["pending","paid"].includes(current.status)) throw new Error("This domain order cannot be processed.");
  const lock = await env.DB.prepare("UPDATE domain_orders SET status='paid',registration_status='processing',paid_at=COALESCE(paid_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=? AND registration_status IN ('not_started','failed') AND status IN ('pending','paid')").bind(current.id).run();
  if (!lock.meta?.changes) {
    const latest = await env.DB.prepare("SELECT registration_status,status FROM domain_orders WHERE id=?").bind(current.id).first();
    if (latest?.registration_status === "registered" || latest?.registration_status === "provider_processing") return { already_processed: true, status: latest.registration_status };
    throw new Error("Your payment is confirmed and registration is already being processed. Refresh the order status shortly.");
  }
  try {
    if (!env.HOSTINGER_API_TOKEN) throw new Error("Registrar connection is unavailable.");
    const details = JSON.parse(current.customer_details_json || "{}");
    const tld = current.domain_name.split(".").slice(1).join(".");
    const whois = await hostinger("/api/domains/v1/whois", env.HOSTINGER_API_TOKEN, {
      method: "POST",
      body: JSON.stringify({
        tld,
        entity_type: details.entity_type === "organization" ? "organization" : "individual",
        country: details.country,
        whois_details: {
          first_name: details.first_name, last_name: details.last_name, email: details.email,
          phone: details.phone, address: details.address, city: details.city, state: details.state, zip: details.zip,
          ...(details.company ? { company: details.company } : {})
        }
      })
    });
    const whoisId = whois.data.id;
    if (!whoisId) throw new Error("Registrar did not create the domain contact profile. Registration has not been attempted.");
    const purchase = await hostinger("/api/domains/v1/portfolio", env.HOSTINGER_API_TOKEN, {
      method: "POST",
      body: JSON.stringify({
        domain: current.domain_name,
        item_id: current.hostinger_item_id,
        domain_contacts: { owner_id: whoisId, admin_id: whoisId, billing_id: whoisId, tech_id: whoisId }
      })
    });
    const response = purchase.data;
    const providerOrderId = response.id || response.order_id || response.reference || null;
    const pending = purchase.status === 202 || response.status === "pending" || response.status === "processing";
    const state = pending ? "provider_processing" : "registered";
    await env.DB.prepare("UPDATE domain_orders SET status=?,registration_status=?,registrar_order_id=?,registrar_response_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(pending ? "paid" : "registered",state,providerOrderId,JSON.stringify(response).slice(0,12000),current.id).run();
    return { registered: !pending, provider_processing: pending, registrar_order_id: providerOrderId };
  } catch (error) {
    await env.DB.prepare("UPDATE domain_orders SET status='paid',registration_status='failed',registrar_response_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(JSON.stringify({ error: error.message }).slice(0,4000),current.id).run();
    throw new Error("Payment was confirmed, but domain registration needs attention: " + error.message);
  }
}

export async function processDomainOrderReference(env, reference) {
  const order = await env.DB.prepare("SELECT * FROM domain_orders WHERE paystack_reference=?").bind(reference).first();
  if (!order) return { found: false };
  const transaction = await verifyPaystack(reference, env.PAYSTACK_SECRET_KEY);
  const result = await processDomainOrderPayment(env, order, transaction);
  return { found: true, order_id: order.id, ...result };
}
