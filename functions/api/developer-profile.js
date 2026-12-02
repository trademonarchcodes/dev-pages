import { json, getUser } from "../_lib/billing.js";

const SUPABASE_URL = "https://xkkczzhjffocfywjlukr.supabase.co";

export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request, env);
    if (!user?.id) return json({ error: "Please sign in again." }, 401);
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceKey) return json({ error: "Developer profile storage is not configured." }, 503);
    const base = (env.SUPABASE_URL || SUPABASE_URL).replace(/\/$/, "");
    const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey, Accept: "application/json" };
    const select = "id,slug,display_name,bio,website_url,show_credit,avatar_url";
    const url = base + "/rest/v1/developer_profiles?select=" + select + "&id=eq." + encodeURIComponent(user.id) + "&limit=1";
    const response = await fetch(url, { headers, cache: "no-store" });
    if (!response.ok) {
      const detail = await response.text();
      return json({ error: response.status === 404
        ? "Developer profile table is not available. The profile database migration needs to be applied."
        : "Developer profile storage returned HTTP " + response.status + ". " + detail.slice(0, 180) }, 502);
    }
    const rows = await response.json();
    if (rows[0]) return json({ profile: rows[0] });

    const preferred = String(user.user_metadata?.preferred_developer_name || user.user_metadata?.full_name || user.email?.split("@")[0] || "Developer").trim().replace(/\s+/g, " ");
    const baseSlug = preferred.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "developer";
    const profile = { id: user.id, slug: baseSlug + "-" + user.id.replace(/-/g, "").slice(0, 6), display_name: preferred, bio: "", website_url: null, show_credit: true };
    const create = await fetch(base + "/rest/v1/developer_profiles", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(profile)
    });
    const createdText = await create.text();
    if (!create.ok) return json({ error: "Your developer profile could not be initialized (HTTP " + create.status + "). " + createdText.slice(0, 180) }, 502);
    const created = createdText ? JSON.parse(createdText) : [];
    return json({ profile: created[0] || profile, created: true });
  } catch (error) {
    return json({ error: error?.message || "Developer profile could not be loaded." }, 500);
  }
}
