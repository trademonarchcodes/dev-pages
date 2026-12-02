import { json, getUser } from "../../_lib/billing.js";
import { fetchHostingerDomainPrice } from "../../_lib/hostinger-pricing.js";

const TLDS = ["com","net","org","online","shop"];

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
    const customerPrices = Object.fromEntries(entries.map(([tld, price]) => {
      if (!price || price.first_year_ngn == null) return [tld, price];
      const { supplier_first_year_usd, supplier_renewal_usd, markup_ngn, ...customerPrice } = price;
      return [tld, customerPrice];
    }));
    return json({ prices: customerPrices, exchange_rate: 1500, refreshed_at: new Date().toISOString() });
  } catch (error) {
    return json({ error: error.message || "Could not refresh domain prices." }, 502);
  }
}
