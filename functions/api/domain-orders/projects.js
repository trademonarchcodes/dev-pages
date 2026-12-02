import { json, getUser } from "../../_lib/billing.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request,env);
    if (!user?.id) return json({ error: "Please sign in again." },401);
    // Include removed projects so the account can display a complete
    // website history. Consumers should treat deleted_at as read-only.
    const rows = await env.DB.prepare("SELECT id,project_name,hostname,status,created_at,deleted_at FROM managed_domains WHERE user_id=? ORDER BY created_at DESC").bind(user.id).all();
    return json({ projects: rows.results || [] });
  } catch (error) {
    return json({ error: error.message || "Could not load your websites." },500);
  }
}
