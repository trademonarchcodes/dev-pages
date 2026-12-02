import { createClient } from "npm:@supabase/supabase-js@2.55.0";

const reply = (body: unknown, status=200) => Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async (req:Request)=>{
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  const expected=Deno.env.get("BILLING_CRON_SECRET")||"";
  const supplied=req.headers.get("x-devpages-cron-secret")||"";
  if(expected.length<32||supplied.length!==expected.length||!crypto.subtle) return reply({error:"Unauthorized"},401);
  const a=new TextEncoder().encode(expected),b=new TextEncoder().encode(supplied);
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
  if(diff!==0)return reply({error:"Unauthorized"},401);

  const url=Deno.env.get("SUPABASE_URL")||"";
  const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
  if(!url||!key)return reply({error:"Billing maintenance is not configured"},503);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const priv=db.schema("private");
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
  const {data:expired,error:expiredError}=await priv.from("hosting_subscriptions").select("id,customer_id,project_id").eq("status","grace_period").not("grace_ends_at","is",null).lte("grace_ends_at",now.toISOString());
  if(expiredError)return reply({error:"Could not identify expired grace periods"},500);
  let suspended=0;
  for(const sub of expired||[]){
    const {data:updated,error}=await priv.from("hosting_subscriptions").update({status:"suspended",suspended_at:now.toISOString()}).eq("id",sub.id).eq("status","grace_period").select("id").maybeSingle();
    if(error)return reply({error:"Could not suspend an expired subscription"},500);
    if(updated){
      suspended++;
      if(sub.project_id)await db.from("website_projects").update({status:"suspended"}).eq("id",sub.project_id);
      await db.from("notifications").insert({user_id:sub.customer_id,title:"Website hosting suspended",body:"Your 7-day renewal grace period has ended. Your website data is retained. Complete payment to restore hosting.",channel:"in_app"});
    }
  }
  const cutoff=new Date(now.getTime()-7*86400000).toISOString();
  const {data:stale,error:staleError}=await priv.from("hosting_subscriptions").select("id").eq("status","pending").lt("created_at",cutoff);
  if(staleError)return reply({error:"Could not identify abandoned subscriptions"},500);
  for(const sub of stale||[])await priv.from("hosting_subscriptions").update({status:"cancelled",cancelled_at:now.toISOString()}).eq("id",sub.id).eq("status","pending");
  return reply({ok:true,entered_grace:entered,suspended,expired_pending_cancelled:(stale||[]).length,ran_at:now.toISOString()});
});
