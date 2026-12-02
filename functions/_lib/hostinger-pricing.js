const USD_NGN = 1500;
const MARKUP_NGN = 5000;

export async function fetchHostingerDomainPrice(env, tld) {
  if (!env.HOSTINGER_API_TOKEN) throw new Error("Registrar pricing is temporarily unavailable.");
  const response = await fetch("https://developers.hostinger.com/api/billing/v1/catalog?category=DOMAIN&name=" + encodeURIComponent("." + tld.toUpperCase() + "*"), {
    headers: { Authorization: "Bearer " + env.HOSTINGER_API_TOKEN, Accept: "application/json" }
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!response.ok) throw new Error(data?.message || "Could not retrieve the registrar's current price.");
  const items = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
  const suffix = "." + tld.toUpperCase();
  const matchingItems = items.filter(x => {
    const name = String(x.name || "").toUpperCase();
    const index = name.indexOf(suffix);
    return index >= 0 && !name.slice(index + suffix.length).startsWith(".");
  });
  if (!matchingItems.length) throw new Error("Hostinger has not supplied a current catalogue price for ." + tld + ".");
  // Some TLDs return multiple catalogue variants. Choose a variant that
  // actually contains a supported USD annual price instead of the first match.
  const hasUsdAnnual = item => (item.prices || []).some(price =>
    String(price.period_unit || "").toLowerCase() === "year" &&
    String(price.currency || "").toUpperCase() === "USD" &&
    Number(price.first_period_price ?? price.price) > 0
  );
  const item = matchingItems.find(hasUsdAnnual) || matchingItems[0];
  const yearly = (item.prices || []).filter(x => String(x.period_unit || "").toLowerCase() === "year" && String(x.currency || "").toUpperCase() === "USD");
  const first = yearly.find(x => Number(x.first_period_price ?? x.price) > 0) || yearly[0];
  if (!first || String(first.currency || "USD").toUpperCase() !== "USD") throw new Error("A supported USD annual price is not available for ." + tld + ".");
  const renewal = first;
  const supplierFirstCents = Number(first.first_period_price ?? first.price);
  const supplierRenewalCents = Number(renewal.price ?? renewal.first_period_price);
  if (!Number.isFinite(supplierFirstCents) || supplierFirstCents <= 0 || !Number.isFinite(supplierRenewalCents) || supplierRenewalCents <= 0) {
    throw new Error("Hostinger returned an invalid annual price for ." + tld + ".");
  }
  const firstNgn = Math.round(supplierFirstCents * 15 + MARKUP_NGN);
  const renewalNgn = Math.round(supplierRenewalCents * 15 + MARKUP_NGN);
  return {
    tld,
    item_id: first.id,
    currency: "USD",
    supplier_first_year_usd: supplierFirstCents / 100,
    supplier_renewal_usd: supplierRenewalCents / 100,
    first_year_ngn: firstNgn,
    renewal_year_ngn: renewalNgn,
    first_year: Math.round(firstNgn / USD_NGN * 100) / 100,
    renewal_year: Math.round(renewalNgn / USD_NGN * 100) / 100,
    markup_ngn: MARKUP_NGN,
    updated_at: new Date().toISOString()
  };
}
