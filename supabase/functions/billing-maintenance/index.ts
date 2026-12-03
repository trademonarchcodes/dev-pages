import { createClient } from "npm:@supabase/supabase-js@2.55.0";

const reply = (body: unknown, status=200) => Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async (req:Request)=>{
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  const url=Deno.env.get("SUPABASE_URL")||"";
  const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
  if(!url||!key)return reply({error:"Billing maintenance is not configured"},503);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const priv=db.schema("private");
  const expected=Deno.env.get("BILLING_CRON_SECRET")||"";
  const supplied=req.headers.get("x-devpages-cron-secret")||"";
  let authorized=false;
  if(expected.length>=32&&supplied.length===expected.length&&crypto.subtle){
    const a=new TextEncoder().encode(expected),b=new TextEncoder().encode(supplied);
    let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
    authorized=diff===0;
  }
  if(!authorized){
    const {data,error}=await priv.rpc("verify_billing_cron_secret",{p_supplied:supplied});
    authorized=!error&&data===true;
  }
  if(!authorized)return reply({error:"Unauthorized"},401);
  const now=new Date();
  const graceEnd=new Date(now.getTime()+7*86400000).toISOString();
  const {data:due,error:dueError}=await priv.from("hosting_subscriptions").select("id,customer_id,project_id").eq("status","active").not("current_period_end","is",null).lte("current_period_end",now.toISOString());
  if(dueError)return reply({error:"Could not identify subscriptions due for renewal"},500);
  let entered=0;
  for(const sub of due||[]){
    const {data:updated,error}=await priv.from("hosting_subscriptions").update({status:"grace_period",grace_started_at:now.toISOString(),grace_ends_at:graceEnd}).eq("id",sub.id).eq("status","active").select("id").maybeSingle();
    if(error)return reply({error:"Could not start a grace period"},500);
    if(updated){entered++;await db.from("notifications").insert({user_id:sub.customer_id,title:"Hosting renewal due",body:"Your hosting period has ended. Renew within 7 days to avoid website suspension.",channel:"in_app"});}
  }
  const {data:expired,error:expiredError}=await priv.from("hosting_subscriptions")
    .select("id,customer_id,project_id").eq("status","grace_period")
    .not("grace_ends_at","is",null).lte("grace_ends_at",now.toISOString());
  if(expiredError)return reply({error:"Could not identify expired grace periods"},500);
  let suspended=0;
  let domainsDisconnected=0;
  for(const sub of expired||[]){
    try {
      if(sub.project_id){
        const {data:project,error:projectError}=await db.from("website_projects").select("id,slug").eq("id",sub.project_id).maybeSingle();
        if(projectError||!project?.slug)throw new Error("Could not identify the Cloudflare Pages project.");
        const {data:domains,error:domainsError}=await priv.from("external_domains")
          .select("id,domain_name,status,cloudflare_domain_status,cloudflare_domain_id")
          .eq("project_id",sub.project_id).is("subscription_disconnected_at",null)
          .not("cloudflare_domain_id","is",null);
        if(domainsError)throw new Error("Could not load connected custom domains.");
        for(const domain of domains||[]){
          const hostname=String(domain.domain_name||"").toLowerCase();
          if(!hostname)continue;
          const accountId=Deno.env.get("CLOUDFLARE_ACCOUNT_ID")||"";
          const token=Deno.env.get("CLOUDFLARE_API_TOKEN")||"";
          if(!accountId||!token)throw new Error("Cloudflare Pages domain management is not configured.");
          const endpoint="https://api.cloudflare.com/client/v4/accounts/"+encodeURIComponent(accountId)+
            "/pages/projects/"+encodeURIComponent(project.slug)+"/domains/"+encodeURIComponent(hostname);
          const response=await fetch(endpoint,{method:"DELETE",headers:{Authorization:"Bearer "+token}});
          const payload=await response.json().catch(()=>({}));
          if(!response.ok&&response.status!==404)throw new Error(String(payload?.errors?.[0]?.message||"Cloudflare could not disconnect "+hostname));
          const {error:saveError}=await priv.from("external_domains").update({
            subscription_disconnected_at:now.toISOString(),
            subscription_previous_status:domain.status,
            subscription_previous_cloudflare_domain_status:domain.cloudflare_domain_status,
            status:"dns_pending",cloudflare_domain_status:"deactivated",cloudflare_domain_id:null
          }).eq("id",domain.id);
          if(saveError)throw new Error("Could not save the disconnected domain state.");
          domainsDisconnected++;
        }
      }
      const {data:updated,error:updateError}=await priv.from("hosting_subscriptions")
        .update({status:"suspended",suspended_at:now.toISOString()})
        .eq("id",sub.id).eq("status","grace_period").select("id").maybeSingle();
      if(updateError)throw new Error("Could not suspend the expired subscription.");
      if(updated){
        suspended++;
        await db.from("notifications").insert({
          user_id:sub.customer_id,title:"Custom domain disconnected",
          body:"Your 7-day renewal grace period has ended. Your custom domain has been disconnected from this website. Your website files and its .pages.dev address remain available. Pay to reconnect automatically.",
          channel:"in_app"
        });
      }
    } catch(error) {
      return reply({error:error instanceof Error?error.message:"Could not disconnect expired subscription domains. The subscription remains in grace period."},502);
    }
  }
  const cutoff=new Date(now.getTime()-7*86400000).toISOString();
  const {data:stale,error:staleError}=await priv.from("hosting_subscriptions").select("id").eq("status","pending").lt("created_at",cutoff);
  if(staleError)return reply({error:"Could not identify abandoned subscriptions"},500);
  for(const sub of stale||[])await priv.from("hosting_subscriptions").update({status:"cancelled",cancelled_at:now.toISOString()}).eq("id",sub.id).eq("status","pending");
  return reply({ok:true,entered_grace:entered,suspended,domains_disconnected:domainsDisconnected,expired_pending_cancelled:(stale||[]).length,ran_at:now.toISOString()});
});
