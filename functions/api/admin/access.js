import { json } from "../../_lib/billing.js";

// Public response intentionally reveals no administrator identity or account details.
export async function onRequestGet() {
  return json({ registration_restricted: true });
}
