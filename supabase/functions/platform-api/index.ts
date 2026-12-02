import { withSupabase } from "npm:@supabase/server@1.10.0";
import { Unzip, UnzipInflate, UnzipPassThrough } from "npm:fflate@0.8.2";
import md5 from "npm:js-md5@0.8.3";

type Context = {
  supabase: any;
  supabaseAdmin: any;
  userClaims: { sub?: string; email?: string; user_metadata?: { full_name?: string }; [key: string]: unknown } | null;
};

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });


const safeZipPath = (name: string) => {
  if (!name || name.length > 240 || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return false;
  const parts = name.split("/");
  return parts.every((part) => part !== ".." && part !== "." && part.length > 0) &&
    !parts.some((part) => part === ".git" || part === "node_modules" || /^\.env($|\.)/i.test(part));
};

const unzipWebsite = (archive: Uint8Array) => new Promise<Array<{ path: string; bytes: Uint8Array }>>((resolve, reject) => {
  const output: Array<{ path: string; bytes: Uint8Array }> = [];
  let opened = 0;
  let completed = 0;
  let totalBytes = 0;
  let failed = false;
  let finished = false;
  let rootPrefix = "";

  const finish = () => {
    if (failed || finished) return;
    if (!opened || completed !== opened) {
      failed = true;
      reject(new Error("ZIP archive is empty or incomplete"));
      return;
    }
    if (!output.some((file) => file.path.toLowerCase() === "index.html")) {
      failed = true;
      reject(new Error("ZIP must contain index.html at its root"));
      return;
    }
    finished = true;
    resolve(output);
  };

  const unzip = new Unzip((file) => {
    opened++;
    const rawPath = file.name;
    if (opened === 1 && rawPath.endsWith("/") && rawPath.split("/").filter(Boolean).length === 1) {
      rootPrefix = rawPath;
    }
    const path = rootPrefix && rawPath.startsWith(rootPrefix) ? rawPath.slice(rootPrefix.length) : rawPath;
    const isDirectory = rawPath.endsWith("/") || path.length === 0;
    const normalizedPath = isDirectory ? path.replace(/\/$/, "") : path;

    if (opened > 2000 || (normalizedPath && !safeZipPath(normalizedPath))) {
      failed = true;
      reject(new Error("ZIP contains too many entries or an unsafe file path"));
      return;
    }

    const chunks: Uint8Array[] = [];
    let fileBytes = 0;
    file.ondata = (error, chunk, final) => {
      if (failed) return;
      if (error) {
        failed = true;
        reject(error);
        return;
      }
      if (!isDirectory && chunk?.length) {
        fileBytes += chunk.length;
        totalBytes += chunk.length;
        if (fileBytes > 15 * 1024 * 1024 || totalBytes > 100 * 1024 * 1024) {
          failed = true;
          reject(new Error("ZIP exceeds the safe extraction limits"));
          return;
        }
        chunks.push(chunk);
      }
      if (final) {
        if (!isDirectory) {
          const bytes = new Uint8Array(fileBytes);
          let offset = 0;
          for (const part of chunks) {
            bytes.set(part, offset);
            offset += part.length;
          }
          output.push({ path, bytes });
        }
        completed++;
        if (completed === opened) finish();
      }
    };
    file.start();
  });

  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  try {
    unzip.push(archive, true);
  } catch (error) {
    failed = true;
    reject(error);
    return;
  }
  setTimeout(() => {
    if (!failed && !finished) {
      failed = true;
      reject(new Error("ZIP extraction timed out or archive is incomplete"));
    }
  }, 15000);
});

const contentTypeFor = (path: string) => {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const types: Record<string, string> = {
    html:"text/html; charset=utf-8", css:"text/css; charset=utf-8", js:"text/javascript; charset=utf-8",
    mjs:"text/javascript; charset=utf-8", json:"application/json", svg:"image/svg+xml", png:"image/png",
    jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp", gif:"image/gif", ico:"image/x-icon",
    txt:"text/plain; charset=utf-8", xml:"application/xml", pdf:"application/pdf", woff:"font/woff",
    woff2:"font/woff2", ttf:"font/ttf", otf:"font/otf", mp4:"video/mp4", mp3:"audio/mpeg",
    webm:"video/webm", avif:"image/avif", wasm:"application/wasm"
  };
  return types[ext] || "application/octet-stream";
};

const base64Bytes = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x6000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x6000, bytes.length)));
  return btoa(binary);
};

const handler = withSupabase({ auth: "user" }, async (req: Request, ctx: Context) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const userId = ctx.userClaims?.sub;
  const email = String(ctx.userClaims?.email || "").toLowerCase();
  if (!userId) return json({ error: "Authentication required" }, 401);

  let input: Record<string, unknown>;
  try { input = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  const action = String(input.action || "");
  const db = ctx.supabaseAdmin;
  const privateDb = db.schema("private");

  const rolesResult = await db.from("user_roles").select("role").eq("user_id", userId);
  if (rolesResult.error) return json({ error: "Could not verify account permissions" }, 500);
  const roles = (rolesResult.data || []).map((r: { role: string }) => r.role);
  const isAdmin = roles.includes("admin");
  const isDeveloper = roles.includes("developer");

  const audit = async (actionName: string, entityType: string, entityId?: string, metadata = {}) => {
    await privateDb.from("audit_logs").insert({
      actor_id: userId, action: actionName, entity_type: entityType,
      entity_id: entityId || null, metadata
    });
  };

  if (action === "bootstrap-admin") {
    const configuredEmail = (Deno.env.get("BOOTSTRAP_ADMIN_EMAIL") || "").trim().toLowerCase();
    if (!configuredEmail || email !== configuredEmail) {
      return json({ error: "This account is not authorized for initial administrator setup" }, 403);
    }
    const { data: authResult, error: authError } = await db.auth.admin.getUserById(userId);
    const authUser = authResult?.user;
    if (authError || !authUser || !authUser.email_confirmed_at ||
        String(authUser.email || "").toLowerCase() !== configuredEmail) {
      return json({ error: "Confirm the configured administrator email before setup" }, 403);
    }
    const { data: initialized, error } = await privateDb.rpc("bootstrap_first_admin", { p_user_id: userId });
    if (error) return json({ error: "Administrator bootstrap failed: " + error.message }, 500);
    if (!initialized) return json({ error: "An administrator already exists or this account is unavailable" }, 409);
    await audit("admin.first_account_bootstrapped", "user", userId);
    return json({ ok: true, role: "admin" });
  }

  if (action === "admin-overview") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const tables = ["profiles","website_projects","orders","payments","external_domains","hosting_subscriptions","developer_remittances"];
    const counts = await Promise.all(tables.map(async (table) => {
      const schema = ["profiles","website_projects"].includes(table) ? db : privateDb;
      const { count, error } = await schema.from(table).select("*", { count: "exact", head: true });
      return [table, error ? null : count];
    }));
    return json({ counts: Object.fromEntries(counts) });
  }

  if (action === "admin-grant-role") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const target = String(input.user_id || "");
    const role = String(input.role || "");
    if (!target || !["customer","developer","partner","admin"].includes(role)) return json({ error: "Invalid user or role" }, 400);
    const { error } = await db.from("user_roles").upsert({ user_id: target, role, granted_by: userId }, { onConflict: "user_id,role" });
    if (error) return json({ error: error.message }, 400);
    if(role==="partner"){
      const {data:profile}=await db.from("profiles").select("full_name,email").eq("id",target).maybeSingle();
      await privateDb.from("partner_profiles").upsert({id:target,display_name:profile?.full_name||profile?.email||"Partner",contact_email:profile?.email||null},{onConflict:"id"});
    }
    await audit("role.granted", "user", target, { role });
    return json({ ok: true });
  }

  if (action === "create-developer-invitation") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const inviteEmail = String(input.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail)) return json({ error: "A valid email is required" }, 400);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");
    const expires = new Date(Date.now()+7*24*60*60*1000).toISOString();
    const { data, error } = await privateDb.from("developer_invitations").insert({
      email: inviteEmail, token_hash: tokenHash, invited_by: userId, expires_at: expires
    }).select("id").single();
    if (error) return json({ error: error.message }, 400);
    await audit("developer.invitation_created","developer_invitation",data.id,{email:inviteEmail});
    return json({ invitation_id:data.id, token, expires_at:expires, note:"Share this one-time token securely. Email delivery is not configured." });
  }

  if (action === "accept-developer-invitation") {
    const token = String(input.token || "");
    if (!token || !email) return json({ error: "Invitation token and verified account email are required" }, 400);
    const { data: invitationAuth, error: invitationAuthError } = await db.auth.admin.getUserById(userId);
    if (invitationAuthError || !invitationAuth?.user?.email_confirmed_at ||
        String(invitationAuth.user.email || "").toLowerCase() !== email) {
      return json({ error: "Verify the invited email address before accepting this invitation" }, 403);
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");
    const { data: invite, error } = await privateDb.from("developer_invitations").select("*").eq("token_hash",tokenHash).eq("email",email).is("accepted_at",null).is("revoked_at",null).gt("expires_at",new Date().toISOString()).maybeSingle();
    if (error || !invite) return json({ error: "Invitation is invalid, expired, revoked or belongs to another email" }, 400);
    const { error: roleError } = await db.from("user_roles").upsert({user_id:userId,role:"developer",granted_by:invite.invited_by},{onConflict:"user_id,role"});
    if (roleError) return json({ error: roleError.message }, 400);
    const { error: updateError } = await privateDb.from("developer_invitations").update({accepted_at:new Date().toISOString()}).eq("id",invite.id).is("accepted_at",null);
    if (updateError) return json({ error:updateError.message }, 400);
    const fullName = String(ctx.userClaims?.user_metadata?.full_name || email.split("@")[0]);
    const slug = (fullName.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "developer") + "-" + userId.slice(0,6);
    await db.from("developer_profiles").upsert({id:userId,slug,display_name:fullName},{onConflict:"id"});
    await audit("developer.invitation_accepted","developer_invitation",invite.id);
    return json({ ok:true, role:"developer" });
  }

  if (action === "create-developer-agreement") {
    if (!isAdmin) return json({ error: "Administrator access required" }, 403);
    const developerId = String(input.developer_id || "");
    const kind = String(input.remittance_type || "");
    const value = Number(input.remittance_value);
    const currency = String(input.currency || "");
    if (!developerId || !["fixed","percentage"].includes(kind) || !Number.isFinite(value) || value<=0 || !["NGN","USD"].includes(currency)) return json({ error:"Invalid agreement details" },400);
    const { data: assigned } = await db.from("user_roles").select("role").eq("user_id",developerId).eq("role","developer").maybeSingle();
    if (!assigned) return json({ error:"The selected account is not an approved developer" },400);
    const { data,error } = await privateDb.from("developer_agreements").insert({
      developer_id:developerId,client_name:String(input.client_name||"").trim(),
      project_id:input.project_id||null,remittance_type:kind,remittance_value:value,
      currency,status:"active",agreed_at:new Date().toISOString()
    }).select("id").single();
    if (error) return json({error:error.message},400);
    await audit("developer.agreement_created","developer_agreement",data.id,{developer_id:developerId,currency});
    return json({ok:true,agreement_id:data.id});
  }

  if (action === "record-client-payment") {
    if (!isDeveloper) return json({error:"Developer access required"},403);
    const agreementId=String(input.agreement_id||"");
    const amount=Number(input.amount_minor);
    if(!agreementId||!Number.isSafeInteger(amount)||amount<=0)return json({error:"Valid agreement and amount_minor are required"},400);
    const {data:agreement,error:aerr}=await privateDb.from("developer_agreements").select("*").eq("id",agreementId).eq("developer_id",userId).eq("status","active").maybeSingle();
    if(aerr||!agreement)return json({error:"Active agreement not found"},404);
    if(input.currency!==agreement.currency)return json({error:"Payment currency must match the agreement"},400);
    const due=agreement.remittance_type==="fixed"?Math.round(Number(agreement.remittance_value)):Math.round(amount*Number(agreement.remittance_value)/100);
    const {data,error}=await privateDb.from("client_payment_records").insert({
      agreement_id:agreementId,developer_id:userId,amount_minor:amount,currency:agreement.currency,
      payment_reference:String(input.payment_reference||"").slice(0,160)||null,
      paid_at:input.paid_at||new Date().toISOString(),notes:String(input.notes||"").slice(0,1000)
    }).select("id").single();
    if(error)return json({error:error.message},400);
    await audit("developer.client_payment_recorded","client_payment_record",data.id,{amount_minor:amount,currency:agreement.currency,remittance_due_minor:due});
    return json({ok:true,payment_record_id:data.id,remittance_due_minor:due,currency:agreement.currency});
  }

  if (action === "submit-remittance") {
    if (!isDeveloper) return json({error:"Developer access required"},403);
    const recordId=String(input.payment_record_id||"");
    const amount=Number(input.amount_minor);
    const {data:record,error:rerr}=await privateDb.from("client_payment_records").select("*,developer_agreements(*)").eq("id",recordId).eq("developer_id",userId).maybeSingle();
    if(rerr||!record)return json({error:"Client payment record not found"},404);
    const agreement=record.developer_agreements;
    const due=agreement.remittance_type==="fixed"?Math.round(Number(agreement.remittance_value)):Math.round(Number(record.amount_minor)*Number(agreement.remittance_value)/100);
    if(!Number.isSafeInteger(amount)||amount!==due)return json({error:"Remittance must equal the amount required by the agreement",required_amount_minor:due,currency:record.currency},400);
    const {data,error}=await privateDb.from("developer_remittances").insert({
      agreement_id:record.agreement_id,payment_record_id:record.id,developer_id:userId,
      amount_minor:amount,currency:record.currency,payment_reference:String(input.payment_reference||"").slice(0,160)||null,
      evidence_path:input.evidence_path||null,status:"submitted"
    }).select("id").single();
    if(error)return json({error:error.message},400);
    await audit("developer.remittance_submitted","developer_remittance",data.id,{amount_minor:amount,currency:record.currency});
    return json({ok:true,remittance_id:data.id,status:"submitted"});
  }

  if (action === "confirm-remittance") {
    if (!isAdmin) return json({error:"Administrator access required"},403);
    const id=String(input.remittance_id||"");
    const decision=String(input.decision||"");
    if(!id||!["confirmed","rejected"].includes(decision))return json({error:"Invalid remittance decision"},400);
    const {data,error}=await privateDb.from("developer_remittances").update({
      status:decision,confirmed_by:userId,confirmed_at:new Date().toISOString()
    }).eq("id",id).eq("status","submitted").select("id,amount_minor,currency,developer_id").maybeSingle();
    if(error||!data)return json({error:error?.message||"Remittance is no longer pending"},400);
    await audit("admin.remittance_"+decision,"developer_remittance",id,{amount_minor:data.amount_minor,currency:data.currency});
    return json({ok:true,status:decision});
  }


  if (action === "create-partner-lead") {
    if (!roles.includes("partner")) return json({error:"Partner access required"},403);
    const business=String(input.business_name||"").trim();
    if(!business)return json({error:"Business name is required"},400);
    const {data,error}=await privateDb.from("partner_leads").insert({
      partner_id:userId,business_name:business,contact_name:String(input.contact_name||"").slice(0,160)||null,
      contact_phone:String(input.contact_phone||"").slice(0,40)||null,website_url:String(input.website_url||"").slice(0,500)||null,
      notes:String(input.notes||"").slice(0,2000)||null
    }).select("id,business_name,status,created_at").single();
    if(error)return json({error:error.message},400);
    await audit("partner.lead_created","partner_lead",data.id);
    return json({ok:true,lead:data});
  }

  if (action === "list-partner-leads") {
    if (!roles.includes("partner") && !isAdmin) return json({error:"Partner or administrator access required"},403);
    let query=privateDb.from("partner_leads").select("*").order("created_at",{ascending:false}).limit(100);
    if(!isAdmin)query=query.eq("partner_id",userId);
    const {data,error}=await query;
    if(error)return json({error:error.message},400);
    return json({leads:data||[]});
  }

  if (action === "update-partner-lead") {
    if (!isAdmin) return json({error:"Administrator access required"},403);
    const leadId=String(input.lead_id||"");
    const status=String(input.status||"");
    if(!leadId||!["new","contacted","qualified","converted","closed"].includes(status))return json({error:"Invalid lead status"},400);
    const {data,error}=await privateDb.from("partner_leads").update({status}).eq("id",leadId).select("id,status").maybeSingle();
    if(error||!data)return json({error:error?.message||"Lead not found"},404);
    await audit("admin.partner_lead_status_updated","partner_lead",leadId,{status});
    return json({ok:true,lead:data});
  }



  if (action === "deploy-website") {
    const projectId = String(input.project_id || "");
    const uploadId = String(input.upload_id || "");
    if (!projectId || !uploadId) return json({ error: "Project and ZIP upload are required" }, 400);
    const accountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID") || "";
    const apiToken = Deno.env.get("CLOUDFLARE_API_TOKEN") || "";
    if (!accountId || !apiToken) return json({ error: "Cloudflare deployment is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to Supabase Edge Function secrets." }, 503);

    const { data: project, error: projectError } = await db.from("website_projects")
      .select("id,owner_id,name,slug,cloudflare_project_id,pages_url")
      .eq("id", projectId).eq("owner_id", userId).maybeSingle();
    if (projectError || !project) return json({ error: "Project not found or access denied" }, 404);
    if (!/^[a-z0-9][a-z0-9-]{1,55}$/.test(project.slug) || ["www","api","admin","devpages","support","mail","ftp"].includes(project.slug))
      return json({ error: "This .pages.dev address is invalid or reserved" }, 400);

    const { data: upload, error: uploadError } = await privateDb.from("website_uploads")
      .select("id,project_id,uploaded_by,storage_path,original_filename,file_size_bytes,status")
      .eq("id", uploadId).eq("project_id", projectId).eq("uploaded_by", userId).maybeSingle();
    if (uploadError || !upload || upload.status !== "uploaded") return json({ error: "Registered ZIP upload not found or already processed" }, 404);

    const { data: active } = await privateDb.from("deployments").select("id")
      .eq("project_id", projectId).in("status", ["queued","uploading","building"]).limit(1).maybeSingle();
    if (active) return json({ error: "A deployment is already running for this website" }, 409);

    const { data: deployment, error: deploymentError } = await privateDb.from("deployments")
      .insert({ project_id: projectId, status: "uploading", started_at: new Date().toISOString() })
      .select("id").single();
    if (deploymentError || !deployment) return json({ error: deploymentError?.message || "Could not start deployment" }, 500);

    const cf = async (path: string, method: string, body?: unknown) => {
      const response = await fetch("https://api.cloudflare.com/client/v4" + path, {
        method, headers: { Authorization: "Bearer " + apiToken, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.success === false) throw new Error((payload.errors || []).map((e: any) => e.message).join("; ") || "Cloudflare API request failed (" + response.status + ")");
      return payload.result;
    };

    try {
      const { data: archive, error: storageError } = await db.storage.from("website-source-archives").download(upload.storage_path);
      if (storageError || !archive) throw new Error("Could not retrieve the private ZIP archive");
      if (archive.size > 52428800) throw new Error("ZIP archive exceeds 50 MB");
      const files = await unzipWebsite(new Uint8Array(await archive.arrayBuffer()));
      const manifest: Record<string,string> = {};
      const assets: Array<{ key:string; value:string; metadata:{contentType:string}; base64:boolean }> = [];
      for (const file of files) {
        const hash = String(md5(file.bytes));
        manifest[file.path] = hash;
        assets.push({ key:hash, value:base64Bytes(file.bytes), metadata:{contentType:contentTypeFor(file.path)}, base64:true });
      }

      let cfProject: any;
      try {
        cfProject = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug, "GET");
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!message.startsWith("CF:404:")) throw error;
        cfProject = await cf("/accounts/" + accountId + "/pages/projects", "POST", { name: project.slug, production_branch: "main" });
      }

      // Cloudflare requires a short-lived Pages upload JWT for asset-store operations.
      const uploadToken = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug + "/upload-token", "GET");
      if (!uploadToken?.jwt) throw new Error("Cloudflare did not return a Pages asset upload token");
      const assetRequest = async (path: string, body: unknown) => {
        const response = await fetch("https://api.cloudflare.com/client/v4" + path, {
          method: "POST",
          headers: { Authorization: "Bearer " + uploadToken.jwt, "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.success === false) {
          throw new Error("Cloudflare asset upload failed (" + response.status + "): " + ((payload.errors || []).map((e: any) => e.message).join("; ") || "Unknown asset API error"));
        }
        return payload.result;
      };
      const hashes = [...new Set(assets.map((asset) => asset.key))];
      const missing = await assetRequest("/pages/assets/check-missing", { hashes });
      const missingSet = new Set(Array.isArray(missing) ? missing : []);
      const toUpload = assets.filter((asset) => missingSet.has(asset.key));
      for (let i = 0; i < toUpload.length; i += 20) {
        await assetRequest("/pages/assets/upload", toUpload.slice(i, i + 20));
      }

      const form = new FormData();
      form.append("manifest", JSON.stringify(manifest));
      form.append("branch", "main");
      const deployed = await cf("/accounts/" + accountId + "/pages/projects/" + project.slug + "/deployments", "POST", form);
      const pagesUrl = String(cfProject.subdomain ? "https://" + cfProject.subdomain + ".pages.dev" : "https://" + project.slug + ".pages.dev");
      const deploymentUrl = String(deployed.url || pagesUrl);
      const { error: saveError } = await db.from("website_projects").update({
        cloudflare_project_id: cfProject.id || project.cloudflare_project_id, pages_url: pagesUrl
      }).eq("id", projectId).eq("owner_id", userId);
      if (saveError) throw new Error("Deployment succeeded but project metadata could not be saved: " + saveError.message);
      await privateDb.from("deployments").update({
        provider_deployment_id: deployed.id || null, status: "success", deployment_url: deploymentUrl,
        completed_at: new Date().toISOString(), error_summary: null
      }).eq("id", deployment.id);
      await privateDb.from("website_uploads").update({ status: "deployed" }).eq("id", upload.id);
      await audit("website.deployed", "website_project", projectId, { deployment_id: deployment.id, pages_url: pagesUrl });
      return json({ ok: true, deployment_id: deployment.id, pages_url: pagesUrl, deployment_url: deploymentUrl, files: files.length });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Deployment failed";
      await privateDb.from("deployments").update({
        status: "failed", error_summary: message.slice(0, 1000), completed_at: new Date().toISOString()
      }).eq("id", deployment.id);
      await privateDb.from("deployment_logs").insert({ deployment_id: deployment.id, severity: "error", message: message.slice(0, 1000) });
      return json({ error: message }, 502);
    }
  }

  if (action === "register-website-upload") {
    const projectId=String(input.project_id||"");
    const path=String(input.storage_path||"");
    const filename=String(input.original_filename||"");
    const size=Number(input.file_size_bytes);
    if(!projectId||!path.startsWith(userId+"/"+projectId+"/")||!filename.toLowerCase().endsWith(".zip")||!Number.isSafeInteger(size)||size<=0||size>52428800)
      return json({error:"Invalid upload metadata or ZIP exceeds the 50 MB limit"},400);
    const {data:project}=await db.from("website_projects").select("id,owner_id").eq("id",projectId).maybeSingle();
    if(!project||project.owner_id!==userId)return json({error:"Project not found"},404);
    const {data:archive,error:archiveError}=await db.storage.from("website-source-archives").download(path);\n    if(archiveError||!archive||archive.size!==size)return json({error:"Uploaded ZIP object is missing or its size does not match"},400);\n    const {data,error}=await privateDb.from("website_uploads").insert({
      project_id:projectId,uploaded_by:userId,storage_path:path,original_filename:filename,
      file_size_bytes:size,status:"uploaded"
    }).select("id,status").single();
    if(error)return json({error:error.message},400);
    await audit("website.zip_uploaded","website_upload",data.id,{project_id:projectId,file_size_bytes:size});
    return json({ok:true,upload_id:data.id,status:data.status,note:"ZIP stored privately and ready for deployment."});
  }

  return json({error:"Unknown action"},400);
});

Deno.serve(handler);
