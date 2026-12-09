-- ============================================================================
-- Local time, workstream 2: the phone's time zone, stored beside its push token
-- (plan docs/plans/2026-11-10-local-time-zone.md, decision 6: "A push names a time
-- in the RECIPIENT's zone. The phone tells the server its zone; with none on file
-- the push says ET, as today"; decision 7: nobody else can see it).
--
-- STAMP IS PROVISIONAL (range 20261223000000-9): the Orchestrator re-stamps before release.
--
-- WHAT IT DOES
--   push_tokens.time_zone text NULL: an IANA name such as 'America/Los_Angeles', written by
--   the phone with its token (apps/mobile/lib/pushTokenStore.ts). NULL = "no zone on file":
--   the server words times in Eastern with "ET" (supabase/functions/draft-order-notify).
--
-- THE CONSTRAINT IS SHAPE-ONLY ON PURPOSE (Orchestrator ruling, 2026-12-09)
--   A CHECK must be immutable. pg_timezone_names follows the server's tzdata, which
--   changes across Postgres upgrades and minor releases: a zone valid today that is
--   renamed or dropped later would make a pg_dump restore FAIL on that row, and would
--   make every later UPDATE of the row fail 23514 (an old build's token refresh would
--   lose its token write). So the DB checks the SHAPE (length and characters, which is
--   what keeps free text away from a formatter) and the SERVER checks the NAME: the
--   push code formats in a zone only when the runtime knows it, else Eastern
--   (_shared/local-time.ts pushZone). No function, so no grant surface and no proacl.
--
-- THE CROSS-BUILD CONTRACT (why the column is nullable and has no default)
--   * An OLD build (before this) upserts {user_id, token, updated_at}. PostgREST's upsert
--     (INSERT ... ON CONFLICT DO UPDATE) sets ONLY the columns in the payload, so a zone a
--     newer build stored survives an old build's token refresh. supabase/tests/
--     push_tokens_time_zone.pglite.test.ts proves it with that exact statement.
--   * A NEW build sends time_zone only when it could read the phone's zone; an unreadable
--     zone omits the key rather than writing NULL, so it never wipes a good stored zone.
--   * A malformed string is refused 23514; the phone then retries once WITHOUT time_zone so
--     the token always lands.
--
-- PRIVACY: a time zone is coarse location. It lives on the owner-only push_tokens row
-- (RLS: own row only, unchanged), is in no RPC or view a leaguemate can call, is not in
-- the supabase_realtime publication, and is deleted with the row (account deletion,
-- ON DELETE CASCADE). No grant changes: the table's existing policies cover the new column
-- (table-level grants), so this migration adds no column grant and no function.
-- ============================================================================

ALTER TABLE public.push_tokens
  ADD COLUMN IF NOT EXISTS time_zone text;

-- Shape of every IANA name the phone reports: letters, digits, '_', '+', '-', with '/' between
-- parts ('America/Argentina/Buenos_Aires', 'Etc/GMT+5', 'America/Port-au-Prince', 'EST5EDT').
-- At most 64 characters, so nothing long or free-form is stored.
ALTER TABLE public.push_tokens
  DROP CONSTRAINT IF EXISTS push_tokens_time_zone_shape;
ALTER TABLE public.push_tokens
  ADD CONSTRAINT push_tokens_time_zone_shape
  CHECK (
    time_zone IS NULL
    OR (char_length(time_zone) <= 64 AND time_zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$')
  );

COMMENT ON COLUMN public.push_tokens.time_zone IS
  'The phone''s IANA time zone, for wording a push in the recipient''s own time. NULL = none on file (the server says ET). Owner-only coarse location: never in a leaguemate-callable RPC. Shape-checked here; the name is checked by the server (supabase/functions/_shared/local-time.ts).';

-- Defence in depth, as 20261017000000 did: anon never reaches the table.
REVOKE ALL ON public.push_tokens FROM anon;
