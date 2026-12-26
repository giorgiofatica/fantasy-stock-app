/**
 * 20261221000000 (personal invites): each re-created function is its NEWEST source plus ONLY the changes the build
 * spec names (section 12: "the diff of each re-created function against the definition it replaced"). Static: the
 * migration files only. For each function, undoing exactly the listed changes gives the source body byte for byte,
 * and the source is the newest definition before this file.
 *
 *   deno test --frozen --allow-read --allow-env supabase/tests/personal_invites_bodies.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { migrationFiles, readMigration } from './full_chain.ts';

const MINE = '20261221000000_personal_invites.sql';

function slice(src: string, start: string, end: string): string {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`slice start not found: ${start}`);
  const j = src.indexOf(end, i);
  if (j < 0) throw new Error(`slice end not found: ${end}`);
  return src.slice(i, j + end.length);
}
const fnBody = async (file: string, head: string) => slice(await readMigration(file), head, '\n$$;');
function undo(body: string, pairs: [string, string][]): string {
  for (const [added, original] of pairs) {
    assertEquals(body.split(added).length - 1, 1, `expected change exactly once:\n${added}`);
    body = body.split(added).join(original);
  }
  return body;
}

const RECREATED: { fn: string; head: string; source: string; pairs: [string, string][] }[] = [
  {
    fn: '_renewal_invite_code', head: 'create or replace function public._renewal_invite_code(', source: '20261115000003_run_it_back_rpcs.sql',
    pairs: [
      // gen
      [`    exit when not exists (select 1 from public.leagues where invite_code = v_code)
          and not exists (select 1 from public.league_invites where code = v_code)
          and not exists (select 1 from public.league_member_invites where code = v_code);   -- 20261221000000
`, `    exit when not exists (select 1 from public.leagues where invite_code = v_code)
          and not exists (select 1 from public.league_invites where code = v_code);
`],
    ],
  },
  {
    fn: 'join_league_by_code', head: 'create or replace function join_league_by_code(', source: '20261128000000_reconfirm_clears_at_four.sql',
    pairs: [
      // join-declare
      [`  v_from_invite boolean := false;
  v_code        record;             -- 20261221000000: the resolver's answer
  v_from_member boolean := false;   -- 20261221000000: a member's code
  v_owner       uuid;               -- 20261221000000: that code's owner, read from its row (never from the caller)
`, `  v_from_invite boolean := false;
`],
      // join-resolve
      [`  -- 20261221000000: resolve code through the ONE resolver: leagues.invite_code FIRST, else a
  -- league_invites row of kind 'invite' (never a takeover code, 20261125000008), else a member's code.
  select * into v_code from public._join_code_resolve(p_code);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;
  if v_code.code_kind = 'invite' then
    select * into v_invite from league_invites where id = v_code.code_invite_id;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'invalid_code');
    end if;
    v_from_invite := true;
  elsif v_code.code_kind = 'member' then
    v_from_member := true;
    v_owner := v_code.code_owner_id;
  end if;
  select * into v_league from leagues where id = v_code.code_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;
`, `  -- resolve code: leagues.invite_code FIRST, else league_invites.code (mirrors client)
  select * into v_league from leagues where invite_code = p_code;
  if not found then
    select * into v_invite from league_invites where code = p_code
      and kind = 'invite';   -- 20261125000008: never a takeover code
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'invalid_code');
    end if;
    select * into v_league from leagues where id = v_invite.league_id;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'invalid_code');
    end if;
    v_from_invite := true;
  end if;
`],
      // join-owner-live
      [`  select * into v_league from leagues where id = v_league.id for update;

  -- 20261221000000: a member's code works only while its owner is a live member of THIS league,
  -- read here, under the lock, from the member list and from nowhere else (the code's row has no
  -- status). Otherwise the answer is exactly an unknown code's, and it comes FIRST under the lock so
  -- no later refusal (season_completed included) can tell a dead code from one that never existed.
  if v_from_member and not exists (select 1 from league_members m
                                    where m.league_id = v_league.id
                                      and lower(m.user_id) = lower(v_owner::text)
                                      and m.deleted_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;

`, `  select * into v_league from leagues where id = v_league.id for update;

`],
      // join-credit
      [`  insert into league_members (league_id, user_id, role)
  values (v_league.id, p_user_id, 'member');

  -- 20261221000000: a join through a member's code writes its credit in THIS transaction, NOT in an
  -- exception block: if the credit fails, the join fails and the membership rolls back with it
  -- (together or neither). It cannot raise unique_violation (its only unique key is an identity), so
  -- the handler at the end never reports a credit failure as 'already_member'. The joiner's text id
  -- goes through the test-then-cast helper; the CHECK inviter_id <> joiner_id backs up already_member.
  -- Only a real user earns a credit: a bot ('bot-...', not uuid-shaped, so _crest_uuid gives null) joins
  -- through a member's code and writes none, instead of failing joiner_id NOT NULL and rolling back.
  if v_from_member and public._crest_uuid(p_user_id) is not null then
    insert into public.league_invite_credits (league_id, joiner_id, inviter_id, source)
    values (v_league.id, public._crest_uuid(p_user_id), v_owner, 'member_code');
  end if;

`, `  insert into league_members (league_id, user_id, role)
  values (v_league.id, p_user_id, 'member');

`],
    ],
  },
  {
    fn: 'take_over_team', head: 'create or replace function public.take_over_team(', source: '20261125000006_take_over_team.sql',
    pairs: [
      // takeover-credit
      [`  update public.league_invites set status = 'accepted' where id = (v_chk ->> 'invite_id')::uuid;

  -- 20261221000000: a credit to the commissioner who MADE this takeover link: inviter_id of the
  -- invite row that was used (text: the test-then-cast helper), not the league's commissioner now
  -- (the role may have moved since). Only for a live account that is not the new manager: a link
  -- whose maker is gone writes no credit, and the takeover still succeeds. In the takeover's
  -- transaction and not swallowed (the build spec's recommendation, section 4c).
  insert into public.league_invite_credits (league_id, joiner_id, inviter_id, source)
  select v_lg, p_user_id, x.inviter, 'takeover'
    from (select public._crest_uuid(i.inviter_id) as inviter
            from public.league_invites i where i.id = (v_chk ->> 'invite_id')::uuid) x
   where x.inviter is not null
     and x.inviter <> p_user_id
     and exists (select 1 from public.user_profiles p where p.id = x.inviter)
     and not exists (select 1 from public.account_deletions d where d.user_id = x.inviter);

`, `  update public.league_invites set status = 'accepted' where id = (v_chk ->> 'invite_id')::uuid;

`],
    ],
  },
  {
    fn: 'invite_preview_lookup', head: 'create or replace function public.invite_preview_lookup(', source: '20261125000008_takeover_codes_not_join_codes.sql',
    pairs: [
      // preview-cuuid
      [`  -- 20261221000000: c_uuid removed; its one use (the commissioner's uuid cast) is gone.
`, `  c_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
`],
      // preview-declare
      [`  v_found  boolean := false;
  v_inviter text;
  v_res    record;   -- 20261221000000: the resolver's answer
  v_owner  uuid;     -- 20261221000000: a member's code: its owner, the one person this page may name
`, `  v_found  boolean := false;
  v_inviter text;
`],
      // preview-resolve
      [`  -- Resolve the code: leagues.invite_code first, else a PENDING, unexpired league_invites.code, else a member's
  -- code whose owner is a live member (20261221000000: through the one resolver join_league_by_code uses). A
  -- malformed code skips the lookup and is a miss. A dead member's code is a miss too, counted the same way.
  if v_code ~ '^[A-Z0-9]{4,12}$' then
    select * into v_res from public._join_code_resolve(v_code);
    if found then
      if v_res.code_kind = 'league' then
        select * into v_league from public.leagues where id = v_res.code_league_id;
        v_found := found;
      elsif v_res.code_kind = 'invite' then
        select * into v_invite from public.league_invites
         where id = v_res.code_invite_id and status = 'pending' and (expires_at is null or expires_at > now())
           and kind = 'invite';   -- 20261125000008: a takeover code is a MISS here
        if found then
          select * into v_league from public.leagues where id = v_invite.league_id;
          v_found := found;
        end if;
      elsif v_res.code_kind = 'member'
            and exists (select 1 from public.league_members m
                         where m.league_id = v_res.code_league_id
                           and lower(m.user_id) = lower(v_res.code_owner_id::text)
                           and m.deleted_at is null) then
        select * into v_league from public.leagues where id = v_res.code_league_id;
        v_found := found;
        v_owner := v_res.code_owner_id;
      end if;
    end if;
  end if;
`, `  -- Resolve the code: leagues.invite_code first, else a PENDING, unexpired league_invites.code (the same
  -- order join_league_by_code uses). A malformed code skips the lookup and is a miss.
  if v_code ~ '^[A-Z0-9]{4,12}$' then
    select * into v_league from public.leagues where invite_code = v_code;
    v_found := found;
    if not v_found then
      select * into v_invite from public.league_invites
       where code = v_code and status = 'pending' and (expires_at is null or expires_at > now())
         and kind = 'invite';   -- 20261125000008: a takeover code is a MISS here
      if found then
        select * into v_league from public.leagues where id = v_invite.league_id;
        v_found := found;
      end if;
    end if;
  end if;
`],
      // preview-inviter
      [`  -- 20261221000000: the INVITER only: the owner's username for a member's code (nothing else of the profile),
  -- blank treated as none. A league's own code or an old invite row has no known sender: null, never the
  -- commissioner (PRODUCT_RULES, "the inviter only, nobody else").
  if v_owner is not null then
    select nullif(btrim(p.username), '') into v_inviter
      from public.user_profiles p where p.id = v_owner;
  end if;
`, `  -- The commissioner's username ONLY (nothing else of the profile), blank treated as none. commissioner_id is
  -- text (bots are 'bot-N'), so the uuid cast is guarded.
  if v_league.commissioner_id ~* c_uuid then
    select nullif(btrim(p.username), '') into v_inviter
      from public.user_profiles p where p.id = v_league.commissioner_id::uuid;
  end if;
`],
    ],
  },
  {
    fn: 'crest_award_sweep', head: 'create or replace function public.crest_award_sweep(', source: '20261216000004_crests_enqueue_and_sweep.sql',
    pairs: [
      // sweep-declare
      [`  v_stopped  boolean := false;
  v_recruiter jsonb;      -- 20261221000000: the Recruiter step's report
  v_recruits  int := 0;   -- 20261221000000
`, `  v_stopped  boolean := false;
`],
      // sweep-step
      [`  get diagnostics v_worn = row_count;

  -- 2b. 20261221000000: Recruiter (friend_joined), from the CREDITS, not from leagues: so it reaches a
  -- league that has not drafted, a league deleted since, and a friend who has left. Every inviter of at
  -- least one credit who is not deleting their account and does not hold it, while the crest is
  -- awardable (the one switch, held in supabase/migrations/deferred/). The whole expected set is compared
  -- with holdings on every run, so a missed award heals on the next one. The holding's league columns come
  -- from the inviter's EARLIEST credit when its league still exists, else null. Its own exception block:
  -- an error here never stops the leagues' awards below, and is reported, never silent.
  begin
    insert into public.crest_holdings (user_id, crest_id, source, earned_at, league_id, league_name, season_number)
    select c.inviter_id, 'friend_joined', 'award', now(), l.id, l.name, l.season_number
      from (select distinct on (k.inviter_id) k.inviter_id, k.league_id
              from public.league_invite_credits k
             order by k.inviter_id, k.created_at, k.id) c
      left join public.leagues l on l.id = c.league_id
     where exists (select 1 from public.crests r where r.id = 'friend_joined' and r.awardable)
       and not exists (select 1 from public.account_deletions d where d.user_id = c.inviter_id)
       and not exists (select 1 from public.crest_holdings h where h.user_id = c.inviter_id and h.crest_id = 'friend_joined')
    on conflict (user_id, crest_id) do nothing;
    get diagnostics v_recruits = row_count;
    v_recruiter := jsonb_build_object('given', v_recruits);
  exception when others then
    v_recruiter := jsonb_build_object('error', sqlstate);
    raise warning 'crest_award_sweep: recruiter step failed (%): %', sqlstate, sqlerrm;
  end;

`, `  get diagnostics v_worn = row_count;

`],
      // sweep-return
      [`                            'standard_topped_up', v_topped, 'standard_worn', v_worn,
                            'recruiter', v_recruiter);   -- 20261221000000
`, `                            'standard_topped_up', v_topped, 'standard_worn', v_worn);
`],
    ],
  },
];

for (const r of RECREATED) {
  Deno.test(`${MINE}: ${r.fn} is ${r.source} plus only the marked changes`, async () => {
    const mine = await fnBody(MINE, r.head);
    assertEquals(undo(mine, r.pairs), await fnBody(r.source, r.head));
    // every changed line is marked
    for (const [added] of r.pairs) assert(added.includes('20261221000000') || added.trim() === '', `unmarked change:\n${added}`);
  });
}

// Later files that re-create one of these again, on purpose. 20270102000000 (Navy crest) changes only the
// sweep's step 2; crests_standard_navy.pglite.test.ts diffs its body against this file's.
const LATER: Record<string, string[]> = { crest_award_sweep: ['20270102000000_standard_crest_navy.sql'] };

Deno.test(`${MINE}: each source is the newest definition before this file, and only the listed files are later`, async () => {
  const files = await migrationFiles();
  for (const r of RECREATED) {
    const re = new RegExp('create or replace function (public\\.)?' + r.fn + '\\(');
    const definers: string[] = [];
    for (const f of files) if (re.test(await readMigration(f))) definers.push(f);
    const at = definers.indexOf(MINE);
    assertEquals(definers.slice(at - 1), [r.source, MINE, ...(LATER[r.fn] ?? [])], r.fn);
  }
});
