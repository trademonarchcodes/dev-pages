const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";
const PROMO_START = "2026-11-27T23:00:00.000Z";
const PROMO_END = "2027-01-15T23:00:00.000Z";
const PROMO_ACCESS_END = "2027-01-15T23:00:00.000Z";
export async function onRequestGet({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Please sign in." }, 401);
  if (!env.DB) return json({ error: "Billing database is not configured." }, 503);
  const supabaseUrl = env.SUPABASE_URL || "https://xkkczzhjffocfywjlukr.supabase.co";
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY;
  try {
    const authController = new AbortController();
    const authTimer = setTimeout(() => authController.abort(), 8000);
    let auth, user;
    try {
      auth = await fetch(supabaseUrl.replace(/\/$/, "") + "/auth/v1/user", {
        headers: { apikey: publishableKey, Authorization: "Bearer " + token },
        signal: authController.signal
      });
      if (!auth.ok) return json({ error: "Session expired. Please sign in again." }, 401);
      user = await auth.json();
    } finally {
      clearTimeout(authTimer);
    }
    if (!user?.id || !user.created_at) return json({ error: "Could not verify account details." }, 401);
    const now = Date.now();
    const privateBillingAccount = String(user.email || "").trim().toLowerCase() === "trademonarchofficial@gmail.com";
    const promoEligible = !privateBillingAccount && now >= new Date(PROMO_START).getTime() && now < new Date(PROMO_END).getTime();
    const result = await env.DB.prepare(
      "SELECT id, project_name, hostname, status, promo_eligible, activated_at, expires_at, created_at, deleted_at, cloudflare_account_id FROM managed_domains WHERE user_id = ? ORDER BY created_at DESC"
    ).bind(user.id).all();
    const paymentResult = await env.DB.prepare(
      "SELECT reference, domain_id, purpose, amount_kobo, currency, status, paid_at, created_at FROM domain_payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 100"
    ).bind(user.id).all();
    // Custom registrar purchases are stored in domain_orders, separately from
    // DEVPAGES hosting setup/renewal payments.
    const domainOrderSummary = await env.DB.prepare(
      "SELECT COUNT(*) AS total_count, SUM(CASE WHEN status IN ('paid','registered') THEN 1 ELSE 0 END) AS registered_count FROM domain_orders WHERE user_id = ?"
    ).bind(user.id).first();
    const hostingAccountsResult = await env.DB.prepare(
      "SELECT id, label, account_id, status, is_default FROM devcloud_accounts ORDER BY created_at ASC"
    ).all();
    const hostingAccounts = hostingAccountsResult.results || [];
    const usedAccountIds = [...new Set((result.results || []).map(d => d.cloudflare_account_id).filter(Boolean))];
    const memberHostingAccounts = usedAccountIds.map(accountId => {
      const account = hostingAccounts.find(a => a.account_id === accountId);
      return { account_id: accountId, label: account?.label || "Hosting account", status: account?.status || "unknown",
        websites: (result.results || []).filter(d => d.cloudflare_account_id === accountId).length };
    });
    const hostingConnected = hostingAccounts.some(a => a.status === "active") || Boolean(env.CF_API_TOKEN && hostingAccounts.length === 0);
    const domains = (result.results || []).map((domain) => {
      const expiry = domain.expires_at ? new Date(domain.expires_at).getTime() : null;
      const remaining = expiry ? Math.max(0, Math.ceil((expiry - now) / 86400000)) : null;
      return { ...domain, days_remaining: remaining, is_expired: Boolean(expiry && expiry <= now) };
    });
    return json({
      account: { registered_at: user.created_at, promo_eligible: promoEligible, hosting_connected: hostingConnected },
      hosting_accounts: memberHostingAccounts,
      promotion: promoEligible ? { active: now < new Date(PROMO_ACCESS_END).getTime(), ends_at: PROMO_ACCESS_END } : { active: false, ends_at: null },
      pricing: { setup_ngn: 16000, renewal_ngn: 5500, cycle_days: 30, currency: "NGN" },
      domains,
      domain_order_summary: {
        total_count: Number(domainOrderSummary?.total_count || 0),
        registered_count: Number(domainOrderSummary?.registered_count || 0)
      },
      payment_history: paymentResult.results || []
    });
  } catch (error) {
    return json({ error: "Unable to load billing information: " + String(error?.message || "database request failed").slice(0, 220) }, 500);
  }
}