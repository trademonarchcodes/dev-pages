import { json, getUser, getCloudflareAccessToken } from "../../_lib/billing.js";
import { fetchHostingerDomainPrice } from "../../_lib/hostinger-pricing.js";

const ALLOWED_TLDS = new Set(["pages.dev","com","net","org","online","shop","io","com.ng","ng","co","dev","app","site","store"]);
const validName = value => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value);

export async function onRequestPost({ request, env }) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);
  try {
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Please sign in." }, 401);
    const body = await request.json();
    const name = String(body.name || "").trim().toLowerCase();
    const tlds = [...new Set((Array.isArray(body.tlds) ? body.tlds : []).map(x => String(x).trim().toLowerCase().replace(/^\./, "")))];
    if (!validName(name) || !tlds.length || tlds.length > 8 || tlds.some(t => !ALLOWED_TLDS.has(t))) {
      return json({ error: "Enter a valid name and choose up to 8 supported extensions." }, 400);
    }
    const results = [];
    const customTlds = tlds.filter(t => t !== "pages.dev");
    if (tlds.includes("pages.dev")) {
      const accountsResult = await env.DB.prepare("SELECT account_id FROM devcloud_accounts WHERE status='active' ORDER BY is_default DESC, created_at ASC").all();
      const accounts = accountsResult.results || [];
      let available = false, checked = false;
      for (const account of accounts) {
        const { tokens } = await getCloudflareAccessToken(env, user.id, account.account_id);
        const url = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account.account_id) + "/pages/projects/" + encodeURIComponent(name);
        const response = await fetch(url, { headers: { Authorization: "Bearer " + tokens.access_token } });
        if (response.ok) { checked = true; available = false; break; }
        if (response.status === 404) {
          checked = true; available = true;
          const reserved = await env.DB.prepare("SELECT id FROM managed_domains WHERE project_name=? AND deleted_at IS NULL LIMIT 1").bind(name).first();
          if (reserved) available = false;
        } else {
          const d = await response.json().catch(() => ({}));
          throw new Error(d.errors?.[0]?.message || "Cloudflare availability check failed.");
        }
        if (!available) break;
      }
      results.push({ tld: "pages.dev", domain: name + ".pages.dev", available: checked && available, price: { type: "hosting", note: "DEVPAGES hosting plan applies; this is not a registrar domain." }, checked });
    }
    if (customTlds.length) {
      if (!env.HOSTINGER_API_TOKEN) return json({ error: "Custom-domain availability is temporarily unavailable. Please try again later." }, 503);
      const response = await fetch("https://developers.hostinger.com/api/domains/v1/availability", {
        method: "POST",
        headers: { Authorization: "Bearer " + env.HOSTINGER_API_TOKEN, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ domain: name, tlds: customTlds, with_alternatives: false })
      });
      const raw = await response.text();
      let data; try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
      if (!response.ok) return json({ error: response.status === 429 ? "Domain search is busy. Please wait a minute and try again." : (data?.message || "Registrar availability check failed.") }, 502);
      const items = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : Array.isArray(data?.results) ? data.results : [];
      for (const tld of customTlds) {
        const item = items.find(x => String(x.tld || x.extension || x.domain || "").toLowerCase().replace(/^.*\./, "").replace(/^\./, "") === tld || String(x.domain || "").toLowerCase() === name + "." + tld);
        const available = item ? Boolean(item.is_available ?? item.available) : false;
        const premium = Boolean(item?.is_premium ?? item?.premium);
        let price = { type: "quote", note: "Live registrar price unavailable; contact DEVPAGES for a quote." };
        try { price = await fetchHostingerDomainPrice(env, tld); }
        catch (error) { price.note = error.message; }
        const { supplier_first_year_usd, supplier_renewal_usd, markup_ngn, ...customerPrice } = price;
        results.push({ tld, domain: name + "." + tld, available, premium, price: customerPrice, checked: Boolean(item) });
      }
      if (!items.length) return json({ error: "The registrar returned an unexpected availability response. Please try again." }, 502);
    }
    return json({ name, results, exchange_rate: 1500 });
  } catch (error) {
    return json({ error: error.message || "Could not check domain availability." }, 400);
  }
}
