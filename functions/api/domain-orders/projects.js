import { json, getUser } from "../../_lib/billing.js";

export async function onRequestGet({ request, env }) {
  try {
    const user = await getUser(request,env);
    if (!user?.id) return json({ error: "Please sign in again." },401);
    const rows = await env.DB.prepare("SELECT project_name,hostname FROM managed_domains WHERE user_id=? AND status IN ('active','provisioning') AND deleted_at IS NULL ORDER BY created_at DESC").bind(user.id).all();
    return json({ projects: rows.results || [] });
  } catch (error) {
    return json({ error: error.message || "Could not load your websites." },500);
  }
}
