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


export async function onRequestPost({ request, env }) {
  try {
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "");
    if (!token) return json({ error: "Please sign in again." }, 401);
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Your sign-in session has expired. Please sign in again." }, 401);
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceKey) return json({ error: "Profile saving is temporarily unavailable. Please contact DEVPAGES support." }, 503);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return json({ error: "Please provide your developer profile details." }, 400);
    const displayName = String(body.display_name || "").trim().replace(/\\s+/g, " ").slice(0, 40);
    const bio = String(body.bio || "").trim().slice(0, 600);
    let website = body.website_url ? String(body.website_url).trim().slice(0, 300) : null;
    const avatar = body.avatar_url ? String(body.avatar_url).trim().slice(0, 1000) : null;
    if (displayName.length < 2) return json({ error: "Developer name must contain at least 2 characters." }, 400);
    if (website && !/^https?:\\/\\/[^\\s]+\\.[^\\s]+$/i.test(website)) return json({ error: "Enter a valid portfolio URL." }, 400);
    if (avatar && !avatar.startsWith((env.SUPABASE_URL || SUPABASE_URL).replace(/\\/$/, "") + "/storage/v1/object/public/developer-avatars/")) {
      return json({ error: "The profile image URL is not valid." }, 400);
    }

    const base = (env.SUPABASE_URL || SUPABASE_URL).replace(/\\/$/, "");
    const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey, Accept: "application/json" };
    const selectUrl = base + "/rest/v1/developer_profiles?select=id,slug&id=eq." + encodeURIComponent(user.id) + "&limit=1";
    const existingResponse = await fetch(selectUrl, { headers, cache: "no-store" });
    if (!existingResponse.ok) return json({ error: "Could not check your existing developer profile." }, 502);
    const existingRows = await existingResponse.json().catch(() => []);
    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    const baseSlug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "developer";
    const slug = existing?.slug || (baseSlug + "-" + user.id.replace(/-/g, "").slice(0, 6));
    const saveResponse = await fetch(base + "/rest/v1/developer_profiles?on_conflict=id", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({
        id: user.id, slug, display_name: displayName, bio, website_url: website,
        show_credit: body.show_credit !== false, avatar_url: avatar
      })
    });
    const savedText = await saveResponse.text();
    let savedRows = [];
    try { savedRows = savedText ? JSON.parse(savedText) : []; } catch {}
    if (!saveResponse.ok) return json({ error: "Developer profile could not be saved. " + String(savedRows?.message || savedText).slice(0, 180) }, 502);
    if (!Array.isArray(savedRows) || !savedRows[0]) {
      const verifyResponse = await fetch(base + "/rest/v1/developer_profiles?select=id,slug,display_name,bio,website_url,show_credit,avatar_url&id=eq." + encodeURIComponent(user.id) + "&limit=1", { headers, cache: "no-store" });
      const verifyRows = verifyResponse.ok ? await verifyResponse.json().catch(() => []) : [];
      if (!Array.isArray(verifyRows) || !verifyRows[0]) return json({ error: "The save request completed but the profile could not be verified. Please try again." }, 502);
      return json({ profile: verifyRows[0], saved: true });
    }
    return json({ profile: savedRows[0], saved: true });
  } catch (error) {
    return json({ error: error?.message || "Developer profile could not be saved." }, 500);
  }
}
