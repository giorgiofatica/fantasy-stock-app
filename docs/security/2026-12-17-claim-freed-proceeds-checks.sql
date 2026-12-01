-- Checks for 20261217000000_claim_names_freed_proceeds.sql. READ-ONLY: SELECTs only, safe at any hour.
-- Run in the Supabase SQL editor (as postgres). Each query says what PASS looks like.
-- supabase/tests/claim_freed_proceeds.pglite.test.ts runs every query here against the migrated chain.

-- PRE-PUSH: the migration is not applied yet. PASS = zero rows.
select version from supabase_migrations.schema_migrations where version = '20261217000000';

-- A. The four functions, each ACL exactly. PASS = zero rows (a row is a function whose ACL, definer
--    flag or search_path is not as intended, or that is missing; a leftover 3-argument place_claim
--    shows as a row with want_acl NULL).
with want(sig, acl, secdef) as (values
  ('_claims_open_proceeds(uuid,text)',   '{postgres=X/postgres}',                          false),
  ('place_claim(uuid,text,text,uuid)',   '{postgres=X/postgres,authenticated=X/postgres}', true),
  ('claims_run_state(uuid,date)',        '{postgres=X/postgres,service_role=X/postgres}',  true),
  ('commit_claims_run(uuid,date,jsonb)', '{postgres=X/postgres,service_role=X/postgres}',  true)
), have as (
  select p.proname || '(' || replace(oidvectortypes(p.proargtypes), ', ', ',') || ')' as sig,
         p.proacl::text as acl, p.prosecdef as secdef, p.proconfig::text as cfg
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('_claims_open_proceeds', 'place_claim', 'claims_run_state', 'commit_claims_run')
)
select coalesce(w.sig, h.sig) as sig, w.acl as want_acl, h.acl as have_acl, w.secdef as want_secdef, h.secdef as have_secdef, h.cfg
  from want w full join have h on h.sig = w.sig
 where w.sig is null or h.sig is null or h.acl is distinct from w.acl or h.secdef is distinct from w.secdef
    or h.cfg is distinct from '{"search_path=public, pg_temp"}';

-- B. The column and its CHECK. PASS = one row: uuid | YES | true | 0.
select c.data_type, c.is_nullable,
       exists (select 1 from pg_constraint k where k.conname = 'claims_proceeds_shape' and k.conrelid = 'public.claims'::regclass) as shape_check,
       (select count(*)::int from pg_constraint k
         where k.conrelid = 'public.claims'::regclass and k.contype = 'f'
           and k.conkey @> array[(select attnum from pg_attribute where attrelid = 'public.claims'::regclass and attname = 'proceeds_trade_id')]) as foreign_keys
  from information_schema.columns c
 where c.table_schema = 'public' and c.table_name = 'claims' and c.column_name = 'proceeds_trade_id';

-- C. The deployed bodies are this migration's (each carries its marker). PASS = four rows, all true.
select p.proname, position('20261217000000' in p.prosrc) > 0 as has_marker
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('place_claim', 'claims_run_state', 'commit_claims_run')
union all
select 'commit_claims_run: void_ledger check', position('void_ledger' in p.prosrc) > 0
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'commit_claims_run'
 order by 1;

-- D. No claim names proceeds that are not a SELL of the same manager in the same league. PASS = zero rows.
--    (Placement checks this; a row here means a write path skipped place_claim.)
select c.id, c.league_id, c.user_id, c.proceeds_trade_id
  from public.claims c
 where c.proceeds_trade_id is not null
   and not exists (select 1 from public.trades t
                    where t.id = c.proceeds_trade_id and t.league_id = c.league_id
                      and t.user_id::text = c.user_id and t.action = 'sell');
