import { requireAdmin, json } from "../../_lib/admin.js";
import { getCloudflareAccessToken } from "../../_lib/billing.js";

const SLOT_LIMIT=100;

export async function onRequestGet({request,env}) {
  const admin=await requireAdmin(request,env);
  if(!admin)return json({error:"Administrator access required."},403);
  if(!env.DB)return json({error:"Admin data store is unavailable."},503);
  try {
    const [customers,websites,payments,revenue,active,suspended,expiring,pending,devcloud,usage,recent,activity,websiteRows,domainOrders]=await Promise.all([
      env.DB.prepare("SELECT COUNT(DISTINCT user_id) AS total FROM managed_domains WHERE deleted_at IS NULL").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM managed_domains WHERE deleted_at IS NULL").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM domain_payments WHERE status='success' AND payment_origin='paystack'").first(),
      env.DB.prepare("SELECT COALESCE(SUM(amount_kobo),0) AS total FROM domain_payments WHERE status='success' AND payment_origin='paystack'").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM managed_domains WHERE deleted_at IS NULL AND status='active'").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM managed_domains WHERE deleted_at IS NULL AND status='suspended'").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM managed_domains WHERE deleted_at IS NULL AND status='active' AND expires_at IS NOT NULL AND datetime(expires_at)<=datetime('now','+7 days')").first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM domain_payments WHERE status='pending'").first(),
      env.DB.prepare("SELECT id,label,account_id,status,is_default,source,created_at FROM devcloud_accounts ORDER BY created_at ASC").all(),
      env.DB.prepare("SELECT cloudflare_account_id,COUNT(*) AS used FROM managed_domains WHERE cloudflare_account_id IS NOT NULL AND deleted_at IS NULL GROUP BY cloudflare_account_id").all(),
      env.DB.prepare("SELECT p.reference,p.user_id,p.domain_id,p.purpose,p.amount_kobo,p.currency,p.status,p.paid_at,p.created_at,d.hostname FROM domain_payments p LEFT JOIN managed_domains d ON d.id=p.domain_id WHERE p.payment_origin='paystack' ORDER BY p.created_at DESC LIMIT 200").all(),
      env.DB.prepare("SELECT admin_email,action,details_json,created_at FROM admin_activity ORDER BY created_at DESC LIMIT 50").all(),
      env.DB.prepare("SELECT id,user_id,project_name,hostname,status,cloudflare_account_id,expires_at,created_at,activated_at,deleted_at FROM managed_domains ORDER BY created_at DESC LIMIT 500").all(),
      env.DB.prepare("SELECT id,user_id,domain_name,status,registration_status,dns_status,customer_amount_kobo,currency,paystack_reference,created_at,paid_at,registrar_order_id FROM domain_orders ORDER BY created_at DESC LIMIT 200").all()
    ]);
    let settlements=[];
    if(env.PAYSTACK_SECRET_KEY) {
      try {
        const payoutResponse=await fetch("https://api.paystack.co/settlement?perPage=50",{headers:{Authorization:"Bearer "+env.PAYSTACK_SECRET_KEY,Accept:"application/json"}});
        const payoutData=await payoutResponse.json();
        if(payoutResponse.ok&&payoutData.status)settlements=(payoutData.data||[]).map(s=>({id:s.id,status:s.status,total_amount:s.total_amount,settlement_date:s.settlement_date,created_at:s.createdAt||s.created_at,currency:s.currency||"NGN"}));
      } catch {}
    }
    const accounts=devcloud.results||[];
    const platformAccount=env.CF_API_TOKEN?{id:"platform-default",label:"DevCloud 1",account_id:"94f36f03ea5e3bdba6ca60c32b024936",status:"active",is_default:1,source:"environment",created_at:null}:null;
    if(platformAccount&&!accounts.some(x=>x.account_id===platformAccount.account_id))accounts.unshift(platformAccount);
    // Capacity is account-wide in Cloudflare Pages, not just the number of
    // DEVPAGES database rows. Count every project, including DEVPAGES itself.
    const devcloudWithCapacity=await Promise.all(accounts.map(async a=>{
      try {
        const {tokens}=await getCloudflareAccessToken(env,admin.id,a.account_id);
        const response=await fetch(
          "https://api.cloudflare.com/client/v4/accounts/"+encodeURIComponent(a.account_id)+"/pages/projects?per_page=1",
          {headers:{Authorization:"Bearer "+tokens.access_token,Accept:"application/json"}}
        );
        const payload=await response.json().catch(()=>({}));
        const total=Number(payload.result_info?.total_count);
        if(!response.ok||!payload.success||!Number.isFinite(total)) {
          return {...a,slot_limit:SLOT_LIMIT,slots_used:null,slots_left:null,capacity_percent:null,capacity_status:"unavailable"};
        }
        return {...a,slot_limit:SLOT_LIMIT,slots_used:total,slots_left:Math.max(0,SLOT_LIMIT-total),capacity_percent:Math.min(100,Math.round(total/SLOT_LIMIT*100)),capacity_status:"live"};
      } catch {
        return {...a,slot_limit:SLOT_LIMIT,slots_used:null,slots_left:null,capacity_percent:null,capacity_status:"unavailable"};
      }
    }));
    return json({
      admin:{email:admin.email},
      stats:{
        customers:customers?.total||0,websites:(websites?.total||0)+1,managed_websites:websites?.total||0,platform_websites:1,
        successful_payments:payments?.total||0,revenue_kobo:revenue?.total||0,
        active_websites:(active?.total||0)+1,managed_active_websites:active?.total||0,suspended_websites:suspended?.total||0,
        expiring_soon:expiring?.total||0,pending_payments:pending?.total||0
      },
      devcloud:devcloudWithCapacity,payments:recent.results||[],
      websites:websiteRows.results||[],domain_orders:domainOrders.results||[],settlements,activity:activity.results||[]
    });
  } catch(error) {
    return json({error:"Could not load administrator overview."},500);
  }
}
