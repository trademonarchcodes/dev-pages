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
          if (["provider_processing","setup_submitted"].includes(order.registration_status)) {
            const detailsResponse = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio/"+encodeURIComponent(order.domain_name),{headers:{Authorization:"Bearer "+env.HOSTINGER_API_TOKEN,Accept:"application/json"}});
            if (detailsResponse.ok) {
              await env.DB.prepare("UPDATE domain_orders SET status='registered',registration_status='registered',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(order.id).run();
              order.status="registered";order.registration_status="registered";
            } else if (order.registration_status === "provider_processing") {
              const response = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio",{headers:{Authorization:"Bearer "+env.HOSTINGER_API_TOKEN,Accept:"application/json"}});
              const raw = await response.json();
              const portfolio = Array.isArray(raw) ? raw : Array.isArray(raw.data) ? raw.data : [];
              const found = portfolio.find(x=>String(x.domain||x.name||"").toLowerCase()===order.domain_name.toLowerCase());
              if (found) {
                const contact = JSON.parse(order.customer_details_json||"{}");
                if (!contact.whois_id) {
                  await env.DB.prepare("UPDATE domain_orders SET registration_status='failed',registrar_response_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
                    .bind(JSON.stringify({error:"Registrar order exists but the saved WHOIS contact profile is missing."}),order.id).run();
                  order.registration_status="failed";
                } else {
                  const setup = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio/"+encodeURIComponent(order.domain_name)+"/setup",{
                    method:"POST",headers:{Authorization:"Bearer "+env.HOSTINGER_API_TOKEN,"Content-Type":"application/json",Accept:"application/json"},
                    body:JSON.stringify({domain_contacts:{owner_id:contact.whois_id,admin_id:contact.whois_id,billing_id:contact.whois_id,tech_id:contact.whois_id}})
                  });
                  const setupData = await setup.json().catch(()=>({}));
                  if (setup.ok) {
                    await env.DB.prepare("UPDATE domain_orders SET registration_status='setup_submitted',registrar_response_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
                      .bind(JSON.stringify({setup:setupData}).slice(0,8000),order.id).run();
                    order.registration_status="setup_submitted";
                  } else {
                    await env.DB.prepare("UPDATE domain_orders SET registration_status='failed',registrar_response_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
                      .bind(JSON.stringify({setup_error:setupData.message||"Registrar setup failed"}).slice(0,4000),order.id).run();
                    order.registration_status="failed";
                  }
                }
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
