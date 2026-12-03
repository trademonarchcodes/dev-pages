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

    // Hostinger documents wildcard searches such as ".COM*". Query the
    // 15 customer-facing extensions explicitly; a broad "*" query can return
    // an incomplete catalogue for some accounts.
    const featuredTlds = [
      "com", "com.ng", "ng", "net", "org", "co", "co.uk", "io",
      "ai", "app", "dev", "xyz", "online", "store", "site"
    ];
    const catalogResults = await Promise.all(featuredTlds.map(async (tld) => {
      const searchUrl = new URL("https://developers.hostinger.com/api/billing/v1/catalog");
      searchUrl.searchParams.set("category", "DOMAIN");
      searchUrl.searchParams.set("name", "." + tld.toUpperCase() + "*");
      const response = await fetch(searchUrl, {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" }
      });
      if (!response.ok) return [];
      const body = await response.json() as any;
      const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.result) ? body.result : [];
      return rows.map((row: any) => ({ ...row, __requestedTld: tld }));
    }));
    const catalog = catalogResults.flat();
    if (!catalog.length) return json({ error: "Hostinger returned no domain catalogue results. Check the Hostinger API token and DOMAIN catalogue access." }, 502, "no-store");

    const items: any[] = [];
    for (const item of catalog) {
      const allPrices = Array.isArray(item.prices) ? item.prices : [];
      // Never substitute a monthly or one-time price for a domain's annual renewal.
      const yearlyPrices = allPrices.filter((p: any) =>
        String(p.period_unit || "").toLowerCase() === "year" && Number(p.period || 1) === 1
      );
      if (!yearlyPrices.length) continue;
      const findCurrency = (currency: string) =>
        yearlyPrices.find((p: any) => String(p.currency || "").toUpperCase() === currency);
      const usdPrice = findCurrency("USD");
      const ngnPrice = findCurrency("NGN");
      const price = usdPrice || ngnPrice || yearlyPrices[0];
      const asMajor = (value: unknown) => {
        const amount = Number(value);
        return Number.isFinite(amount) && amount > 0 ? amount / 100 : null;
      };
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

      // The query itself identifies the requested extension. Prefer an exact
      // name match, then use that request's TLD only when Hostinger returned a
      // single catalogue item for it.
      const requestedTld = String(item.__requestedTld || "").toLowerCase();
      const rawName = String(item.name || "").trim().toLowerCase().replace(/^\./, "");
      const nameTld = rawName.match(/^([a-z0-9]+(?:\.[a-z0-9]+)*)$/)?.[1] ||
        rawName.match(/\.([a-z0-9]+(?:\.[a-z0-9]+)*)/)?.[1] || "";
      const tld = (nameTld || requestedTld).toLowerCase();
      if (!tld || tld !== requestedTld || tld === "pages.dev") continue;
      if (baseUsd === null && baseNgn === null) continue;
      items.push({
        tld, extension: "." + tld,
        registration_ngn: total(regNgn, 5000) === null ? null : Math.round(total(regNgn, 5000)!),
        renewal_ngn: total(baseNgn, 5000) === null ? null : Math.round(total(baseNgn, 5000)!),
        registration_usd: total(regUsd, 3) === null ? null : Math.round(total(regUsd, 3)! * 100) / 100,
        renewal_usd: total(baseUsd, 3) === null ? null : Math.round(total(baseUsd, 3)! * 100) / 100,
        period: 1, period_unit: "year"
      });
    }
    const byTld = new Map(items.map(item => [item.tld, item]));
    const unique = featuredTlds.map(tld => byTld.get(tld)).filter(Boolean);
    if (!unique.length) return json({ error: "Hostinger returned catalogue records, but none contained usable annual domain prices. Renewal prices have not been guessed." }, 502, "no-store");
    return json({ items: unique, usd_ngn_rate: fxRate, last_updated: new Date().toISOString() }, 200, forceRefresh ? "no-store" : undefined);
  } catch {
    return json({ error: "Could not load current domain prices. Please try again." }, 502, "no-store");
  }
}
