import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.0/+esm";
const supabase = createClient("https://xkkczzhjffocfywjlukr.supabase.co", "sb_publishable_rOIFM2e5DRVSIN-dhFfqkQ_YOIqlGZN", { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const $ = id => document.getElementById(id);
async function routePartner(){const {data}=await supabase.auth.getSession();const session=data.session;if(!session){location.replace("/partner-login.html");return;}const invite=new URLSearchParams(location.search).get("partner_invite")||sessionStorage.getItem("devpages_partner_invite")||"";const response=await fetch("/api/partner"+(invite?"?invite="+encodeURIComponent(invite):""),{headers:{Authorization:"Bearer "+session.access_token},cache:"no-store"});const d=await response.json();if(response.ok&&d.profile?.status==="approved"&&d.profile.agreement_signed_at&&(["paid","waived"].includes(d.profile.fee_status)||Number(d.profile.admin_granted)===1))location.replace("/partner-dashboard.html");else location.replace("/partner-apply.html"+(invite?"?partner_invite="+encodeURIComponent(invite):""));}
const message = $("auth-message");
const inviteFromUrl = new URLSearchParams(location.search).get("partner_invite");
const existingLogin = $("partner-existing-login");
if (existingLogin && inviteFromUrl) existingLogin.href = "/partner-login.html?partner_invite=" + encodeURIComponent(inviteFromUrl);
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
    const invite=new URLSearchParams(location.search).get("partner_invite")||"";
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + "/partner-login.html?verified=1"+(invite?"&partner_invite="+encodeURIComponent(invite):""), data: { full_name: name, account_intent: "partner_developer", legal_consent: { terms_version: "2026-11-27", privacy_policy_version: "2026-11-27" } } } });
    if (error) throw error;
    if (data.session) { show("DEVPAGES account created. Opening your application…"); location.replace("/partner-apply.html"+(invite?"?partner_invite="+encodeURIComponent(invite):"")); }
    else { show("Your DEVPAGES account was created. Check your email and confirm your address, then return here to sign in and continue your Partner Developer application."); }
  } catch (error) { show(friendly(error), "error"); }
  finally { button.disabled = false; button.textContent = "Create Partner Account →"; }
});
const login = $("partner-login-form");
if (login) {
  if (new URLSearchParams(location.search).has("verified")) show("Email confirmed. Sign in to continue.");
  const { data } = await supabase.auth.getSession();
  if (data.session) routePartner().catch(()=>location.replace("/partner-apply.html"));
  login.addEventListener("submit", async event => {
    event.preventDefault();
    const button = login.querySelector('button[type="submit"]');
    button.disabled = true; button.textContent = "Signing in…";
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: $("email").value.trim().toLowerCase(), password: $("password").value });
      if (error) throw error;
      await routePartner();
    } catch (error) { show(friendly(error), "error"); }
    finally { button.disabled = false; button.textContent = "Partner Sign In →"; }
  });
}

document.querySelectorAll("[data-password-target]").forEach(button => {
  button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.passwordTarget);
    if (!input) return;
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    button.setAttribute("aria-label", visible ? "Hide password" : "Show password");
    button.setAttribute("aria-pressed", String(visible));
    button.innerHTML = visible
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.1 3.8M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7c1.1 0 2.1-.2 3-.5"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  });
});
