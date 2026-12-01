import { json, getUser, getCloudflareAccessToken } from "../../_lib/billing.js";

const PLATFORM_ACCOUNT_ID = "94f36f03ea5e3bdba6ca60c32b024936";

function result(status, code, message, details = {}) {
  return json({ hosting: { connected: status === "connected", status, code, message, ...details } }, 200);
}

export async function onRequestGet({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Request origin rejected." }, 403);

  const user = await getUser(request, env);
  if (!user?.id) return json({ error: "Please sign in again." }, 401);
  if (!env.DB) return result("unavailable", "DATABASE_UNAVAILABLE", "The managed hosting database is not connected.");

  try {
    const account = await env.DB.prepare(
      "SELECT id,label,account_id,status,is_default,source FROM devcloud_accounts WHERE status='active' ORDER BY is_default DESC, created_at ASC LIMIT 1"
    ).first();

    if (!account) return result("unavailable", "NO_ACTIVE_ACCOUNT", "DEVPAGES has no active managed-hosting account right now.");

    if (account.source === "environment" && !env.CF_API_TOKEN) {
      return result("attention", "PLATFORM_TOKEN_MISSING", "The platform hosting credential is missing from the server configuration.", { account_label: account.label });
    }

    const { tokens } = await getCloudflareAccessToken(env, user.id, account.account_id);
    if (!tokens?.access_token) {
      return result("attention", "TOKEN_UNAVAILABLE", "DEVPAGES could not load its secure Cloudflare credential.", { account_label: account.label });
    }

    const headers = { Authorization: "Bearer " + tokens.access_token, Accept: "application/json" };
    const verificationResponse = await fetch("https://api.cloudflare.com/client/v4/user/tokens/verify", { headers });
    const verification = await verificationResponse.json().catch(() => ({}));

    if (verificationResponse.status === 401 || verificationResponse.status === 403 || verification.result?.status !== "active") {
      return result("attention", "TOKEN_INVALID", "The platform Cloudflare credential is expired, revoked or inactive. DEVPAGES hosting support must reconnect it.", { account_label: account.label });
    }
    if (!verificationResponse.ok || !verification.success) {
      return result("attention", "TOKEN_CHECK_FAILED", "Cloudflare could not verify the platform hosting credential.", { account_label: account.label });
    }

    const accountResponse = await fetch("https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account.account_id), { headers });
    const accountData = await accountResponse.json().catch(() => ({}));
    if (accountResponse.status === 401 || accountResponse.status === 403) {
      return result("attention", "ACCOUNT_PERMISSION_MISSING", "The platform credential cannot access the configured Cloudflare account.", { account_label: account.label });
    }
    if (!accountResponse.ok || !accountData.success || accountData.result?.id !== account.account_id) {
      return result("attention", "ACCOUNT_CHECK_FAILED", "Cloudflare did not confirm the configured hosting account.", { account_label: account.label });
    }

    const pagesResponse = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account.account_id) + "/pages/projects?per_page=1",
      { headers }
    );
    const pagesData = await pagesResponse.json().catch(() => ({}));
    if (pagesResponse.status === 401 || pagesResponse.status === 403) {
      return result("attention", "PAGES_PERMISSION_MISSING", "The Cloudflare credential is valid, but it does not have the Pages permissions DEVPAGES needs.", { account_label: account.label });
    }
    if (!pagesResponse.ok || !pagesData.success || !Array.isArray(pagesData.result)) {
      return result("attention", "PAGES_API_UNAVAILABLE", "Cloudflare did not return a valid Pages response for the managed account.", { account_label: account.label });
    }

    return result("connected", "READY", "DEVPAGES can reach the Cloudflare account and its Pages projects.", {
      account_label: account.label,
      pages_access: true
    });
  } catch (error) {
    return result("attention", "CONNECTION_CHECK_FAILED", "The hosting connection check failed. " + (error?.message?.includes("encryption") ? "The stored hosting credential could not be decrypted." : "Please contact DEVPAGES hosting support."));
  }
}
