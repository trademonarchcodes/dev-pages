import { json, getUser } from "../../_lib/billing.js";

export async function onRequestGet({ request, env }) {
  if (request.headers.get("Origin") && request.headers.get("Origin") !== new URL(request.url).origin) {
    return json({ error: "Request origin rejected." }, 403);
  }

  const user = await getUser(request, env);
  if (!user?.id) return json({ error: "Please sign in." }, 401);
  if (!env.HOSTINGER_API_TOKEN) return json({ connected: false, error: "Hostinger API token is not configured." }, 503);

  try {
    const response = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio", {
      method: "GET",
      headers: {
        Authorization: "Bearer " + env.HOSTINGER_API_TOKEN,
        Accept: "application/json"
      }
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }

    if (!response.ok) {
      const message = typeof data?.message === "string" ? data.message : "Hostinger rejected the API request.";
      return json({ connected: false, error: message, status: response.status }, response.status === 401 || response.status === 403 ? 502 : 503);
    }

    const domains = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : Array.isArray(data?.domains) ? data.domains : [];
    return json({ connected: true, provider: "Hostinger", registered_domains: domains.length });
  } catch {
    return json({ connected: false, error: "Could not reach Hostinger. Please try again." }, 502);
  }
}
