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
      const allPrices = Array.isArray(item.prices) ? item.prices : [];
      // Domains are normally billed yearly. Prefer the yearly record so a
      // monthly/other-period price can never be mistaken for the renewal.
      const yearlyPrices = allPrices.filter((p: any) =>
        String(p.period_unit || "").toLowerCase() === "year"
      );
      const prices = yearlyPrices.length ? yearlyPrices : allPrices;
      const findCurrency = (currency: string) =>
        prices.find((p: any) => String(p.currency || "").toUpperCase() === currency);
      const usdPrice = findCurrency("USD");
      const ngnPrice = findCurrency("NGN");
      const price = usdPrice || ngnPrice || prices[0];
      if (!price) continue;
      const asMajor = (value: unknown) => {
        const amount = Number(value);
        return Number.isFinite(amount) && amount > 0 ? amount / 100 : null;
      };

      // Hostinger catalog "price" is the standard recurring/renewal price;
      // "first_period_price" is the first-registration price (often discounted).
      const renewalUsdNative = asMajor(usdPrice?.price);
      const renewalNgnNative = asMajor(ngnPrice?.price);
      const firstUsdNative = asMajor(usdPrice?.first_period_price);
      const firstNgnNative = asMajor(ngnPrice?.first_period_price);
      const selectedCurrency = String(price.currency || "").toUpperCase();
      const selectedRenewal = asMajor(price.price);
      const selectedFirst = asMajor(price.first_period_price);

      const baseUsd = renewalUsdNative ??
        (selectedCurrency === "USD" ? selectedRenewal : null) ??
        (renewalNgnNative !== null ? renewalNgnNative / fxRate :
          (selectedRenewal !== null ? selectedRenewal * (selectedCurrency === "NGN" ? 1 / fxRate : 1) : null));
      const baseNgn = renewalNgnNative ??
        (selectedCurrency === "NGN" ? selectedRenewal : null) ??
        (renewalUsdNative !== null ? renewalUsdNative * fxRate :
          (selectedRenewal !== null ? selectedRenewal * (selectedCurrency === "USD" ? fxRate : 1) : null));

      const regUsd = firstUsdNative ??
        (selectedCurrency === "USD" ? selectedFirst : null) ??
        (firstNgnNative !== null ? firstNgnNative / fxRate : baseUsd);
      const regNgn = firstNgnNative ??
        (selectedCurrency === "NGN" ? selectedFirst : null) ??
        (firstUsdNative !== null ? firstUsdNative * fxRate : baseNgn);

      const total = (amount: number | null, markup: number) =>
        amount === null || !Number.isFinite(amount) || amount <= 0 ? null : amount + markup;
      const rawName = String(item.name || item.tld || item.domain || item.id || "").trim().toLowerCase();
      const rawId = String(item.id || "").trim().toLowerCase();
      // Hostinger may return names as ".com", "com", or "Domain .com".
      // Normalize punctuation first so all three forms resolve consistently.
      const cleanName = rawName.replace(/\\\\/g, "").replace(/^.*?domain\\s*/i, "").trim();
      const nameMatch = cleanName.match(/\\.?([a-z0-9]+(?:\\.[a-z0-9]+)*)$/i);
      const idMatch = rawId.match(/domain[-_]([a-z0-9]+(?:[-.][a-z0-9]+)*)[-_](?:usd|ngn)[-_]/i);
      const tld = String(nameMatch?.[1] || idMatch?.[1] || "").toLowerCase().replace(/-/g, ".");
      if (!tld || tld.length > 63 || tld === "pages.dev") continue;
      if (baseUsd === null && baseNgn === null) continue;
      items.push({
        tld, extension: "." + tld,
        registration_ngn: total(regNgn, 5000) === null ? null : Math.round(total(regNgn, 5000)!),
        renewal_ngn: total(baseNgn, 5000) === null ? null : Math.round(total(baseNgn, 5000)!),
        registration_usd: total(regUsd, 3) === null ? null : Math.round(total(regUsd, 3)! * 100) / 100,
        renewal_usd: total(baseUsd, 3) === null ? null : Math.round(total(baseUsd, 3)! * 100) / 100,
        period: Number(price.period || 1), period_unit: String(price.period_unit || "year")
      });
    }
    // Keep the customer-facing catalogue focused on commonly requested extensions.
    // The full Hostinger catalogue is still fetched so pricing stays live; only
    // these 15 useful options are exposed in the DEVPAGES dashboard.
    const featuredTlds = [
      "com", "com.ng", "ng", "net", "org", "co", "co.uk", "io",
      "ai", "app", "dev", "xyz", "online", "store", "site"
    ];
    const byTld = new Map(items.map(item => [item.tld, item]));
    const featured = featuredTlds
      .map(tld => byTld.get(tld))
      .filter((item): item is (typeof items)[number] => Boolean(item));
    // If Hostinger's catalogue uses different extension labels, still show
    // up to 15 valid priced extensions instead of returning an empty result.
    const unique = (featured.length ? featured : Array.from(byTld.values())
      .sort((a, b) => a.tld.localeCompare(b.tld)).slice(0, 15));
    if (!unique.length) return json({ error: "Hostinger returned a catalogue, but no usable domain prices were found. Check the Hostinger catalogue format and API access." }, 502, "no-store");
    return json({ items: unique, usd_ngn_rate: fxRate, last_updated: new Date().toISOString() }, 200, forceRefresh ? "no-store" : undefined);
  } catch {
    return json({ error: "Could not load current domain prices. Please try again." }, 502, "no-store");
  }
}
