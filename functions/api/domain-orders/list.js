import { json, getUser } from "../../_lib/billing.js";
import { connectDomainToPages } from "../../_lib/domain-orders.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request,env);
    if (!user?.id) return json({ error: "Please sign in again." },401);
    const rows = await env.DB.prepare("SELECT * FROM domain_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all();
    const orders = rows.results || [];
    if (env.HOSTINGER_API_TOKEN) {
      for (const order of orders) {
        try {
          if (order.registration_status === "provider_processing") {
            const response = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio",{headers:{Authorization:"Bearer "+env.HOSTINGER_API_TOKEN,Accept:"application/json"}});
            const raw = await response.json();
            if (response.ok) {
              const portfolio = Array.isArray(raw) ? raw : Array.isArray(raw.data) ? raw.data : [];
              const found = portfolio.find(x=>String(x.domain||x.name||"").toLowerCase()===order.domain_name.toLowerCase());
              if (found) {
                await env.DB.prepare("UPDATE domain_orders SET status='registered',registration_status='registered',registrar_order_id=COALESCE(registrar_order_id,?),updated_at=CURRENT_TIMESTAMP WHERE id=? AND registration_status='provider_processing'")
                  .bind(String(found.id||found.order_id||""),order.id).run();
                order.status="registered";order.registration_status="registered";
              }
            }
          }
          if (order.registration_status === "registered" && order.pages_project_name && ["not_started","needs_attention"].includes(order.dns_status||"not_started")) {
            try {
              const dns = await connectDomainToPages(env,order,order.domain_name);
              order.dns_status=dns.status;
            } catch (dnsError) {
              await env.DB.prepare("UPDATE domain_orders SET dns_status='needs_attention',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(order.id).run();
              order.dns_status="needs_attention";
              order.dns_error=dnsError.message;
            }
          }
        } catch {}
      }
    }
    const safe = orders.map(o=>({id:o.id,domain_name:o.domain_name,status:o.status,registration_status:o.registration_status,dns_status:o.dns_status,created_at:o.created_at,paid_at:o.paid_at,expires_at:o.expires_at,dns_error:o.dns_error||null}));
    return json({ orders: safe });
  } catch (error) {
    return json({ error: error.message || "Could not load domain orders." },500);
  }
}
