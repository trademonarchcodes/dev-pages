import { withSupabase } from "npm:@supabase/server@1.10.0";
import { Unzip, UnzipInflate, UnzipPassThrough, zipSync } from "npm:fflate@0.8.2";
import md5 from "npm:js-md5@0.8.3";

type Context = {
  supabase: any;
  supabaseAdmin: any;
  userClaims: { sub?: string; email?: string; user_metadata?: { full_name?: string }; [key: string]: unknown } | null;
};

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });


const safeZipPath = (name: string) => {
  if (!name || name.length > 240 || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return false;
  const parts = name.split("/");
  return parts.every((part) => part !== ".." && part !== "." && part.length > 0) &&
    !parts.some((part) => part === ".git" || part === "node_modules" || /^\.env($|\.)/i.test(part));
};

const unzipWebsite = (archive: Uint8Array, requireIndex = true, stripRootFolder = true) => new Promise<Array<{ path: string; bytes: Uint8Array }>>((resolve, reject) => {
  const output: Array<{ path: string; bytes: Uint8Array }> = [];
  let opened = 0;
  let completed = 0;
  let totalBytes = 0;
  let failed = false;
  let finished = false;
  let inputEnded = false;

  const finish = () => {
    if (failed || finished || !inputEnded) return;
    if (!opened || completed !== opened) {
      failed = true;
      reject(new Error("ZIP archive is empty or incomplete"));
      return;
    }
    // Ignore common operating-system ZIP metadata before detecting the website root.
    for (let i = output.length - 1; i >= 0; i--) {
      const path = output[i].path.replace(/\\/g, "/");
      if (path.startsWith("__MACOSX/") || path === ".DS_Store" || path.split("/").some((part) => part.startsWith("._"))) output.splice(i, 1);
      else output[i].path = path;
    }
    // Accept archives containing a single enclosing project folder, even when
    // metadata files or directory entries were added by the ZIP utility.
    if (stripRootFolder && output.length && !output.some((file) => file.path.toLowerCase() === "index.html")) {
      const indexes = output.filter((file) => file.path.toLowerCase().endsWith("/index.html"));
      if (indexes.length) {
        // Prefer a built website folder (dist/build/public/out/site) over source
        // folders, then the shallowest remaining index.html path.
        const preferred = ["dist", "build", "public", "out", "site"];
        indexes.sort((a, b) => {
          const aFolder = a.path.slice(0, -"/index.html".length).split("/").pop()?.toLowerCase() || "";
          const bFolder = b.path.slice(0, -"/index.html".length).split("/").pop()?.toLowerCase() || "";
          const aRank = preferred.indexOf(aFolder);
          const bRank = preferred.indexOf(bFolder);
          const aPriority = aRank < 0 ? preferred.length : aRank;
          const bPriority = bRank < 0 ? preferred.length : bRank;
          if (aPriority !== bPriority) return aPriority - bPriority;
          return a.path.split("/").length - b.path.split("/").length;
        });
        const prefix = indexes[0].path.slice(0, -("index.html".length));
        const websiteFiles = output.filter((file) => file.path.startsWith(prefix));
        if (websiteFiles.length) {
          output.splice(0, output.length, ...websiteFiles.map((file) => ({
            path: file.path.slice(prefix.length),
            bytes: file.bytes
          })));
        }
      }
    }
    if (requireIndex && !output.some((file) => file.path === "index.html")) {
      failed = true;
      reject(new Error("ZIP must contain an index.html file in its website root. If your ZIP contains a project folder, DEVPAGES will detect and remove that folder automatically."));
      return;
    }
    finished = true;
    resolve(output);
  };

  const unzip = new Unzip((file) => {
    opened++;
    const path = file.name;
    const isDirectory = path.endsWith("/");
    const normalizedPath = isDirectory ? path.slice(0, -1) : path;
    if (opened > 2000 || (normalizedPath && !safeZipPath(normalizedPath))) {
      failed = true;
      reject(new Error("ZIP contains too many entries or an unsafe file path"));
      return;
    }
    const chunks: Uint8Array[] = [];
    let fileBytes = 0;
    file.ondata = (error, chunk, final) => {
      if (failed) return;
      if (error) {
        failed = true;
        reject(error);
        return;
      }
      if (!isDirectory && chunk?.length) {
        fileBytes += chunk.length;
        totalBytes += chunk.length;
        if (fileBytes > 15 * 1024 * 1024 || totalBytes > 100 * 1024 * 1024) {
          failed = true;
          reject(new Error("ZIP exceeds the safe extraction limits"));
          return;
        }
        chunks.push(chunk);
      }
      if (final) {
        if (!isDirectory) {
          const bytes = new Uint8Array(fileBytes);
          let offset = 0;
          for (const part of chunks) {
            bytes.set(part, offset);
            offset += part.length;
          }
          output.push({ path, bytes });
        }
        completed++;
        if (inputEnded && completed === opened) finish();
      }
    };
    file.start();
  });

  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  try {
    unzip.push(archive, true);
    inputEnded = true;
    if (completed === opened) finish();
  } catch (error) {
    failed = true;
    reject(error);
    return;
  }
  setTimeout(() => {
    if (!failed && !finished) {
      failed = true;
      reject(new Error("ZIP extraction timed out or archive is incomplete"));
    }
  }, 15000);
});

const contentTypeFor = (path: string) => {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const types: Record<string, string> = {
    html:"text/html; charset=utf-8", css:"text/css; charset=utf-8", js:"text/javascript; charset=utf-8",
    mjs:"text/javascript; charset=utf-8", json:"application/json", svg:"image/svg+xml", png:"image/png",
    jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp", gif:"image/gif", ico:"image/x-icon",
    txt:"text/plain; charset=utf-8", xml:"application/xml", pdf:"application/pdf", woff:"font/woff",
    woff2:"font/woff2", ttf:"font/ttf", otf:"font/otf", mp4:"video/mp4", mp3:"audio/mpeg",
    webm:"video/webm", avif:"image/avif", wasm:"application/wasm"
  };
  return types[ext] || "application/octet-stream";
};

const base64Bytes = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x6000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x6000, bytes.length)));
  return btoa(binary);
};


const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), (c) => c.charCodeAt(0));
const githubStateSignature = async (payload: string) => {
  const secret = Deno.env.get("GITHUB_OAUTH_STATE_SECRET") || "";
  if (secret.length < 32) throw new Error("GITHUB_OAUTH_STATE_SECRET must contain at least 32 characters");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))));
};
const githubEncryptionKey = async () => {
  const secret = Deno.env.get("GITHUB_TOKEN_ENCRYPTION_KEY") || "";
  if (secret.length < 32) throw new Error("GITHUB_TOKEN_ENCRYPTION_KEY must contain at least 32 characters");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
};
const encryptGithubToken = async (token: string) => {
  const key = await githubEncryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  return JSON.stringify({ iv: base64Url(iv), ciphertext: base64Url(new Uint8Array(encrypted)) });
};
const decryptGithubToken = async (value: string) => {
  const record = JSON.parse(value);
  const key = await githubEncryptionKey();
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(record.iv) }, key, fromBase64Url(record.ciphertext));
  return new TextDecoder().decode(clear);
};

const handler = withSupabase({ auth: "user" }, async (req: Request, ctx: Context) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const db = ctx.supabaseAdmin;
  let userClaims = ctx.userClaims;
  const authorization = req.headers.get("Authorization") || "";
  const bearerToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!userClaims?.sub && bearerToken) {
    const { data: authenticated, error: authenticationError } = await db.auth.getUser(bearerToken);
    if (!authenticationError && authenticated?.user) {
      userClaims = { ...(userClaims || {}), sub: authenticated.user.id, email: authenticated.user.email, user_metadata: authenticated.user.user_metadata };
    }
  }
  const userId = userClaims?.sub;
  const email = String(userClaims?.email || "").toLowerCase();
  const isTestAccount = email === "trademonarchofficial@gmail.com"; // Test credentials only; all orders use the normal production workflow.
  if (!userId) return json({ error: "Authentication required. Please sign in again and retry." }, 401);

  let input: Record<string, unknown>;
  try { input = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  const action = String(input.action || "").slice(0, 100);
  const privateDb = db.schema("private");

  // Database-backed, atomic rate limits apply across Edge Function instances.
  // The global bucket prevents action-name rotation; the action bucket limits
  // repeated expensive operations. No client IP or personal data is stored.
  const rateAction = action.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "unknown";
  const rateChecks = await Promise.all([
    db.rpc("consume_api_rate_limit", {
      p_bucket_key: "user:" + userId + ":global",
      p_limit: 180,
      p_window_seconds: 60
    }),
    db.rpc("consume_api_rate_limit", {
      p_bucket_key: "user:" + userId + ":action:" + rateAction,
      p_limit: 40,
      p_window_seconds: 60
    })
  ]);
  if (rateChecks.some((check: any) => check.error)) {
    return json({ error: "Request protection is temporarily unavailable. Please try again shortly." }, 503);
  }
  if (rateChecks.some((check: any) => check.data !== true)) {
    return new Response(JSON.stringify({ error: "Too many requests. Please wait a minute and try again." }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": "60" }
    });
  }

  const rolesResult = await db.from("user_roles").select("role").eq("user_id", userId);
  if (rolesResult.error) return json({ error: "Could not verify account permissions" }, 500);
  const roles = (rolesResult.data || []).map((r: { role: string }) => r.role);
  const isAdmin = roles.includes("admin");
  const isDeveloper = roles.includes("developer") || roles.includes("partner");

  const audit = async (actionName: string, entityType: string, entityId?: string, metadata = {}) => {
    await privateDb.from("audit_logs").insert({
      actor_id: userId, action: actionName, entity_type: entityType,
      entity_id: entityId || null, metadata
    });
  };

  const cloudflareCredentialsForAccount = async (accountId: string) => {
    const { data: account } = await privateDb.from("devcloud_accounts")
      .select("id,api_token_secret_id").eq("account_id", accountId).maybeSingle();
    let apiToken = "";
    if (account?.api_token_secret_id) {
      const { data } = await privateDb.rpc("get_devcloud_api_token", { p_account_uuid: account.id });
      if (typeof data === "string") apiToken = data;
    }
    if (!apiToken && accountId === (Deno.env.get("CLOUDFLARE_ACCOUNT_ID") || "")) {
      apiToken = Deno.env.get("CLOUDFLARE_API_TOKEN") || "";
    }
    return { accountId, apiToken };
  };

  const cloudflareCredentialsForProject = async (projectId: string) => {
    const { data: assignment } = await privateDb.from("devcloud_project_assignments")
      .select("devcloud_account_id").eq("project_id", projectId).maybeSingle();
    if (assignment?.devcloud_account_id) {
      const { data: account } = await privateDb.from("devcloud_accounts")
        .select("account_id").eq("id", assignment.devcloud_account_id).maybeSingle();
      if (account?.account_id) return await cloudflareCredentialsForAccount(account.account_id);
    }
    const legacyAccountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID") || "";
    return await cloudflareCredentialsForAccount(legacyAccountId);
  };

  const cloudflarePagesCall = async (method: "GET" | "POST" | "DELETE", projectSlug: string, hostname: string, projectId: string) => {
    const { accountId, apiToken } = await cloudflareCredentialsForProject(projectId);
    if (!accountId || !apiToken) throw new Error("Cloudflare Pages domain management is not configured.");
    const base = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) +
      "/pages/projects/" + encodeURIComponent(projectSlug) + "/domains";
    const url = base + (method === "POST" ? "" : "/" + encodeURIComponent(hostname));
    const response = await fetch(url, {
      method,
      headers: { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" },
      ...(method === "POST" ? { body: JSON.stringify({ name: hostname }) } : {})
    });
    const payload = await response.json().catch(() => ({}));
    if (method === "DELETE" && response.status === 404) return {};
    if (method === "POST" && response.status === 409) {
      const check = await fetch(base + "/" + encodeURIComponent(hostname), {
        headers: { Authorization: "Bearer " + apiToken }
      });
      const current = await check.json().catch(() => ({}));
      if (check.ok && current?.success) return current.result || {};
    }
    if (!response.ok || payload?.success === false) {
      throw new Error(String(payload?.errors?.[0]?.message || "Cloudflare Pages domain operation failed (" + response.status + ")."));
    }
    return payload?.result || {};
  };

  const reconnectProjectDomains = async (projectId: string) => {
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,slug").eq("id", projectId).maybeSingle();
    if (projectError || !project?.slug) throw new Error("Cloudflare Pages project could not be identified.");
    const { data: domains, error: domainsError } = await privateDb.from("external_domains")
      .select("id,domain_name").eq("project_id", projectId).not("subscription_disconnected_at", "is", null);
    if (domainsError) throw new Error("Could not load disconnected custom domains.");
    const results: any[] = [];
    for (const domain of domains || []) {
      const hostname = String(domain.domain_name || "").toLowerCase();
      if (!hostname) continue;
      try {
        const cfDomain = await cloudflarePagesCall("POST", project.slug, hostname, projectId);
        const cfStatus = String(cfDomain.status || cfDomain.validation_data?.status || "pending");
        const { error: saveError } = await privateDb.from("external_domains").update({
          cloudflare_domain_id: cfDomain.id || null,
          cloudflare_domain_status: cfStatus,
          cloudflare_validation_data: cfDomain.validation_data || null,
          cloudflare_verification_data: cfDomain.verification_data || null,
          cloudflare_zone_tag: cfDomain.zone_tag || null,
          status: cfStatus === "active" ? "active" : "dns_pending",
          last_verified_at: new Date().toISOString(),
          subscription_disconnected_at: null,
          subscription_previous_status: null,
          subscription_previous_cloudflare_domain_status: null
        }).eq("id", domain.id);
        if (saveError) throw new Error("Cloudflare reconnected the domain but DEVPAGES could not update its status.");
        results.push({ hostname, status: cfStatus });
      } catch (error) {
        results.push({ hostname, error: error instanceof Error ? error.message : "Reconnect failed" });
      }
    }
    return { ok: results.every((x) => !x.error), reconnected: results.filter((x) => !x.error).length, results };
  };

  const reconnectSubscriptionDomains = async (subscriptionId: string | undefined) => {
    if (!subscriptionId) return { ok: true, reconnected: 0, results: [] };
    const { data: subscription, error } = await privateDb.from("hosting_subscriptions")
      .select("project_id").eq("id", subscriptionId).maybeSingle();
    if (error || !subscription?.project_id) return { ok: true, reconnected: 0, results: [] };
    return await reconnectProjectDomains(subscription.project_id);
  };

  const disconnectProjectDomains = async (projectId: string) => {
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,slug").eq("id", projectId).maybeSingle();
    if (projectError || !project?.slug) throw new Error("Cloudflare Pages project could not be identified.");
    const { data: domains, error: domainsError } = await privateDb.from("external_domains")
      .select("id,domain_name,status,cloudflare_domain_status,cloudflare_domain_id")
      .eq("project_id", projectId).is("subscription_disconnected_at", null).not("cloudflare_domain_id", "is", null);
    if (domainsError) throw new Error("Could not load connected custom domains for disconnection.");
    let disconnected = 0;
    for (const domain of domains || []) {
      const hostname = String(domain.domain_name || "").toLowerCase();
      if (!hostname) continue;
      await cloudflarePagesCall("DELETE", project.slug, hostname, projectId);
      const { error: saveError } = await privateDb.from("external_domains").update({
        subscription_disconnected_at: new Date().toISOString(),
        subscription_previous_status: domain.status,
        subscription_previous_cloudflare_domain_status: domain.cloudflare_domain_status,
        status: "dns_pending",
        cloudflare_domain_status: "deactivated",
        cloudflare_domain_id: null
      }).eq("id", domain.id);
      if (saveError) throw new Error("Domain disconnected but DEVPAGES could not save its suspension state.");
      disconnected++;
    }
    return { ok: true, disconnected };
  };

  const enabledCurrencies = (Deno.env.get("PAYSTACK_ENABLED_CURRENCIES") || "NGN,USD").split(",").map((v) => v.trim().toUpperCase()).filter((v) => ["NGN","USD"].includes(v));
  // Test credentials are selected server-side for the exact designated account or an existing test transaction.
  const paystackRequest = async (path: string, init: RequestInit = {}, testMode = isTestAccount) => {
    const secret = testMode ? (Deno.env.get("PAYSTACK_TEST_SECRET_KEY") || "") : (Deno.env.get("PAYSTACK_SECRET_KEY") || "");
    if (!secret) throw new Error(testMode ? "Paystack test environment is not configured. Add PAYSTACK_TEST_SECRET_KEY." : "Paystack live environment is not configured.");
    const response = await fetch("https://api.paystack.co" + path, {
      ...init,
      headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json", ...(init.headers || {}) }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.status === false) throw new Error(String(payload.message || "Paystack request failed."));
    return payload.data || {};
  };

  const hostingerDomainRegistration = async (domainOrder: any) => {
    const token = Deno.env.get("HOSTINGER_API_TOKEN") || "";
    if (!token) {
      await privateDb.from("domain_orders").update({
        status: "paid", admin_notes: "Customer payment verified. Hostinger API token is not configured yet; registration is waiting for registrar setup.",
        updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "paid", registrar_ready: false, message: "Payment confirmed. Domain registration will begin when the Hostinger connection is configured." };
    }
    const snapshot = domainOrder.price_snapshot || {};
    const itemId = String(snapshot.item_id || "");
    if (!itemId) throw new Error("The saved Hostinger catalogue item is missing. Contact DEVPAGES support before retrying.");
    await privateDb.from("domain_orders").update({
      status: "registration_pending", admin_notes: "Customer payment verified. Hostinger registration request submitted.",
      updated_at: new Date().toISOString()
    }).eq("id", domainOrder.id);
    const response = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ domain: domainOrder.domain_name, item_id: itemId })
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 202) {
      await privateDb.from("domain_orders").update({
        status: "registration_pending", registrar_reference: String(payload?.data?.id || payload?.id || ""),
        admin_notes: "Hostinger accepted the order for asynchronous processing. Registration is not yet confirmed.",
        updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "registration_pending", registrar_ready: true, message: "Payment confirmed. Hostinger is processing the registration; DEVPAGES will show the domain as active only after Hostinger confirms it." };
    }
    if (!response.ok || payload?.status === false || payload?.success === false) {
      const detail = String(payload?.message || payload?.error || "Hostinger could not complete the registration.");
      await privateDb.from("domain_orders").update({
        status: "paid", admin_notes: "Customer payment verified, but Hostinger registration needs attention: " + detail.slice(0, 700),
        updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "paid", registrar_ready: true, message: "Payment confirmed, but Hostinger needs attention before the domain can be activated. DEVPAGES has recorded the paid order safely." };
    }
    const listResponse = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio", {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" }
    });
    const listPayload = await listResponse.json().catch(() => ({}));
    const portfolio = Array.isArray(listPayload) ? listPayload : Array.isArray(listPayload?.data) ? listPayload.data : Array.isArray(listPayload?.result) ? listPayload.result : [];
    const confirmed = portfolio.find((item: any) => String(item?.domain || item?.name || "").toLowerCase() === domainOrder.domain_name);
    if (!listResponse.ok || !confirmed) {
      await privateDb.from("domain_orders").update({
        status: "registration_pending", registrar_reference: String(payload?.data?.id || payload?.id || ""),
        admin_notes: "Hostinger accepted the purchase request, but the domain is not yet visible in the portfolio.",
        updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "registration_pending", registrar_ready: true, message: "Hostinger accepted the request. Registration is awaiting confirmation." };
    }
    const detailResponse = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio/" + encodeURIComponent(domainOrder.domain_name), {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" }
    });
    const detailPayload = await detailResponse.json().catch(() => ({}));
    const detail = detailPayload?.data || detailPayload?.result || detailPayload;
    if (!detailResponse.ok) {
      await privateDb.from("domain_orders").update({ status: "registration_pending",
        admin_notes: "Hostinger lists the domain, but its registration status could not yet be verified.", updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "registration_pending", registrar_ready: true, message: "Hostinger lists the domain, but registration is not yet verified." };
    }
    if (!detail?.registered_at || !detail?.expires_at) {
      const setupResponse = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio/" + encodeURIComponent(domainOrder.domain_name) + "/setup", {
        method: "POST", headers: { Authorization: "Bearer " + token, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({})
      });
      const setupPayload = await setupResponse.json().catch(() => ({}));
      await privateDb.from("domain_orders").update({ status: "registration_pending",
        admin_notes: setupResponse.ok ? "Hostinger accepted domain setup; registration confirmation is still pending." :
          "Hostinger requires WHOIS profile details or manual setup: " + String(setupPayload?.message || "Setup incomplete").slice(0, 500),
        updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "registration_pending", registrar_ready: true,
        message: setupResponse.ok ? "Hostinger accepted the setup request. Registration will be activated after confirmation." :
          "Hostinger needs domain contact details or manual setup before activation." };
    }
    const detailStatus = String(detail?.status || confirmed?.status || "").toLowerCase();
    if (!["active","registered","success","completed"].includes(detailStatus)) {
      await privateDb.from("domain_orders").update({ status: "registration_pending",
        admin_notes: "Hostinger domain status is " + (detailStatus || "unconfirmed") + ". Awaiting registration.",
        updated_at: new Date().toISOString()
      }).eq("id", domainOrder.id);
      return { status: "registration_pending", registrar_ready: true, message: "Hostinger domain status is not yet registered. DEVPAGES will keep checking." };
    }
    const now = new Date();
    const due = new Date(now);
    due.setUTCFullYear(due.getUTCFullYear() + Math.max(1, Number(snapshot.period || 1)));
    const { data: domainRow, error: domainError } = await privateDb.from("external_domains").upsert({
      owner_id: domainOrder.customer_id, domain_name: domainOrder.domain_name, registrar: "hostinger",
      registrar_reference: String(confirmed?.id || confirmed?.reference || payload?.data?.id || ""),
      status: "active", registered_at: now.toISOString(), expires_at: due.toISOString(),
      renewal_mode: "manual", purchase_currency: domainOrder.currency,
      registrar_cost_minor: domainOrder.registrar_cost_minor,
      customer_price_minor: domainOrder.customer_total_minor,
      platform_margin_minor: domainOrder.markup_minor, registrant_email: domainOrder.price_snapshot?.registrant_email || email || null,
      dns_records: []
    }, { onConflict: "domain_name" }).select("id,domain_name,status,expires_at").single();
    if (domainError || !domainRow) throw new Error("Hostinger confirmed the domain, but DEVPAGES could not save its ownership record. Support must reconcile this order.");
    await privateDb.from("domain_orders").update({
      domain_id: domainRow.id, status: "registered", registrar_reference: String(confirmed?.id || confirmed?.reference || payload?.data?.id || ""),
      registrar_completed_at: now.toISOString(), due_at: due.toISOString(), completed_at: now.toISOString(),
      admin_notes: "Hostinger portfolio confirms the domain is registered.", updated_at: now.toISOString()
    }).eq("id", domainOrder.id);
    return { status: "registered", registrar_ready: true, domain: domainRow, message: "Domain registered and confirmed by Hostinger." };
  };

  if (action === "admin-domain-readiness") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const token = Deno.env.get("HOSTINGER_API_TOKEN") || "";
    let paymentMethodCount = 0;
    let defaultPaymentMethodAvailable = false;
    let paymentMethodsChecked = false;
    if (token) {
      const methodsResponse = await fetch("https://developers.hostinger.com/api/billing/v1/payment-methods", {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" }
      });
      const methodsPayload = await methodsResponse.json().catch(() => ({}));
      const methods = Array.isArray(methodsPayload) ? methodsPayload : Array.isArray(methodsPayload?.data) ? methodsPayload.data : [];
      paymentMethodsChecked = methodsResponse.ok;
      paymentMethodCount = methods.length;
      defaultPaymentMethodAvailable = methods.some((method: any) => method?.is_default === true && method?.is_expired !== true && method?.is_suspended !== true);
    }
    const [paid, pending] = await Promise.all([
      privateDb.from("domain_orders").select("id", { count: "exact", head: true }).eq("status", "paid").eq("is_test", false),
      privateDb.from("domain_orders").select("id", { count: "exact", head: true }).eq("status", "registration_pending").eq("is_test", false)
    ]);
    if (paid.error || pending.error) return json({ error: "Could not check domain registration readiness." }, 500);
    return json({ ok: true, hostinger_api_configured: Boolean(token), payment_methods_checked: paymentMethodsChecked,
      payment_method_count: paymentMethodCount, default_payment_method_available: defaultPaymentMethodAvailable,
      paid_waiting_for_registration: paid.count || 0, registrations_awaiting_confirmation: pending.count || 0,
      message: !token ? "Hostinger API token is not configured. Add it before accepting customer payments for external domains." :
        !paymentMethodsChecked ? "Hostinger payment methods could not be checked. External domain checkout remains blocked." :
        !defaultPaymentMethodAvailable ? "Add a valid card or other payment method in Hostinger and set it as the default before accepting external domain payments." :
        "Hostinger API and default payment method are ready for domain registration." });
  }

  if (action === "admin-list-domain-orders") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const { data, error } = await privateDb.from("domain_orders")
      .select("id,customer_id,domain_id,order_type,domain_name,currency,registrar_cost_minor,markup_minor,customer_total_minor,status,is_test,registrar_reference,due_at,created_at,admin_notes,price_snapshot")
      .order("created_at", { ascending: false }).limit(100);
    if (error) return json({ error: "Could not load domain payment orders." }, 500);
    return json({ orders: data || [] });
  }

  if (action === "admin-retry-pages-address-provisioning") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const id=String(input.domain_order_id||"");
    const {data:row,error}=await privateDb.from("domain_orders").select("*").eq("id",id).eq("order_type","pages_address").maybeSingle();
    if(error||!row||row.is_test||!["provisioning_failed","provisioning","paid"].includes(row.status))return json({error:"Only paid live .pages.dev orders awaiting provisioning can be retried."},409);
    await privateDb.from("domain_orders").update({status:"provisioning",updated_at:new Date().toISOString()}).eq("id",id);
    try{const project=await provisionPaidPagesAddress(row);await audit("pages_address.admin_retry_succeeded","domain_order",id,{project_id:project.id});return json({ok:true,project,message:"Cloudflare provisioning completed."});}
    catch(e){const detail=e instanceof Error?e.message:"Provisioning retry failed.";await privateDb.from("domain_orders").update({status:"provisioning_failed",admin_notes:detail,updated_at:new Date().toISOString()}).eq("id",id);return json({error:detail},502);}
  }

  if (action === "admin-retry-domain-registration") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const id = String(input.domain_order_id || "");
    const { data: domainOrder, error } = await privateDb.from("domain_orders").select("*").eq("id", id).maybeSingle();
    if (error || !domainOrder || domainOrder.is_test || domainOrder.status !== "paid" || domainOrder.order_type !== "registration") {
      return json({ error: "Only paid live registration orders awaiting Hostinger setup can be retried." }, 409);
    }
    const result = await hostingerDomainRegistration(domainOrder);
    await audit("domain.admin_registration_retry", "domain_order", id, { status: result.status });
    return json({ ok: true, result });
  }

  if (action === "admin-sync-domain-registration") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const id = String(input.domain_order_id || "");
    const { data: domainOrder, error } = await privateDb.from("domain_orders").select("*").eq("id", id).maybeSingle();
    if (error || !domainOrder || domainOrder.is_test || domainOrder.status !== "registration_pending") {
      return json({ error: "This order is not awaiting Hostinger registration confirmation." }, 409);
    }
    const token = Deno.env.get("HOSTINGER_API_TOKEN") || "";
    if (!token) return json({ error: "Configure the Hostinger API token before checking registration status." }, 503);
    const response = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio", {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" }
    });
    const payload = await response.json().catch(() => ({}));
    const portfolio = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.result) ? payload.result : [];
    if (!response.ok) return json({ error: "Could not refresh the Hostinger domain portfolio." }, 502);
    const confirmed = portfolio.find((item: any) => String(item?.domain || item?.name || "").toLowerCase() === domainOrder.domain_name);
    if (!confirmed) return json({ ok: true, still_pending: true, message: "Hostinger has not confirmed registration yet. No duplicate purchase was submitted." });
    const detailResponse = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio/" + encodeURIComponent(domainOrder.domain_name), {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" }
    });
    const detailPayload = await detailResponse.json().catch(() => ({}));
    const detail = detailPayload?.data || detailPayload?.result || detailPayload;
    if (!detailResponse.ok) return json({ error: "Hostinger returned the domain in its portfolio but its registration status could not be verified." }, 502);
    const detailStatus = String(detail?.status || confirmed?.status || "").toLowerCase();
    if (!detail?.registered_at || !detail?.expires_at) {
      const setupResponse = await fetch("https://developers.hostinger.com/api/domains/v1/portfolio/" + encodeURIComponent(domainOrder.domain_name) + "/setup", {
        method: "POST", headers: { Authorization: "Bearer " + token, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({})
      });
      const setupPayload = await setupResponse.json().catch(() => ({}));
      if (!setupResponse.ok) return json({ ok: true, still_pending: true, needs_attention: true,
        message: String(setupPayload?.message || "Hostinger has the domain but needs complete WHOIS details or manual setup in hPanel before it can become active.") });
      return json({ ok: true, still_pending: true, message: "Hostinger accepted the domain setup request. Check registration again after Hostinger completes it." });
    }
    if (!["active","registered","success","completed"].includes(detailStatus)) {
      return json({ ok: true, still_pending: true, message: "Hostinger domain status is " + (detailStatus || "unconfirmed") + ". DEVPAGES will not activate it until registration is confirmed." });
    }
    const now = new Date();
    const due = new Date(now);
    due.setUTCFullYear(due.getUTCFullYear() + Math.max(1, Number(domainOrder.price_snapshot?.period || 1)));
    const { data: domainRow, error: domainError } = await privateDb.from("external_domains").upsert({
      owner_id: domainOrder.customer_id, domain_name: domainOrder.domain_name, registrar: "hostinger",
      registrar_reference: String(confirmed?.id || confirmed?.reference || domainOrder.registrar_reference || ""),
      status: "active", registered_at: now.toISOString(), expires_at: due.toISOString(), renewal_mode: "manual",
      purchase_currency: domainOrder.currency, registrar_cost_minor: domainOrder.registrar_cost_minor,
      customer_price_minor: domainOrder.customer_total_minor, platform_margin_minor: domainOrder.markup_minor, dns_records: []
    }, { onConflict: "domain_name" }).select("id,domain_name,status,expires_at").single();
    if (domainError || !domainRow) return json({ error: "Hostinger confirmed the domain, but DEVPAGES could not save its registration record. Reconciliation is required." }, 500);
    await privateDb.from("domain_orders").update({
      domain_id: domainRow.id, status: "registered", registrar_completed_at: now.toISOString(),
      due_at: due.toISOString(), completed_at: now.toISOString(), admin_notes: "Registration confirmed from Hostinger portfolio.",
      updated_at: now.toISOString()
    }).eq("id", id);
    await audit("domain.registration_confirmed", "domain_order", id, { domain_name: domainOrder.domain_name });
    return json({ ok: true, registered: true, domain: domainRow });
  }

  if (action === "list-hosting-plans") {
    const { data, error } = await privateDb.from("hosting_plans").select("id,code,name,interval,currency,amount_minor,limits").eq("active",true).order("amount_minor");
    if (error) return json({ error: "Could not load hosting plans." }, 500);
    return json({ plans: data || [], enabled_currencies: enabledCurrencies });
  }

  if (action === "admin-save-hosting-plan") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const baseCode = String(input.code || "").trim().toLowerCase().replace(/-(monthly|yearly)$/, "");
    const name = String(input.name || "").trim();
    const currency = String(input.currency || "").toUpperCase();
    const annualAmount = Number(input.amount_minor);
    if (!/^[a-z0-9_-]{2,40}$/.test(baseCode) || !name || name.length > 100 ||
        String(input.interval || "year") !== "year" || !["NGN", "USD"].includes(currency) ||
        !Number.isSafeInteger(annualAmount) || annualAmount <= 0) {
      return json({ error: "Enter a valid plan name, annual price, base code and currency. Monthly pricing is calculated automatically." }, 400);
    }
    const currencyCode = currency.toLowerCase();
    const annualCode = baseCode + "-" + currencyCode + "-yearly";
    const monthlyCode = baseCode + "-" + currencyCode + "-monthly";
    const monthlyAmount = Math.ceil(annualAmount * 2 / 12);
    const limits = input.limits && typeof input.limits === "object" ? input.limits : {};
    const { data: annual, error: annualError } = await privateDb.from("hosting_plans").upsert({
      code: annualCode, name: name + " Yearly", interval: "year", currency,
      amount_minor: annualAmount, limits: { ...limits, pricing_basis: "annual" }, active: input.active !== false
    }, { onConflict: "code" }).select("id,code,name,interval,currency,amount_minor,active").single();
    if (annualError || !annual) return json({ error: annualError?.message || "Could not save the annual hosting plan." }, 400);
    const { data: monthly, error: monthlyError } = await privateDb.from("hosting_plans").upsert({
      code: monthlyCode, name: name + " Monthly", interval: "month", currency,
      amount_minor: monthlyAmount,
      limits: { ...limits, pricing_basis: "annual", annual_amount_minor: annualAmount, monthly_multiplier: 2, billing_cycle_days: 30 },
      active: input.active !== false
    }, { onConflict: "code" }).select("id,code,name,interval,currency,amount_minor,active").single();
    if (monthlyError || !monthly) return json({ error: monthlyError?.message || "Annual plan saved, but its monthly plan could not be saved." }, 500);
    await audit("billing.hosting_plan_pair_saved", "hosting_plan", annual.id, {
      currency, annual_amount_minor: annualAmount, monthly_amount_minor: monthlyAmount, monthly_formula: "annual / 12 * 2"
    });
    return json({ ok: true, plans: [annual, monthly], monthly_amount_minor: monthlyAmount });
  }

  if (action === "customer-project-subscription-status") {
    const projectId = String(input.project_id || "");
    if (!projectId) return json({ error: "Project ID is required." }, 400);
    const { data: project, error: projectError } = await db.from("website_projects").select("id,status,slug").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Website project not found or access denied." }, 404);
    const now = new Date().toISOString();
    const { data: subscription, error } = await privateDb.from("hosting_subscriptions").select("id,status,current_period_end")
      .eq("project_id", projectId).eq("customer_id", userId).eq("status", "active").gt("current_period_end", now)
      .order("current_period_end", { ascending: false }).limit(1).maybeSingle();
    if (error) return json({ error: "Could not verify the website hosting subscription." }, 500);
    if(subscription)return json({active:true,subscription:{id:subscription.id,current_period_end:subscription.current_period_end}});
    const {data:includedAddress}=await privateDb.from("external_domains").select("id,domain_name,expires_at").eq("project_id",projectId).eq("owner_id",userId).eq("registrar","cloudflare").eq("status","active").gt("expires_at",now).limit(1).maybeSingle();
    return json({active:Boolean(includedAddress),included_address:Boolean(includedAddress),address:includedAddress?{domain_name:includedAddress.domain_name,expires_at:includedAddress.expires_at}:null,subscription:null});
  }

  if (action === "create-hosting-checkout") {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"A verified account email is required for checkout."},400);
    const planId=String(input.plan_id||"");
    const projectId=String(input.project_id||"");
    const {data:plan,error:planError}=await privateDb.from("hosting_plans").select("*").eq("id",planId).eq("active",true).maybeSingle();
    if(planError||!plan)return json({error:"The selected hosting plan is unavailable."},404);
    if(!enabledCurrencies.includes(plan.currency))return json({error:"Paystack has not been enabled for "+plan.currency+" on this DEVPAGES account. Choose an enabled currency or configure the account first."},409);
    if(!Number.isSafeInteger(Number(plan.amount_minor))||Number(plan.amount_minor)<=0)return json({error:"This plan cannot be checked out online."},400);
    if(!input.subscription_id && String(plan.interval || "").toLowerCase() !== "year") return json({error:"The first hosting period must be paid yearly. Monthly or yearly renewal choices become available after the first year."},409);
    const {data:project,error:projectError}=await db.from("website_projects").select("id,owner_id,name").eq("id",projectId).eq("owner_id",userId).maybeSingle();
    if(projectError||!project)return json({error:"Website project not found or access denied."},404);
    const requestedSubscription=String(input.subscription_id||"");
    let subscription:any=null;
    if(requestedSubscription){
      const {data,error}=await privateDb.from("hosting_subscriptions").select("*").eq("id",requestedSubscription).eq("customer_id",userId).maybeSingle();
      if(error||!data||data.project_id!==projectId||data.currency!==plan.currency)return json({error:"Subscription does not match this customer, project and currency."},404);
      if(data.status==="cancelled")return json({error:"Cancelled subscriptions cannot be renewed."},409);
      if(data.status==="pending" && plan.interval!=="year")return json({error:"The first hosting payment must cover one full year."},409);
      if(!["month","year"].includes(String(plan.interval||"")))return json({error:"Choose a monthly or yearly renewal plan."},400);
      subscription=data;
    }else{
      const {data:existing}=await privateDb.from("hosting_subscriptions").select("id,status").eq("project_id",projectId).in("status",["pending","active","past_due","grace_period","suspended"]).limit(1).maybeSingle();
      if(existing)return json({error:"This website already has a hosting subscription. Use its renewal action instead."},409);
    }
    const orderNumber="DVP-"+Date.now().toString(36).toUpperCase()+"-"+crypto.randomUUID().slice(0,8).toUpperCase();
    const {data:order,error:orderError}=await privateDb.from("orders").insert({customer_id:userId,order_number:orderNumber,currency:plan.currency,subtotal_minor:plan.amount_minor,total_minor:plan.amount_minor,status:"pending",is_test: false}).select("id,order_number").single();
    if(orderError||!order)return json({error:"Could not create the hosting order."},500);
    const {error:itemError}=await privateDb.from("order_items").insert({order_id:order.id,description_snapshot:plan.name+" ("+plan.interval+" hosting)",quantity:1,unit_amount_minor:plan.amount_minor,total_amount_minor:plan.amount_minor,price_snapshot:{plan_id:plan.id,code:plan.code,name:plan.name,interval:plan.interval,currency:plan.currency,amount_minor:plan.amount_minor}});
    if(itemError){await privateDb.from("orders").delete().eq("id",order.id);return json({error:"Could not save the order price snapshot."},500);}
    if(subscription){
      const {error}=await privateDb.from("hosting_subscriptions").update({order_id:order.id}).eq("id",subscription.id);
      if(error)return json({error:"Could not prepare the subscription renewal."},500);
    }else{
      const {data,error}=await privateDb.from("hosting_subscriptions").insert({customer_id:userId,plan_id:plan.id,project_id:project.id,order_id:order.id,status:"pending",currency:plan.currency,amount_minor:plan.amount_minor}).select("*").single();
      if(error||!data)return json({error:"Could not create the hosting subscription."},500);
      subscription=data;
    }
    const reference="DVP"+crypto.randomUUID().replaceAll("-","").slice(0,28);
    const {data:payment,error:paymentError}=await privateDb.from("payments").insert({order_id:order.id,provider: "paystack",provider_reference:reference,idempotency_key:crypto.randomUUID(),currency:plan.currency,amount_minor:plan.amount_minor,status:"initialized",is_test: false}).select("id").single();
    if(paymentError||!payment)return json({error:"Could not create the payment record."},500);
    const appUrl=(Deno.env.get("DEVPAGES_APP_URL")||"").replace(/\/$/,"");
    try{
      const checkout=await paystackRequest("/transaction/initialize",{method:"POST",body:JSON.stringify({
        email,amount:plan.amount_minor,currency:plan.currency,reference,
        callback_url:appUrl?appUrl+"/billing/return":undefined,
        metadata:{platform:"DEVPAGES",order_id:order.id,subscription_id:subscription.id,project_id:project.id,plan_code:plan.code}
      })});
      const {error:saveError}=await privateDb.from("payments").update({checkout_url:checkout.authorization_url,access_code:checkout.access_code,status:"pending"}).eq("id",payment.id);
      if(saveError)throw new Error("Checkout was created but its payment record could not be updated.");
      await audit("billing.checkout_initialized","order",order.id,{currency:plan.currency,amount_minor:plan.amount_minor,plan_id:plan.id});
      return json({ok:true,order_id:order.id,order_number:order.order_number,subscription_id:subscription.id,payment_id:payment.id,reference,authorization_url:checkout.authorization_url,currency:plan.currency,amount_minor:plan.amount_minor});
    }catch(error){
      await privateDb.from("payments").update({status:"failed"}).eq("id",payment.id);
      await privateDb.from("orders").update({status:"failed"}).eq("id",order.id);
      if(!requestedSubscription)await privateDb.from("hosting_subscriptions").update({status:"cancelled",cancelled_at:new Date().toISOString()}).eq("id",subscription.id);
      return json({error:error instanceof Error?error.message:"Could not initialize Paystack checkout."},502);
    }
  }

  const provisionPaidPagesAddress = async (row:any) => {
    const slug=String(row.domain_name||"").replace(/\.pages\.dev$/i,"");
    if(!/^[a-z0-9][a-z0-9-]{1,55}$/.test(slug))throw new Error("Invalid saved .pages.dev address.");
    if(row.registrar_reference){
      const accountId=String(row.admin_notes||"").match(/Cloudflare account ([a-f0-9]{32})/)?.[1]||"";
      const {data:acct}=await privateDb.from("devcloud_accounts").select("id,account_id").eq("account_id",accountId).maybeSingle();
      if(acct){
        const c=await cloudflareCredentialsForAccount(accountId);
        const check=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects/"+slug,{headers:{Authorization:"Bearer "+c.apiToken}});
        if(check.ok){
          const checkPayload=await check.json().catch(()=>({}));
          const assignedAddress=String(checkPayload?.result?.subdomain||"").trim().toLowerCase();
          const requestedAddress=String(row.domain_name||"").trim().toLowerCase();
          if(assignedAddress!==requestedAddress){
            const cleanup=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects/"+slug,{method:"DELETE",headers:{Authorization:"Bearer "+c.apiToken}});
            const cleanupPayload=await cleanup.json().catch(()=>({}));
            const removed=cleanup.ok&&cleanupPayload?.success===true;
            const message="Exact address reservation failed during recovery. Requested "+requestedAddress+"; provider assigned "+(assignedAddress||"an alternate Pages address")+". "+(removed?"The alternate project was removed.":"The alternate project needs administrator cleanup.")+" Payment/order retained for support resolution.";
            await privateDb.from("domain_orders").update({status:"provisioning_failed",registrar_reference:removed?null:row.registrar_reference,admin_notes:message,updated_at:new Date().toISOString()}).eq("id",row.id);
            throw new Error(message);
          }
          const {data:project,error:pe}=await db.from("website_projects").insert({owner_id:row.customer_id,name:slug,slug,status:"draft",cloudflare_project_id:row.registrar_reference,pages_url:"https://"+row.domain_name,production_branch:"main"}).select("id,slug,cloudflare_project_id,pages_url").single();
          if(pe||!project)throw new Error("Cloudflare project is confirmed, but the DEVPAGES project record still needs recovery.");
          await privateDb.from("devcloud_project_assignments").upsert({project_id:project.id,devcloud_account_id:acct.id,cloudflare_project_id:row.registrar_reference},{onConflict:"project_id"});
          const expires=row.due_at||new Date(Date.now()+365*86400000).toISOString();
          await privateDb.from("external_domains").upsert({owner_id:row.customer_id,project_id:project.id,domain_name:row.domain_name,registrar:"cloudflare",registrar_reference:row.registrar_reference,status:"active",registered_at:new Date().toISOString(),expires_at:expires,renewal_mode:"manual",purchase_currency:row.currency,customer_price_minor:row.price_snapshot?.monthly_renewal_minor||(row.currency==="NGN"?550000:367),admin_notes:"DEVPAGES .pages.dev address"},{onConflict:"domain_name"});
          await privateDb.from("domain_orders").update({status:"registered",completed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",row.id);
          return project;
        }
      }
    }
    const {data:existing}=await db.from("website_projects").select("id,slug,cloudflare_project_id,pages_url").eq("owner_id",row.customer_id).eq("slug",slug).maybeSingle();
    if(existing){
      const accountId=String(row.admin_notes||"").match(/Cloudflare account ([a-f0-9]{32})/)?.[1]||"";
      const {data:acct}=accountId?await privateDb.from("devcloud_accounts").select("id").eq("account_id",accountId).maybeSingle():{data:null};
      if(acct)await privateDb.from("devcloud_project_assignments").upsert({project_id:existing.id,devcloud_account_id:acct.id,cloudflare_project_id:existing.cloudflare_project_id},{onConflict:"project_id"});
      const expires=row.due_at||new Date(Date.now()+365*86400000).toISOString();
      await privateDb.from("external_domains").upsert({owner_id:row.customer_id,project_id:existing.id,domain_name:row.domain_name,registrar:"cloudflare",registrar_reference:existing.cloudflare_project_id,status:"active",registered_at:new Date().toISOString(),expires_at:expires,renewal_mode:"manual",purchase_currency:row.currency,customer_price_minor:row.price_snapshot?.monthly_renewal_minor||(row.currency==="NGN"?550000:367),admin_notes:"DEVPAGES .pages.dev address"},{onConflict:"domain_name"});
      await privateDb.from("domain_orders").update({status:"registered",completed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",row.id);
      return existing;
    }
    const {data:accounts}=await privateDb.from("devcloud_accounts").select("id,name,account_id,capacity").eq("is_active",true).order("created_at",{ascending:true});
    const candidates=accounts?.length?accounts:(Deno.env.get("CLOUDFLARE_ACCOUNT_ID")?[{id:null,name:"Default Cloudflare account",account_id:Deno.env.get("CLOUDFLARE_ACCOUNT_ID"),capacity:100}]:[]);
    let chosen:any=null,cred:any=null;
    for(const acct of candidates){const c=await cloudflareCredentialsForAccount(acct.account_id);if(!c.apiToken)continue;const res=await fetch("https://api.cloudflare.com/client/v4/accounts/"+acct.account_id+"/pages/projects?page=1&per_page=10",{headers:{Authorization:"Bearer "+c.apiToken}});const p=await res.json().catch(()=>({}));if(!res.ok||p.success!==true)continue;let count=Number(p.result_info?.total_count||(p.result||[]).length);if(!p.result_info?.total_count){for(let page=2;page<=Number(p.result_info?.total_pages||1);page++){const nr=await fetch("https://api.cloudflare.com/client/v4/accounts/"+acct.account_id+"/pages/projects?page="+page+"&per_page=10",{headers:{Authorization:"Bearer "+c.apiToken}});const np=await nr.json().catch(()=>({}));if(!nr.ok||np.success!==true)throw new Error("Could not count projects in "+acct.name);count+=(np.result||[]).length;}}if(count<Number(acct.capacity||100)){chosen=acct;cred=c;break;}}
    if(!chosen)throw new Error("No active DevCloud account has available project capacity and a working Pages token.");
    const response=await fetch("https://api.cloudflare.com/client/v4/accounts/"+chosen.account_id+"/pages/projects",{method:"POST",headers:{Authorization:"Bearer "+cred.apiToken,"Content-Type":"application/json"},body:JSON.stringify({name:slug,production_branch:"main"})});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||payload.success!==true||!payload.result?.id)throw new Error("Cloudflare could not create the Pages project: "+(payload.errors||[]).map((x:any)=>x.message).join("; "));
    const cfid=String(payload.result.id);
    // Pages may silently suffix globally reserved names; never persist a different hostname.
    const requestedAddress=String(row.domain_name||"").trim().toLowerCase();
    const assignedAddress=String(payload.result.subdomain||"").trim().toLowerCase();
    if(assignedAddress!==requestedAddress){
      const cleanupResponse=await fetch("https://api.cloudflare.com/client/v4/accounts/"+chosen.account_id+"/pages/projects/"+encodeURIComponent(slug),{method:"DELETE",headers:{Authorization:"Bearer "+cred.apiToken}});
      const cleanupPayload=await cleanupResponse.json().catch(()=>({}));
      const removed=cleanupResponse.ok&&cleanupPayload?.success===true;
      const offered=assignedAddress||"an alternate Pages address";
      const message="Exact address reservation failed. Requested "+requestedAddress+"; provider assigned "+offered+". "+(removed?"The alternate project was automatically removed.":"The alternate project could not be removed automatically and is retained for administrator cleanup.")+" Payment/order retained for support resolution.";
      await privateDb.from("domain_orders").update({status:"provisioning_failed",registrar_reference:removed?null:cfid,admin_notes:"Cloudflare account "+chosen.account_id+"; "+message,updated_at:new Date().toISOString()}).eq("id",row.id);
      throw new Error(message);
    }
    const expires=new Date(Date.now()+365*86400000).toISOString();
    await privateDb.from("domain_orders").update({registrar_reference:cfid,due_at:expires,admin_notes:"Cloudflare account "+chosen.account_id+"; project "+cfid+"; exact address confirmed: "+assignedAddress,updated_at:new Date().toISOString()}).eq("id",row.id);
    const {data:project,error:projectError}=await db.from("website_projects").insert({owner_id:row.customer_id,name:slug,slug,status:"draft",cloudflare_project_id:cfid,pages_url:"https://"+row.domain_name,production_branch:"main"}).select("id,slug,cloudflare_project_id,pages_url").single();
    if(projectError||!project)throw new Error("Cloudflare created the project but DEVPAGES could not save its dashboard record. The project ID is recorded for recovery.");
    if(chosen.id){const {error:ae}=await privateDb.from("devcloud_project_assignments").insert({project_id:project.id,devcloud_account_id:chosen.id,cloudflare_project_id:cfid});if(ae)throw new Error("Project created but DevCloud assignment needs administrator attention.");}
    const {error:de}=await privateDb.from("external_domains").insert({owner_id:row.customer_id,project_id:project.id,domain_name:row.domain_name,registrar:"cloudflare",registrar_reference:cfid,status:"active",registered_at:new Date().toISOString(),expires_at:expires,renewal_mode:"manual",purchase_currency:row.currency,customer_price_minor:row.price_snapshot?.monthly_renewal_minor|| (row.currency==="NGN"?550000:367),admin_notes:"DEVPAGES .pages.dev address"});
    if(de&&de.code!=="23505")throw new Error("Project created but its address record needs administrator attention.");
    await privateDb.from("domain_orders").update({status:"registered",completed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",row.id);
    await audit("pages_address.provisioned","website_project",project.id,{domain_name:row.domain_name,devcloud:chosen.name});
    return project;
  };

  if (action === "resume-pages-address-provisioning") {
    const orderId=String(input.domain_order_id||"");
    if(!orderId)return json({error:"The paid address order is required."},400);
    const {data:row,error:rowError}=await privateDb.from("domain_orders").select("*").eq("id",orderId).eq("customer_id",userId).eq("order_type","pages_address").maybeSingle();
    if(rowError||!row)return json({error:"Paid .pages.dev order not found."},404);
    
    if(row.status==="registered"){
      const {data:project}=await db.from("website_projects").select("id,name,slug,pages_url,status").eq("owner_id",userId).eq("slug",String(row.domain_name).replace(/\.pages\.dev$/i,"")).maybeSingle();
      if(project)return json({ok:true,already_provisioned:true,project,message:"Your address is ready. Connect GitHub or upload your website ZIP."});
    }
    if(!["paid","provisioning","provisioning_failed","registered"].includes(String(row.status)))return json({error:"This address is not awaiting Cloudflare setup."},409);
    if(!row.paystack_payment_id||!row.order_id)return json({error:"The verified payment record could not be located. Contact support before retrying."},409);
    const {data:payment}=await privateDb.from("payments").select("id,status,provider,is_test").eq("id",row.paystack_payment_id).eq("order_id",row.order_id).maybeSingle();
    const validPayment=payment?.status==="succeeded"&&payment.provider==="paystack"&&!payment.is_test;if(!validPayment)return json({error:"Cloudflare setup can only resume after a verified Paystack payment."},409);
    await privateDb.from("domain_orders").update({status:"provisioning",updated_at:new Date().toISOString()}).eq("id",row.id);
    try{
      const project=await provisionPaidPagesAddress(row);
      return json({ok:true,project,domain_order:{id:row.id,status:"registered",domain_name:row.domain_name},message:"Cloudflare setup is complete. You can now upload your website ZIP or connect GitHub."});
    }catch(error){
      const detail=error instanceof Error?error.message:"Cloudflare provisioning failed.";
      const {data:latest}=await privateDb.from("domain_orders").select("admin_notes").eq("id",row.id).maybeSingle();
      const prior=String(latest?.admin_notes||row.admin_notes||"");
      const accountMarker=prior.match(/Cloudflare account [a-f0-9]{32}(?:; project [a-f0-9-]+)?/i)?.[0];
      const notes=(accountMarker?accountMarker+"; ":"")+ "Provisioning retry: "+detail;
      await privateDb.from("domain_orders").update({status:"provisioning_failed",admin_notes:notes,updated_at:new Date().toISOString()}).eq("id",row.id);
      return json({error:"Your payment is safe and has not been charged again. Cloudflare setup could not finish: "+detail},502);
    }
  }

  if (action === "verify-hosting-payment") {
    const reference=String(input.reference||"");
    if(!reference||reference.length>120)return json({error:"A valid payment reference is required."},400);
    const {data:payment,error}=await privateDb.from("payments").select("id,order_id,amount_minor,currency,status,provider_reference,is_test,provider").in("provider",["paystack","test"]).eq("provider_reference",reference).maybeSingle();
    if(error||!payment)return json({error:"Payment reference not found."},404);
    const {data:order}=await privateDb.from("orders").select("customer_id").eq("id",payment.order_id).maybeSingle();
    if(!order||order.customer_id!==userId)return json({error:"Payment does not belong to this account."},403);
    const testPayment=isTestAccount;
    if(payment.provider!=="paystack" || payment.is_test===true)return json({error:"This payment record is not a standard Paystack order."},409);
    if(payment.provider!=="paystack" || payment.is_test===true)return json({error:"This payment record is not a standard Paystack order."},409);
    try{
      const verified=await paystackRequest("/transaction/verify/"+encodeURIComponent(reference),{},testPayment);
      if(verified.status!=="success"||Number(verified.amount)!==Number(payment.amount_minor)||verified.currency!==payment.currency)return json({error:"Paystack verification does not match the saved order amount, currency or successful status."},409);
      const { data: domainOrder } = await privateDb.from("domain_orders").select("*").eq("paystack_payment_id", payment.id).maybeSingle();
      if(domainOrder?.order_type==="renewal"&&domainOrder.price_snapshot?.internal_pages_address===true){
        const {data:renewal,error:renewalError}=await privateDb.rpc("complete_pages_address_renewal",{
          p_domain_order_id:domainOrder.id,
          p_payment_id:payment.id,
          p_owner_id:userId,
          p_verified_transaction_id:Number(verified.id||0)||null
        });
        if(renewalError||!renewal?.ok)return json({error:"Payment was verified, but DEVPAGES could not safely complete the renewal. Contact support before paying again."},500);
        await audit("domain.pages_address_renewed","external_domain",domainOrder.domain_id,{
          domain_order_id:domainOrder.id,
          payment_id:payment.id,
          expires_at:renewal.expires_at
        });
        return json({
          ok:true,
          domain_order:{id:domainOrder.id,status:"completed",domain_name:domainOrder.domain_name},
          already_processed:renewal.already_processed===true,
          expires_at:renewal.expires_at,
          message:"Monthly renewal payment confirmed. Your address is extended for 30 days."
        });
      }
      if(domainOrder?.order_type==="pages_address"){
        if(payment.status==="succeeded"&&domainOrder.status==="registered"){
          const slug=String(domainOrder.domain_name||"").replace(/\.pages\.dev$/i,"");
          const {data:project}=await db.from("website_projects").select("id,name,slug,pages_url,status").eq("owner_id",userId).eq("slug",slug).maybeSingle();
          return json({ok:true,domain_order:{id:domainOrder.id,status:"registered",domain_name:domainOrder.domain_name,order_type:"pages_address"},project,already_processed:true,message:"Your .pages.dev address is ready. Upload your website ZIP or connect GitHub."});
        }
        const now=new Date().toISOString();
        await privateDb.from("payments").update({status:"succeeded",provider_transaction_id:Number(verified.id||0)||null,settled_at:now,callback_verified_at:now}).eq("id",payment.id);
        await privateDb.from("orders").update({status:"paid",paid_at:now}).eq("id",payment.order_id);
        
        await privateDb.from("domain_orders").update({status:"provisioning",updated_at:now}).eq("id",domainOrder.id);
        try{const project=await provisionPaidPagesAddress(domainOrder);return json({ok:true,domain_order:{id:domainOrder.id,status:"registered",domain_name:domainOrder.domain_name,order_type:"pages_address"},project,message:"Your .pages.dev address is provisioned. Upload your website ZIP or connect GitHub from the deployment workspace."});}
        catch(e){const detail=e instanceof Error?e.message:"Cloudflare provisioning failed.";const {data:latest}=await privateDb.from("domain_orders").select("admin_notes").eq("id",domainOrder.id).maybeSingle();const prior=String(latest?.admin_notes||domainOrder.admin_notes||"");const marker=prior.match(/Cloudflare account [a-f0-9]{32}(?:; project [a-f0-9-]+)?/i)?.[0];await privateDb.from("domain_orders").update({status:"provisioning_failed",admin_notes:(marker?marker+"; ":"")+"Provisioning error: "+detail,updated_at:new Date().toISOString()}).eq("id",domainOrder.id);await audit("pages_address.provisioning_failed","domain_order",domainOrder.id,{reference,detail});return json({ok:true,payment_verified:true,domain_order:{id:domainOrder.id,status:"provisioning_failed",domain_name:domainOrder.domain_name,order_type:"pages_address"},message:"Payment is confirmed, but provisioning needs administrator retry. "+detail});}
      }
      if (domainOrder) {
        if (payment.status === "succeeded" || ["paid","registration_pending","registered","completed"].includes(domainOrder.status)) {
          return json({ ok: true, domain_order: { id: domainOrder.id, status: domainOrder.status, domain_name: domainOrder.domain_name }, already_processed: true,
            message: "This domain payment has already been verified. No second Hostinger purchase was submitted." });
        }
        const now = new Date().toISOString();
        await privateDb.from("payments").update({ status: "succeeded", provider_transaction_id: Number(verified.id || 0) || null, settled_at: now, callback_verified_at: now }).eq("id", payment.id);
        await privateDb.from("orders").update({ status: "paid", paid_at: now }).eq("id", payment.order_id);
        await privateDb.from("domain_orders").update({ status: "paid", updated_at: now }).eq("id", domainOrder.id);
        const registration = await hostingerDomainRegistration({ ...domainOrder, status: "paid" });
        await audit("domain.payment_verified", "domain_order", domainOrder.id, { reference, currency: payment.currency, registrar_status: registration.status });
        return json({ ok: true, domain_order: { id: domainOrder.id, domain_name: domainOrder.domain_name, status: registration.status },
          registration, message: registration.message });
      }
      if(verified.status!=="success"||Number(verified.amount)!==Number(payment.amount_minor)||verified.currency!==payment.currency)
        return json({error:"Paystack verification does not match the saved order amount, currency or successful status."},409);
      const result=await privateDb.rpc("process_paystack_success",{p_reference:reference,p_provider_transaction_id:Number(verified.id),p_amount_minor:Number(verified.amount),p_currency:String(verified.currency),p_fee_minor:Math.max(0,Math.min(Number(verified.fees||0),Number(verified.amount)-1))});
      if(result.error)return json({error:"Payment verified but settlement could not be recorded: "+result.error.message},500);
      const domainReconnection = await reconnectSubscriptionDomains(result.data?.subscription_id);
      await audit("billing.payment_verified","payment",payment.id,{reference,currency:payment.currency,domains_reconnected:domainReconnection.reconnected||0});
      return json({ok:true,settlement:result.data,domain_reconnection:domainReconnection});
    }catch(error){return json({error:error instanceof Error?error.message:"Payment verification failed."},502);}
  }

  if (action === "list-customer-billing") {
    const {data:subscriptions,error}=await privateDb.from("hosting_subscriptions").select("id,project_id,plan_id,order_id,status,currency,amount_minor,current_period_start,current_period_end,next_payment_at,grace_started_at,grace_ends_at,suspended_at,created_at").eq("customer_id",userId).order("created_at",{ascending:false});
    if(error)return json({error:"Could not load subscriptions."},500);
    const planIds=[...new Set((subscriptions||[]).map((x:any)=>x.plan_id))];
    const {data:plans}=planIds.length?await privateDb.from("hosting_plans").select("id,name,interval").in("id",planIds):{data:[]};
    const projectIds=[...new Set((subscriptions||[]).map((x:any)=>x.project_id).filter(Boolean))];
    const {data:projects}=projectIds.length?await db.from("website_projects").select("id,name,slug,status").in("id",projectIds).eq("owner_id",userId):{data:[]};
    return json({subscriptions:(subscriptions||[]).map((x:any)=>({...x,plan:(plans||[]).find((p:any)=>p.id===x.plan_id)||null,project:(projects||[]).find((p:any)=>p.id===x.project_id)||null}))});
  }

  if (action === "admin-list-financial-accounts") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const {data,error}=await privateDb.from("financial_accounts").select("id,code,name,currency,account_type,active").eq("active",true).order("currency").order("code");
    if(error)return json({error:"Could not load financial accounts."},500);
    return json({accounts:data||[]});
  }

  if (action === "admin-create-ledger-adjustment") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const debitId=String(input.debit_account_id||"");
    const creditId=String(input.credit_account_id||"");
    const amount=Number(input.amount_minor);
    const description=String(input.description||"").trim().slice(0,240);
    if(!debitId||!creditId||debitId===creditId||!Number.isSafeInteger(amount)||amount<=0||!description)
      return json({error:"Choose two different accounts and enter a positive amount and description."},400);
    const {data:accounts,error:accountError}=await privateDb.from("financial_accounts").select("id,code,currency,account_type").in("id",[debitId,creditId]).eq("active",true);
    if(accountError||!accounts||accounts.length!==2)return json({error:"One or both ledger accounts are unavailable."},404);
    const debit=accounts.find((a:any)=>a.id===debitId),credit=accounts.find((a:any)=>a.id===creditId);
    if(!debit||!credit||debit.currency!==credit.currency)return json({error:"Both ledger accounts must use the same currency."},400);
    const reference="admin-adjustment:"+crypto.randomUUID();
    const {data:entry,error:entryError}=await privateDb.from("journal_entries").insert({
      reference,description,currency:debit.currency,status:"draft",source_type:"adjustment",created_by:userId
    }).select("id").single();
    if(entryError||!entry)return json({error:"Could not create the journal entry."},500);
    const {error:lineError}=await privateDb.from("journal_lines").insert([
      {journal_entry_id:entry.id,account_id:debitId,side:"debit",amount_minor:amount,currency:debit.currency},
      {journal_entry_id:entry.id,account_id:creditId,side:"credit",amount_minor:amount,currency:debit.currency}
    ]);
    if(lineError){await privateDb.from("journal_entries").delete().eq("id",entry.id);return json({error:"Could not add balanced journal lines: "+lineError.message},500);}
    const {error:postError}=await privateDb.from("journal_entries").update({status:"posted",posted_at:new Date().toISOString()}).eq("id",entry.id);
    if(postError){await privateDb.from("journal_lines").delete().eq("journal_entry_id",entry.id);await privateDb.from("journal_entries").delete().eq("id",entry.id);return json({error:"Journal entry could not be posted: "+postError.message},500);}
    await audit("finance.manual_adjustment_posted","journal_entry",entry.id,{reference,amount_minor:amount,currency:debit.currency,debit_account:debit.code,credit_account:credit.code});
    return json({ok:true,journal_entry_id:entry.id,reference,currency:debit.currency,amount_minor:amount});
  }

  if (action === "admin-list-billing") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const [orders,payments,subscriptions,refunds,entries]=await Promise.all([
      privateDb.from("orders").select("*").order("created_at",{ascending:false}).limit(100),
      privateDb.from("payments").select("id,order_id,provider,provider_reference,currency,amount_minor,status,provider_fee_minor,settled_at,created_at,is_test").order("created_at",{ascending:false}).limit(100),
      privateDb.from("hosting_subscriptions").select("*").order("created_at",{ascending:false}).limit(100),
      privateDb.from("refunds").select("*").order("created_at",{ascending:false}).limit(100),
      privateDb.from("journal_entries").select("id,reference,description,currency,status,source_type,source_id,posted_at,created_at").order("created_at",{ascending:false}).limit(100)
    ]);
    const err=[orders,payments,subscriptions,refunds,entries].find((x:any)=>x.error);
    if(err)return json({error:"Could not load billing records."},500);
    const entryIds=(entries.data||[]).map((x:any)=>x.id);
    const {data:lines}=entryIds.length?await privateDb.from("journal_lines").select("journal_entry_id,account_id,side,amount_minor,currency").in("journal_entry_id",entryIds):{data:[]};
    const accountIds=[...new Set((lines||[]).map((x:any)=>x.account_id))];
    const {data:accounts}=accountIds.length?await privateDb.from("financial_accounts").select("id,code,name").in("id",accountIds):{data:[]};
    return json({orders:(orders.data||[]).map((o:any)=>{const {is_test,...display}=o;return display;}),payments:(payments.data||[]).map((p:any)=>{const {is_test,...display}=p;return {...display,provider:is_test?"paystack":p.provider};}),subscriptions:subscriptions.data||[],refunds:(refunds.data||[]).map((r:any)=>{const {is_test,...display}=r;return display;}),ledger:(entries.data||[]).map((x:any)=>({...x,lines:(lines||[]).filter((l:any)=>l.journal_entry_id===x.id).map((l:any)=>({...l,account:(accounts||[]).find((a:any)=>a.id===l.account_id)||null}))}))});
  }

  if (action === "admin-request-refund") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const paymentId=String(input.payment_id||"");
    const amount=Number(input.amount_minor);
    const reason=String(input.reason||"").trim().slice(0,500);
    if(!paymentId||!Number.isSafeInteger(amount)||amount<=0||!reason)return json({error:"Payment, positive refund amount and reason are required."},400);
    const {data:payment,error}=await privateDb.from("payments").select("*").eq("id",paymentId).eq("status","succeeded").maybeSingle();
    if(error||!payment)return json({error:"Successful payment not found."},404);
    const {data:prior}=await privateDb.from("refunds").select("amount_minor,status").eq("payment_id",paymentId).in("status",["pending","succeeded"]);
    const already=(prior||[]).reduce((sum:number,x:any)=>sum+Number(x.amount_minor),0);
    if(amount+already>Number(payment.amount_minor))return json({error:"Refund exceeds the remaining refundable amount.",remaining_minor:Number(payment.amount_minor)-already},400);
    const testPayment=isTestAccount;
    try{
      const result=await paystackRequest("/refund",{method:"POST",body:JSON.stringify({transaction:payment.provider_reference,amount,currency:payment.currency,customer_note:reason,merchant_note:"DEVPAGES refund"})},testPayment);
      const {data:refund,error:saveError}=await privateDb.from("refunds").insert({payment_id:payment.id,provider_reference:result.reference||result.refund_reference||(result.id?"paystack-refund-id:"+String(result.id):null),amount_minor:amount,currency:payment.currency,status:"pending",reason,is_test:false}).select("id,status").single();
      if(saveError)return json({error:"Paystack accepted the refund but DEVPAGES could not save its record. Contact support before retrying."},500);
      await audit("billing.refund_requested","refund",refund.id,{payment_id:payment.id,amount_minor:amount,currency:payment.currency});
      return json({ok:true,refund});
    }catch(error){return json({error:error instanceof Error?error.message:"Refund request failed."},502);}
  }

  if (action === "admin-run-subscription-maintenance") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const now = new Date();
    const { data: due, error: dueError } = await privateDb.from("hosting_subscriptions")
      .select("id,customer_id,project_id").eq("status","active").not("current_period_end","is",null).lte("current_period_end",now.toISOString());
    if (dueError) return json({ error: "Could not identify subscriptions due for renewal." }, 500);
    for (const sub of due || []) {
      await privateDb.from("hosting_subscriptions").update({
        status:"grace_period",grace_started_at:now.toISOString(),
        grace_ends_at:new Date(now.getTime()+7*86400000).toISOString()
      }).eq("id",sub.id).eq("status","active");
    }
    const { data: expired, error: expiredError } = await privateDb.from("hosting_subscriptions")
      .select("id,project_id").eq("status","grace_period").not("grace_ends_at","is",null).lte("grace_ends_at",now.toISOString());
    if (expiredError) return json({ error: "Could not identify expired grace periods." }, 500);
    let suspended = 0;
    for (const sub of expired || []) {
      try {
        if (sub.project_id) await disconnectProjectDomains(sub.project_id);
        const { data: updated, error } = await privateDb.from("hosting_subscriptions")
          .update({ status:"suspended",suspended_at:now.toISOString() })
          .eq("id",sub.id).eq("status","grace_period").select("id").maybeSingle();
        if (error) return json({ error: "Could not suspend an expired subscription." }, 500);
        if (updated) suspended++;
      } catch (error) {
        return json({ error: error instanceof Error ? error.message : "Domain disconnection failed; subscription remains in grace period." }, 502);
      }
    }
    await audit("billing.subscription_maintenance_run","hosting_subscription",undefined,{
      entered_grace:(due||[]).length,suspended,domain_only_disconnection:true
    });
    return json({ok:true,entered_grace:(due||[]).length,suspended,note:"Custom domains are detached after the seven-day grace period. Website files and the pages.dev address are retained."});
  }

  if (action === "list-developer-finance") {
    if(!isDeveloper)return json({error:"Developer access required."},403);
    const [agreements,payments,remittances]=await Promise.all([
      privateDb.from("developer_agreements").select("*").eq("developer_id",userId).order("created_at",{ascending:false}),
      privateDb.from("client_payment_records").select("*").eq("developer_id",userId).order("created_at",{ascending:false}),
      privateDb.from("developer_remittances").select("*").eq("developer_id",userId).order("created_at",{ascending:false})
    ]);
    const err=[agreements,payments,remittances].find((x:any)=>x.error);
    if(err)return json({error:"Could not load developer financial records."},500);
    return json({agreements:agreements.data||[],client_payments:(payments.data||[]).map((p:any)=>{const {is_test,...display}=p;return display;}),remittances:remittances.data||[]});
  }

  if (action === "admin-list-developer-finance") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const [agreements,payments,remittances]=await Promise.all([
      privateDb.from("developer_agreements").select("*").order("created_at",{ascending:false}).limit(200),
      privateDb.from("client_payment_records").select("*").order("created_at",{ascending:false}).limit(200),
      privateDb.from("developer_remittances").select("*").order("created_at",{ascending:false}).limit(200)
    ]);
    const err=[agreements,payments,remittances].find((x:any)=>x.error);
    if(err)return json({error:"Could not load developer finance records."},500);
    return json({agreements:agreements.data||[],client_payments:(payments.data||[]).map((p:any)=>{const {is_test,...display}=p;return display;}),remittances:remittances.data||[]});
  }

  if (action === "admin-update-partner") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const partnerId=String(input.partner_id||"");
    const displayName=String(input.display_name||"").trim();
    const contactEmail=String(input.contact_email||"").trim().toLowerCase();
    if(!partnerId||!displayName||displayName.length>120|| (contactEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)))return json({error:"Enter a valid partner name and contact email."},400);
    const {data,error}=await privateDb.from("partner_profiles").upsert({id:partnerId,display_name:displayName,contact_email:contactEmail||null},{onConflict:"id"}).select("id,display_name,contact_email").single();
    if(error||!data)return json({error:error?.message||"Partner not found."},404);
    await audit("admin.partner_profile_updated","partner_profile",partnerId);
    return json({ok:true,partner:data});
  }

  if (action === "admin-list-partners") {
    if(!isAdmin)return json({error:"Administrator access required."},403);
    const {data:roleRows,error}=await db.from("user_roles").select("user_id").eq("role","developer").limit(500);
    if(error)return json({error:"Could not load Developer Partner accounts."},500);
    const ids=(roleRows||[]).map((x:any)=>x.user_id);
    const [{data:profiles},{data:partnerRows},{data:leads}]=await Promise.all([
      ids.length?db.from("profiles").select("id,full_name,email,phone").in("id",ids):Promise.resolve({data:[]}),
      ids.length?privateDb.from("partner_profiles").select("*").in("id",ids):Promise.resolve({data:[]}),
      ids.length?privateDb.from("partner_leads").select("partner_id,status").in("partner_id",ids):Promise.resolve({data:[]})
    ]);
    return json({partners:ids.map((id:string)=>{const profile=(profiles||[]).find((p:any)=>p.id===id)||null;const partner=(partnerRows||[]).find((p:any)=>p.id===id)||null;return {id,display_name:partner?.display_name||profile?.full_name||"Developer Partner",contact_email:partner?.contact_email||profile?.email||null,profile,lead_count:(leads||[]).filter((l:any)=>l.partner_id===id).length};})});
  }

  if (action === "bootstrap-admin") {
    const configuredEmail = (Deno.env.get("BOOTSTRAP_ADMIN_EMAIL") || "devlyonofficial@gmail.com").trim().toLowerCase();
    if (!configuredEmail || email !== configuredEmail) {
      return json({ error: "This account is not authorized for initial administrator setup" }, 403);
    }
    const { data: authResult, error: authError } = await db.auth.admin.getUserById(userId);
    const authUser = authResult?.user;
    if (authError || !authUser || !authUser.email_confirmed_at ||
        String(authUser.email || "").toLowerCase() !== configuredEmail) {
      return json({ error: "Confirm the configured administrator email before setup" }, 403);
    }
    const { data: initialized, error } = await privateDb.rpc("bootstrap_first_admin", { p_user_id: userId });
    if (error) return json({ error: "Administrator bootstrap failed: " + error.message }, 500);
    if (!initialized) return json({ error: "An administrator already exists or this account is unavailable" }, 409);
    await audit("admin.first_account_bootstrapped", "user", userId);
    return json({ ok: true, role: "admin" });
  }

  if (action === "admin-list-devclouds") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const { data: accounts, error } = await privateDb.from("devcloud_accounts")
      .select("id,name,account_id,capacity,is_active,created_at,updated_at,api_token_secret_id").order("created_at", { ascending: true });
    if (error) return json({ error: "Could not load DevCloud accounts: " + error.message }, 500);
    const results = await Promise.all((accounts || []).map(async (account: any) => {
      try {
        const credentials = await cloudflareCredentialsForAccount(account.account_id);
        if (!credentials.apiToken) throw new Error("No API token is stored for this account. Add its Cloudflare API token.");
        const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account.account_id + "/pages/projects?page=1&per_page=10", {
          headers: { Authorization: "Bearer " + credentials.apiToken }
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.success === false) throw new Error((payload?.errors || []).map((e: any) => e.message).join("; ") || "Cloudflare API request failed");
        const projects = [...(payload.result || [])];
        const pages = Number(payload.result_info?.total_pages || 1);
        for (let page = 2; page <= pages; page++) {
          const next = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account.account_id + "/pages/projects?page=" + page + "&per_page=10", {
            headers: { Authorization: "Bearer " + credentials.apiToken }
          });
          const nextPayload = await next.json().catch(() => ({}));
          if (!next.ok || nextPayload?.success === false) throw new Error("Could not read all Pages projects");
          projects.push(...(nextPayload.result || []));
        }
        const { data: assignments } = await privateDb.from("devcloud_project_assignments")
          .select("project_id,cloudflare_project_id").eq("devcloud_account_id", account.id);
        const assignedIds = (assignments || []).map((item: any) => item.project_id);
        const { data: platformProjects } = assignedIds.length
          ? await db.from("website_projects").select("id,name,slug,pages_url,status").in("id", assignedIds)
          : { data: [] };
        return { id: account.id, name: account.name, account_id: account.account_id, capacity: account.capacity,
          is_active: account.is_active, connected: true, project_count: projects.length,
          remaining: Math.max(0, account.capacity - projects.length),
          projects: projects.map((p: any) => ({ name: p.name, subdomain: p.subdomain, created_on: p.created_on })),
          devpages_projects: platformProjects || [], has_api_token: Boolean(account.api_token_secret_id || account.account_id === (Deno.env.get("CLOUDFLARE_ACCOUNT_ID") || "")) };
      } catch (error) {
        return { id: account.id, name: account.name, account_id: account.account_id, capacity: account.capacity,
          is_active: account.is_active, connected: false, project_count: null, remaining: null,
          has_api_token: Boolean(account.api_token_secret_id), connection_error: error instanceof Error ? error.message : "Cloudflare connection failed" };
      }
    }));
    return json({ accounts: results });
  }

  if (action === "admin-add-devcloud") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const name = String(input.name || "").trim();
    const accountId = String(input.account_id || "").trim().toLowerCase();
    const capacity = Number(input.capacity || 100);
    const apiToken = String(input.api_token || "").trim();
    if (!name || name.length > 80 || !/^[a-f0-9]{32}$/.test(accountId) || !Number.isInteger(capacity) || capacity < 1 || capacity > 10000)
      return json({ error: "Enter a valid DevCloud name, 32-character Cloudflare account ID and project capacity." }, 400);
    if (apiToken.length < 20 || apiToken.length > 4096) return json({ error: "Enter the Cloudflare API token for this account." }, 400);
    const check = await fetch("https://api.cloudflare.com/client/v4/accounts/" + accountId + "/pages/projects?page=1&per_page=10", { headers: { Authorization: "Bearer " + apiToken } });
    const payload = await check.json().catch(() => ({}));
    if (!check.ok || payload?.success === false) {
      const detail = (payload?.errors || []).map((e: any) => e.message).join("; ");
      return json({ error: "Cloudflare could not verify this account. The token needs Pages Read and Edit access for this account." + (detail ? " " + detail : "") }, 400);
    }
    const { data, error } = await privateDb.from("devcloud_accounts").upsert({ name, account_id: accountId, capacity, is_active: true, updated_at: new Date().toISOString() }, { onConflict: "account_id" })
      .select("id,name,account_id,capacity,is_active").single();
    if (error) return json({ error: "Could not save DevCloud account: " + error.message }, 500);
    const { data: secretId, error: secretError } = await privateDb.rpc("store_devcloud_api_token", { p_account_id: accountId, p_token: apiToken });
    if (secretError || !secretId) return json({ error: "Account was registered, but its API token could not be stored securely. Retry by adding the account token again. " + (secretError?.message || "") }, 500);
    await audit("devcloud.account_registered", "devcloud_account", data.id, { name, account_id: accountId, capacity, token_stored: true });
    return json({ ok: true, account: data });
  }

  if (action === "admin-update-devcloud") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const id = String(input.id || ""), name = String(input.name || "").trim(), capacity = Number(input.capacity);
    const isActive = input.is_active === true;
    const apiToken = String(input.api_token || "").trim();
    if (!id || !name || name.length > 80 || !Number.isInteger(capacity) || capacity < 1 || capacity > 10000)
      return json({ error: "Enter a valid name and project capacity." }, 400);
    const { data: current } = await privateDb.from("devcloud_accounts").select("id,account_id").eq("id", id).maybeSingle();
    if (!current) return json({ error: "DevCloud account not found." }, 404);
    if (apiToken) {
      if (apiToken.length < 20 || apiToken.length > 4096) return json({ error: "The Cloudflare API token is invalid." }, 400);
      const check = await fetch("https://api.cloudflare.com/client/v4/accounts/" + current.account_id + "/pages/projects?page=1&per_page=10", { headers: { Authorization: "Bearer " + apiToken } });
      const payload = await check.json().catch(() => ({}));
      if (!check.ok || payload?.success === false) return json({ error: "Cloudflare rejected this token. Confirm Pages Read and Edit access for this account." }, 400);
      const { error: secretError } = await privateDb.rpc("store_devcloud_api_token", { p_account_id: current.account_id, p_token: apiToken });
      if (secretError) return json({ error: "Could not securely save the replacement token: " + secretError.message }, 500);
    }
    const { data, error } = await privateDb.from("devcloud_accounts").update({ name, capacity, is_active: isActive, updated_at: new Date().toISOString() })
      .eq("id", id).select("id,name,account_id,capacity,is_active").maybeSingle();
    if (error || !data) return json({ error: error?.message || "DevCloud account not found." }, 400);
    await audit("devcloud.account_updated", "devcloud_account", id, { name, capacity, is_active: isActive });
    return json({ ok: true, account: data });
  }

  if (action === "admin-overview") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const tables = ["profiles","website_projects","orders","payments","external_domains","hosting_subscriptions","developer_remittances"];
    const counts = await Promise.all(tables.map(async (table) => {
      const schema = ["profiles","website_projects"].includes(table) ? db : privateDb;
      const { count, error } = await schema.from(table).select("*", { count: "exact", head: true });
      return [table, error ? null : count];
    }));
    return json({ counts: Object.fromEntries(counts) });
  }

  if (action === "admin-grant-role") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const target = String(input.user_id || "");
    const requestedRole = String(input.role || "");
    const role = requestedRole === "partner" ? "developer" : requestedRole;
    if (!target || !["customer","developer","admin"].includes(role)) return json({ error: "Invalid user or role" }, 400);
    const { error } = await db.from("user_roles").upsert({ user_id: target, role, granted_by: userId }, { onConflict: "user_id,role" });
    if (error) return json({ error: error.message }, 400);
    if(role==="developer"){
      const {data:profile}=await db.from("profiles").select("full_name,email").eq("id",target).maybeSingle();
      await privateDb.from("partner_profiles").upsert({id:target,display_name:profile?.full_name||"Developer Partner",contact_email:profile?.email||null},{onConflict:"id"});
    }
    await audit("role.granted", "user", target, { role });
    return json({ ok: true });
  }

  if (action === "apply-developer-partner") {
    if(!userId||isAdmin||isDeveloper)return json({error:"This application is for signed-in member accounts that are not already Developer Partners."},403);
    const currency=String(input.currency||"NGN").toUpperCase();
    if(!["NGN","USD"].includes(currency)||!enabledCurrencies.includes(currency))return json({error:"That payment currency is not currently enabled. Please choose NGN or contact support."},400);
    const amount=currency==="NGN"?1600000:1100;
    const {data:existing}=await privateDb.from("developer_partner_applications").select("id,status,checkout_url,provider_reference").eq("user_id",userId).in("status",["pending","paid"]).order("created_at",{ascending:false}).limit(1).maybeSingle();
    if(existing?.status==="paid")return json({error:"Your application payment is already confirmed and is awaiting activation."},409);
    if(existing?.status==="pending"&&existing.checkout_url)return json({ok:true,authorization_url:existing.checkout_url,reference:existing.provider_reference,currency,amount_minor:amount,reused:true});
    const reference="DVPARTNER"+crypto.randomUUID().replaceAll("-","").slice(0,24);
    const {data:application,error:insertError}=await privateDb.from("developer_partner_applications").insert({user_id:userId,email,currency,amount_minor:amount,status:"pending",provider: "paystack",provider_reference:reference,is_test: false}).select("id").single();
    if(insertError)return json({error:"Could not create your application."},500);
    const appUrl=(Deno.env.get("DEVPAGES_APP_URL")||"https://devpages.pages.dev").replace(/\/$/,"");
    try{
      const checkout=await paystackRequest("/transaction/initialize",{method:"POST",body:JSON.stringify({email,amount,currency,reference,callback_url:appUrl+"/?partner_payment="+encodeURIComponent(reference),metadata:{platform:"DEVPAGES",purpose:"developer_partner_application",application_id:application.id,user_id:userId}})});
      const {error:saveError}=await privateDb.from("developer_partner_applications").update({checkout_url:checkout.authorization_url}).eq("id",application.id);
      if(saveError)throw new Error("Could not save payment checkout.");
      await audit("developer.partner_application_started","developer_partner_application",application.id,{currency,amount_minor:amount});
      return json({ok:true,application_id:application.id,authorization_url:checkout.authorization_url,reference,currency,amount_minor:amount});
    }catch(error){
      await privateDb.from("developer_partner_applications").update({status:"rejected"}).eq("id",application.id);
      return json({error:error instanceof Error?error.message:"Could not initialize payment."},502);
    }
  }

  if (action === "verify-developer-partner-payment") {
    if(!userId)return json({error:"Sign in to verify your payment."},401);
    const reference=String(input.reference||"");
    if(!reference||reference.length>120)return json({error:"Payment reference is required."},400);
    const {data:application,error}=await privateDb.from("developer_partner_applications").select("*").eq("provider_reference",reference).maybeSingle();
    if(error||!application)return json({error:"Application payment not found."},404);
    if(application.user_id!==userId&&!isAdmin)return json({error:"This application belongs to another account."},403);
    if(application.status==="approved")return json({ok:true,status:application.status,role:"developer"});
    const testPayment=isTestAccount;
    if(application.provider!=="paystack" || application.is_test===true)return json({error:"This application does not have a standard Paystack payment record."},409);
    try{
      const verified=await paystackRequest("/transaction/verify/"+encodeURIComponent(reference),{},testPayment);
      if(verified.status!=="success"||Number(verified.amount)!==Number(application.amount_minor)||verified.currency!==application.currency)return json({error:"Payment verification did not match the required amount and currency."},409);
      const {data:updated,error:updateError}=await privateDb.from("developer_partner_applications").update({status:"paid",paid_at:new Date().toISOString()}).eq("id",application.id).eq("status","pending").select("id").maybeSingle();
      if(updateError)return json({error:"Payment verified but application could not be updated."},500);
      if(!updated){
        const {data:latest}=await privateDb.from("developer_partner_applications").select("status").eq("id",application.id).maybeSingle();
        if(!latest||!["paid","approved"].includes(latest.status))return json({error:"Application status changed during verification. Contact support."},409);
      }
      const {error:roleError}=await db.from("user_roles").upsert({user_id:application.user_id,role:"developer",granted_by:application.user_id},{onConflict:"user_id,role"});
      if(roleError)return json({error:"Payment is confirmed, but partner activation needs administrator attention."},500);
      const {data:profile}=await db.from("profiles").select("full_name,email").eq("id",application.user_id).maybeSingle();
      await privateDb.from("partner_profiles").upsert({id:application.user_id,display_name:profile?.full_name||application.email.split("@")[0],contact_email:application.email},{onConflict:"id"});
      await privateDb.from("developer_partner_applications").update({status:"approved",approved_at:new Date().toISOString()}).eq("id",application.id);
      await audit("developer.partner_application_paid_and_approved","developer_partner_application",application.id,{currency:application.currency,amount_minor:application.amount_minor});
      return json({ok:true,status:"approved",role:"developer"});
    }catch(error){return json({error:error instanceof Error?error.message:"Could not verify payment."},502);}
  }

  if (action === "admin-create-developer-partner-code") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const hours = Number(input.expires_in_hours || 168);
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) return json({ error: "Choose an expiry between 1 hour and 30 days." }, 400);
    const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    const random = crypto.getRandomValues(new Uint8Array(12));
    const raw = Array.from(random, (value) => alphabet[value % alphabet.length]).join("");
    const code = "DVP-" + raw.slice(0,4) + "-" + raw.slice(4,8) + "-" + raw.slice(8,12);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
    const codeHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2,"0")).join("");
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
    const { data, error } = await privateDb.from("developer_partner_invite_codes").insert({ code_hash: codeHash, created_by: userId, currency: "NGN", amount_minor: 1600000, expires_at: expiresAt }).select("id").single();
    if (error) return json({ error: "Could not create invitation code: " + error.message }, 500);
    await audit("developer.partner_invite_code_created", "developer_partner_invite_code", data.id, { expires_at: expiresAt, expires_in_hours: hours });
    return json({ ok: true, invitation_code_id: data.id, token: code, expires_at: expiresAt, note: "Single-use Developer Partner application fee waiver. Share this code; it is displayed only once." });
  }
  if (action === "admin-list-developer-partner-codes") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const { data, error } = await privateDb.from("developer_partner_invite_codes").select("id,currency,amount_minor,expires_at,status,used_by,used_at,created_at,application_id").order("created_at", { ascending: false }).limit(100);
    if (error) return json({ error: "Could not load invitation codes." }, 500);
    return json({ codes: data || [] });
  }
  if (action === "admin-revoke-developer-partner-code") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const id = String(input.code_id || "");
    if (!id) return json({ error: "Invitation code ID is required." }, 400);
    const { data, error } = await privateDb.from("developer_partner_invite_codes").update({ status: "revoked" }).eq("id", id).eq("status", "active").is("used_at", null).select("id").maybeSingle();
    if (error || !data) return json({ error: "Code could not be revoked. It may already be used, expired or revoked." }, 409);
    await audit("developer.partner_invite_code_revoked", "developer_partner_invite_code", id);
    return json({ ok: true });
  }
  if (action === "redeem-developer-partner-code") {
    if (!userId) return json({ error: "Sign in to redeem an invitation code." }, 401);
    if (isAdmin || isDeveloper) return json({ error: "This account already has a privileged role or Developer Partner access." }, 409);
    const code = String(input.code || "").trim().toUpperCase();
    if (!/^DVP-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/.test(code)) return json({ error: "Enter a valid DEVPAGES invitation code." }, 400);
    const { data: authRecord, error: authError } = await db.auth.admin.getUserById(userId);
    if (authError || !authRecord?.user?.email_confirmed_at) return json({ error: "Verify your email address before redeeming an invitation code." }, 403);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
    const codeHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2,"0")).join("");
    const displayName = String(userClaims?.user_metadata?.full_name || authRecord.user.user_metadata?.full_name || "");
    const { data: redeemed, error } = await privateDb.rpc("redeem_developer_partner_invite_code", { p_code_hash: codeHash, p_user_id: userId, p_email: email, p_display_name: displayName });
    if (error || !redeemed?.ok) return json({ error: error?.message || "Invitation code could not be redeemed." }, 400);
    await audit("developer.partner_invite_code_redeemed", "developer_partner_invite_code", redeemed.invite_code_id, { application_id: redeemed.application_id });
    return json({ ok: true, status: "approved", role: "developer", fee_waived: true, application_id: redeemed.application_id });
  }
  if (action === "create-developer-invitation") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const inviteEmail = String(input.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail)) return json({ error: "A valid email is required" }, 400);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");
    const expires = new Date(Date.now()+7*24*60*60*1000).toISOString();
    const { data, error } = await privateDb.from("developer_invitations").insert({
      email: inviteEmail, token_hash: tokenHash, invited_by: userId, expires_at: expires
    }).select("id").single();
    if (error) return json({ error: error.message }, 400);
    await audit("developer.invitation_created","developer_invitation",data.id,{email:inviteEmail});
    return json({ invitation_id:data.id, token, invitation_url:(Deno.env.get("DEVPAGES_APP_URL")||"https://devpages.pages.dev").replace(/\/$/,"")+"/?invite="+encodeURIComponent(token), expires_at:expires, note:"Share this email-bound, one-time invitation link securely. Email delivery is not configured." });
  }

  if (action === "accept-developer-invitation" || action === "create-developer-invitation") {
    return json({ error: "Invitation links are no longer supported. Sign in and redeem a one-time code from your dashboard." }, 410);
  }

  if (action === "create-developer-agreement") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const developerId = String(input.developer_id || "");
    const kind = String(input.remittance_type || "");
    const value = Number(input.remittance_value);
    const currency = String(input.currency || "");
    if (!developerId || !["fixed","percentage"].includes(kind) || !Number.isFinite(value) || value<=0 || (kind==="percentage" && value>100) || (kind==="fixed" && !Number.isSafeInteger(value)) || !["NGN","USD"].includes(currency) || !String(input.client_name||"").trim()) return json({ error:"Invalid agreement details. Percentages must be 1–100; fixed remittances must be whole minor units." },400);
    const { data: assigned } = await db.from("user_roles").select("role").eq("user_id",developerId).eq("role","developer").maybeSingle();
    if (!assigned) return json({ error:"The selected account is not an approved developer" },400);
    const { data,error } = await privateDb.from("developer_agreements").insert({
      developer_id:developerId,client_name:String(input.client_name||"").trim(),
      project_id:input.project_id||null,remittance_type:kind,remittance_value:value,
      currency,status:"active",agreed_at:new Date().toISOString()
    }).select("id").single();
    if (error) return json({error:error.message},400);
    await audit("developer.agreement_created","developer_agreement",data.id,{developer_id:developerId,currency});
    return json({ok:true,agreement_id:data.id});
  }

  if (action === "record-client-payment") {
    if (!isDeveloper) return json({error:"Developer access required"},403);
    const agreementId=String(input.agreement_id||"");
    const amount=Number(input.amount_minor);
    if(!agreementId||!Number.isSafeInteger(amount)||amount<=0)return json({error:"Valid agreement and amount_minor are required"},400);
    const {data:agreement,error:aerr}=await privateDb.from("developer_agreements").select("*").eq("id",agreementId).eq("developer_id",userId).eq("status","active").maybeSingle();
    if(aerr||!agreement)return json({error:"Active agreement not found"},404);
    if(input.currency!==agreement.currency)return json({error:"Payment currency must match the agreement"},400);
    const due=agreement.remittance_type==="fixed"?Math.round(Number(agreement.remittance_value)):Math.round(amount*Number(agreement.remittance_value)/100);
    if(!Number.isSafeInteger(due)||due<=0||due>amount)return json({error:"The agreed remittance must be positive and cannot exceed the client's payment."},400);
    const {data,error}=await privateDb.from("client_payment_records").insert({
      agreement_id:agreementId,developer_id:userId,amount_minor:amount,currency:agreement.currency,
      remittance_due_minor:due,payment_reference:String(input.payment_reference||"").slice(0,160)||null,
      paid_at:input.paid_at||new Date().toISOString(),notes:String(input.notes||"").slice(0,1000),is_test: false
    }).select("id").single();
    if(error)return json({error:error.message},400);
    const ledger=await privateDb.rpc("post_developer_client_payment",{p_record_id:data.id});
    if(ledger.error){await privateDb.from("client_payment_records").delete().eq("id",data.id);return json({error:"Could not post the developer remittance obligation to the ledger: "+ledger.error.message},500);}
    await audit("developer.client_payment_recorded","client_payment_record",data.id,{amount_minor:amount,currency:agreement.currency,remittance_due_minor:due});
    const {data:admins}=await db.from("user_roles").select("user_id").eq("role","admin");
    if(admins?.length)await db.from("notifications").insert(admins.map((admin:any)=>({user_id:admin.user_id,title:"Developer Partner recorded a client payment",body:"A client payment was recorded for "+agreement.client_name+". Review the remittance obligation in the financial workspace.",channel:"in_app"})));
    return json({ok:true,payment_record_id:data.id,remittance_due_minor:due,currency:agreement.currency});
  }

  if (action === "submit-remittance") {
    if (!isDeveloper) return json({error:"Developer access required"},403);
    const recordId=String(input.payment_record_id||"");
    const amount=Number(input.amount_minor);
    const {data:record,error:rerr}=await privateDb.from("client_payment_records").select("*,developer_agreements(*)").eq("id",recordId).eq("developer_id",userId).maybeSingle();
    if(rerr||!record)return json({error:"Client payment record not found"},404);
    const agreement=record.developer_agreements;
    const due=Number(record.remittance_due_minor ?? (agreement.remittance_type==="fixed"?Math.round(Number(agreement.remittance_value)):Math.round(Number(record.amount_minor)*Number(agreement.remittance_value)/100)));
    if(!Number.isSafeInteger(amount)||amount!==due)return json({error:"Remittance must equal the amount required by the agreement",required_amount_minor:due,currency:record.currency},400);
    const {data:existing}=await privateDb.from("developer_remittances").select("id,status").eq("payment_record_id",record.id).in("status",["submitted","confirmed"]).maybeSingle();
    if(existing)return json({error:"A remittance for this client payment has already been submitted or confirmed.",status:existing.status},409);
    const {data,error}=await privateDb.from("developer_remittances").insert({
      agreement_id:record.agreement_id,payment_record_id:record.id,developer_id:userId,
      amount_minor:amount,currency:record.currency,payment_reference:String(input.payment_reference||"").slice(0,160)||null,
      evidence_path:input.evidence_path||null,status:"submitted"
    }).select("id").single();
    if(error)return json({error:error.message},400);
    await audit("developer.remittance_submitted","developer_remittance",data.id,{amount_minor:amount,currency:record.currency});
    const {data:admins}=await db.from("user_roles").select("user_id").eq("role","admin");
    if(admins?.length)await db.from("notifications").insert(admins.map((admin:any)=>({user_id:admin.user_id,title:"Developer Partner submitted a remittance",body:"A remittance is awaiting receipt confirmation in the admin financial workspace.",channel:"in_app"})));
    return json({ok:true,remittance_id:data.id,status:"submitted"});
  }

  if (action === "confirm-remittance") {
    if (!isAdmin) return json({error:"Administrator access required"},403);
    const id=String(input.remittance_id||"");
    const decision=String(input.decision||"");
    if(!id||!["confirmed","rejected"].includes(decision))return json({error:"Invalid remittance decision"},400);
    if(decision==="confirmed"){
      const {data:before}=await privateDb.from("developer_remittances").select("id,amount_minor,currency,developer_id,status").eq("id",id).maybeSingle();
      if(!before||before.status!=="submitted")return json({error:"Remittance is no longer pending"},409);
      const {data:posted,error}=await privateDb.rpc("confirm_developer_remittance",{p_remittance_id:id,p_admin_id:userId});
      if(error)return json({error:"Could not confirm remittance and post its ledger entry: "+error.message},500);
      await audit("admin.remittance_confirmed","developer_remittance",id,{amount_minor:before.amount_minor,currency:before.currency,developer_id:before.developer_id});
      await db.from("notifications").insert({user_id:before.developer_id,title:"Your remittance was confirmed",body:"DEVPAGES has confirmed receipt of your remittance and posted the ledger entry.",channel:"in_app"});
      return json({ok:true,status:"confirmed",ledger:posted});
    }
    const {data,error}=await privateDb.from("developer_remittances").update({status:"rejected",confirmed_by:userId,confirmed_at:new Date().toISOString()}).eq("id",id).eq("status","submitted").select("id,amount_minor,currency,developer_id").maybeSingle();
    if(error||!data)return json({error:error?.message||"Remittance is no longer pending"},400);
    await audit("admin.remittance_rejected","developer_remittance",id,{amount_minor:data.amount_minor,currency:data.currency});
    await db.from("notifications").insert({user_id:data.developer_id,title:"Remittance needs attention",body:"Your submitted remittance was not confirmed. Please review the remittance record and contact DEVPAGES support if you need help.",channel:"in_app"});
    return json({ok:true,status:"rejected"});
  }


  if (action === "presence-heartbeat") {
    const {data,error}=await privateDb.rpc("record_member_heartbeat",{p_user_id:userId});
    if(error)return json({error:"Could not record account activity."},503);
    return json({ok:true,presence:data?.[0]||null});
  }

  if (action === "admin-list-member-activity") {
    if(!isAdmin)return json({error:"Administrator access required"},403);
    const {data:rolesData,error:rolesError}=await db.from("user_roles").select("user_id,role").in("role",["customer","developer","admin"]).limit(1000);
    if(rolesError)return json({error:"Could not load member roles."},500);
    const ids=[...new Set((rolesData||[]).map((x:any)=>x.user_id))];
    const [{data:profiles,error:profileError},{data:presence,error:presenceError}]=await Promise.all([
      ids.length?db.from("profiles").select("id,full_name,email").in("id",ids):Promise.resolve({data:[],error:null}),
      ids.length?privateDb.from("member_presence").select("user_id,session_started_at,last_seen_at,total_active_seconds").in("user_id",ids):Promise.resolve({data:[],error:null})
    ]);
    if(profileError||presenceError)return json({error:"Could not load member activity."},500);
    const now=Date.now();
    return json({members:ids.map((id:string)=>{
      const p=(profiles||[]).find((x:any)=>x.id===id)||{};
      const activity=(presence||[]).find((x:any)=>x.user_id===id)||null;
      const last=activity?.last_seen_at?new Date(activity.last_seen_at).getTime():0;
      const online=!!last&&now-last<=90000;
      return {id,full_name:p.full_name||"Member",email:p.email||null,roles:(rolesData||[]).filter((x:any)=>x.user_id===id).map((x:any)=>x.role),status:online?"online":"offline",last_seen_at:activity?.last_seen_at||null,session_started_at:online?activity?.session_started_at:null,current_session_seconds:online?Math.max(0,Math.floor((now-new Date(activity.session_started_at).getTime())/1000)):0,total_active_seconds:Number(activity?.total_active_seconds||0)};
    })});
  }

  if (action === "admin-import-partner-leads") {
    if(!isAdmin)return json({error:"Administrator access required"},403);
    const records=Array.isArray(input.records)?input.records:[];
    if(!records.length||records.length>500)return json({error:"Import between 1 and 500 lead rows at a time."},400);
    const {data:existingData,error:existingError}=await privateDb.from("partner_leads")
      .select("id,business_name,contact_name,contact_phone,contact_email,website_url,notes,category,facebook_url,instagram_url,tiktok_url,linkedin_url,x_url,youtube_url,dedupe_key,partner_id,status,claimed_at,source,imported_by")
      .order("created_at",{ascending:false}).limit(10000);
    if(existingError)return json({error:"Could not load existing leads for safe matching: "+existingError.message},400);
    const existing:any[]=existingData||[];
    const clean=(v:any)=>String(v||"").trim();
    const normName=(v:any)=>clean(v).toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
    const normPhone=(v:any)=>clean(v).replace(/[^0-9]/g,"").replace(/^0+(?=\d{10,})/,"");
    const siteKey=(v:any)=>{let x=clean(v);if(!x)return "";try{const u=new URL(/^https?:\/\//i.test(x)?x:"https://"+x);return u.hostname.toLowerCase().replace(/^www\./,"");}catch{return "";}};
    const same=(a:any,b:any)=>clean(a).toLowerCase()===clean(b).toLowerCase();
    const social=(v:any)=>{const x=clean(v);if(!x)return "";const candidate=/^https?:\/\//i.test(x)?x:"https://"+x;try{const u=new URL(candidate);return (u.protocol==="https:"||u.protocol==="http:")?candidate.slice(0,500):"";}catch{return "";}};
    const counts={received:records.length,inserted:0,updated:0,unchanged:0,skipped:0};
    const fields=["contact_name","contact_phone","contact_email","website_url","notes","category","facebook_url","instagram_url","tiktok_url","linkedin_url","x_url","youtube_url"];
    for(const raw of records){
      if(!raw||typeof raw!=="object"){counts.skipped++;continue;}
      const business=clean((raw as any).business_name).slice(0,180);
      if(!business){counts.skipped++;continue;}
      const phone=clean((raw as any).contact_phone).slice(0,60);
      let website=clean((raw as any).website_url).slice(0,500);
      if(website&&!/^https?:\/\//i.test(website))website="https://"+website;
      if(website&&!/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/i.test(website))website="";
      const nameKey=normName(business),phoneKey=normPhone(phone),webKey=siteKey(website);
      const candidates=existing.filter(old=>{
        const oldName=normName(old.business_name),oldPhone=normPhone(old.contact_phone),oldWeb=siteKey(old.website_url);
        const nameMatch=!!nameKey&&nameKey===oldName;
        const phoneMatch=!!phoneKey&&phoneKey===oldPhone;
        const webMatch=!!webKey&&webKey===oldWeb;
        const notesKey=normName((raw as any).notes),oldNotesKey=normName(old.notes);
        const locationMatch=!!notesKey&&notesKey===oldNotesKey;
        return (phoneMatch&&(nameMatch||webMatch))||(webMatch&&(nameMatch||phoneMatch))||
          (nameMatch&&!phoneKey&&!oldPhone&&!webKey&&!oldWeb&&locationMatch);
      });
      if(candidates.length>1){counts.skipped++;continue;}
      const match=candidates.length===1?candidates[0]:null;
      const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode((nameKey+"|"+phoneKey)));
      const dedupeKey=Array.from(new Uint8Array(digest)).map((b)=>b.toString(16).padStart(2,"0")).join("");
      const incoming:any={
        business_name:business,
        contact_name:clean((raw as any).contact_name).slice(0,160),
        contact_phone:phone,
        contact_email:clean((raw as any).contact_email).slice(0,240),
        website_url:website,
        notes:clean((raw as any).notes).slice(0,2000),
        category:clean((raw as any).category).slice(0,100),
        facebook_url:social((raw as any).facebook_url),
        instagram_url:social((raw as any).instagram_url),
        tiktok_url:social((raw as any).tiktok_url),
        linkedin_url:social((raw as any).linkedin_url),
        x_url:social((raw as any).x_url),
        youtube_url:social((raw as any).youtube_url)
      };
      if(match){
        const patch:any={};
        for(const field of fields){if(incoming[field]&& !same(incoming[field],match[field]))patch[field]=incoming[field];}
        if(business&&!same(business,match.business_name))patch.business_name=business;
        if(Object.keys(patch).length){
          const {data,error}=await privateDb.from("partner_leads").update(patch).eq("id",match.id).select("id").maybeSingle();
          if(error)return json({error:"Could not update lead "+business+": "+error.message},400);
          Object.assign(match,patch);
          counts.updated++;
        }else counts.unchanged++;
      }else{
        const row:any={partner_id:null,business_name:business,source:"csv",imported_by:userId,dedupe_key:dedupeKey};
        for(const field of fields)row[field]=incoming[field]||null;
        const {data,error}=await privateDb.from("partner_leads").insert(row).select("id,business_name,contact_name,contact_phone,contact_email,website_url,notes,category,facebook_url,instagram_url,tiktok_url,linkedin_url,x_url,youtube_url,dedupe_key,partner_id,status,claimed_at,source,imported_by").single();
        if(error)return json({error:"Could not add lead "+business+": "+error.message},400);
        existing.unshift(data);
        counts.inserted++;
      }
    }
    await audit("admin.partner_leads_csv_imported","partner_lead_batch",undefined,counts);
    return json({ok:true,...counts});
  }

  if (action === "claim-partner-lead") {
    if(!isDeveloper)return json({error:"Developer Partner access required"},403);
    const leadId=String(input.lead_id||"");
    if(!leadId)return json({error:"Lead ID is required"},400);
    const {data,error}=await privateDb.rpc("claim_partner_lead",{p_lead_id:leadId,p_partner_id:userId});
    if(error)return json({error:"Could not claim this lead."},500);
    const lead=Array.isArray(data)?data[0]:data;
    if(!lead)return json({error:"This lead has already been claimed by another Developer Partner."},409);
    await audit("partner.lead_claimed","partner_lead",lead.id);
    return json({ok:true,lead:{id:lead.id,business_name:lead.business_name,contact_name:lead.contact_name,contact_phone:lead.contact_phone,website_url:lead.website_url,notes:lead.notes,status:lead.status,created_at:lead.created_at,claimed_at:lead.claimed_at}});
  }

  if (action === "create-partner-lead") {
    if (!isDeveloper) return json({error:"Developer Partner access required"},403);
    const {error:profileError}=await privateDb.from("partner_profiles").upsert({id:userId,display_name:String(userClaims?.user_metadata?.full_name||"Developer Partner").slice(0,120),contact_email:email||null},{onConflict:"id"});
    if(profileError)return json({error:"Could not initialize Developer Partner profile."},500);
    const business=String(input.business_name||"").trim();
    if(!business)return json({error:"Business name is required"},400);
    const {data,error}=await privateDb.from("partner_leads").insert({
      partner_id:userId,claimed_at:new Date().toISOString(),business_name:business,contact_name:String(input.contact_name||"").slice(0,160)||null,
      contact_phone:String(input.contact_phone||"").slice(0,40)||null,website_url:String(input.website_url||"").slice(0,500)||null,
      notes:String(input.notes||"").slice(0,2000)||null
    }).select("id,business_name,status,created_at").single();
    if(error)return json({error:error.message},400);
    await audit("partner.lead_created","partner_lead",data.id);
    const {data:admins}=await db.from("user_roles").select("user_id").eq("role","admin");
    if(admins?.length)await db.from("notifications").insert(admins.map((admin:any)=>({user_id:admin.user_id,title:"New Developer Partner lead",body:"A Developer Partner registered a new business lead: "+business+". Review it in the Partner Leads pipeline.",channel:"in_app"})));
    return json({ok:true,lead:data});
  }

  if (action === "admin-create-partner-lead") {
    if(!isAdmin)return json({error:"Administrator access required"},403);
    const partnerId=String(input.partner_id||"");
    const business=String(input.business_name||"").trim();
    if(!partnerId||!business)return json({error:"Choose a Developer Partner and enter a business name"},400);
    const {data:memberRole,error:roleError}=await db.from("user_roles").select("role").eq("user_id",partnerId).eq("role","developer").maybeSingle();
    if(roleError||!memberRole)return json({error:"Selected account is not a Developer Partner"},400);
    const {data,error}=await privateDb.from("partner_leads").insert({
      partner_id:partnerId,claimed_at:new Date().toISOString(),business_name:business,contact_name:String(input.contact_name||"").slice(0,160)||null,
      contact_phone:String(input.contact_phone||"").slice(0,40)||null,website_url:String(input.website_url||"").slice(0,500)||null,
      notes:"Assigned by DEVPAGES administrator"
    }).select("id,business_name,status,created_at,partner_id").single();
    if(error)return json({error:error.message},400);
    await audit("admin.lead_assigned_to_developer_partner","partner_lead",data.id,{partner_id:partnerId});
    await db.from("notifications").insert({user_id:partnerId,title:"A new DEVPAGES lead was assigned to you",body:"A new business lead has been assigned to your Developer Partner workspace: "+business+". Open Leads to review and follow up.",channel:"in_app"});
    return json({ok:true,lead:data});
  }

  if (action === "list-partner-leads") {
    if (!isDeveloper && !isAdmin) return json({error:"Developer Partner or administrator access required"},403);
    if(isAdmin){
      const {data,error}=await privateDb.from("partner_leads").select("id,partner_id,business_name,contact_name,contact_phone,website_url,notes,status,created_at,claimed_at,source,imported_by").order("created_at",{ascending:false}).limit(500);
      if(error)return json({error:error.message},400);
      return json({leads:data||[]});
    }
    const [{data:owned,error:ownedError},{data:available,error:availableError}]=await Promise.all([
      privateDb.from("partner_leads").select("id,partner_id,business_name,contact_name,contact_phone,website_url,notes,status,created_at,claimed_at").eq("partner_id",userId).order("created_at",{ascending:false}).limit(200),
      privateDb.from("partner_leads").select("id,business_name,status,created_at,partner_id,claimed_at").is("partner_id",null).order("created_at",{ascending:false}).limit(100)
    ]);
    if(ownedError||availableError)return json({error:"Could not load leads."},400);
    const safeAvailable=(available||[]).map((lead:any)=>({...lead,contact_name:null,contact_phone:null,website_url:null,notes:null,is_available:true}));
    return json({leads:[...(owned||[]).map((lead:any)=>({...lead,is_available:false})),...safeAvailable]});
  }

  if (action === "update-partner-lead") {
    if (!isAdmin && !isDeveloper) return json({error:"Developer Partner or administrator access required"},403);
    const leadId=String(input.lead_id||"");
    const status=String(input.status||"");
    if(!leadId||!["new","contacted","qualified","converted","closed"].includes(status))return json({error:"Invalid lead status"},400);
    let query=privateDb.from("partner_leads").update({status}).eq("id",leadId);
    if(!isAdmin)query=query.eq("partner_id",userId);
    const {data,error}=await query.select("id,status,partner_id,business_name").maybeSingle();
    if(error||!data)return json({error:error?.message||"Lead not found or access denied"},404);
    await audit(isAdmin?"admin.partner_lead_status_updated":"partner.lead_status_updated","partner_lead",leadId,{status});
    if(data.partner_id!==userId)await db.from("notifications").insert({user_id:data.partner_id,title:"Lead status updated",body:"Your DEVPAGES lead for "+data.business_name+" is now marked "+status+".",channel:"in_app"});
    return json({ok:true,lead:data});
  }



  if (action === "github-connect") {
    const clientId = Deno.env.get("GITHUB_CLIENT_ID") || "";
    if (!clientId) return json({ error: "GitHub OAuth is not configured. Add GITHUB_CLIENT_ID to Supabase Edge Function secrets." }, 503);
    try {
      const payload = base64Url(new TextEncoder().encode(JSON.stringify({ uid: userId, ts: Date.now(), nonce: base64Url(crypto.getRandomValues(new Uint8Array(18))) })));
      const state = payload + "." + await githubStateSignature(payload);
      const redirectUri = (Deno.env.get("DEVPAGES_APP_URL") || "https://devpagesdomain.pages.dev").replace(/\/$/, "") + "/auth/github/callback";
      const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, scope: "repo read:user", state });
      return json({ ok: true, authorization_url: "https://github.com/login/oauth/authorize?" + params.toString() });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "GitHub OAuth setup error" }, 503);
    }
  }

  if (action === "github-oauth-callback") {
    const code = String(input.code || "");
    const state = String(input.state || "");
    const [payload, signature, extra] = state.split(".");
    if (!code || !payload || !signature || extra || payload.length > 2000) return json({ error: "Invalid GitHub OAuth callback" }, 400);
    try {
      const expected = await githubStateSignature(payload);
      const a = new TextEncoder().encode(signature);
      const b = new TextEncoder().encode(expected);
      let difference = a.length ^ b.length;
      for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a[i] || 0) ^ (b[i] || 0);
      if (difference !== 0) return json({ error: "Invalid OAuth state signature" }, 403);
      const stateData = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
      if (stateData.uid !== userId || !Number.isFinite(stateData.ts) || Date.now() - stateData.ts > 10 * 60 * 1000 || Date.now() < stateData.ts) {
        return json({ error: "OAuth state expired or belongs to another account" }, 403);
      }
      const clientId = Deno.env.get("GITHUB_CLIENT_ID") || "";
      const clientSecret = Deno.env.get("GITHUB_CLIENT_SECRET") || "";
      if (!clientId || !clientSecret) return json({ error: "GitHub OAuth client credentials are not configured" }, 503);
      const redirectUri = (Deno.env.get("DEVPAGES_APP_URL") || "https://devpagesdomain.pages.dev").replace(/\/$/, "") + "/auth/github/callback";
      const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri })
      });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) return json({ error: tokenData.error_description || "GitHub authorization failed" }, 400);
      const profileResponse = await fetch("https://api.github.com/user", {
        headers: { Authorization: "Bearer " + tokenData.access_token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
      });
      const profile = await profileResponse.json();
      if (!profileResponse.ok || !profile.login) return json({ error: "Could not verify the connected GitHub account" }, 502);
      const encrypted = await encryptGithubToken(tokenData.access_token);
      const { data, error } = await privateDb.from("github_connections").upsert({
        user_id: userId, github_account: String(profile.login), encrypted_token_ref: encrypted
      }, { onConflict: "user_id" }).select("id,github_account").single();
      if (error) return json({ error: "Could not securely save GitHub connection: " + error.message }, 500);
      await audit("github.account_connected", "github_connection", data.id, { github_account: data.github_account });
      return json({ ok: true, github_account: data.github_account });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "GitHub connection failed" }, 500);
    }
  }

  if (action === "github-status" || action === "github-list-repositories") {
    const { data: connection, error } = await privateDb.from("github_connections")
      .select("id,github_account,encrypted_token_ref").eq("user_id", userId).maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!connection) return json({ connected: false, repositories: [] });
    if (action === "github-status") return json({ connected: true, github_account: connection.github_account });
    try {
      const token = await decryptGithubToken(connection.encrypted_token_ref);
      const response = await fetch("https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member", {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
      });
      const repos = await response.json();
      if (!response.ok || !Array.isArray(repos)) return json({ error: "Could not list GitHub repositories" }, 502);
      return json({ connected: true, github_account: connection.github_account, repositories: repos.map((repo: any) => ({
        full_name: repo.full_name, name: repo.name, private: repo.private, default_branch: repo.default_branch,
        description: repo.description, updated_at: repo.updated_at
      })) });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "GitHub token could not be read" }, 500);
    }
  }

  if (action === "github-enable-auto-deploy") {
    const projectId=String(input.project_id||"");
    const fullName=String(input.repository_full_name||"");
    const branch=String(input.branch||"");
    if(!projectId||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)||!/^[A-Za-z0-9._/-]{1,120}$/.test(branch)||branch.includes(".."))return json({error:"Choose a valid GitHub repository and production branch."},400);
    const {data:project,error:projectError}=await db.from("website_projects").select("id,owner_id,slug,cloudflare_project_id,status,source_type").eq("id",projectId).eq("owner_id",userId).maybeSingle();
    if(projectError||!project)return json({error:"Website project not found or access denied."},404);
    if(!project.cloudflare_project_id)return json({error:"This address has not finished Cloudflare setup yet. Complete address setup first."},409);
    const {data:connection,error:connectionError}=await privateDb.from("github_connections").select("id,encrypted_token_ref").eq("user_id",userId).maybeSingle();
    if(connectionError||!connection)return json({error:"Connect your GitHub account first."},400);
    const {accountId,apiToken}=await cloudflareCredentialsForProject(projectId);
    if(!accountId||!apiToken)return json({error:"The assigned DevCloud account has no usable Cloudflare Pages token."},503);
    try{
      const githubToken=await decryptGithubToken(connection.encrypted_token_ref);
      const repoResponse=await fetch("https://api.github.com/repos/"+fullName,{headers:{Authorization:"Bearer "+githubToken,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"}});
      const repo=await repoResponse.json();
      if(!repoResponse.ok||!repo.id||!repo.owner?.id)return json({error:"The selected GitHub repository is unavailable to your connected account."},403);
      const sourceConfig={
        owner:String(repo.owner.login),owner_id:String(repo.owner.id),repo_name:String(repo.name),repo_id:String(repo.id),
        production_branch:branch,production_deployments_enabled:true,preview_deployment_setting:"all",
        preview_branch_includes:[],preview_branch_excludes:[],path_includes:["*"],path_excludes:[],pr_comments_enabled:true
      };
      const projectUrl="https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects/"+project.slug;
      let cloudflareResponse=await fetch(projectUrl,{
        method:"PATCH",headers:{Authorization:"Bearer "+apiToken,"Content-Type":"application/json"},
        body:JSON.stringify({production_branch:branch,source:{type:"github",config:sourceConfig}})
      });
      let result=await cloudflareResponse.json().catch(()=>({}));
      if(!cloudflareResponse.ok||result.success!==true){
        const detail=(result.errors||[]).map((x:any)=>x.message).join("; ")||"Cloudflare could not connect this repository.";
        // Cloudflare Pages cannot convert a Direct Upload project to Git integration.
        // For an unused draft, verify GitHub integration on a temporary project first,
        // then replace the empty Direct Upload project under the same pages.dev name.
        if(project.source_type!=="github_auto"&&project.status==="draft"){
          const tempSlug=project.slug.slice(0,38)+"-gitcheck-"+crypto.randomUUID().slice(0,6);
          const tempResponse=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects",{
            method:"POST",headers:{Authorization:"Bearer "+apiToken,"Content-Type":"application/json"},
            body:JSON.stringify({name:tempSlug,production_branch:branch,source:{type:"github",config:sourceConfig}})
          });
          const tempData=await tempResponse.json().catch(()=>({}));
          if(!tempResponse.ok||tempData.success!==true||!tempData.result?.id){
            const tempDetail=(tempData.errors||[]).map((x:any)=>x.message).join("; ")||detail;
            if(/8000011|8000124|installation|authorize/i.test(tempDetail))return json({error:"Cloudflare needs permission to access this GitHub repository. Install or authorize the Cloudflare Workers & Pages GitHub App for this repository in GitHub, then retry. "+tempDetail},409);
            return json({error:"GitHub integration could not be prepared. Your existing website address has not been changed. "+tempDetail},502);
          }
          const tempDelete=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects/"+tempSlug,{
            method:"DELETE",headers:{Authorization:"Bearer "+apiToken}
          });
          const tempDeleteData=await tempDelete.json().catch(()=>({}));
          if(!tempDelete.ok||tempDeleteData.success!==true)return json({error:"GitHub access was verified, but the temporary validation project could not be cleaned up. Your purchased address has not been changed."},502);
          const removeResponse=await fetch(projectUrl,{method:"DELETE",headers:{Authorization:"Bearer "+apiToken}});
          const removeData=await removeResponse.json().catch(()=>({}));
          if(!removeResponse.ok||removeData.success!==true)return json({error:"GitHub access was verified, but the unused Direct Upload project could not be replaced. Your address is unchanged. "+((removeData.errors||[]).map((x:any)=>x.message).join("; "))},502);
          cloudflareResponse=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects",{
            method:"POST",headers:{Authorization:"Bearer "+apiToken,"Content-Type":"application/json"},
            body:JSON.stringify({name:project.slug,production_branch:branch,source:{type:"github",config:sourceConfig}})
          });
          result=await cloudflareResponse.json().catch(()=>({}));
          if(!cloudflareResponse.ok||result.success!==true||!result.result?.id){
            // Restore the original Direct Upload project if Git integration creation fails.
            const restore=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects",{
              method:"POST",headers:{Authorization:"Bearer "+apiToken,"Content-Type":"application/json"},
              body:JSON.stringify({name:project.slug,production_branch:"main"})
            });
            const restored=await restore.json().catch(()=>({}));
            if(restore.ok&&restored.success===true&&restored.result?.id){
              await db.from("website_projects").update({cloudflare_project_id:String(restored.result.id)}).eq("id",projectId).eq("owner_id",userId);
              await privateDb.from("devcloud_project_assignments").update({cloudflare_project_id:String(restored.result.id)}).eq("project_id",projectId);
              await privateDb.from("external_domains").update({registrar_reference:String(restored.result.id)}).eq("project_id",projectId);
              await privateDb.from("domain_orders").update({registrar_reference:String(restored.result.id),admin_notes:"Cloudflare account "+accountId+"; project "+String(restored.result.id),updated_at:new Date().toISOString()}).eq("customer_id",userId).eq("domain_name",project.slug+".pages.dev");
            }
            return json({error:"Cloudflare could not finish creating the Git-connected project. "+((result.errors||[]).map((x:any)=>x.message).join("; ")||"Please retry; your address has been restored where possible.")},502);
          }
          const newCloudflareProjectId=String(result.result.id);
          const {error:projectIdSaveError}=await db.from("website_projects").update({cloudflare_project_id:newCloudflareProjectId}).eq("id",projectId).eq("owner_id",userId);
          if(projectIdSaveError)return json({error:"Git-connected project was created, but DEVPAGES could not update its project reference. Contact support before deploying."},500);
          await privateDb.from("devcloud_project_assignments").update({cloudflare_project_id:newCloudflareProjectId}).eq("project_id",projectId);
          await privateDb.from("external_domains").update({registrar_reference:newCloudflareProjectId}).eq("project_id",projectId);
          await privateDb.from("domain_orders").update({registrar_reference:newCloudflareProjectId,admin_notes:"Cloudflare account "+accountId+"; project "+newCloudflareProjectId,updated_at:new Date().toISOString()}).eq("customer_id",userId).eq("domain_name",project.slug+".pages.dev");
        }else{
          if(/8000011|8000124|installation|authorize/i.test(detail))return json({error:"Cloudflare needs permission to access this GitHub repository. Install or authorize the Cloudflare Workers & Pages GitHub App for this repository in GitHub, then retry. "+detail},409);
          return json({error:detail},502);
        }
      }
      const {error:repoSaveError}=await privateDb.from("project_repositories").upsert({
        project_id:projectId,connection_id:connection.id,repository_full_name:fullName,
        repository_id:repo.id,branch_name:branch,root_directory:"/"
      },{onConflict:"project_id"});
      if(repoSaveError)return json({error:"Cloudflare connected the repository, but DEVPAGES could not save its repository details: "+repoSaveError.message},500);
      const {error:projectSaveError}=await db.from("website_projects").update({source_type:"github_auto",production_branch:branch,status:"deploying"}).eq("id",projectId).eq("owner_id",userId);
      if(projectSaveError)return json({error:"Cloudflare connected the repository, but DEVPAGES could not save deployment settings: "+projectSaveError.message},500);
      let initialDeployment=null;
      try{
        const trigger=await fetch("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects/"+project.slug+"/deployments",{
          method:"POST",headers:{Authorization:"Bearer "+apiToken,"Content-Type":"application/json"},body:JSON.stringify({branch})
        });
        const triggerData=await trigger.json().catch(()=>({}));
        if(trigger.ok&&triggerData.success===true)initialDeployment=triggerData.result||null;
      }catch{}
      await audit("website.github_auto_deploy_enabled","website_project",projectId,{repository:fullName,branch});
      return json({ok:true,mode:"automatic",repository:fullName,branch,initial_deployment_started:Boolean(initialDeployment),message:"GitHub automatic deployment is connected. New pushes to the selected production branch will deploy automatically."});
    }catch(error){return json({error:error instanceof Error?error.message:"Could not enable GitHub automatic deployment."},502);}
  }

  if (action === "github-project-repository") {
    const projectId = String(input.project_id || "");
    const { data: project } = await db.from("website_projects").select("id,owner_id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (!project) return json({ error: "Project not found or access denied" }, 404);
    const { data, error } = await privateDb.from("project_repositories")
      .select("repository_full_name,branch_name").eq("project_id", projectId).maybeSingle();
    if (error || !data) return json({ error: error?.message || "No GitHub repository is linked to this project" }, 404);
    return json({ repository_full_name: data.repository_full_name, branch: data.branch_name });
  }

  if (action === "github-disconnect") {
    const { data: connection, error } = await privateDb.from("github_connections").select("id").eq("user_id", userId).maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!connection) return json({ ok: true, connected: false });
    await privateDb.from("project_repositories").update({ connection_id: null }).eq("connection_id", connection.id);
    const { error: deleteError } = await privateDb.from("github_connections").delete().eq("id", connection.id).eq("user_id", userId);
    if (deleteError) return json({ error: deleteError.message }, 500);
    await audit("github.account_disconnected", "github_connection", connection.id);
    return json({ ok: true, connected: false });
  }

  if (action === "github-import-repository") {
    const projectId = String(input.project_id || "");
    const fullName = String(input.repository_full_name || "");
    const branch = String(input.branch || "");
    if (!projectId || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || !/^[A-Za-z0-9._/-]{1,120}$/.test(branch) || branch.includes("..")) {
      return json({ error: "Valid project, repository and branch are required" }, 400);
    }
    const { data: project, error: projectError } = await db.from("website_projects").select("id,owner_id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied" }, 404);
    const { data: connection, error: connectionError } = await privateDb.from("github_connections")
      .select("id,encrypted_token_ref").eq("user_id", userId).maybeSingle();
    if (connectionError || !connection) return json({ error: "Connect GitHub before importing a repository" }, 400);
    try {
      const token = await decryptGithubToken(connection.encrypted_token_ref);
      const repoResponse = await fetch("https://api.github.com/repos/" + fullName, {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
      });
      const repoData = await repoResponse.json();
      if (!repoResponse.ok) return json({ error: "GitHub repository is unavailable to the connected account" }, 403);
      const selectedBranch = branch || repoData.default_branch;
      const archiveResponse = await fetch("https://api.github.com/repos/" + fullName + "/zipball/" + encodeURIComponent(selectedBranch), {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
      });
      if (!archiveResponse.ok) return json({ error: "Could not download the selected GitHub branch" }, 502);
      const archive = await archiveResponse.arrayBuffer();
      if (archive.byteLength <= 0 || archive.byteLength > 50 * 1024 * 1024) return json({ error: "GitHub source archive must be no larger than 50 MB" }, 400);
      const storagePath = userId + "/" + projectId + "/" + Date.now() + "-github-source.zip";
      const { error: storageError } = await db.storage.from("website-source-archives").upload(storagePath, new Uint8Array(archive), {
        upsert: false, contentType: "application/zip"
      });
      if (storageError) return json({ error: "Could not store GitHub source archive: " + storageError.message }, 500);
      const { data: upload, error: uploadError } = await privateDb.from("website_uploads").insert({
        project_id: projectId, uploaded_by: userId, storage_path: storagePath,
        original_filename: fullName.replace("/", "-") + ".zip", file_size_bytes: archive.byteLength, status: "uploaded"
      }).select("id").single();
      if (uploadError) {
        await db.storage.from("website-source-archives").remove([storagePath]);
        return json({ error: "Could not register GitHub source archive: " + uploadError.message }, 500);
      }
      await privateDb.from("project_repositories").upsert({
        project_id: projectId, connection_id: connection.id, repository_full_name: fullName,
        repository_id: repoData.id, branch_name: selectedBranch, root_directory: "/"
      }, { onConflict: "project_id" });
      await db.from("website_projects").update({ source_type: "github", production_branch: selectedBranch }).eq("id", projectId).eq("owner_id", userId);
      await audit("github.repository_imported", "website_project", projectId, { repository: fullName, branch: selectedBranch });
      return json({ ok: true, upload_id: upload.id, repository: fullName, branch: selectedBranch });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "GitHub repository import failed" }, 500);
    }
  }

  if (action === "update-website-files") {
    const projectId = String(input.project_id || "");
    const uploadId = String(input.upload_id || "");
    if (!projectId || !uploadId) return json({ error: "Project and update archive are required" }, 400);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied" }, 404);
    const { data: incoming, error: incomingError } = await privateDb.from("website_uploads")
      .select("id,storage_path,status").eq("id", uploadId).eq("project_id", projectId).eq("uploaded_by", userId).maybeSingle();
    if (incomingError || !incoming || incoming.status !== "uploaded") return json({ error: "New file archive not found" }, 404);
    const { data: previous } = await privateDb.from("website_uploads").select("storage_path")
      .eq("project_id", projectId).eq("status", "deployed").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!previous?.storage_path) return json({ error: "This project has no deployed source archive to update" }, 409);
    try {
      const [baseDownload, updateDownload] = await Promise.all([
        db.storage.from("website-source-archives").download(previous.storage_path),
        db.storage.from("website-source-archives").download(incoming.storage_path)
      ]);
      if (baseDownload.error || !baseDownload.data || updateDownload.error || !updateDownload.data) {
        return json({ error: "Could not retrieve the current website or update archive" }, 500);
      }
      const baseFiles = await unzipWebsite(new Uint8Array(await baseDownload.data.arrayBuffer()));
      const updateFiles = await unzipWebsite(new Uint8Array(await updateDownload.data.arrayBuffer()), false, false);
      const merged = new Map<string, Uint8Array>();
      for (const file of baseFiles) merged.set(file.path, file.bytes);
      for (const file of updateFiles) merged.set(file.path, file.bytes);
      if (!merged.has("index.html")) return json({ error: "Updated website must retain its root index.html" }, 400);
      if (merged.size > 2000 || [...merged.values()].reduce((sum, bytes) => sum + bytes.length, 0) > 100 * 1024 * 1024) {
        return json({ error: "Updated website exceeds the total file or extraction limits" }, 400);
      }
      const zipEntries: Record<string, Uint8Array> = {};
      for (const [path, bytes] of merged) zipEntries[path] = bytes;
      const combined = zipSync(zipEntries, { level: 6 });
      if (combined.byteLength > 50 * 1024 * 1024) return json({ error: "Merged website archive exceeds the 50 MB storage limit" }, 400);
      const storagePath = userId + "/" + projectId + "/" + Date.now() + "-merged-update.zip";
      const { error: storageError } = await db.storage.from("website-source-archives").upload(storagePath, combined, {
        upsert: false, contentType: "application/zip"
      });
      if (storageError) return json({ error: "Could not save merged website archive: " + storageError.message }, 500);
      const { data: mergedUpload, error: mergedError } = await privateDb.from("website_uploads").insert({
        project_id: projectId, uploaded_by: userId, storage_path: storagePath,
        original_filename: "merged-website-update.zip", file_size_bytes: combined.byteLength, status: "uploaded"
      }).select("id").single();
      if (mergedError) {
        await db.storage.from("website-source-archives").remove([storagePath]);
        return json({ error: "Could not register merged website archive: " + mergedError.message }, 500);
      }
      await privateDb.from("website_uploads").update({ status: "accepted" }).eq("id", incoming.id);
      await audit("website.files_merged", "website_project", projectId, { updated_files: updateFiles.length, total_files: merged.size });
      return json({ ok: true, upload_id: mergedUpload.id, updated_files: updateFiles.length, total_files: merged.size });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Could not merge website files" }, 400);
    }
  }

  if (action === "deploy-website") {
    const projectId = String(input.project_id || "");
    const uploadId = String(input.upload_id || "");
    if (!projectId || !uploadId) return json({ error: "Project and ZIP upload are required" }, 400);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id,name,slug,status,cloudflare_project_id,pages_url,production_branch")
      .eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied" }, 404);
    if(project.status==="draft"){
      const {data:subscription}=await privateDb.from("hosting_subscriptions").select("id").eq("project_id",projectId).eq("customer_id",userId)
        .eq("status","active").gt("current_period_end",new Date().toISOString()).limit(1).maybeSingle();
      if(!subscription){
        const {data:includedAddress}=await privateDb.from("external_domains").select("id").eq("project_id",projectId).eq("owner_id",userId).eq("registrar","cloudflare").eq("status","active").gt("expires_at",new Date().toISOString()).limit(1).maybeSingle();
        if(!includedAddress)return json({error:"Pay for an active hosting plan or provision a paid DEVPAGES .pages.dev address before publishing this website."},402);
      }
    }
    if (!/^[a-z0-9][a-z0-9-]{1,55}$/.test(project.slug) || ["www","api","admin","devpages","support","mail","ftp"].includes(project.slug))
      return json({ error: "This .pages.dev address is invalid or reserved" }, 400);

    let accountId = "";
    const { data: existingAssignment, error: assignmentReadError } = await privateDb.from("devcloud_project_assignments")
      .select("devcloud_account_id").eq("project_id", projectId).maybeSingle();
    if (assignmentReadError) return json({ error: "Could not read the project's DevCloud assignment: " + assignmentReadError.message }, 500);
    if (existingAssignment?.devcloud_account_id) {
      const { data: assigned, error: assignedError } = await privateDb.from("devcloud_accounts")
        .select("id,name,account_id,capacity,is_active").eq("id", existingAssignment.devcloud_account_id).maybeSingle();
      if (assignedError || !assigned) return json({ error: "The project's assigned DevCloud account could not be found." }, 500);
      if (!assigned.is_active) return json({ error: assigned.name + " is paused. Ask an administrator to reactivate it before deploying." }, 409);
      accountId = assigned.account_id;
    } else {
      const { data: accounts, error: accountsError } = await privateDb.from("devcloud_accounts").select("id,name,account_id,capacity,is_active")
        .eq("is_active", true).order("created_at", { ascending: true });
      if (accountsError || !accounts?.length) return json({ error: "No active DevCloud account is configured. Ask an administrator to register one." }, 503);
      let selected: any = null;
      for (const account of accounts) {
        const credentials = await cloudflareCredentialsForAccount(account.account_id);
        if (!credentials.apiToken) return json({ error: account.name + " has no API token stored. Add its Cloudflare API token in Admin > DevClouds." }, 503);
        const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account.account_id + "/pages/projects?page=1&per_page=10", { headers: { Authorization: "Bearer " + credentials.apiToken } });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.success === false) {
          const detail = (payload?.errors || []).map((e: any) => e.message).join("; ");
          return json({ error: "Could not verify " + account.name + ". Confirm its Cloudflare token has Pages Read and Edit access." + (detail ? " " + detail : "") }, 502);
        }
        const projects = [...(payload.result || [])];
        const totalPages = Number(payload.result_info?.total_pages || 1);
        for (let page = 2; page <= totalPages; page++) {
          const next = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account.account_id + "/pages/projects?page=" + page + "&per_page=10", { headers: { Authorization: "Bearer " + credentials.apiToken } });
          const nextPayload = await next.json().catch(() => ({}));
          if (!next.ok || nextPayload?.success === false) return json({ error: "Could not read the complete project list for " + account.name + ". Check Cloudflare Pages Read access." }, 502);
          projects.push(...(nextPayload.result || []));
        }
        const existing = projects.find((p: any) => p.name === project.slug);
        if (existing) { selected = { ...account, existing }; break; }
        if (!selected && projects.length < account.capacity) selected = { ...account, existing: null };
      }
      if (!selected) return json({ error: "No connected DevCloud account has an available project slot. Add another account or increase its capacity." }, 409);
      const { error: saveAssignmentError } = await privateDb.from("devcloud_project_assignments").insert({
        project_id: projectId, devcloud_account_id: selected.id, cloudflare_project_id: selected.existing?.id || null
      });
      if (saveAssignmentError && !String(saveAssignmentError.message || "").toLowerCase().includes("duplicate"))
        return json({ error: "Could not reserve a DevCloud project slot: " + saveAssignmentError.message }, 500);
      accountId = selected.account_id;
      if (selected.existing?.id && !project.cloudflare_project_id) {
        await db.from("website_projects").update({ cloudflare_project_id: selected.existing.id,
          pages_url: "https://" + String(selected.existing.subdomain || (project.slug + ".pages.dev")) }).eq("id", projectId);
      }
    }

    const { apiToken } = await cloudflareCredentialsForAccount(accountId);
    if (!apiToken) return json({ error: "The assigned DevCloud account has no usable Cloudflare API token. Update it in Admin > DevClouds." }, 503);

    const { data: upload, error: uploadError } = await privateDb.from("website_uploads")
      .select("id,project_id,uploaded_by,storage_path,original_filename,file_size_bytes,status")
      .eq("id", uploadId).eq("project_id", projectId).eq("uploaded_by", userId).maybeSingle();
    if (uploadError || !upload || upload.status !== "uploaded") return json({ error: "Registered ZIP upload not found or already processed" }, 404);

    const { data: active } = await privateDb.from("deployments").select("id")
      .eq("project_id", projectId).in("status", ["queued","building"]).limit(1).maybeSingle();
    if (active) return json({ error: "A deployment is already running for this website" }, 409);

    const { data: deployment, error: deploymentError } = await privateDb.from("deployments")
      .insert({ project_id: projectId, website_upload_id: upload.id, status: "queued", started_at: new Date().toISOString() })
      .select("id").single();
    if (deploymentError || !deployment) return json({ error: deploymentError?.message || "Could not start deployment" }, 500);
    await db.from("website_projects").update({ status: "deploying" }).eq("id", projectId).eq("owner_id", userId);

    const cf = async (path: string, method: string, body?: unknown) => {
      const response = await fetch("https://api.cloudflare.com/client/v4" + path, {
        method, headers: { Authorization: "Bearer " + apiToken, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.success === false) throw new Error("CF:" + response.status + ":" + ((payload.errors || []).map((e: any) => e.message).join("; ") || "Cloudflare API request failed"));
      return payload.result;
    };

    try {
      const { data: archive, error: storageError } = await db.storage.from("website-source-archives").download(upload.storage_path);
      if (storageError || !archive) throw new Error("Could not retrieve the private ZIP archive");
      if (archive.size > 52428800) throw new Error("ZIP archive exceeds 50 MB");
      const files = await unzipWebsite(new Uint8Array(await archive.arrayBuffer()));
      const manifest: Record<string,string> = {};
      const assets: Array<{ key:string; value:string; metadata:{contentType:string}; base64:boolean }> = [];
      for (const file of files) {
        const hash = String(md5(file.bytes));
        manifest[file.path] = hash;
        assets.push({ key:hash, value:base64Bytes(file.bytes), metadata:{contentType:contentTypeFor(file.path)}, base64:true });
      }

      let cfProject: any;
      try {
        cfProject = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug, "GET");
        if (!project.cloudflare_project_id || project.cloudflare_project_id !== cfProject.id) {
          throw new Error("CF:409:This Pages address is already provisioned and is not linked to this DEVPAGES project");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!message.startsWith("CF:404:")) throw error;
        cfProject = await cf("/accounts/" + accountId + "/pages/projects", "POST", { name: project.slug, production_branch: project.production_branch || "main" });
        if (!cfProject?.id) throw new Error("Cloudflare created the Pages project but did not return its project ID");
        const { error: linkError } = await db.from("website_projects").update({
          cloudflare_project_id: cfProject.id,
          pages_url: "https://" + String(cfProject.subdomain || (project.slug + ".pages.dev"))
        }).eq("id", projectId).eq("owner_id", userId).is("cloudflare_project_id", null);
        if (linkError) throw new Error("Cloudflare project was created but could not be linked to DEVPAGES: " + linkError.message);
      }

      await privateDb.from("devcloud_project_assignments").update({
        cloudflare_project_id: cfProject.id, updated_at: new Date().toISOString()
      }).eq("project_id", projectId);

      // Cloudflare requires a short-lived Pages upload JWT for asset-store operations.
      const uploadToken = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug + "/upload-token", "GET");
      if (!uploadToken?.jwt) throw new Error("Cloudflare did not return a Pages asset upload token");
      const assetRequest = async (path: string, body: unknown) => {
        const response = await fetch("https://api.cloudflare.com/client/v4" + path, {
          method: "POST",
          headers: { Authorization: "Bearer " + uploadToken.jwt, "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.success === false) {
          throw new Error("Cloudflare asset upload failed (" + response.status + "): " + ((payload.errors || []).map((e: any) => e.message).join("; ") || "Unknown asset API error"));
        }
        return payload.result;
      };
      const hashes = [...new Set(assets.map((asset) => asset.key))];
      const missing = await assetRequest("/pages/assets/check-missing", { hashes });
      const missingSet = new Set(Array.isArray(missing) ? missing : []);
      const toUpload = assets.filter((asset) => missingSet.has(asset.key));
      for (let i = 0; i < toUpload.length; i += 20) {
        await assetRequest("/pages/assets/upload", toUpload.slice(i, i + 20));
      }

      await privateDb.from("deployments").update({ status: "building" }).eq("id", deployment.id);
      const form = new FormData();
      form.append("manifest", JSON.stringify(manifest));
      form.append("branch", project.production_branch || "main");
      const deployed = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug + "/deployments", "POST", form);
      if (!deployed?.id) throw new Error("Cloudflare did not return a deployment ID");
      const pagesSubdomain = String(cfProject.subdomain || (project.slug + ".pages.dev"));
      const pagesUrl = pagesSubdomain.startsWith("http") ? pagesSubdomain : "https://" + pagesSubdomain;
      const deploymentUrl = String(deployed.url || pagesUrl);
      const { error: saveError } = await db.from("website_projects").update({
        cloudflare_project_id: cfProject.id || project.cloudflare_project_id, pages_url: pagesUrl
      }).eq("id", projectId).eq("owner_id", userId);
      if (saveError) throw new Error("Deployment was accepted but project metadata could not be saved: " + saveError.message);
      await privateDb.from("deployments").update({
        provider_deployment_id: deployed.id, deployment_url: deploymentUrl
      }).eq("id", deployment.id);

      // Pages builds are asynchronous. Poll briefly, then leave the deployment in
      // a truthful building state for the dashboard to refresh later.
      let providerDeployment = deployed;
      let pollError = "";
      for (let attempt = 0; attempt < 10; attempt++) {
        const stageStatus = String(providerDeployment.latest_stage?.status || "");
        if (stageStatus === "success") break;
        if (stageStatus === "failure" || stageStatus === "cancelled") {
          throw new Error("Cloudflare deployment " + stageStatus + " at stage " + String(providerDeployment.latest_stage?.name || "unknown"));
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
        try {
          providerDeployment = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug + "/deployments/" + deployed.id, "GET");
        } catch (error) {
          pollError = error instanceof Error ? error.message : "Could not refresh deployment status";
          break;
        }
      }
      const finalStageStatus = String(providerDeployment.latest_stage?.status || "");
      if (finalStageStatus === "success") {
        await privateDb.from("deployments").update({
          status: "success", deployment_url: String(providerDeployment.url || deploymentUrl),
          completed_at: new Date().toISOString(), error_summary: null
        }).eq("id", deployment.id);
        await privateDb.from("website_uploads").update({ status: "deployed" }).eq("id", upload.id);
        await db.from("website_projects").update({ status: "ready" }).eq("id", projectId).eq("owner_id", userId);
        await audit("website.deployed", "website_project", projectId, { deployment_id: deployment.id, pages_url: pagesUrl });
        return json({ ok: true, pending: false, deployment_id: deployment.id, pages_url: pagesUrl, deployment_url: String(providerDeployment.url || deploymentUrl), files: files.length });
      }
      await privateDb.from("deployment_logs").insert({ deployment_id: deployment.id, severity: "info", message: "Cloudflare accepted the deployment. Build is still running." + (pollError ? " Status check: " + pollError : "") });
      return json({ ok: true, pending: true, deployment_id: deployment.id, pages_url: pagesUrl, deployment_url: deploymentUrl, files: files.length, message: "Cloudflare accepted the deployment; refresh its status shortly." });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Deployment failed";
      await privateDb.from("deployments").update({
        status: "failed", error_summary: message.slice(0, 1000), completed_at: new Date().toISOString()
      }).eq("id", deployment.id);
      await privateDb.from("deployment_logs").insert({ deployment_id: deployment.id, severity: "error", message: message.slice(0, 1000) });
      await db.from("website_projects").update({ status: "failed" }).eq("id", projectId).eq("owner_id", userId);
      return json({ error: message }, 502);
    }
  }

  if (action === "update-website-project") {
    const projectId = String(input.project_id || "");
    const name = String(input.name || "").trim();
    const slug = String(input.slug || "").trim().toLowerCase();
    if (!projectId || !name || name.length > 120 || !/^[a-z0-9][a-z0-9-]{1,55}$/.test(slug)) {
      return json({ error: "Enter a project name and a valid .pages.dev address." }, 400);
    }
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,cloudflare_project_id,slug").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied." }, 404);
    if (slug !== project.slug && project.cloudflare_project_id) {
      return json({ error: "A provisioned .pages.dev address cannot be renamed. Create a new project for a different address." }, 409);
    }
    const { data: duplicate } = await db.from("website_projects").select("id").eq("slug", slug).neq("id", projectId).maybeSingle();
    if (duplicate) return json({ error: "That address is already used by another DEVPAGES project." }, 409);
    const { data, error } = await db.from("website_projects").update({ name, slug }).eq("id", projectId).eq("owner_id", userId)
      .select("id,name,slug,status,pages_url").single();
    if (error) return json({ error: error.message }, 400);
    await audit("website.project_updated", "website_project", projectId, { name, slug });
    return json({ ok: true, project: data });
  }

  if (action === "admin-assign-project-member") {
    if (!isAdmin) return json({error:"Administrator access required"},403);
    const projectId=String(input.project_id||"");
    const memberId=String(input.user_id||"");
    const accessLevel=String(input.access_level||"viewer");
    if(!projectId||!memberId||!["viewer"].includes(accessLevel))return json({error:"Project, Developer Partner and valid access level are required"},400);
    const {data:memberRole,error:roleError}=await db.from("user_roles").select("role").eq("user_id",memberId).eq("role","developer").maybeSingle();
    if(roleError||!memberRole)return json({error:"The selected account is not a Developer Partner"},400);
    const {data:project,error:projectError}=await db.from("website_projects").select("id,owner_id").eq("id",projectId).maybeSingle();
    if(projectError||!project)return json({error:"Website project not found"},404);
    if(project.owner_id===memberId)return json({error:"The project owner does not need a member assignment"},400);
    const {error}=await db.from("project_members").upsert({project_id:projectId,user_id:memberId,access_level:accessLevel},{onConflict:"project_id,user_id"});
    if(error)return json({error:error.message},400);
    await audit("admin.developer_partner_project_assigned","website_project",projectId,{member_id:memberId,access_level:accessLevel});
    await db.from("notifications").insert({user_id:memberId,title:"A client project was assigned to you",body:"A DEVPAGES administrator has shared a website project with your Developer Partner account. Open Assigned Projects to view it.",channel:"in_app"});
    return json({ok:true});
  }

  if (action === "admin-reconnect-project-domains") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const projectId = String(input.project_id || "");
    if (!projectId) return json({ error: "Project ID is required." }, 400);
    try {
      const result = await reconnectProjectDomains(projectId);
      await audit("billing.admin_reconnected_project_domains", "website_project", projectId, result);
      return json({ ok: result.ok, ...result });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Could not reconnect project domains." }, 502);
    }
  }

  if (action === "admin-list-projects") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const { data, error } = await db.from("website_projects")
      .select("id,owner_id,name,slug,status,source_type,pages_url,created_at")
      .order("created_at", { ascending: false }).limit(250);
    if (error) return json({ error: error.message }, 500);
    const projectIds = (data || []).map((project: any) => project.id);
    const [subscriptions, domains] = await Promise.all([
      projectIds.length ? privateDb.from("hosting_subscriptions").select("project_id,status,current_period_end,grace_ends_at").in("project_id",projectIds).order("created_at",{ascending:false}) : {data:[]},
      projectIds.length ? privateDb.from("external_domains").select("project_id,domain_name,subscription_disconnected_at").in("project_id",projectIds) : {data:[]}
    ]);
    if (subscriptions.error || domains.error) return json({ error: "Could not load project subscription and domain status." }, 500);
    return json({ projects: (data || []).map((project: any) => ({
      ...project,
      subscription: (subscriptions.data || []).find((item: any) => item.project_id === project.id) || null,
      domain_disconnected: (domains.data || []).some((item: any) => item.project_id === project.id && item.subscription_disconnected_at)
    })) });
  }

  if (action === "admin-transfer-project") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const projectId = String(input.project_id || "");
    const targetUserId = String(input.new_owner_id || "");
    if (!projectId || !targetUserId) return json({ error: "Project and new owner are required." }, 400);
    const { data: target, error: targetError } = await db.auth.admin.getUserById(targetUserId);
    if (targetError || !target?.user) return json({ error: "The selected new owner account does not exist." }, 404);
    const { data: existingProject, error: existingError } = await db.from("website_projects")
      .select("id,owner_id").eq("id", projectId).maybeSingle();
    if (existingError || !existingProject) return json({ error: "Project not found." }, 404);
    const { data, error } = await db.from("website_projects").update({ owner_id: targetUserId })
      .eq("id", projectId).select("id,name,slug,owner_id").maybeSingle();
    if (error || !data) return json({ error: error?.message || "Project not found." }, 400);
    await audit("website.project_ownership_transferred", "website_project", projectId, { previous_owner_id: existingProject.owner_id, new_owner_id: targetUserId });
    return json({ ok: true, project: data });
  }

  if (action === "check-pages-address") {
    const slug = String(input.slug || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,55}$/.test(slug)) {
      return json({ available: false, address: slug ? slug + ".pages.dev" : null, reason: "Use 2–56 lowercase letters, numbers or hyphens for a .pages.dev address." });
    }
    if (["www","api","admin","devpages","devlyon","support","mail","ftp"].includes(slug)) {
      return json({ available: false, address: slug + ".pages.dev", reason: "This .pages.dev address is already in use or reserved and cannot be registered through DEVPAGES." });
    }
    const { data: salesRow } = await privateDb.from("platform_settings").select("value").eq("key", "domain_sales_controls").maybeSingle();
    if (salesRow?.value?.internal_enabled !== true) return json({ available: false, address: slug + ".pages.dev", reason: "DEVPAGES website-address sales are temporarily unavailable." });
    const { data: registeredAccounts, error: accountError } = await privateDb.from("devcloud_accounts").select("account_id,name");
    if (accountError) return json({ error: "Could not load connected DevCloud accounts." }, 500);
    const accountsToCheck = registeredAccounts?.length ? registeredAccounts : [{ account_id: Deno.env.get("CLOUDFLARE_ACCOUNT_ID") || "", name: "Default Cloudflare account" }];
    if (!accountsToCheck.some((account: any) => account.account_id)) return json({ error: "No Cloudflare account is configured." }, 503);
    for (const account of accountsToCheck) {
      const credentials = await cloudflareCredentialsForAccount(account.account_id);
      if (!credentials.apiToken) return json({ error: account.name + " has no API token configured, so DEVPAGES cannot confirm address availability across all accounts." }, 503);
      const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account.account_id + "/pages/projects/" + slug, {
        headers: { Authorization: "Bearer " + credentials.apiToken }
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 404) continue;
      if (!response.ok || payload?.success === false) {
        const details = Array.isArray(payload?.errors) ? payload.errors.map((item: any) => String(item.message || item.code || "")).filter(Boolean).join("; ") : "";
        return json({ error: "Cloudflare could not verify availability in " + account.name + " (HTTP " + response.status + ")." + (details ? " " + details : "") }, 502);
      }
      return json({ available: false, reason: "This address is already provisioned in a DEVPAGES DevCloud account." });
    }
    const address = slug + ".pages.dev";
    const dnsResponses = await Promise.all(["A","CNAME"].map(type => fetch("https://cloudflare-dns.com/dns-query?name=" + encodeURIComponent(address) + "&type=" + type, {
      headers: { Accept: "application/dns-json" }
    })));
    if (dnsResponses.some(response => !response.ok)) return json({ error: "Global DNS availability could not be verified. Please try again." }, 502);
    const dnsPayloads = await Promise.all(dnsResponses.map(response => response.json().catch(() => null)));
    if (dnsPayloads.some(payload => !payload || ![0,3].includes(Number(payload.Status)))) return json({ error: "Global DNS availability could not be verified. Please try again." }, 502);
    if (dnsPayloads.some(payload => Number(payload.Status) === 0 && Array.isArray(payload.Answer) && payload.Answer.length > 0)) {
      return json({ available: false, address, reason: "This .pages.dev address already resolves publicly and is in use outside the connected DEVPAGES accounts." });
    }
    return json({ available: true, address, note: "Preliminary check only: no matching project or public DNS record was found. The address is confirmed only if the provider assigns this exact name during reservation; DEVPAGES will reject and remove any alternate suffixed address." });
  }


  if (action === "get-domain-prices" || action === "admin-refresh-domain-prices") {
    const forceRefresh = action === "admin-refresh-domain-prices";
    if (forceRefresh && !isAdmin) return json({ error: "Administrator access required." }, 403);
    const token = Deno.env.get("HOSTINGER_API_TOKEN") || "";

    const settingsKey = "domain_pricing_settings";
    const { data: settingsRow } = await privateDb.from("platform_settings").select("value").eq("key", settingsKey).maybeSingle();
    const settings = settingsRow?.value && typeof settingsRow.value === "object" ? settingsRow.value : {};
    const fxRate = Number(settings.usd_ngn_rate || 1500);
    if (!Number.isFinite(fxRate) || fxRate < 1 || fxRate > 100000) return json({ error: "The USD/NGN conversion rate is invalid. Update it in Admin > Pricing." }, 500);

    const cacheKey = "hostinger_domain_catalog";
    const { data: cachedRow } = await privateDb.from("platform_settings").select("value,updated_at").eq("key", cacheKey).maybeSingle();
    const cached = cachedRow?.value && typeof cachedRow.value === "object" ? cachedRow.value : null;
    const cacheAge = cachedRow?.updated_at ? Date.now() - new Date(cachedRow.updated_at).getTime() : Number.POSITIVE_INFINITY;
    if (!forceRefresh && cached?.items && cached?.pricing_version === 2 && cacheAge < 15 * 60 * 1000) {
      return json({ items: cached.items, usd_ngn_rate: fxRate, source: "Hostinger", last_updated: cachedRow.updated_at, cached: true });
    }

    const catalogueUrl = token
      ? "https://developers.hostinger.com/api/billing/v1/catalog?category=DOMAIN&name=%2A"
      : "https://devpagesdomain.pages.dev/api/hostinger-domain-catalog";
    const hostingerResponse = await fetch(catalogueUrl, {
      headers: token ? { Authorization: "Bearer " + token, Accept: "application/json" } : { Accept: "application/json" }
    });
    const hostingerPayload = await hostingerResponse.json().catch(() => null);
    if (!hostingerResponse.ok || !hostingerPayload) {
      return json({ error: "Hostinger could not return its domain catalogue. Check the API token permissions and try again." }, 502);
    }
    const catalog = Array.isArray(hostingerPayload) ? hostingerPayload : Array.isArray(hostingerPayload.data) ? hostingerPayload.data : Array.isArray(hostingerPayload.result) ? hostingerPayload.result : [];
    if (!catalog.length) return json({ error: "Hostinger returned an empty domain catalogue. No prices were changed." }, 502);

    const normalized: any[] = [];
    for (const item of catalog) {
      const prices = Array.isArray(item.prices) ? item.prices : [];
      const price = prices.find((p: any) => String(p.currency || "").toUpperCase() === "USD") || prices.find((p: any) => String(p.currency || "").toUpperCase() === "NGN") || prices[0];
      if (!price) continue;
      const currency = String(price.currency || "USD").toUpperCase();
      const toNaira = (minor: unknown) => {
        const value = Number(minor);
        if (!Number.isFinite(value) || value < 0) return null;
        const major = value / 100;
        const baseNgn = currency === "NGN" ? major : major * fxRate;
        return Math.round(baseNgn + 5000);
      };
      const toDollar = (minor: unknown) => {
        const value = Number(minor);
        if (!Number.isFinite(value) || value < 0) return null;
        const major = value / 100;
        const baseUsd = currency === "USD" ? major : major / fxRate;
        return Math.round((baseUsd + 3) * 100) / 100;
      };
      const registrationSource = price.first_period_price ?? price.price;
      const registrationNgn = toNaira(registrationSource);
      const renewalNgn = toNaira(price.price);
      const registrationUsd = toDollar(registrationSource);
      const renewalUsd = toDollar(price.price);
      const rawName = String(item.name || item.id || "");
      const tldMatch = rawName.match(/\.([a-z0-9]+(?:\.[a-z0-9]+)*)\b/i) ||
        String(item.id || "").match(/domain-([a-z0-9-]+?)-(?:usd|ngn)-/i);
      const tld = tldMatch ? String(tldMatch[1]).toLowerCase().replace(/-/g, ".") : rawName.replace(/^.*domain\s*/i, "").replace(/^\./, "").toLowerCase();
      if (!tld || tld.length > 63) continue;
      normalized.push({
        tld, extension: "." + tld, display_name: rawName || "." + tld,
        item_id: String(item.id || ""), currency,
        registration_ngn: registrationNgn, registration_usd: registrationUsd,
        renewal_ngn: renewalNgn, renewal_usd: renewalUsd,
        period: Number(price.period || 1), period_unit: String(price.period_unit || "year")
      });
    }
    const unique = Array.from(new Map(normalized.map((item) => [item.tld, item])).values()).sort((a, b) => a.tld.localeCompare(b.tld));
    if (!unique.length) return json({ error: "Hostinger's catalogue did not contain readable domain prices. No prices were changed." }, 502);
    const snapshot = { items: unique, source: "Hostinger", markup_ngn: 5000, markup_usd: 3, pricing_version: 2, usd_ngn_rate: fxRate, item_count: unique.length };
    const { error: saveError } = await privateDb.from("platform_settings").upsert({
      key: cacheKey, value: snapshot, updated_by: userId, updated_at: new Date().toISOString()
    }, { onConflict: "key" });
    if (saveError) return json({ error: "Prices were retrieved from Hostinger but could not be saved: " + saveError.message }, 500);
    await audit("domain.hostinger_prices_refreshed", "platform_setting", cacheKey, { item_count: unique.length, usd_ngn_rate: fxRate, markup_ngn: 5000, markup_usd: 3 });
    return json({ ...snapshot, last_updated: new Date().toISOString(), cached: false });
  }

  if (action === "admin-get-domain-sales-settings") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const { data, error } = await privateDb.from("platform_settings").select("value").eq("key", "domain_sales_controls").maybeSingle();
    if (error) return json({ error: "Could not load domain sales controls." }, 500);
    const value = data?.value || { external_enabled: false, internal_enabled: false };
    return json({ ok: true, settings: { external_enabled: value.external_enabled === true, internal_enabled: value.internal_enabled === true } });
  }

  if (action === "admin-update-domain-sales-settings") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const externalEnabled = input.external_enabled === true;
    const internalEnabled = input.internal_enabled === true;
    const value = { external_enabled: externalEnabled, internal_enabled: internalEnabled };
    const { error } = await privateDb.from("platform_settings").upsert({
      key: "domain_sales_controls", value, updated_by: userId, updated_at: new Date().toISOString()
    }, { onConflict: "key" });
    if (error) return json({ error: "Could not save domain sales controls: " + error.message }, 500);
    await audit("domain.sales_controls_updated", "platform_setting", "domain_sales_controls", value);
    return json({ ok: true, settings: value });
  }

  if (action === "admin-update-domain-pricing-settings") {
    if (!isAdmin) return json({ error: "Administrator access required." }, 403);
    const rate = Number(input.usd_ngn_rate);
    if (!Number.isFinite(rate) || rate < 1 || rate > 100000) return json({ error: "Enter a valid USD to NGN exchange rate." }, 400);
    const value = { usd_ngn_rate: Math.round(rate * 100) / 100, markup_ngn: 5000, markup_usd: 3 };
    const { error } = await privateDb.from("platform_settings").upsert({
      key: "domain_pricing_settings", value, updated_by: userId, updated_at: new Date().toISOString()
    }, { onConflict: "key" });
    if (error) return json({ error: "Could not save domain pricing settings: " + error.message }, 500);
    await audit("domain.pricing_settings_updated", "platform_setting", "domain_pricing_settings", value);
    return json({ ok: true, settings: value });
  }

  if (action === "save-domain-for-later") {
    const domain = String(input.domain_name || "").trim().toLowerCase().replace(/\.$/, "");
    const currency = String(input.currency || "NGN").toUpperCase();
    const itemId = String(input.item_id || "");
    if (domain.endsWith(".pages.dev")) {
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "A verified account email is required." }, 400);
      if (!["NGN", "USD"].includes(currency)) return json({ error: "Choose NGN or USD." }, 400);
      const slug=domain.slice(0,-".pages.dev".length);
      if(!/^[a-z0-9][a-z0-9-]{1,55}$/.test(slug)||["www","api","admin","devpages","devlyon","support","mail","ftp"].includes(slug))return json({error:"Enter a valid, non-reserved .pages.dev address."},400);
      const {data:controls}=await privateDb.from("platform_settings").select("value").eq("key","domain_sales_controls").maybeSingle();
      if(controls?.value?.internal_enabled!==true)return json({error:".pages.dev address sales are temporarily unavailable."},403);
      const {data:accounts}=await privateDb.from("devcloud_accounts").select("account_id,name").eq("is_active",true);
      const list=accounts?.length?accounts:[{account_id:Deno.env.get("CLOUDFLARE_ACCOUNT_ID")||"",name:"Default Cloudflare account"}];
      if(!list.some((x:any)=>x.account_id))return json({error:"No active Cloudflare account is configured."},503);
      for(const acct of list){const c=await cloudflareCredentialsForAccount(acct.account_id);if(!c.apiToken)return json({error:acct.name+" is missing its Cloudflare API token."},503);const res=await fetch("https://api.cloudflare.com/client/v4/accounts/"+acct.account_id+"/pages/projects/"+slug,{headers:{Authorization:"Bearer "+c.apiToken}});if(res.status===404)continue;if(res.ok)return json({error:"This .pages.dev address is already registered."},409);return json({error:"Cloudflare could not confirm address availability."},502);}
      const total=currency==="NGN"?1600000:1000,monthly=currency==="NGN"?550000:367;
      const {data:saved,error}=await privateDb.from("domain_orders").insert({customer_id:userId,order_type:"pages_address",domain_name:domain,currency,registrar_cost_minor:total,markup_minor:0,processing_buffer_minor:0,customer_total_minor:total,status:"pending_payment",is_test: false,price_snapshot:{provider:"Cloudflare Pages",internal_pages_address:true,period:1,period_unit:"year",registration_price_minor:total,monthly_renewal_minor:monthly,saved_for_later:true,currency}}).select("id,domain_name,currency,customer_total_minor,status,created_at,order_type,price_snapshot").single();
      if(error||!saved)return json({error:error?.code==="23505"?"This address already has a pending or active order.":"Could not save this address."},409);
      await audit("pages_address.saved_for_later","domain_order",saved.id,{domain_name:domain,currency});
      return json({ok:true,order:saved,message:"Address saved. Pay the first-year fee to provision it."});
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "A verified account email is required." }, 400);
    if (!["NGN", "USD"].includes(currency) || !itemId || domain.length > 253 ||
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
      return json({ error: "Choose a valid available domain and currency." }, 400);
    }
    const { data: salesRow } = await privateDb.from("platform_settings").select("value").eq("key", "domain_sales_controls").maybeSingle();
    if (salesRow?.value?.external_enabled !== true) return json({ error: "External domain sales are temporarily unavailable. Please try again later." }, 403);
    const tld = domain.slice(domain.lastIndexOf(".") + 1);
    const { data: catalogRow } = await privateDb.from("platform_settings").select("value").eq("key", "hostinger_domain_catalog").maybeSingle();
    const catalogItems = catalogRow?.value?.items || [];
    const price = catalogItems.find((item: any) => item.item_id === itemId && item.tld === tld);
    if (!price) return json({ error: "The selected domain price has changed. Refresh the catalogue and select it again." }, 409);
    const customerMajor = Number(currency === "NGN" ? price.registration_ngn : price.registration_usd);
    const markupMajor = currency === "NGN" ? 5000 : 3;
    const customerMinor = Math.round(customerMajor * 100);
    const markupMinor = Math.round(markupMajor * 100);
    const registrarCostMinor = customerMinor - markupMinor;
    if (!Number.isSafeInteger(customerMinor) || registrarCostMinor <= 0) return json({ error: "The current Hostinger price is unavailable for this domain." }, 409);
    const availabilityBase = (Deno.env.get("DEVPAGES_APP_URL") || "https://devpagesdomain.pages.dev").replace(/\/$/, "");
    const availabilityResponse = await fetch(availabilityBase + "/api/domain-availability", {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ query: domain })
    });
    const availabilityPayload = await availabilityResponse.json().catch(() => ({}));
    const availableItems = Array.isArray(availabilityPayload?.results) ? availabilityPayload.results : Array.isArray(availabilityPayload) ? availabilityPayload : Array.isArray(availabilityPayload?.data) ? availabilityPayload.data : Array.isArray(availabilityPayload?.result) ? availabilityPayload.result : [];
    const checked = availableItems.find((item: any) => String(item?.domain || "").toLowerCase() === domain);
    if (!availabilityResponse.ok || checked?.is_available !== true) return json({ error: "Hostinger could not confirm that this domain is available. Search again before saving it." }, 409);
    const { data: saved, error } = await privateDb.from("domain_orders").insert({
      customer_id: userId, order_type: "registration", domain_name: domain, currency,
      registrar_cost_minor: registrarCostMinor, markup_minor: markupMinor, processing_buffer_minor: 0,
      customer_total_minor: customerMinor, status: "pending_payment", is_test: false,
      price_snapshot: { item_id: itemId, tld, period: Number(price.period || 1), period_unit: String(price.period_unit || "year"),
        registration_price: customerMajor, renewal_ngn: price.renewal_ngn, renewal_usd: price.renewal_usd,
        saved_for_later: true, currency, source: "Hostinger" }
    }).select("id,domain_name,currency,customer_total_minor,status,created_at").single();
    if (error || !saved) return json({ error: error?.code === "23505" ? "This domain already has a pending order." : "Could not save this domain. Please try again." }, 500);
    await audit("domain.saved_for_later", "domain_order", saved.id, { domain_name: domain, currency });
    return json({ ok: true, order: saved, message: "Domain saved. You can return to it and continue to payment later." });
  }

  if (action === "delete-customer-domain-order") {
    const domainOrderId = String(input.domain_order_id || "");
    if (!domainOrderId) return json({ error: "Saved domain order ID is required." }, 400);
    const { data: saved, error: lookupError } = await privateDb.from("domain_orders")
      .select("id,domain_name,status,paystack_reference,order_id,price_snapshot")
      .eq("id", domainOrderId).eq("customer_id", userId).maybeSingle();
    if (lookupError || !saved) return json({ error: "Saved domain selection was not found." }, 404);
    if (saved.status !== "pending_payment" || saved.paystack_reference || saved.order_id ||
      saved.price_snapshot?.saved_for_later !== true) {
      return json({ error: "Only unpaid saved domain selections can be deleted." }, 409);
    }
    const { error: deleteError } = await privateDb.from("domain_orders").delete()
      .eq("id", domainOrderId).eq("customer_id", userId).eq("status", "pending_payment");
    if (deleteError) return json({ error: "Could not delete this saved domain selection." }, 500);
    await audit("domain.saved_selection_deleted", "domain_order", domainOrderId, { domain_name: saved.domain_name });
    return json({ ok: true });
  }

  if (action === "list-customer-domain-orders") {
    const { data, error } = await privateDb.from("domain_orders")
      .select("id,domain_id,order_id,order_type,domain_name,currency,customer_total_minor,status,due_at,created_at,price_snapshot,is_test")
      .eq("customer_id", userId).order("created_at", { ascending: false }).limit(50);
    if (error) return json({ error: "Could not load your saved domain orders." }, 500);
    return json({ orders: (data || []).map((row: any) => ({ ...row, price_snapshot: { tld: row.price_snapshot?.tld, period: row.price_snapshot?.period, period_unit: row.price_snapshot?.period_unit, saved_for_later: row.price_snapshot?.saved_for_later === true, internal_pages_address: row.price_snapshot?.internal_pages_address === true, monthly_renewal_minor: row.price_snapshot?.monthly_renewal_minor, registration_price_minor: row.price_snapshot?.registration_price_minor } })) });
  }

  if (action === "update-domain-order-currency") {
    const domainOrderId = String(input.domain_order_id || "");
    const currency = String(input.currency || "").toUpperCase();
    if (!domainOrderId || !["NGN", "USD"].includes(currency)) return json({ error: "Choose NGN or USD." }, 400);
    if (!enabledCurrencies.includes(currency)) return json({ error: "USD payments are not enabled on the DEVPAGES Paystack account yet. You can select USD after the account is activated." }, 409);
    const { data: saved, error: lookupError } = await privateDb.from("domain_orders").select("*")
      .eq("id", domainOrderId).eq("customer_id", userId).maybeSingle();
    if (lookupError || !saved || saved.status !== "pending_payment") return json({ error: "This unpaid domain order is unavailable." }, 404);
    if (saved.currency === currency) return json({ ok: true, currency, amount_minor: saved.customer_total_minor });
    if (saved.order_id || saved.paystack_payment_id || saved.paystack_reference) return json({ error: "A checkout already exists for this order. Continue that checkout first; currency can be changed after it expires or fails." }, 409);
    let total = 0, registrarCost = 0, markup = 0, snapshot = { ...(saved.price_snapshot || {}), currency };
    if (saved.order_type === "pages_address" || saved.price_snapshot?.internal_pages_address === true) {
      total = currency === "NGN" ? 1600000 : 1000;
      snapshot = { ...snapshot, registration_price_minor: total, monthly_renewal_minor: currency === "NGN" ? 550000 : 367, currency };
      registrarCost = total;
    } else {
      const { data: catalogRow } = await privateDb.from("platform_settings").select("value").eq("key", "hostinger_domain_catalog").maybeSingle();
      const itemId = String(saved.price_snapshot?.item_id || "");
      const tld = String(saved.price_snapshot?.tld || saved.domain_name.split(".").pop() || "");
      const price = (catalogRow?.value?.items || []).find((item: any) => item.item_id === itemId && item.tld === tld);
      if (!price) return json({ error: "The current Hostinger price is unavailable. Refresh the domain catalogue before changing currency." }, 409);
      const major = Number(currency === "NGN" ? price.registration_ngn : price.registration_usd);
      markup = Math.round((currency === "NGN" ? 5000 : 3) * 100);
      total = Math.round(major * 100);
      registrarCost = total - markup;
      if (!Number.isSafeInteger(total) || registrarCost <= 0) return json({ error: "The current price is unavailable in the selected currency." }, 409);
      snapshot = { ...snapshot, registration_price: major, renewal_ngn: price.renewal_ngn, renewal_usd: price.renewal_usd, currency };
    }
    const { error: updateError } = await privateDb.from("domain_orders").update({
      currency, registrar_cost_minor: registrarCost, markup_minor: markup, processing_buffer_minor: 0,
      customer_total_minor: total, price_snapshot: snapshot, updated_at: new Date().toISOString()
    }).eq("id", saved.id).eq("customer_id", userId).eq("status", "pending_payment");
    if (updateError) return json({ error: "Could not update the saved order currency." }, 500);
    return json({ ok: true, currency, amount_minor: total });
  }

  if (action === "create-domain-checkout") {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "A verified account email is required for checkout." }, 400);
    const domainOrderId = String(input.domain_order_id || "");
    const { data: domainOrder, error: domainOrderError } = await privateDb.from("domain_orders").select("*")
      .eq("id", domainOrderId).eq("customer_id", userId).maybeSingle();
    if(domainOrder?.order_type==="pages_address"&&domainOrder.status==="pending_payment"){
      if(!enabledCurrencies.includes(domainOrder.currency))return json({error:"Paystack is not enabled for "+domainOrder.currency+"."},409);
      const {data:controls}=await privateDb.from("platform_settings").select("value").eq("key","domain_sales_controls").maybeSingle();
      if(controls?.value?.internal_enabled!==true)return json({error:".pages.dev address sales are temporarily unavailable."},403);
      if(domainOrder.order_id){
         const {data:old}=await privateDb.from("payments").select("id,order_id,status,checkout_url,provider_reference,provider,is_test,amount_minor,currency").eq("id",domainOrder.paystack_payment_id).maybeSingle();
         if(old?.status==="pending"&&old.checkout_url){
           try{
             const previous=await paystackRequest("/transaction/verify/"+encodeURIComponent(old.provider_reference||""),{},old.is_test===true);
             if(previous.status==="success"&&Number(previous.amount)===Number(old.amount_minor)&&previous.currency===old.currency){
               return json({ok:true,already_paid:true,reference:old.provider_reference,message:"This payment was already completed. We are verifying it now."});
             }
             if(previous.status!=="failed"&&previous.status!=="abandoned"){
               return json({ok:true,domain_order_id:domainOrder.id,authorization_url:old.checkout_url,resumed:true});
             }
             await privateDb.from("payments").update({status:"failed"}).eq("id",old.id);
             await privateDb.from("orders").update({status:"failed"}).eq("id",old.order_id);
             await privateDb.from("domain_orders").update({order_id:null,paystack_reference:null,paystack_payment_id:null,updated_at:new Date().toISOString()}).eq("id",domainOrder.id);
           }catch(error){
             return json({error:"We could not confirm the previous checkout status. Please wait a moment and retry. "+(error instanceof Error?error.message:"")},502);
           }
         }else if(old?.status==="succeeded"){
           return json({ok:true,already_paid:true,reference:old.provider_reference,message:"Payment is already verified. Refresh your domain orders."});
         }else if(old){
           await privateDb.from("domain_orders").update({order_id:null,paystack_reference:null,paystack_payment_id:null,updated_at:new Date().toISOString()}).eq("id",domainOrder.id);
         }
       }
      const num="DVP-PAGES-"+Date.now().toString(36).toUpperCase()+"-"+crypto.randomUUID().slice(0,8).toUpperCase();
      const {data:order,error:oe}=await privateDb.from("orders").insert({customer_id:userId,order_number:num,currency:domainOrder.currency,subtotal_minor:domainOrder.customer_total_minor,total_minor:domainOrder.customer_total_minor,status:"pending",is_test: false}).select("id").single();
      if(oe||!order)return json({error:"Could not create the address payment order."},500);
      const {error:ie}=await privateDb.from("order_items").insert({order_id:order.id,description_snapshot:"DEVPAGES first-year address · "+domainOrder.domain_name,quantity:1,unit_amount_minor:domainOrder.customer_total_minor,total_amount_minor:domainOrder.customer_total_minor,price_snapshot:domainOrder.price_snapshot});
      if(ie){await privateDb.from("orders").delete().eq("id",order.id);return json({error:"Could not save the address order price."},500);}
      const ref="DVPADDR"+crypto.randomUUID().replaceAll("-","").slice(0,25).toUpperCase();
      const {data:payment,error:pe}=await privateDb.from("payments").insert({order_id:order.id,provider: "paystack",provider_reference:ref,idempotency_key:crypto.randomUUID(),currency:domainOrder.currency,amount_minor:domainOrder.customer_total_minor,status:"initialized",is_test: false}).select("id").single();
      if(pe||!payment)return json({error:"Could not create the address payment record."},500);
      await privateDb.from("domain_orders").update({order_id:order.id,paystack_reference:ref,paystack_payment_id:payment.id,updated_at:new Date().toISOString()}).eq("id",domainOrder.id);
      try{const appUrl=(Deno.env.get("DEVPAGES_APP_URL")||"https://devpagesdomain.pages.dev").replace(/\/$/,"");const checkout=await paystackRequest("/transaction/initialize",{method:"POST",body:JSON.stringify({email,amount:domainOrder.customer_total_minor,currency:domainOrder.currency,reference:ref,callback_url:appUrl+"/billing/return",metadata:{platform:"DEVPAGES",order_id:order.id,domain_order_id:domainOrder.id,domain:domainOrder.domain_name,order_type:"pages_address"}})});await privateDb.from("payments").update({checkout_url:checkout.authorization_url,access_code:checkout.access_code,status:"pending"}).eq("id",payment.id);return json({ok:true,order_id:order.id,domain_order_id:domainOrder.id,reference:ref,authorization_url:checkout.authorization_url,currency:domainOrder.currency,amount_minor:domainOrder.customer_total_minor});}
      catch(e){await privateDb.from("payments").update({status:"failed"}).eq("id",payment.id);await privateDb.from("orders").update({status:"failed"}).eq("id",order.id);await privateDb.from("domain_orders").update({order_id:null,paystack_reference:null,paystack_payment_id:null,status:"pending_payment"}).eq("id",domainOrder.id);return json({error:e instanceof Error?e.message:"Could not initialize address checkout."},502);}
    }
    if (domainOrderError || !domainOrder || domainOrder.order_type !== "registration" || domainOrder.status !== "pending_payment") {
      return json({ error: "This saved domain order is unavailable or already being paid." }, 404);
    }
    if (domainOrder.order_id) {
      const { data: existingPayment } = await privateDb.from("payments").select("status,checkout_url").eq("id", domainOrder.paystack_payment_id).maybeSingle();
      if (existingPayment?.status === "pending" && existingPayment.checkout_url) {
        return json({ ok: true, domain_order_id: domainOrder.id, authorization_url: existingPayment.checkout_url, resumed: true });
      }
      if (existingPayment?.status === "succeeded") {
        return json({ ok: true, domain_order_id: domainOrder.id, already_paid: true, message: "Payment is already confirmed. Refresh your domain orders for registration status." });
      }
      await privateDb.from("domain_orders").update({ order_id: null, paystack_reference: null, paystack_payment_id: null, updated_at: new Date().toISOString() }).eq("id", domainOrder.id);
    }
    if (!enabledCurrencies.includes(domainOrder.currency)) return json({ error: "Paystack has not been enabled for " + domainOrder.currency + ". Choose an enabled currency or configure the account first." }, 409);
    const { data: salesRow } = await privateDb.from("platform_settings").select("value").eq("key", "domain_sales_controls").maybeSingle();
    if (salesRow?.value?.external_enabled !== true) return json({ error: "External domain sales are temporarily unavailable. Please try again later." }, 403);
    const hostingerToken = Deno.env.get("HOSTINGER_API_TOKEN") || "";
    if (!hostingerToken) return json({ error: "Hostinger is not ready to register domains yet. Your saved domain remains safe and no Paystack payment has been started." }, 503);
    const methodsResponse = await fetch("https://developers.hostinger.com/api/billing/v1/payment-methods", {
      headers: { Authorization: "Bearer " + hostingerToken, Accept: "application/json" }
    });
    const methodsPayload = await methodsResponse.json().catch(() => ({}));
    const paymentMethods = Array.isArray(methodsPayload) ? methodsPayload : Array.isArray(methodsPayload?.data) ? methodsPayload.data : [];
    const hasDefaultMethod = paymentMethods.some((method: any) => method?.is_default === true && method?.is_expired !== true && method?.is_suspended !== true);
    if (!methodsResponse.ok || !hasDefaultMethod) return json({ error: "Add a valid payment method in Hostinger and set it as the default before paying for this domain. Your saved selection has not been charged." }, 409);
    const availabilityBase = (Deno.env.get("DEVPAGES_APP_URL") || "https://devpagesdomain.pages.dev").replace(/\/$/, "");
    const availabilityResponse = await fetch(availabilityBase + "/api/domain-availability", {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ query: domainOrder.domain_name })
    });
    const availabilityPayload = await availabilityResponse.json().catch(() => ({}));
    const availableItems = Array.isArray(availabilityPayload?.results) ? availabilityPayload.results : [];
    const stillAvailable = availableItems.some((item: any) => String(item?.domain || "").toLowerCase() === domainOrder.domain_name && item?.is_available === true);
    if (!availabilityResponse.ok || !stillAvailable) return json({ error: "Hostinger no longer confirms this domain as available. No payment has been started. Search again." }, 409);
    const orderNumber = "DVP-DOM-" + Date.now().toString(36).toUpperCase() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    const { data: order, error: orderError } = await privateDb.from("orders").insert({
      customer_id: userId, order_number: orderNumber, currency: domainOrder.currency,
      subtotal_minor: domainOrder.customer_total_minor, total_minor: domainOrder.customer_total_minor,
      status: "pending", is_test: false
    }).select("id,order_number").single();
    if (orderError || !order) return json({ error: "Could not create the domain payment order." }, 500);
    const { error: itemError } = await privateDb.from("order_items").insert({
      order_id: order.id, description_snapshot: "Domain registration · " + domainOrder.domain_name,
      quantity: 1, unit_amount_minor: domainOrder.customer_total_minor, total_amount_minor: domainOrder.customer_total_minor,
      price_snapshot: domainOrder.price_snapshot
    });
    if (itemError) { await privateDb.from("orders").delete().eq("id", order.id); return json({ error: "Could not save the domain order price." }, 500); }
    const reference = "DVPDOM" + crypto.randomUUID().replaceAll("-", "").slice(0, 26).toUpperCase();
    const { data: payment, error: paymentError } = await privateDb.from("payments").insert({
      order_id: order.id, provider: "paystack", provider_reference: reference,
      idempotency_key: crypto.randomUUID(), currency: domainOrder.currency, amount_minor: domainOrder.customer_total_minor,
      status: "initialized", is_test: false
    }).select("id").single();
    if (paymentError || !payment) { await privateDb.from("orders").delete().eq("id", order.id); return json({ error: "Could not create the domain payment record." }, 500); }
    await privateDb.from("domain_orders").update({
      order_id: order.id, paystack_reference: reference, paystack_payment_id: payment.id,
      status: "pending_payment", updated_at: new Date().toISOString()
    }).eq("id", domainOrder.id);
    try {
      const appUrl = (Deno.env.get("DEVPAGES_APP_URL") || "").replace(/\/$/, "");
      const checkout = await paystackRequest("/transaction/initialize", { method: "POST", body: JSON.stringify({
        email, amount: domainOrder.customer_total_minor, currency: domainOrder.currency, reference,
        callback_url: appUrl ? appUrl + "/billing/return" : undefined,
        metadata: { platform: "DEVPAGES", order_id: order.id, domain_order_id: domainOrder.id, domain: domainOrder.domain_name }
      }) });
      const { error: saveError } = await privateDb.from("payments").update({
        checkout_url: checkout.authorization_url, access_code: checkout.access_code, status: "pending"
      }).eq("id", payment.id);
      if (saveError) throw new Error("Checkout was created but its payment record could not be updated.");
      await audit("domain.checkout_initialized", "domain_order", domainOrder.id, { currency: domainOrder.currency, amount_minor: domainOrder.customer_total_minor });
      return json({ ok: true, order_id: order.id, domain_order_id: domainOrder.id, reference, authorization_url: checkout.authorization_url,
        currency: domainOrder.currency, amount_minor: domainOrder.customer_total_minor });
    } catch (error) {
      await privateDb.from("payments").update({ status: "failed" }).eq("id", payment.id);
      await privateDb.from("orders").update({ status: "failed" }).eq("id", order.id);
      await privateDb.from("domain_orders").update({ order_id: null, paystack_reference: null, paystack_payment_id: null, status: "pending_payment" }).eq("id", domainOrder.id);
      return json({ error: error instanceof Error ? error.message : "Could not initialize domain checkout." }, 502);
    }
  }

  if (action === "create-pages-address-renewal-checkout") {
    if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:"A verified account email is required."},400);
    const domainId=String(input.domain_id||"");
    const {data:domain,error:domainError}=await privateDb.from("external_domains").select("*").eq("id",domainId).eq("owner_id",userId).eq("registrar","cloudflare").maybeSingle();
    if(domainError||!domain||!String(domain.domain_name||"").endsWith(".pages.dev"))return json({error:"Active DEVPAGES address not found."},404);
    const expiryTime=domain.expires_at?new Date(domain.expires_at).getTime():NaN;
    if(!Number.isFinite(expiryTime))return json({error:"This address does not have a recorded expiry date. Contact support before paying."},409);
    if(expiryTime>Date.now())return json({error:"Renewal becomes available when this address reaches its expiry date."},409);
    if(!enabledCurrencies.includes(domain.purchase_currency||"NGN"))return json({error:"Paystack is not enabled for this currency."},409);
    const currency=String(domain.purchase_currency||"NGN"),amount=Number(domain.customer_price_minor||(currency==="NGN"?550000:367));
    if(!Number.isSafeInteger(amount)||amount<=0)return json({error:"Monthly renewal price is not configured."},409);
    const {data:existingRenewal,error:existingRenewalError}=await privateDb.from("domain_orders")
      .select("id,order_id,paystack_payment_id,paystack_reference")
      .eq("customer_id",userId).eq("domain_id",domain.id).eq("order_type","renewal").eq("status","renewal_pending")
      .order("created_at",{ascending:false}).limit(1).maybeSingle();
    if(existingRenewalError)return json({error:"Could not check for an existing renewal checkout."},500);
    if(existingRenewal?.paystack_payment_id){
      const {data:existingPayment}=await privateDb.from("payments")
        .select("id,status,provider_reference,checkout_url,amount_minor,currency,is_test")
        .eq("id",existingRenewal.paystack_payment_id).maybeSingle();
      if(existingPayment?.status==="pending"&&existingPayment.checkout_url){
        return json({ok:true,authorization_url:existingPayment.checkout_url,domain_order_id:existingRenewal.id,resumed:true});
      }
      if(existingPayment?.status==="succeeded"){
        return json({ok:true,already_paid:true,reference:existingPayment.provider_reference,domain_order_id:existingRenewal.id});
      }
      if(existingPayment?.status==="initialized"&&existingPayment.provider_reference&&existingRenewal.order_id){
        try{
          const appUrl=(Deno.env.get("DEVPAGES_APP_URL")||"https://devpagesdomain.pages.dev").replace(/\/$/,"");
          const resumed=await paystackRequest("/transaction/initialize",{method:"POST",body:JSON.stringify({
            email,amount:Number(existingPayment.amount_minor),currency:existingPayment.currency,
            reference:existingPayment.provider_reference,callback_url:appUrl+"/billing/return",
            metadata:{platform:"DEVPAGES",order_id:existingRenewal.order_id,domain_order_id:existingRenewal.id,domain:domain.domain_name,order_type:"pages_address_renewal"}
          })});
          await privateDb.from("payments").update({checkout_url:resumed.authorization_url,access_code:resumed.access_code,status:"pending"}).eq("id",existingPayment.id);
          return json({ok:true,authorization_url:resumed.authorization_url,domain_order_id:existingRenewal.id,resumed:true});
        }catch(error){
          return json({error:error instanceof Error?error.message:"Could not resume the existing renewal checkout."},502);
        }
      }
      return json({error:"A renewal payment is already being processed. Refresh your domains before starting another checkout."},409);
    }
    const orderNumber="DVP-RENEW-"+Date.now().toString(36).toUpperCase()+"-"+crypto.randomUUID().slice(0,8).toUpperCase();
    const {data:order,error:oe}=await privateDb.from("orders").insert({customer_id:userId,order_number:orderNumber,currency,subtotal_minor:amount,total_minor:amount,status:"pending",is_test: false}).select("id").single();
    if(oe||!order)return json({error:"Could not create the renewal order."},500);
    const {data:domainOrder,error:de}=await privateDb.from("domain_orders").insert({customer_id:userId,domain_id:domain.id,order_type:"renewal",domain_name:domain.domain_name,currency,registrar_cost_minor:amount,markup_minor:0,processing_buffer_minor:0,customer_total_minor:amount,status:"renewal_pending",is_test: false,order_id:order.id,price_snapshot:{internal_pages_address:true,period:1,period_unit:"month",monthly_renewal_minor:amount,currency}}).select("id").single();
    if(de||!domainOrder){await privateDb.from("orders").delete().eq("id",order.id);return json({error:"Could not create the renewal record."},500);}
    const {error:ie}=await privateDb.from("order_items").insert({order_id:order.id,description_snapshot:"DEVPAGES monthly renewal · "+domain.domain_name,quantity:1,unit_amount_minor:amount,total_amount_minor:amount,price_snapshot:{period:1,period_unit:"month"}});
    if(ie)return json({error:"Could not save the renewal price."},500);
    const reference="DVPRENEW"+crypto.randomUUID().replaceAll("-","").slice(0,24).toUpperCase();
    const {data:payment,error:pe}=await privateDb.from("payments").insert({order_id:order.id,provider: "paystack",provider_reference:reference,idempotency_key:crypto.randomUUID(),currency,amount_minor:amount,status:"initialized",is_test: false}).select("id").single();
    if(pe||!payment)return json({error:"Could not create the renewal payment."},500);
    await privateDb.from("domain_orders").update({paystack_reference:reference,paystack_payment_id:payment.id}).eq("id",domainOrder.id);
    try{const appUrl=(Deno.env.get("DEVPAGES_APP_URL")||"https://devpagesdomain.pages.dev").replace(/\/$/,"");const checkout=await paystackRequest("/transaction/initialize",{method:"POST",body:JSON.stringify({email,amount,currency,reference,callback_url:appUrl+"/billing/return",metadata:{platform:"DEVPAGES",order_id:order.id,domain_order_id:domainOrder.id,domain:domain.domain_name,order_type:"pages_address_renewal"}})});await privateDb.from("payments").update({checkout_url:checkout.authorization_url,access_code:checkout.access_code,status:"pending"}).eq("id",payment.id);return json({ok:true,authorization_url:checkout.authorization_url,domain_order_id:domainOrder.id,amount_minor:amount,currency});}
    catch(e){await privateDb.from("payments").update({status:"failed"}).eq("id",payment.id);await privateDb.from("orders").update({status:"failed"}).eq("id",order.id);await privateDb.from("domain_orders").update({status:"payment_failed"}).eq("id",domainOrder.id);return json({error:e instanceof Error?e.message:"Could not initialize renewal checkout."},502);}
  }


  // Paid custom-domain hosting: fixed USD $5 one-time setup fee, DNS ownership proof,
  // then attach the hostname to the customer's existing Cloudflare Pages project.
  if (action === "create-custom-domain-hosting-checkout") {
    const projectId = String(input.project_id || "");
    const domainName = String(input.domain_name || "").trim().toLowerCase().replace(/\.$/, "");
    if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domainName) ||
        domainName.endsWith(".pages.dev") || domainName === "localhost") {
      return json({ error: "Enter a valid custom domain name, such as example.com. DEVPAGES addresses are not custom domains." }, 400);
    }
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id,slug,cloudflare_project_id,pages_url")
      .eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Choose a website that belongs to your account." }, 404);
    if (!project.cloudflare_project_id) return json({ error: "Deploy this website before connecting a custom domain." }, 409);

    // Custom-domain setup is included with an active DEVPAGES hosting entitlement.
    // It does not create a second order or payment.
    const now = new Date().toISOString();
    const { data: subscription, error: subscriptionError } = await privateDb.from("hosting_subscriptions")
      .select("id,currency,current_period_end").eq("project_id", projectId).eq("customer_id", userId)
      .eq("status", "active").gt("current_period_end", now)
      .order("current_period_end", { ascending: false }).limit(1).maybeSingle();
    if (subscriptionError) return json({ error: "Could not verify your website hosting period." }, 500);
    let hasHosting = Boolean(subscription);
    if (!hasHosting) {
      const { data: includedAddress, error: addressError } = await privateDb.from("external_domains")
        .select("id,expires_at").eq("project_id", projectId).eq("owner_id", userId)
        .eq("registrar", "cloudflare").eq("status", "active").gt("expires_at", now).limit(1).maybeSingle();
      if (addressError) return json({ error: "Could not verify your DEVPAGES hosting address." }, 500);
      hasHosting = Boolean(includedAddress);
    }
    if (!hasHosting) return json({ error: "Activate hosting for this website first. Custom-domain connection is included with your active hosting period; there is no separate connection fee." }, 409);

    const { data: existing, error: existingError } = await privateDb.from("custom_domain_hosting_requests")
      .select("id,owner_id,status,order_id,payment_id,external_domain_id,domain_name,verification_record_name,verification_token")
      .eq("domain_name", domainName).maybeSingle();
    if (existingError) return json({ error: "Could not check whether this domain is already being connected." }, 500);
    if (existing && existing.owner_id !== userId) return json({ error: "This domain is already registered in DEVPAGES." }, 409);
    if (existing && ["dns_pending","dns_verified","connecting","active"].includes(existing.status)) {
      return json({ ok:true, already_exists:true, request_id:existing.id, domain_name:existing.domain_name,
        status:existing.status, verification_record_name:existing.verification_record_name,
        verification_record_type:"TXT", verification_record_value:"devpages-verification="+existing.verification_token });
    }
    if (existing?.status === "pending_payment") {
      // Convert an old unpaid $5 request to the included setup path.
      if (existing.payment_id) {
        const { data: oldPayment } = await privateDb.from("payments").select("status").eq("id", existing.payment_id).maybeSingle();
        if (oldPayment?.status === "succeeded") {
          await privateDb.from("custom_domain_hosting_requests").update({status:"dns_pending",amount_minor:0,updated_at:now}).eq("id",existing.id);
          await privateDb.from("external_domains").update({status:"dns_pending"}).eq("id",existing.external_domain_id);
          return json({ok:true,request_id:existing.id,domain_name:domainName,status:"dns_pending",
            verification_record_name:existing.verification_record_name,verification_record_type:"TXT",
            verification_record_value:"devpages-verification="+existing.verification_token});
        }
        if (oldPayment && ["pending","initialized"].includes(oldPayment.status)) {
          await privateDb.from("payments").update({status:"failed"}).eq("id",existing.payment_id);
        }
      }
      await privateDb.from("custom_domain_hosting_requests").update({order_id:null,payment_id:null,amount_minor:0,status:"dns_pending",last_error:null,updated_at:now}).eq("id",existing.id);
      await privateDb.from("external_domains").update({status:"dns_pending"}).eq("id",existing.external_domain_id);
      return json({ok:true,request_id:existing.id,domain_name:domainName,status:"dns_pending",
        verification_record_name:existing.verification_record_name,verification_record_type:"TXT",
        verification_record_value:"devpages-verification="+existing.verification_token});
    }
    if (existing?.status === "failed") {
      await privateDb.from("custom_domain_hosting_requests").update({order_id:null,payment_id:null,amount_minor:0,status:"dns_pending",last_error:null,updated_at:now}).eq("id",existing.id);
      await privateDb.from("external_domains").update({status:"dns_pending"}).eq("id",existing.external_domain_id);
      return json({ok:true,request_id:existing.id,domain_name:domainName,status:"dns_pending",
        verification_record_name:existing.verification_record_name,verification_record_type:"TXT",
        verification_record_value:"devpages-verification="+existing.verification_token});
    }

    const verificationToken = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2,"0")).join("");
    const recordName = "_devpages-verification." + domainName;
    const { data: domain, error: domainError } = await privateDb.from("external_domains").insert({
      owner_id:userId, project_id:projectId, domain_name:domainName, registrar:"customer_dns",
      status:"dns_pending", renewal_mode:"manual", dns_records:[]
    }).select("id").single();
    if (domainError || !domain) return json({ error: domainError?.code === "23505" ? "This domain is already registered in DEVPAGES." : "Could not save the domain request." }, 409);
    const { data: request, error: requestError } = await privateDb.from("custom_domain_hosting_requests").insert({
      owner_id:userId, project_id:projectId, external_domain_id:domain.id, order_id:null, payment_id:null,
      domain_name:domainName, currency:subscription?.currency || "NGN", amount_minor:0, status:"dns_pending",
      verification_record_name:recordName, verification_token:verificationToken
    }).select("id").single();
    if (requestError || !request) {
      await privateDb.from("external_domains").delete().eq("id",domain.id);
      return json({ error: "Could not save the domain verification request." }, 500);
    }
    await audit("custom_domain_hosting.included_setup_started","custom_domain_hosting_request",request.id,{domain_name:domainName,amount_minor:0});
    return json({ok:true,request_id:request.id,domain_name:domainName,status:"dns_pending",
      verification_record_name:recordName,verification_record_type:"TXT",
      verification_record_value:"devpages-verification="+verificationToken,
      message:"Custom-domain connection is included with your active hosting. No additional payment is required."});
  }

  if (action === "verify-custom-domain-hosting-payment") {
    const reference = String(input.reference || "");
    if (!reference || reference.length > 120) return json({error:"A valid payment reference is required."},400);
    const {data:payment,error:paymentError} = await privateDb.from("payments")
      .select("id,order_id,amount_minor,currency,status,provider_reference,is_test,provider")
      .eq("provider","paystack").eq("provider_reference",reference).maybeSingle();
    if(paymentError||!payment)return json({error:"Custom-domain payment was not found."},404);
    const {data:request,error:requestError} = await privateDb.from("custom_domain_hosting_requests")
      .select("id,owner_id,external_domain_id,order_id,payment_id,domain_name,status,verification_record_name,verification_token")
      .eq("payment_id",payment.id).maybeSingle();
    if(requestError||!request||request.owner_id!==userId)return json({error:"This payment does not belong to your account."},403);
    if(payment.status==="succeeded"){
      if(request.status==="pending_payment"){
        await privateDb.from("custom_domain_hosting_requests").update({status:"dns_pending",updated_at:new Date().toISOString()}).eq("id",request.id);
        await privateDb.from("external_domains").update({status:"dns_pending"}).eq("id",request.external_domain_id);
      }
      return json({ok:true,status:request.status==="pending_payment"?"dns_pending":request.status,request_id:request.id,domain_name:request.domain_name,
        verification_record_name:request.verification_record_name,verification_record_type:"TXT",
        verification_record_value:"devpages-verification="+request.verification_token});
    }
    if(payment.currency!=="USD"||Number(payment.amount_minor)!==500||payment.is_test===true)return json({error:"The saved payment does not match the $5 custom-domain hosting fee."},409);
    try{
      const verified=await paystackRequest("/transaction/verify/"+encodeURIComponent(reference),{},isTestAccount);
      if(verified.status!=="success"||Number(verified.amount)!==500||verified.currency!=="USD")return json({error:"Paystack verification did not confirm the exact $5 USD payment."},409);
      const {error:savePaymentError}=await privateDb.from("payments").update({status:"succeeded",provider_transaction_id:Number(verified.id||0)||null,settled_at:new Date().toISOString(),callback_verified_at:new Date().toISOString()}).eq("id",payment.id);
      if(savePaymentError)return json({error:"Payment was verified, but DEVPAGES could not update its ledger. Contact support; do not pay again."},500);
      await privateDb.from("orders").update({status:"paid",paid_at:new Date().toISOString()}).eq("id",request.order_id);
      await privateDb.from("custom_domain_hosting_requests").update({status:"dns_pending",last_error:null,updated_at:new Date().toISOString()}).eq("id",request.id);
      await privateDb.from("external_domains").update({status:"dns_pending"}).eq("id",request.external_domain_id);
      await audit("custom_domain_hosting.payment_verified","custom_domain_hosting_request",request.id,{domain_name:request.domain_name,currency:"USD",amount_minor:500});
      return json({ok:true,status:"dns_pending",request_id:request.id,domain_name:request.domain_name,verification_record_name:request.verification_record_name,verification_record_type:"TXT",verification_record_value:"devpages-verification="+request.verification_token});
    }catch(error){return json({error:error instanceof Error?error.message:"Could not verify Paystack payment."},502);}
  }

  if (action === "list-custom-domain-hosting-requests") {
    const {data,error}=await privateDb.from("custom_domain_hosting_requests")
      .select("id,project_id,external_domain_id,domain_name,status,verification_record_name,verification_token,dns_verified_at,cloudflare_domain_status,cloudflare_validation_data,cloudflare_verification_data,last_error,created_at,updated_at")
      .eq("owner_id",userId).order("created_at",{ascending:false});
    if(error)return json({error:"Could not load your custom-domain hosting requests."},500);
    return json({requests:(data||[]).map((row:any)=>({...row,verification_record_value:"devpages-verification="+row.verification_token}))});
  }

  if (action === "verify-custom-domain-dns-and-connect") {
    const requestId=String(input.request_id||"");
    if(!requestId)return json({error:"Custom-domain request ID is required."},400);
    let requestQuery=privateDb.from("custom_domain_hosting_requests").select("*").eq("id",requestId);
    if(!isAdmin)requestQuery=requestQuery.eq("owner_id",userId);
    const {data:request,error:requestError}=await requestQuery.maybeSingle();
    if(requestError||!request)return json({error:"Custom-domain request not found."},404);
    const now = new Date().toISOString();
    const { data: subscription, error: subscriptionError } = await privateDb.from("hosting_subscriptions")
      .select("id").eq("project_id",request.project_id).eq("customer_id",request.owner_id)
      .eq("status","active").gt("current_period_end",now)
      .order("current_period_end",{ascending:false}).limit(1).maybeSingle();
    if (subscriptionError) return json({error:"Could not verify the website hosting period."},500);
    let hasHosting = Boolean(subscription);
    if (!hasHosting) {
      const {data: includedAddress,error:addressError}=await privateDb.from("external_domains")
        .select("id").eq("project_id",request.project_id).eq("owner_id",request.owner_id)
        .eq("registrar","cloudflare").eq("status","active").gt("expires_at",now).limit(1).maybeSingle();
      if(addressError)return json({error:"Could not verify your DEVPAGES hosting address."},500);
      hasHosting=Boolean(includedAddress);
    }
    if(!hasHosting)return json({error:"Your website hosting period is not active. Renew hosting to continue connecting this domain."},409);
    if(request.status==="active")return json({ok:true,status:"active",domain_name:request.domain_name,cloudflare_status:request.cloudflare_domain_status});
    const dnsUrl="https://cloudflare-dns.com/dns-query?name="+encodeURIComponent(request.verification_record_name)+"&type=TXT";
    const dnsResponse=await fetch(dnsUrl,{headers:{accept:"application/dns-json"}});
    const dnsPayload=await dnsResponse.json().catch(()=>({}));
    const expected="devpages-verification="+request.verification_token;
    const answers=Array.isArray(dnsPayload.Answer)?dnsPayload.Answer:[];
    const found=answers.some((answer:any)=>String(answer.data||"").replace(/^"+|"+$/g,"").replace(/\\\\032/g," ").trim()===expected);
    if(!found)return json({error:"DNS verification record was not found yet. Add the TXT record exactly as shown, wait for DNS propagation, then retry.",status:"dns_pending",verification_record_name:request.verification_record_name,verification_record_type:"TXT",verification_record_value:expected},409);
    await privateDb.from("custom_domain_hosting_requests").update({status:"dns_verified",dns_verified_at:new Date().toISOString(),last_error:null,updated_at:new Date().toISOString()}).eq("id",request.id);
    const {data:project,error:projectError}=await db.from("website_projects").select("id,owner_id,slug,cloudflare_project_id,pages_url").eq("id",request.project_id).eq("owner_id",request.owner_id).maybeSingle();
    if(projectError||!project||!project.cloudflare_project_id)return json({error:"The website project is no longer available for domain connection."},409);
    const {accountId,apiToken}=await cloudflareCredentialsForProject(project.id);
    if(!accountId||!apiToken)return json({error:"The assigned hosting account is not configured for custom-domain connections."},503);
    const base="https://api.cloudflare.com/client/v4/accounts/"+accountId+"/pages/projects/"+project.slug+"/domains";
    const headers={Authorization:"Bearer "+apiToken,"Content-Type":"application/json"};
    let cfPayload:any;
    const addResponse=await fetch(base,{method:"POST",headers,body:JSON.stringify({name:request.domain_name})});
    cfPayload=await addResponse.json().catch(()=>({}));
    if(!addResponse.ok||cfPayload.success!==true){
      if(addResponse.status!==409)return json({error:(cfPayload.errors||[]).map((e:any)=>e.message).join("; ")||"Cloudflare could not attach this domain.",status:"dns_verified"},502);
      const listResponse=await fetch(base+"?per_page=25",{headers});
      cfPayload=await listResponse.json().catch(()=>({}));
      if(!listResponse.ok||cfPayload.success!==true)return json({error:"Cloudflare already knows this domain, but its connection status could not be loaded."},502);
    }
    const list=Array.isArray(cfPayload.result)?cfPayload.result:[cfPayload.result].filter(Boolean);
    const cfDomain=list.find((x:any)=>x.name===request.domain_name)||list[0];
    if(!cfDomain)return json({error:"Cloudflare did not return the requested domain after connection."},502);
    const cfStatus=String(cfDomain.status||cfDomain.validation_data?.status||"pending");
    const requestStatus=cfStatus==="active"?"active":"dns_verified";
    const {error:requestSaveError}=await privateDb.from("custom_domain_hosting_requests").update({
      status:requestStatus,cloudflare_domain_id:cfDomain.id||null,cloudflare_domain_status:cfStatus,
      cloudflare_validation_data:cfDomain.validation_data||null,cloudflare_verification_data:cfDomain.verification_data||null,
      last_error:null,updated_at:new Date().toISOString()
    }).eq("id",request.id);
    if(requestSaveError)return json({error:"Cloudflare accepted the domain, but DEVPAGES could not save its connection status."},500);
    await privateDb.from("external_domains").update({
      status:cfStatus==="active"?"active":"dns_pending",cloudflare_domain_id:cfDomain.id||null,
      cloudflare_domain_status:cfStatus,cloudflare_validation_data:cfDomain.validation_data||null,
      cloudflare_verification_data:cfDomain.verification_data||null,last_verified_at:new Date().toISOString()
    }).eq("id",request.external_domain_id);
    await audit("custom_domain_hosting.dns_verified_and_connected","custom_domain_hosting_request",request.id,{domain_name:request.domain_name,cloudflare_status:cfStatus});
    return json({ok:true,status:requestStatus,domain_name:request.domain_name,cloudflare_status:cfStatus,
      validation_data:cfDomain.validation_data||null,verification_data:cfDomain.verification_data||null,
      project_url:project.pages_url,message:cfStatus==="active"?"Your custom domain is connected.":"Ownership is verified and Cloudflare is processing DNS and SSL validation."});
  }

  if (action === "list-customer-domains") {
    const { data, error } = await privateDb.from("external_domains")
      .select("id,project_id,domain_name,registrar,status,registered_at,expires_at,renewal_mode,dns_records,last_verified_at,cloudflare_domain_status,cloudflare_validation_data,cloudflare_verification_data,created_at")
      .eq("owner_id", userId).order("created_at", { ascending: false });
    if (error) return json({ error: "Could not load your domains: " + error.message }, 500);
    return json({ domains: data || [] });
  }

  if (action === "request-customer-domain") {
    if (!isAdmin) return json({ error: "Domain requests now use the prepaid Domain Centre checkout. Select an available domain and continue to payment." }, 409);
    const domain = String(input.domain_name || "").trim().toLowerCase().replace(/\.$/, "");
    const projectId = String(input.project_id || "") || null;
    if (domain.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
      return json({ error: "Enter a valid custom domain, such as example.com." }, 400);
    }
    if (projectId) {
      const { data: project } = await db.from("website_projects").select("id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
      if (!project) return json({ error: "Selected website project was not found." }, 404);
    }
    const { data, error } = await privateDb.from("external_domains").insert({
      owner_id: userId, project_id: projectId, domain_name: domain, registrar: "hostinger",
      status: "pending", renewal_mode: "manual", dns_records: []
    }).select("id,domain_name,status,registrar,renewal_mode").single();
    if (error) return json({ error: error.code === "23505" ? "This domain is already registered in DEVPAGES." : error.message }, 400);
    await audit("domain.requested", "external_domain", data.id, { domain_name: domain, project_id: projectId });
    return json({ ok: true, domain: data, note: "Domain request recorded. Registration and renewals are handled manually through Hostinger." });
  }

  if (action === "link-pages-custom-domain" || action === "refresh-pages-custom-domain") {
    const domainId = String(input.domain_id || "");
    if (!domainId) return json({ error: "Domain request ID is required." }, 400);
    const { data: domain, error: domainError } = await privateDb.from("external_domains")
      .select("id,owner_id,project_id,domain_name,cloudflare_domain_id,subscription_disconnected_at").eq("id", domainId).eq("owner_id", userId).maybeSingle();
    if (domainError || !domain) return json({ error: "Domain request not found or access denied." }, 404);
    if (domain.subscription_disconnected_at && !isAdmin) {
      return json({ error: "Only a DEVPAGES administrator can manually reconnect a suspended custom domain. Renew the hosting subscription to restore it automatically." }, 403);
    }
    if (!domain.project_id) return json({ error: "Link this domain to a website project first." }, 400);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id,slug,cloudflare_project_id,pages_url").eq("id", domain.project_id).eq("owner_id", userId).maybeSingle();
    if (projectError || !project || !project.cloudflare_project_id) return json({ error: "Deploy the selected website before attaching a custom domain." }, 409);
    const { accountId, apiToken } = await cloudflareCredentialsForProject(project.id);
    if (!accountId || !apiToken) return json({ error: "Cloudflare Pages domain integration is not configured for the assigned DevCloud." }, 503);
    const base = "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/pages/projects/" + project.slug + "/domains";
    const headers = { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" };
    let payload: any;
    if (action === "link-pages-custom-domain" && !domain.cloudflare_domain_id) {
      const response = await fetch(base, { method: "POST", headers, body: JSON.stringify({ name: domain.domain_name }) });
      payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.success === false) {
        if (response.status !== 409) {
          const reason = (payload.errors || []).map((item: any) => item.message).join("; ");
          return json({ error: reason || "Cloudflare could not attach this custom domain." }, 502);
        }
        // A previous attempt may have created the domain before the response was lost.
        const listResponse = await fetch(base + "?per_page=25", { headers });
        payload = await listResponse.json().catch(() => ({}));
        if (!listResponse.ok || payload.success === false) return json({ error: "Cloudflare reports this domain already exists, but its status could not be loaded." }, 502);
      }
    } else {
      const response = await fetch(base + "?per_page=25", { headers });
      payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.success === false) return json({ error: "Could not refresh Cloudflare Pages domain status." }, 502);
    }
    const resultList = Array.isArray(payload.result) ? payload.result : [payload.result].filter(Boolean);
    const item = resultList.find((candidate: any) => candidate.name === domain.domain_name) ||
      (action === "link-pages-custom-domain" ? resultList[0] : null);
    if (!item) return json({ error: "Cloudflare has not returned this domain. Check the Pages project and try again." }, 404);
    const cfStatus = String(item.status || item.validation_data?.status || "pending");
    const patch = {
      cloudflare_domain_id: item.id || domain.cloudflare_domain_id,
      cloudflare_domain_status: cfStatus,
      cloudflare_validation_data: item.validation_data || null,
      cloudflare_verification_data: item.verification_data || null,
      cloudflare_zone_tag: item.zone_tag || null,
      status: cfStatus === "active" ? "active" : "dns_pending",
      last_verified_at: new Date().toISOString()
    };
    const { error: saveError } = await privateDb.from("external_domains").update(patch).eq("id", domain.id).eq("owner_id", userId);
    if (saveError) return json({ error: "Cloudflare accepted the domain but DEVPAGES could not save its validation details." }, 500);
    await audit("domain.pages_domain_" + action, "external_domain", domain.id, { domain_name: domain.domain_name, cloudflare_status: cfStatus });
    return json({ ok: true, domain: { ...item, domain_name: domain.domain_name }, project_url: project.pages_url });
  }

  if (action === "admin-list-custom-domain-hosting-requests") {
    if (!isAdmin) return json({error:"Administrator access required."},403);
    const {data,error}=await privateDb.from("custom_domain_hosting_requests")
      .select("id,owner_id,project_id,external_domain_id,order_id,payment_id,domain_name,currency,amount_minor,status,dns_verified_at,cloudflare_domain_status,last_error,created_at,updated_at")
      .order("created_at",{ascending:false}).limit(250);
    if(error)return json({error:"Could not load custom-domain hosting requests."},500);
    return json({requests:data||[]});
  }

  if (action === "admin-list-domains") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const { data, error } = await privateDb.from("external_domains")
      .select("id,owner_id,project_id,domain_name,registrar,registrar_reference,status,registered_at,expires_at,renewal_mode,dns_records,admin_notes,cloudflare_domain_status,cloudflare_validation_data,cloudflare_verification_data,created_at")
      .order("created_at", { ascending: false }).limit(250);
    if (error) return json({ error: error.message }, 500);
    return json({ domains: data || [] });
  }

  if (action === "admin-update-domain") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const domainId = String(input.domain_id || "");
    const status = String(input.status || "");
    const allowed = ["pending","registered","dns_pending","active","expired","cancelled"];
    if (!domainId || !allowed.includes(status)) return json({ error: "Choose a valid domain and status." }, 400);
    const patch: Record<string, unknown> = { status };
    if (input.registered_at !== undefined) patch.registered_at = input.registered_at || null;
    if (input.expires_at !== undefined) patch.expires_at = input.expires_at || null;
    if (input.registrar_reference !== undefined) patch.registrar_reference = String(input.registrar_reference || "").slice(0, 200);
    if (input.admin_notes !== undefined) patch.admin_notes = String(input.admin_notes || "").slice(0, 2000);
    if (input.dns_records !== undefined) {
      if (!Array.isArray(input.dns_records) || input.dns_records.length > 30) return json({ error: "DNS records must be an array of up to 30 entries." }, 400);
      patch.dns_records = input.dns_records;
      patch.last_verified_at = new Date().toISOString();
    }
    const { data, error } = await privateDb.from("external_domains").update(patch).eq("id", domainId)
      .select("id,domain_name,status,expires_at,registered_at,dns_records,admin_notes").maybeSingle();
    if (error || !data) return json({ error: error?.message || "Domain not found." }, 400);
    await audit("domain.admin_updated", "external_domain", domainId, { status });
    return json({ ok: true, domain: data });
  }

  if (action === "set-website-source-type") {
    const projectId = String(input.project_id || "");
    const sourceType = String(input.source_type || "");
    if (!projectId || sourceType !== "zip") return json({ error: "A valid website and ZIP source are required." }, 400);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Website project not found or access denied." }, 404);
    const { error: repositoryError } = await privateDb.from("project_repositories").delete().eq("project_id", projectId);
    if (repositoryError) return json({ error: "The website deployed, but its previous GitHub source could not be disconnected: " + repositoryError.message }, 500);
    const { error: updateError } = await db.from("website_projects").update({ source_type: "zip" }).eq("id", projectId).eq("owner_id", userId);
    if (updateError) return json({ error: "The website deployed, but its source type could not be updated." }, 500);
    await audit("website.source_replaced", "website_project", projectId, { source_type: "zip" });
    return json({ ok: true });
  }

  if (action === "delete-website-project") {
    const projectId = String(input.project_id || "");
    if (!projectId) return json({ error: "Website project ID is required." }, 400);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id,slug,cloudflare_project_id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Website project not found or access denied." }, 404);
    const { data: subscriptions, error: subscriptionError } = await privateDb.from("hosting_subscriptions")
      .select("id,status").eq("project_id", projectId).limit(1);
    if (subscriptionError) return json({ error: "Could not verify this website's hosting records." }, 500);
    if (subscriptions?.length) return json({ error: "This website has a hosting subscription attached. Cancel or transfer that subscription before deleting the website." }, 409);
    const { data: agreements, error: agreementError } = await privateDb.from("developer_agreements")
      .select("id,status").eq("project_id", projectId).limit(1);
    if (agreementError) return json({ error: "Could not verify this website's developer agreements." }, 500);
    if (agreements?.length) return json({ error: "This website is linked to a developer agreement. Resolve or transfer that agreement before deleting the website." }, 409);
    const { data: uploads, error: uploadsError } = await privateDb.from("website_uploads")
      .select("storage_path").eq("project_id", projectId);
    if (uploadsError) return json({ error: "Could not prepare website source cleanup." }, 500);
    const { data: assignment, error: assignmentError } = await privateDb.from("devcloud_project_assignments")
      .select("devcloud_account_id").eq("project_id", projectId).maybeSingle();
    if (assignmentError) return json({ error: "Could not locate the website's Cloudflare account." }, 500);
    if (project.cloudflare_project_id || assignment?.devcloud_account_id) {
      const { accountId, apiToken } = await cloudflareCredentialsForProject(projectId);
      if (!accountId || !apiToken) return json({ error: "The assigned DevCloud credentials are unavailable. The website was not deleted." }, 503);
      const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + accountId + "/pages/projects/" + encodeURIComponent(project.slug), {
        method: "DELETE", headers: { Authorization: "Bearer " + apiToken }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 404 || payload?.success === false && response.status !== 404) {
        const detail = (payload?.errors || []).map((item: any) => item.message).join("; ");
        return json({ error: "Cloudflare could not delete this Pages project." + (detail ? " " + detail : "") }, 502);
      }
    }
    const { error: deleteError } = await db.from("website_projects").delete().eq("id", projectId).eq("owner_id", userId);
    if (deleteError) return json({ error: "Cloudflare was updated, but DEVPAGES could not remove the website record: " + deleteError.message }, 500);
    const paths = (uploads || []).map((item: any) => item.storage_path).filter(Boolean);
    if (paths.length) {
      const { error: storageCleanupError } = await db.storage.from("website-source-archives").remove(paths);
      if (storageCleanupError) {
        await audit("website.deleted_storage_cleanup_pending", "website_project", projectId, { files: paths.length });
        return json({ ok: true, cleanup_pending: true, message: "Website deleted. Some private source archives still need cleanup." });
      }
    }
    await audit("website.deleted", "website_project", projectId, { slug: project.slug, preserved_domain_and_payments: true });
    return json({ ok: true, preserved_domain_and_payments: true });
  }

  if (action === "prepare-redeployment") {
    const projectId = String(input.project_id || "");
    if (!projectId) return json({ error: "Project ID is required." }, 400);
    const { data: project } = await db.from("website_projects").select("id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (!project) return json({ error: "Project not found or access denied." }, 404);
    const { data: active } = await privateDb.from("deployments").select("id").eq("project_id", projectId).in("status", ["queued","building"]).limit(1).maybeSingle();
    if (active) return json({ error: "A deployment is already running." }, 409);
    const { data: latest, error } = await privateDb.from("website_uploads").select("id,status")
      .eq("project_id", projectId).in("status", ["deployed","uploaded"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error || !latest) return json({ error: "No saved website source is available to redeploy." }, 404);
    if (latest.status === "deployed") {
      const { error: updateError } = await privateDb.from("website_uploads").update({ status: "uploaded" }).eq("id", latest.id);
      if (updateError) return json({ error: "Could not prepare saved website source: " + updateError.message }, 500);
    }
    return json({ ok: true, upload_id: latest.id });
  }

  if (action === "list-project-deployments") {
    const projectId = String(input.project_id || "");
    if (!projectId) return json({ error: "Project ID is required" }, 400);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id").eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied" }, 404);
    const { data, error } = await privateDb.from("deployments")
      .select("id,status,provider_deployment_id,deployment_url,preview_url,error_summary,started_at,completed_at,created_at,website_upload_id")
      .eq("project_id", projectId).order("created_at", { ascending: false }).limit(20);
    if (error) return json({ error: "Could not load deployment history: " + error.message }, 500);
    const ids = (data || []).map((item: any) => item.id);
    const { data: logs, error: logsError } = ids.length
      ? await privateDb.from("deployment_logs").select("id,deployment_id,severity,message,created_at").in("deployment_id", ids).order("created_at", { ascending: true })
      : { data: [], error: null };
    if (logsError) return json({ error: "Could not load deployment logs: " + logsError.message }, 500);
    return json({ deployments: (data || []).map((item: any) => ({ ...item, logs: (logs || []).filter((log: any) => log.deployment_id === item.id) })) });
  }

  if (action === "refresh-deployment") {
    const deploymentId = String(input.deployment_id || "");
    if (!deploymentId) return json({ error: "Deployment ID is required" }, 400);
    const { data: record, error: recordError } = await privateDb.from("deployments")
      .select("id,project_id,provider_deployment_id,status,website_upload_id")
      .eq("id", deploymentId).maybeSingle();
    if (recordError || !record) return json({ error: "Deployment not found" }, 404);
    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id,slug,pages_url").eq("id", record.project_id).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied" }, 404);
    if (record.status === "success" || record.status === "failed" || record.status === "cancelled") {
      return json({ ok: true, status: record.status, pages_url: project.pages_url });
    }
    if (!record.provider_deployment_id) return json({ error: "Cloudflare has not returned a deployment reference yet" }, 409);
    const { accountId, apiToken } = await cloudflareCredentialsForProject(record.project_id);
    if (!accountId || !apiToken) return json({ error: "Cloudflare deployment is not configured for the assigned DevCloud" }, 503);
    const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + accountId + "/pages/projects/" + project.slug + "/deployments/" + record.provider_deployment_id, {
      headers: { Authorization: "Bearer " + apiToken }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.success === false) return json({ error: "Could not refresh Cloudflare deployment status" }, 502);
    const provider = payload.result || {};
    const stageStatus = String(provider.latest_stage?.status || "");
    if (stageStatus === "success") {
      await privateDb.from("deployments").update({ status: "success", deployment_url: provider.url || null, completed_at: new Date().toISOString(), error_summary: null }).eq("id", record.id);
      if (record.website_upload_id) await privateDb.from("website_uploads").update({ status: "deployed" }).eq("id", record.website_upload_id);
      await db.from("website_projects").update({ status: "ready" }).eq("id", project.id).eq("owner_id", userId);
      await audit("website.deployment_completed", "website_project", project.id, { deployment_id: record.id });
      return json({ ok: true, status: "success", pages_url: project.pages_url, deployment_url: provider.url || project.pages_url });
    }
    if (stageStatus === "failure" || stageStatus === "cancelled") {
      const reason = "Cloudflare deployment " + stageStatus + " at stage " + String(provider.latest_stage?.name || "unknown");
      await privateDb.from("deployments").update({ status: stageStatus === "cancelled" ? "cancelled" : "failed", error_summary: reason, completed_at: new Date().toISOString() }).eq("id", record.id);
      await db.from("website_projects").update({ status: "failed" }).eq("id", project.id).eq("owner_id", userId);
      await audit("website.deployment_failed", "website_project", project.id, { deployment_id: record.id, reason });
      return json({ ok: true, status: stageStatus === "cancelled" ? "cancelled" : "failed", error: reason, pages_url: project.pages_url });
    }
    return json({ ok: true, status: "building", pages_url: project.pages_url, latest_stage: provider.latest_stage?.name || "queued" });
  }

  if (action === "register-website-upload") {
    const projectId=String(input.project_id||"");
    const path=String(input.storage_path||"");
    const filename=String(input.original_filename||"");
    const size=Number(input.file_size_bytes);
    if(!projectId||!path.startsWith(userId+"/"+projectId+"/")||path.split("/").length!==3||path.includes("..")||path.includes("\\")||!filename.toLowerCase().endsWith(".zip")||filename.length>240||!Number.isSafeInteger(size)||size<=0||size>52428800)
      return json({error:"Invalid upload metadata or ZIP exceeds the 50 MB limit"},400);
    const {data:project}=await db.from("website_projects").select("id,owner_id,status").eq("id",projectId).maybeSingle();
    if(!project||project.owner_id!==userId)return json({error:"Project not found"},404);
    if(project.status==="draft"){
      const {data:subscription}=await privateDb.from("hosting_subscriptions").select("id").eq("project_id",projectId).eq("customer_id",userId)
        .eq("status","active").gt("current_period_end",new Date().toISOString()).limit(1).maybeSingle();
      if(!subscription)return json({error:"Pay the first year of hosting before uploading your website files. Your address draft is saved."},402);
    }
    const {data:archive,error:archiveError}=await db.storage.from("website-source-archives").download(path);
    if(archiveError||!archive||archive.size!==size)return json({error:"Uploaded ZIP object is missing or its size does not match"},400);
    const {data,error}=await privateDb.from("website_uploads").insert({
      project_id:projectId,uploaded_by:userId,storage_path:path,original_filename:filename,
      file_size_bytes:size,status:"uploaded"
    }).select("id,status").single();
    if(error)return json({error:error.message},400);
    await audit("website.zip_uploaded","website_upload",data.id,{project_id:projectId,file_size_bytes:size});
    return json({ok:true,upload_id:data.id,status:data.status,note:"ZIP stored privately and ready for deployment."});
  }

  return json({error:"Unknown action"},400);
});

Deno.serve(handler);
