import { json, getUser } from "../_lib/billing.js";

const SUPABASE_URL = "https://xkkczzhjffocfywjlukr.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";

export async function onRequestGet({ request, env }) {
  try {
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Please sign in again." }, 401);
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Your sign-in session has expired. Please sign in again." }, 401);

    // Use the signed-in user's JWT and RLS policy. A service-role secret is
    // deliberately not required for ordinary profile reads.
    const base = (env.SUPABASE_URL || SUPABASE_URL).replace(/\/$/, "");
    const key = env.SUPABASE_PUBLISHABLE_KEY || PUBLISHABLE_KEY;
    // getUser has already verified the caller. The server-side key is used
    // only for a profile row scoped to that verified user ID.
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
    const headers = {
      apikey: serviceKey || key,
      Authorization: "Bearer " + (serviceKey || token),
      Accept: "application/json"
    };
    const select = "id,slug,display_name,bio,website_url,show_credit,avatar_url";
    const url = base + "/rest/v1/developer_profiles?select=" + select +
      "&id=eq." + encodeURIComponent(user.id) + "&limit=1";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let response, responseText;
    try {
      response = await fetch(url, { headers, cache: "no-store", signal: controller.signal });
      responseText = await response.text();
    } finally { clearTimeout(timer); }
    let rows;
    try { rows = responseText ? JSON.parse(responseText) : []; }
    catch { return json({ error: "Profile storage returned an unreadable response." }, 502); }

    if (!response.ok) {
      return json({
        error: response.status === 404
          ? "Developer profile table is unavailable. Apply the developer-profiles.sql migration in Supabase."
          : "Profile request failed (HTTP " + response.status + "). " + String(rows?.message || rows?.hint || "").slice(0, 160)
      }, 502);
    }
    if (!Array.isArray(rows) || !rows[0]) {
      // Older accounts can predate the signup trigger. If the server has its
      // service credential, create the missing row for this verified user
      // rather than leaving the dashboard profile panel stuck empty.
      if (!serviceKey) {
        return json({ error: "No developer profile is linked to this account. Please contact DEVPAGES support so it can be created safely." }, 404);
      }
      const displayName = String(
        user.user_metadata?.preferred_developer_name ||
        user.user_metadata?.full_name ||
        user.email?.split("@")[0] ||
        "Developer"
      ).trim().replace(/\s+/g, " ").slice(0, 40) || "Developer";
      const baseSlug = displayName.toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "developer";
      const slug = baseSlug + "-" + user.id.replace(/-/g, "").slice(0, 6);
      const createResponse = await fetch(base + "/rest/v1/developer_profiles?on_conflict=id", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          Prefer: "resolution=ignore-duplicates,return=representation"
        },
        body: JSON.stringify({ id: user.id, slug, display_name: displayName })
      });
      if (!createResponse.ok) {
        const detail = await createResponse.text().catch(() => "");
        return json({ error: "Your developer profile could not be initialized. " + String(detail).slice(0, 180) }, 502);
      }
      const retryResponse = await fetch(url, { headers, cache: "no-store" });
      const retryRows = retryResponse.ok ? await retryResponse.json().catch(() => []) : [];
      if (!Array.isArray(retryRows) || !retryRows[0]) {
        return json({ error: "Your developer profile was initialized but could not be read back. Please refresh and try again." }, 502);
      }
      return json({ profile: retryRows[0], created: true });
    }
    return json({ profile: rows[0] });
  } catch (error) {
    return json({ error: error?.name === "AbortError" ? "Developer profile storage timed out. Please try again." : (error?.message || "Developer profile could not be loaded.") }, 500);
  }
}
