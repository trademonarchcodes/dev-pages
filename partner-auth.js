import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.0/+esm";
const supabase = createClient("https://xkkczzhjffocfywjlukr.supabase.co", "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN", { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const $ = id => document.getElementById(id);
const message = $("auth-message");
function show(text, type = "success") { message.textContent = text; message.className = "auth-message show " + type; }
function friendly(error) {
  const s = String(error?.message || "Something went wrong.");
  if (/already registered|already exists/i.test(s)) return "An account with this email may already exist. Try Partner Sign In.";
  if (/email not confirmed/i.test(s)) return "Please confirm your email using the link we sent.";
  if (/rate limit|too many requests/i.test(s)) return "Too many attempts. Wait a moment and try again.";
  if (/fetch|network/i.test(s)) return "Connection problem. Check your internet and try again.";
  return s;
}
const signup = $("partner-signup-form");
if (signup) signup.addEventListener("submit", async event => {
  event.preventDefault();
  const name = $("full-name").value.trim().replace(/\s+/g, " ");
  const email = $("email").value.trim().toLowerCase();
  const password = $("password").value;
  const confirm = $("confirm-password").value;
  if (name.length < 2) return show("Enter your name or developer name.", "error");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return show("Enter a valid email address.", "error");
  if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) return show("Use at least 8 characters with uppercase, lowercase, a number and a symbol.", "error");
  if (password !== confirm) return show("Your passwords do not match.", "error");
  if (!$("legal-consent").checked) return show("Please accept the Terms & Conditions and Privacy Policy.", "error");
  const button = signup.querySelector('button[type="submit"]');
  button.disabled = true; button.textContent = "Creating partner account…";
  try {
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + "/partner-login.html?verified=1", data: { full_name: name, account_intent: "partner_developer", legal_consent: { terms_version: "2026-11-27", privacy_policy_version: "2026-11-27" } } } });
    if (error) throw error;
    if (data.session) { show("Partner account created. Opening the agreement…"); location.replace("/partner-agreement.html"); }
    else { signup.reset(); show("Registration started. Check your email and confirm your address. Then return to Partner Sign In."); }
  } catch (error) { show(friendly(error), "error"); }
  finally { button.disabled = false; button.textContent = "Create Partner Account →"; }
});
const login = $("partner-login-form");
if (login) {
  if (new URLSearchParams(location.search).has("verified")) show("Email confirmed. Sign in to continue.");
  const { data } = await supabase.auth.getSession();
  if (data.session) location.replace("/partner-agreement.html");
  login.addEventListener("submit", async event => {
    event.preventDefault();
    const button = login.querySelector('button[type="submit"]');
    button.disabled = true; button.textContent = "Signing in…";
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: $("email").value.trim().toLowerCase(), password: $("password").value });
      if (error) throw error;
      location.replace("/partner-agreement.html");
    } catch (error) { show(friendly(error), "error"); }
    finally { button.disabled = false; button.textContent = "Partner Sign In →"; }
  });
}
