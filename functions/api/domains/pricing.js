import { json, getUser } from "../../_lib/billing.js";
import { fetchHostingerDomainPrice } from "../../_lib/hostinger-pricing.js";

const TLDS = ["com","net","org","online","shop","io","com.ng","ng","co","dev","app","site","store"];

export async function onRequestGet({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);
  try {
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Please sign in." }, 401);
    const entries = await Promise.all(TLDS.map(async tld => {
      try { return [tld, await fetchHostingerDomainPrice(env, tld)]; }
      catch (error) { return [tld, { tld, available_for_checkout: false, note: error.message }]; }
    }));
    return json({ prices: Object.fromEntries(entries), markup_ngn: 5000, exchange_rate: 1500, refreshed_at: new Date().toISOString() });
  } catch (error) {
    return json({ error: error.message || "Could not refresh domain prices." }, 502);
  }
}
