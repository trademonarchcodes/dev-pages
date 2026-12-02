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

    // Validate only the permission DEVPAGES actually needs: reading Pages
    // projects in the managed account. Extra token/account verification calls
    // can reject a valid Pages-only token and falsely mark hosting disconnected.
    const headers = { Authorization: "Bearer " + tokens.access_token, Accept: "application/json" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    let pagesResponse, pagesData;
    try {
      pagesResponse = await fetch(
        "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(account.account_id) + "/pages/projects?per_page=1",
        { headers, signal: controller.signal, cache: "no-store" }
      );
      pagesData = await pagesResponse.json().catch(() => ({}));
    } finally {
      clearTimeout(timer);
    }
    if (pagesResponse.status === 401 || pagesResponse.status === 403) {
      return result("attention", "PAGES_PERMISSION_MISSING", "The Cloudflare credential cannot read Pages projects in the managed account. Check its Cloudflare Pages permissions.", { account_label: account.label });
    }
    if (!pagesResponse.ok || !pagesData.success || !Array.isArray(pagesData.result)) {
      return result("attention", "PAGES_API_UNAVAILABLE", "Cloudflare did not return a valid Pages response for the managed account.", { account_label: account.label });
    }

    return result("connected", "READY", "DEVPAGES can reach the Cloudflare account and its Pages projects.", {
      account_label: account.label,
      pages_access: true,
      project_count: pagesData.result_info?.total_count ?? pagesData.result.length
    });
  } catch (error) {
    return result("attention", "CONNECTION_CHECK_FAILED", "The hosting connection check failed. " + (error?.message?.includes("encryption") ? "The stored hosting credential could not be decrypted." : "Please contact DEVPAGES hosting support."));
  }
}
