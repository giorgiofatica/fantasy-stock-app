-- The claims_run cron also posts while claims wait (20270103000000; plan section 5).
--
-- 20261211000001's command with one change: the guard is `due` OR `waiting`. Every minute, the key from
-- the vault, timeout 180000 ms, as before. pg_cron runs the new command from its next minute.
--
-- Until a claims-run that can make a claim wait is deployed, `waiting` holds only a claim whose placing
-- raced its league's run (today it sits until the close). The claims-run in prod answers such a post
-- "no claims due" and writes nothing for the league.
--
-- HUMAN ACTIONS: pushed with 20270103000000 (its header says when).
select cron.unschedule('claims_run')
 where exists (select 1 from cron.job where jobname = 'claims_run');

select cron.schedule(
  'claims_run',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/claims-run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_apikey' limit 1)
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 180000
  )
  where exists (select 1 from public.claims_run_day() d
                 where (d ->> 'open')::boolean
                   and (jsonb_array_length(d -> 'due') > 0 or jsonb_array_length(d -> 'waiting') > 0));
  $$
);
