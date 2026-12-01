-- Payment accounts shown on quotations and invoices (1 Dec 2026).
-- Naira documents show every account in "ngn"; US dollar and other foreign-currency documents show every account in "foreign".
alter table public.profile add column if not exists payment_accounts jsonb;

update public.profile set payment_accounts = jsonb_build_object(
  'ngn', jsonb_build_array(
    jsonb_build_object('bank','TAJBank','account_name','THERESIDENTBOOKKEEPER LTD','account_number','0017717802','currency','NGN'),
    jsonb_build_object('bank','Kredi Money MFB (Raenest)','account_name','Raenest/ Theresidentbookkeeper Ltd','account_number','1870649361','currency','NGN')
  ),
  'foreign', jsonb_build_array(
    jsonb_build_object('bank','TAJBank (US dollar domiciliary account)','account_name','THERESIDENTBOOKKEEPER LTD','account_number','0017717792','currency','USD',
      'note','For US dollar transfers. Contact us for SWIFT and correspondent bank details for international wires.'),
    jsonb_build_object('bank','Lead Bank (Raenest)','account_name','Theresidentbookkeeper Ltd','account_number','216969267789','currency','USD',
      'routing_number','101019644','account_type','Checking','bank_address','1801 Main St, Kansas City, MO 64108, USA')
  )
), updated_at = now()
where id = (select id from public.profile order by updated_at desc limit 1);

create or replace function public.trb_business_card() returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object('business_name',business_name,'address',address,'phone',phone,'email',email,'tin',tin,
    'bank_name',bank_name,'account_name',account_name,'account_number',account_number,
    'usd_bank_name',usd_bank_name,'usd_account_name',usd_account_name,'usd_account_number',usd_account_number,
    'usd_routing_number',usd_routing_number,'usd_account_type',usd_account_type,'usd_bank_address',usd_bank_address,
    'payment_accounts',payment_accounts)
  from public.profile order by updated_at desc limit 1
$$;
