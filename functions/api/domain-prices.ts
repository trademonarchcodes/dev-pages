type Env = {
  HOSTINGER_API_TOKEN?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  DOMAIN_USD_NGN_RATE?: string;
};

const json = (body: unknown, status = 200, cache = "public, max-age=0, s-maxage=600, stale-while-revalidate=300") =>
  Response.json(body, { status, headers: { "Cache-Control": cache, "Vary": "Accept" } });

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  if (context.request.method !== "GET") return json({ error: "Method not allowed" }, 405, "no-store");
  const { env } = context;
  const forceRefresh = new URL(context.request.url).searchParams.get("refresh") === "1";
  const token = env.HOSTINGER_API_TOKEN || "";
  if (!token) return json({ error: "Domain pricing is temporarily unavailable." }, 503, "no-store");

  try {
    let fxRate = Number(env.DOMAIN_USD_NGN_RATE || 1500);
    const supabaseUrl = env.SUPABASE_URL || "";
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";
    if (supabaseUrl && serviceKey) {
      try {
        const settingsUrl = new URL("/rest/v1/platform_settings", supabaseUrl);
        settingsUrl.searchParams.set("key", "eq.domain_pricing_settings");
        settingsUrl.searchParams.set("select", "value");
        const settingsResponse = await fetch(settingsUrl, {
          headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey }
        });
        if (settingsResponse.ok) {
          const rows = await settingsResponse.json() as Array<{ value?: { usd_ngn_rate?: number } }>;
          const configured = Number(rows?.[0]?.value?.usd_ngn_rate);
          if (Number.isFinite(configured) && configured >= 1 && configured <= 100000) fxRate = configured;
        }
      } catch { /* use the configured fallback rate */ }
    }
    if (!Number.isFinite(fxRate) || fxRate < 1 || fxRate > 100000) fxRate = 1500;

    const upstream = await fetch(
      "https://developers.hostinger.com/api/billing/v1/catalog?category=DOMAIN&name=%2A",
      { headers: { Authorization: "Bearer " + token, Accept: "application/json" } }
    );
    if (!upstream.ok) return json({ error: "Could not retrieve current domain prices." }, 502, "no-store");
    const payload = await upstream.json() as any;
    const catalog = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.result) ? payload.result : [];
    if (!catalog.length) return json({ error: "The domain catalogue is temporarily unavailable." }, 502, "no-store");

    const items: any[] = [];
    for (const item of catalog) {
      const prices = Array.isArray(item.prices) ? item.prices : [];
      const price = prices.find((p: any) => String(p.currency || "").toUpperCase() === "USD") ||
        prices.find((p: any) => String(p.currency || "").toUpperCase() === "NGN") || prices[0];
      if (!price) continue;
      const currency = String(price.currency || "USD").toUpperCase();
      const toNaira = (minor: unknown) => {
        const value = Number(minor);
        if (!Number.isFinite(value) || value < 0) return null;
        const major = value / 100;
        return Math.round((currency === "NGN" ? major : major * fxRate) + 5000);
      };
      const toDollar = (minor: unknown) => {
        const value = Number(minor);
        if (!Number.isFinite(value) || value < 0) return null;
        const major = value / 100;
        return Math.round(((currency === "USD" ? major : major / fxRate) + 3) * 100) / 100;
      };
      // Hostinger may return a zero first-period field for catalogue entries that
      // do not have a valid introductory price. Never treat that as a free domain:
      // fall back to the regular price in that case.
      const firstPeriod = Number(price.first_period_price);
      const regularPrice = Number(price.price);
      const registration = Number.isFinite(firstPeriod) && firstPeriod > 0 ? firstPeriod : regularPrice;
      const rawName = String(item.name || item.id || "");
      const match = rawName.match(/\.([a-z0-9]+(?:\.[a-z0-9]+)*)\b/i) ||
        String(item.id || "").match(/domain-([a-z0-9-]+?)-(?:usd|ngn)-/i);
      const tld = match ? String(match[1]).toLowerCase().replace(/-/g, ".") :
        rawName.replace(/^.*domain\s*/i, "").replace(/^\./, "").toLowerCase();
      if (!tld || tld.length > 63 || tld === "pages.dev") continue;
      if (!Number.isFinite(Number(registration)) || Number(registration) <= 0 ||
          !Number.isFinite(regularPrice) || regularPrice <= 0) continue;
      items.push({
        tld, extension: "." + tld,
        registration_ngn: toNaira(registration), renewal_ngn: toNaira(price.price),
        registration_usd: toDollar(registration), renewal_usd: toDollar(price.price),
        period: Number(price.period || 1), period_unit: String(price.period_unit || "year")
      });
    }
    const unique = Array.from(new Map(items.map(item => [item.tld, item])).values())
      .sort((a, b) => a.tld.localeCompare(b.tld));
    if (!unique.length) return json({ error: "No domain prices were returned." }, 502, "no-store");
    return json({ items: unique, usd_ngn_rate: fxRate, last_updated: new Date().toISOString() }, 200, forceRefresh ? "no-store" : undefined);
  } catch {
    return json({ error: "Could not load current domain prices. Please try again." }, 502, "no-store");
  }
}
