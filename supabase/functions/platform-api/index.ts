import { withSupabase } from "npm:@supabase/server@1.10.0";

type Context = {
  supabase: any;
  supabaseAdmin: any;
  userClaims: { sub?: string; email?: string; user_metadata?: { full_name?: string }; [key: string]: unknown } | null;
};

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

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


  if (action === "register-website-upload") {
    const projectId=String(input.project_id||"");
    const path=String(input.storage_path||"");
    const filename=String(input.original_filename||"");
    const size=Number(input.file_size_bytes);
    if(!projectId||!path.startsWith(userId+"/"+projectId+"/")||!filename.toLowerCase().endsWith(".zip")||!Number.isSafeInteger(size)||size<=0||size>52428800)
      return json({error:"Invalid upload metadata or ZIP exceeds the 50 MB limit"},400);
    const {data:project}=await db.from("website_projects").select("id,owner_id").eq("id",projectId).maybeSingle();
    if(!project||project.owner_id!==userId)return json({error:"Project not found"},404);
    const {data,error}=await privateDb.from("website_uploads").insert({
      project_id:projectId,uploaded_by:userId,storage_path:path,original_filename:filename,
      file_size_bytes:size,status:"uploaded"
    }).select("id,status").single();
    if(error)return json({error:error.message},400);
    await audit("website.zip_uploaded","website_upload",data.id,{project_id:projectId,file_size_bytes:size});
    return json({ok:true,upload_id:data.id,status:data.status,note:"Stored securely. Archive scanning and Cloudflare deployment are not yet connected."});
  }

  return json({error:"Unknown action"},400);
});

Deno.serve(handler);
