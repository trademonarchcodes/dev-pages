const AUTH_STORAGE_KEY = "sb-xkkczzhjffocfywjlukr-auth-token";
const SUPABASE_URL = "https://xkkczzhjffocfywjlukr.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN";

export function readSavedAccountSession() {
  for (const getStorage of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      const storage = getStorage();
      const raw = storage.getItem(AUTH_STORAGE_KEY);
      if (!raw) continue;
      const saved = JSON.parse(raw);
      const session = saved && (saved.currentSession || saved.session || saved);
      if (session?.access_token) return session;
    } catch (error) {
      console.warn("DEVPAGES session storage area is unavailable.", error);
    }
  }
  return null;
}

function persistSession(session) {
  const value = JSON.stringify(session);
  for (const getStorage of [() => window.localStorage, () => window.sessionStorage]) {
    try { getStorage().setItem(AUTH_STORAGE_KEY, value); } catch {}
  }
}

export async function getStoredAccountSession(timeoutMs = 8000) {
  const saved = readSavedAccountSession();
  const now = Date.now();
  const expiryProvided = saved?.expires_at !== undefined && saved?.expires_at !== null && saved?.expires_at !== "";
  const expiresAt = expiryProvided ? Number(saved.expires_at) * 1000 : null;
  const hasKnownExpiry = !expiryProvided || (Number.isFinite(expiresAt) && expiresAt > 0);
  const usable = Boolean(saved?.access_token && hasKnownExpiry &&
    (expiresAt === null || expiresAt > now + 15000));

  if (usable && (expiresAt === null || expiresAt > now + 60000)) return saved;
  if (!saved?.refresh_token) {
    if (usable) return saved;
    throw new Error("Your sign-in session has expired. Please sign in again.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(
      SUPABASE_URL + "/auth/v1/token?grant_type=refresh_token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: PUBLISHABLE_KEY
        },
        body: JSON.stringify({ refresh_token: saved.refresh_token }),
        cache: "no-store",
        signal: controller.signal
      }
    );
    const refreshed = await response.json().catch(() => ({}));
    if (response.ok && refreshed.access_token && refreshed.refresh_token && refreshed.user) {
      const session = {
        access_token: refreshed.access_token,
        token_type: refreshed.token_type || "bearer",
        expires_in: refreshed.expires_in,
        expires_at: refreshed.expires_at || Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
        refresh_token: refreshed.refresh_token,
        user: refreshed.user
      };
      persistSession(session);
      return session;
    }
    const message = refreshed.msg || refreshed.message || refreshed.error_description ||
      "Your saved session could not be refreshed. Please sign in again.";
    if (usable) return saved;
    throw new Error(message);
  } catch (error) {
    if (usable) return saved;
    if (error?.name === "AbortError") {
      throw new Error("Your secure session refresh timed out. Check your connection and try again.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
