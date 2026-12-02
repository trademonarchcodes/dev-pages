insert into private.financial_accounts(code,name,currency,account_type,active) values
 ('OPERATING_EXPENSE','Operating expenses','NGN','expense',true),
 ('SOFTWARE_EXPENSE','Software and tools expenses','NGN','expense',true),
 ('MARKETING_EXPENSE','Marketing expenses','NGN','expense',true),
 ('OTHER_REVENUE','Other revenue','NGN','revenue',true),
 ('OPERATING_EXPENSE','Operating expenses','USD','expense',true),
 ('SOFTWARE_EXPENSE','Software and tools expenses','USD','expense',true),
 ('MARKETING_EXPENSE','Marketing expenses','USD','expense',true),
 ('OTHER_REVENUE','Other revenue','USD','revenue',true)
on conflict (code,currency) do update set name=excluded.name,account_type=excluded.account_type,active=true;