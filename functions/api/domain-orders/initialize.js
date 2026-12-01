import { json, getUser, isPaystackKeyAllowed } from "../../_lib/billing.js";
import { fetchHostingerDomainPrice } from "../../_lib/hostinger-pricing.js";

const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const clean = value => String(value || "").trim();

async function hostinger(path, token, options = {}) {
  const response = await fetch("https://developers.hostinger.com" + path, {
    ...options,
    headers: { Authorization: "Bearer " + token, Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
  });
  const raw = await response.text();
  let data; try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (!response.ok) throw new Error(data.message || data.errors?.[0]?.message || "Registrar service is temporarily unavailable.");
  return { data, status: response.status };
}

export async function onRequestPost({ request, env }) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);
  if (!env.DB || !env.HOSTINGER_API_TOKEN || !isPaystackKeyAllowed(env)) return json({ error: "Domain checkout is temporarily unavailable. Please try again later." }, 503);
  try {
    const user = await getUser(request, env);
    if (!user?.id || !user.email) return json({ error: "Please sign in again." }, 401);
    const body = await request.json();
    const domain = clean(body.domain).toLowerCase();
    const parts = domain.split(".");
    const tld = parts.slice(1).join(".");
    const name = parts[0];
    if (parts.length < 2 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) return json({ error: "Enter a valid domain name." }, 400);
    const contact = body.contact || {};
    const projectName = clean(body.project_name).toLowerCase();
    if (projectName) {
      const ownedProject = await env.DB.prepare("SELECT project_name FROM managed_domains WHERE project_name=? AND user_id=? AND status IN ('active','provisioning') AND deleted_at IS NULL").bind(projectName,user.id).first();
      if (!ownedProject) return json({ error: "Choose a DEVPAGES website project belonging to your account, or leave this field blank." }, 400);
    }
    const required = ["first_name","last_name","email","phone","address","city","state","zip","country"];
    for (const field of required) if (!clean(contact[field])) return json({ error: "Please complete all domain contact fields." }, 400);
    if (!validEmail(clean(contact.email)) || !/^[A-Z]{2}$/i.test(clean(contact.country))) return json({ error: "Enter a valid email and a two-letter country code." }, 400);
    if (contact.entity_type === "organization" && !clean(contact.company)) return json({ error: "Enter the registered company name." }, 400);
    if (clean(contact.phone).length < 7 || clean(contact.phone).length > 30) return json({ error: "Enter a valid phone number with country code." }, 400);

    const availability = await hostinger("/api/domains/v1/availability", env.HOSTINGER_API_TOKEN, {
      method: "POST", body: JSON.stringify({ domain: name, tlds: [tld], with_alternatives: false })
    });
    const availRows = Array.isArray(availability.data) ? availability.data : Array.isArray(availability.data.data) ? availability.data.data : [];
    const available = availRows.find(x => String(x.domain || "").toLowerCase() === domain || String(x.tld || "").toLowerCase() === tld);
    if (!available || !(available.is_available ?? available.available)) return json({ error: "This domain is no longer available. Please search again." }, 409);
    if (available.is_premium ?? available.premium) return json({ error: "This is a premium domain. Please contact DEVPAGES for a confirmed premium quote." }, 409);

    const livePrice = await fetchHostingerDomainPrice(env, tld);
    const amountKobo = livePrice.first_year_ngn * 100;
    const itemId = livePrice.item_id;
    if (!itemId || !Number.isSafeInteger(amountKobo) || amountKobo <= 0) return json({ error: "The registrar's current price could not be confirmed. Please try again." }, 503);

    const orderId = crypto.randomUUID();
    const reference = "dpdom_" + crypto.randomUUID().replace(/-/g, "");
    const details = {
      first_name: clean(contact.first_name), last_name: clean(contact.last_name), email: clean(contact.email).toLowerCase(),
      phone: clean(contact.phone), address: clean(contact.address), city: clean(contact.city), state: clean(contact.state),
      zip: clean(contact.zip), country: clean(contact.country).toUpperCase(), entity_type: contact.entity_type === "organization" ? "organization" : "individual",
      company: clean(contact.company)
    };
    await env.DB.prepare("INSERT INTO domain_orders(id,user_id,domain_name,registrar,registration_price_minor,markup_minor,currency,status,hostinger_item_id,customer_amount_kobo,paystack_reference,customer_details_json,registration_status,pages_project_name) VALUES(?,?,?,'hostinger',?,0,'USD','pending',?,?,?,?,'not_started',?)")
      .bind(orderId,user.id,domain,Math.round(livePrice.supplier_first_year_usd * 100),itemId,amountKobo,reference,JSON.stringify(details),projectName || null).run();

    const callback = new URL("/domain-order-return.html", new URL(request.url).origin);
    callback.searchParams.set("reference", reference);
    const payment = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST", headers: { Authorization: "Bearer " + env.PAYSTACK_SECRET_KEY, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ email: user.email, amount: amountKobo, currency: "NGN", reference, callback_url: callback.toString(), metadata: { user_id: user.id, domain_order_id: orderId, domain, purpose: "domain_registration" } })
    });
    const payData = await payment.json();
    if (!payment.ok || !payData.status || !payData.data?.authorization_url) {
      await env.DB.prepare("DELETE FROM domain_orders WHERE id=? AND user_id=? AND status='pending'").bind(orderId,user.id).run();
      throw new Error(payData.message || "Could not start checkout.");
    }
    return json({ order_id: orderId, domain, amount_kobo: amountKobo, currency: "NGN", price_usd: livePrice.first_year, price_ngn: livePrice.first_year_ngn, supplier_price_usd: livePrice.supplier_first_year_usd, markup_ngn: 5000, authorization_url: payData.data.authorization_url, reference });
  } catch (error) {
    return json({ error: error.message || "Could not create domain order." }, 400);
  }
}
