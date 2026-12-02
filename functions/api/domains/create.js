import { json, getUser, isPromoUser, PROMO_ACCESS_END, PLATFORM_CF_ACCOUNT_ID, getCloudflareAccessToken, isInternalBillingUser } from "../../_lib/billing.js";

export async function onRequestPost({ request, env }) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);
  if (!env.DB) return json({ error: "DEVPAGES hosting is not configured. Please contact support." }, 503);

  try {
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Please sign in." }, 401);

    const body = await request.json();
    let name = String(body.name || "").trim().toLowerCase();
    name = name.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (name.endsWith(".pages.dev")) name = name.slice(0, -".pages.dev".length);
    if (!/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(name)) {
      return json({ error: "Enter a valid name using 1–50 lowercase letters, numbers or hyphens. You can enter the name alone or include .pages.dev." }, 400);
    }

    // Make retries idempotent: reuse a project already created for this account.
    const existing = await env.DB.prepare(
      "SELECT id, hostname, status, expires_at, promo_eligible FROM managed_domains WHERE user_id=? AND project_name=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1"
    ).bind(user.id, name).first();
    if (existing) {
      return json({
        domain: { id: existing.id, hostname: existing.hostname, status: existing.status, expires_at: existing.expires_at },
        already_existing: true,
        promo: Number(existing.promo_eligible) === 1,
        setup_fee_ngn: Number(existing.promo_eligible) === 1 ? 0 : 16000
      });
    }

    // Cloudflare's 100-project limit applies to the entire account, including
    // DEVPAGES itself and projects created outside this dashboard. Check the
    // live Pages count instead of counting only DEVPAGES database rows.
    const accountsResult = await env.DB.prepare(
      "SELECT id, label, account_id, is_default, created_at FROM devcloud_accounts WHERE status='active' ORDER BY is_default DESC, created_at ASC"
    ).all();
    const accounts = accountsResult.results || [];
    let selected = null;
    let tokens = null;
    for (const account of accounts) {
      const access = await getCloudflareAccessToken(env, user.id, account.account_id);
      if (!access?.tokens?.access_token) continue;
      const projectsResponse = await fetch(
        "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account.account_id) + "/pages/projects?per_page=1",
        { headers: { Authorization: "Bearer " + access.tokens.access_token, Accept: "application/json" } }
      );
      const projectsData = await projectsResponse.json().catch(() => ({}));
      if (!projectsResponse.ok || !projectsData.success || !projectsData.result_info ||
          !Number.isFinite(Number(projectsData.result_info.total_count))) {
        throw new Error("DEVPAGES could not verify the live Pages project capacity for " + account.label + ". Please try again shortly.");
      }
      if (Number(projectsData.result_info.total_count) < 100) {
        selected = account;
        tokens = access.tokens;
        break;
      }
    }
    if (!selected) {
      return json({ error: accounts.length
        ? "All connected hosting accounts have reached Cloudflare's 100-project limit. DEVPAGES will make more hosting capacity available soon."
        : "DEVPAGES hosting is temporarily unavailable. Please contact support." }, 503);
    }
    const accountId = selected.account_id;
    const cf = await fetch("https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/pages/projects", {
      method: "POST",
      headers: { Authorization: "Bearer " + tokens.access_token, "Content-Type": "application/json" },
      body: JSON.stringify({ name, production_branch: "main", deployment_configs: { production: { compatibility_date: "2026-11-26" } } })
    });
    const result = await cf.json();
    if (!cf.ok || !result.success) {
      const cfMessage = (result.errors || []).map(item => item.message || "").filter(Boolean).join(" ");
      const duplicate = cf.status === 409 || /already exists|already in use|taken|duplicate|name.{0,30}(exists|used)/i.test(cfMessage);
      if (duplicate) return json({ error: name + ".pages.dev is already taken. Please choose a different name." }, 409);
      return json({ error: cfMessage || "Cloudflare could not create this Pages address. Please try another name." }, 400);
    }

    const actualName = result.result?.name || name;
    const returnedSubdomain = String(result.result?.subdomain || "").trim().toLowerCase();
    const hostname = returnedSubdomain
      ? (returnedSubdomain.endsWith(".pages.dev") ? returnedSubdomain : returnedSubdomain + ".pages.dev")
      : actualName + ".pages.dev";
    const requestedHostname = name + ".pages.dev";
    const promo = !isInternalBillingUser(user) && isPromoUser() && Date.now() < Date.parse(PROMO_ACCESS_END);
    const id = crypto.randomUUID();
    const expiry = promo ? PROMO_ACCESS_END : null;

    try {
      await env.DB.prepare("INSERT INTO managed_domains(id,user_id,project_name,hostname,status,promo_eligible,activated_at,expires_at,cloudflare_account_id) VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(id, user.id, actualName, hostname, promo ? "provisioning" : "pending_payment", promo ? 1 : 0, promo ? new Date().toISOString() : null, expiry, accountId).run();
    } catch (databaseError) {
      // Avoid leaving an untracked Pages project behind if the database insert fails.
      await fetch("https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/pages/projects/" + encodeURIComponent(actualName), {
        method: "DELETE",
        headers: { Authorization: "Bearer " + tokens.access_token }
      }).catch(() => {});
      throw databaseError;
    }

    return json({
      domain: { id, hostname, status: promo ? "provisioning" : "pending_payment", expires_at: expiry },
      requested_hostname: requestedHostname,
      name_changed: hostname !== requestedHostname,
      promo,
      setup_fee_ngn: promo ? 0 : 16000
    });
  } catch (error) {
    return json({ error: error.message || "Could not create domain." }, 400);
  }
}
