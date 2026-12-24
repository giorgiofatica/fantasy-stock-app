/**
 * Who can do what (not a test): P1 to P4 of docs/testing/RUBRIC.md, checked by trying every door there is.
 *
 * The doors are read from the database, not listed here: every table and view of the public schema, and every
 * function the app's own roles may call. A door added tomorrow is tried tomorrow. Two lists cannot be read from
 * the database, so they are written out, and a door missing from one is a finding (`RUN`): what to send to each
 * function (`argFor`), and what to send to each edge function (`EDGE`).
 *
 * Each try through the database runs as that person (their role, their claims, the row rules in force) inside a
 * transaction that is always undone, so one season can try thousands of doors and play on.
 *
 * A refusal proves nothing if the door is shut for everyone, or if there is nothing behind it. So a door counts as
 * checked only when somebody who may use it gets something from it at that same moment.
 */
import { SUPABASE_URL, type World } from './world.ts';
import type { Rubric } from './rubric_checks.ts';
import { clock } from './boot.ts';
import { PUBLISHABLE, userToken } from './harness.ts';
import { COMMISSIONERS, EDGE, FOOTPRINTS, LENT, NOBODY, OWNER, OWN_WRITES, UUID, altered, argFor, changesOf, endingOf, isAbout, leaks, marksOf, ownerOf, secretsOf, trespass, triers, type Actor, type Ask, type Change, type Row, type Scene, turnedAway } from './access_rules.ts';

// ── the doors ────────────────────────────────────────────────────────────────────────────────

type Role = 'anon' | 'authenticated';
/** Arguments that name a league or a person, or something a person has. */
const ABOUT = /^(p_)?(league_id|user_ids?|seat_user_id|candidates|username|crest_ids?)$/;
interface Col { name: string; type: string; sel: Record<Role, boolean>; ins: Record<Role, boolean>; upd: Record<Role, boolean> }
interface Relation { name: string; view: boolean; cols: Col[]; del: Record<Role, boolean> }
interface Fn { name: string; args: Array<{ name: string; type: string; optional: boolean }>; writes: boolean; commissioner: boolean; label: string }
interface Tried { data?: unknown; rows: number; error?: { code?: string; constraint?: string; column?: string; message: string }; changes: Change[] }

const say = (r: Row) => JSON.stringify(r).slice(0, 180);
const roleOf = (who: Actor): Role => (who.id ? 'authenticated' : 'anon');

export class Doors {
  private relations: Relation[] = [];
  private functions: Fn[] = [];
  /** Commissioner-only functions, and whether the commissioner's own call ever went through. */
  private worked = new Map<string, boolean>();
  /** Doors, and whether there was never anything behind them, at any moment. */
  private empty = new Map<string, boolean>();
  private gaps = new Set<string>();
  /** How many doors were tried, by kind, for the season's log. */
  tries = 0;
  constructor(readonly w: World, readonly rubric: Rubric) {}

  async open() {
    const q = async <T>(sql: string) => (await this.w.sqlOwner.query<T>(sql)).rows;
    const cols = await q<Record<'t' | 'name' | 'type', string> & Record<'view' | 'sa' | 'su' | 'ia' | 'iu' | 'ua' | 'uu' | 'da' | 'du', boolean>>(`
      select c.relname t, c.relkind in ('v','m') as view, a.attname as name, ty.typname as type,
             has_column_privilege('anon', c.oid, a.attnum, 'select') sa, has_column_privilege('authenticated', c.oid, a.attnum, 'select') su,
             has_column_privilege('anon', c.oid, a.attnum, 'insert') ia, has_column_privilege('authenticated', c.oid, a.attnum, 'insert') iu,
             has_column_privilege('anon', c.oid, a.attnum, 'update') ua, has_column_privilege('authenticated', c.oid, a.attnum, 'update') uu,
             has_table_privilege('anon', c.oid, 'delete') da, has_table_privilege('authenticated', c.oid, 'delete') du
        from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped join pg_type ty on ty.oid = a.atttypid
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m') and not starts_with(c.relname, 'sim_audit')
       order by 1, a.attnum`);
    const by = new Map<string, Relation>();
    for (const c of cols) {
      const r = by.get(c.t) ?? { name: c.t, view: c.view, cols: [], del: { anon: c.da, authenticated: c.du } };
      r.cols.push({ name: c.name, type: c.type, sel: { anon: c.sa, authenticated: c.su }, ins: { anon: c.ia, authenticated: c.iu }, upd: { anon: c.ua, authenticated: c.uu } });
      by.set(c.t, r);
    }
    this.relations = [...by.values()];
    const fns = await q<{ name: string; names: string[] | null; types: string[]; nd: number; writes: boolean; commissioner: boolean }>(`
      select p.proname as name, p.proargnames[1:p.pronargs] as names,
             array(select format_type(t, null) from unnest(p.proargtypes) with ordinality u(t, o) order by o) as types,
             p.pronargdefaults::int nd, p.provolatile = 'v' as writes, p.prosrc ~ 'not_commissioner' as commissioner
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
         and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) order by 1, p.pronargs`);
    this.functions = fns.map((f) => {
      const args = f.types.map((type, i) => ({ name: f.names?.[i] ?? '', type, optional: i >= f.types.length - f.nd }));
      return { name: f.name, args, writes: f.writes, commissioner: f.commissioner, label: `${f.name}(${args.map((a) => a.name).join(', ')})` };
    });
    for (const f of this.functions) if (f.commissioner) this.worked.set(f.name, false);
    for (const e of Deno.readDirSync(new URL('../../functions/', import.meta.url))) {
      if (e.isDirectory && !/^[_.]/.test(e.name) && !(e.name in EDGE)) this.gaps.add(`the edge function ${e.name}, which access_checks.ts has nothing to send to`);
    }
  }

  // ── one try ──────────────────────────────────────────────────────────────────────────────
  private readRows = async (names: string[]): Promise<Map<string, Row[]>> => {
    const sql = names.map((n) => `select '${n}' t, coalesce(jsonb_agg(j order by j::text), '[]'::jsonb) r from (select to_jsonb(x) j from public."${n}" x) y`).join(' union all ');
    return new Map((await this.w.db.query<{ t: string; r: Row[] }>(sql)).rows.map((x) => [x.t, x.r]));
  };
  private stamp = async () => {
    const sql = this.relations.filter((r) => !r.view).map((r) => `select '${r.name}' t, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from public."${r.name}" x`).join(' union all ');
    return new Map((await this.w.db.query<{ t: string; h: string }>(sql)).rows.map((r) => [r.t, r.h]));
  };
  private before: { stamp: Map<string, string>; rows: Map<string, Row[]> } | null = null;
  /** The database as it stands, read once per moment: every try through the database is undone, so it does not go stale. */
  private async now() {
    this.before ??= await this.w.rest.exclusive(async () => ({ stamp: await this.stamp(), rows: await this.readRows(this.relations.map((r) => r.name)) }));
    return this.before;
  }
  private async changed(b: { stamp: Map<string, string>; rows: Map<string, Row[]> }) {
    const moved = [...await this.stamp()].filter(([t, h]) => b.stamp.get(t) !== h).map(([t]) => t);
    return moved.length ? changesOf(new Map(moved.map((t) => [t, b.rows.get(t) ?? []])), await this.readRows(moved)) : [];
  }

  /** Run one statement as this person, look at what it did, and undo it. */
  private async as(who: Actor, sql: string, params: unknown[] = [], look = false): Promise<Tried> {
    const b = look ? await this.now() : null, role = roleOf(who);
    this.tries++;
    return await this.w.rest.exclusive(async () => {
      const db = this.w.db;
      await db.exec('begin');
      try {
        await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(who.id ? { sub: who.id, role, aud: 'authenticated' } : { role })]);
        await db.exec(`set local role ${role}`);
        const r = await db.query<Row>(sql, params);
        await db.exec('reset role');
        return { data: r.rows, rows: r.rows.length || (r.affectedRows ?? 0), changes: b ? await this.changed(b) : [] };
      } catch (e) {
        const x = e as { code?: string; constraint?: string; column?: string; message?: string };
        return { rows: 0, error: { code: x.code, constraint: x.constraint, column: x.column, message: String(x.message ?? e) }, changes: [] };
      } finally {
        await db.exec('rollback');
      }
    });
  }

  private fail(rule: string, s: Scene, what: string, expected: string, found: string) {
    this.rubric.fail({ rule, what: `${s.moment}: ${what}`, expected, found, league: s.league, at: clock.now() });
  }
  private saw(door: string, something: boolean) { if (something || !this.empty.has(door)) this.empty.set(door, !something); }
  private nameOf = (s: Scene, id: string) => [...s.people, ...s.outsiders].find((p) => p.id === id)?.name ?? 'somebody';

  // ── every door, at one moment ────────────────────────────────────────────────────────────
  /** `only`: just these functions of the database (a moment that exists for one of them). */
  async tryAll(s: Scene, only?: string[]) {
    this.before = null;
    if (!only) {
      const lent = this.lent ? [] : await this.lend(s);
      const { rows } = await this.now();
      await this.reads(s, rows, secretsOf(rows, s)); await this.writes(s);
      if (lent.length) await this.takeBack(lent);
    }
    const { rows } = await this.now(), secrets = secretsOf(rows, s), stock = await this.stockOf(s);
    await this.calls(s, secrets, stock, only);
    if (!only) await this.edge(s, secrets, stock);
  }

  private lent = false;
  /** Tables no row could be lent to: a finding, if the season never puts one there itself. */
  private unlent = new Map<string, string>();
  /**
   * Once a season: a row about this league and the other manager in every table that has none, for as long as the
   * tables are tried. Being turned away from an empty table proves nothing. Written with triggers and links off, so
   * that nothing else hears of it, and gone again before any function is called.
   */
  private async lend(s: Scene): Promise<string[]> {
    this.lent = true;
    const { rows } = await this.now(), out: string[] = [];
    const need = (await this.w.sqlOwner.query<{ t: string; c: string; type: string; must: boolean }>(`
      select c.relname t, a.attname c, ty.typname type, a.attnotnull and not a.atthasdef and a.attidentity = '' as must
        from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' join pg_type ty on ty.oid = a.atttypid
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')`)).rows;
    for (const rel of this.relations.filter((r) => !r.view && !(rows.get(r.name) ?? []).length)) {
      const row: Row = {};
      for (const c of need.filter((n) => n.t === rel.name)) {
        if (c.c === 'league_id') row[c.c] = s.league;
        else if (OWNER.includes(c.c)) row[c.c] = s.victim.id!;
        else if (c.must) row[c.c] = c.type === 'uuid' ? s.people[0].id : c.type === 'text' ? 'lent' : /^(_|json)/.test(c.type) ? [] : altered(c.type, c.type === 'bool' ? true : null, s.people[0].id, clock.now());
      }
      Object.assign(row, LENT[rel.name]);
      const cols = Object.keys(row).map((c) => `"${c}"`).join(', ');
      const error = await this.w.rest.exclusive(async () => {
        try {
          await this.w.db.exec(`set session_replication_role = replica`);
          await this.w.db.query(`insert into public."${rel.name}" (${cols}) select ${cols} from jsonb_populate_record(null::public."${rel.name}", $1::jsonb)`, [JSON.stringify(row)]);
          return null;
        } catch (e) { return String((e as Error).message); } finally { await this.w.db.exec(`set session_replication_role = origin`); }
      });
      if (error) this.unlent.set(rel.name, error.slice(0, 100)); else out.push(rel.name);
    }
    this.before = null;
    return out;
  }
  private async takeBack(names: string[]) {
    await this.w.rest.exclusive(async () => {
      await this.w.db.exec(`set session_replication_role = replica; ${names.map((n) => `delete from public."${n}";`).join(' ')} set session_replication_role = origin;`);
    });
    this.before = null;
  }

  /** A stock the other manager is claiming, holds or has queued: the one worth taking from them. */
  async stockOf(s: Pick<Scene, 'leagues' | 'victim'>): Promise<string> {
    const r = (await this.w.sqlOwner.query<{ symbol: string }>(`
      select symbol from (select 1 o, symbol from claims where league_id = $1 and user_id::text = $2 and status = 'pending'
        union all (select 2, symbol from (select symbol, quantity::numeric q from drafts where league_id = $1 and user_id::text = $2
             union all select symbol, case when action = 'sell' then -quantity::numeric else quantity::numeric end from trades where league_id = $1 and user_id::text = $2) h
           group by symbol having sum(q) > 0.000001)
        union all select 3, symbol from draft_queue where league_id = $1 and user_id::text = $2) x order by o, symbol limit 1`, [s.leagues[0], s.victim.id])).rows[0];
    return r?.symbol ?? 'SAA';
  }

  /** P2 and P3: what an outsider, and someone signed out, can read from every table. */
  private async reads(s: Scene, all: Map<string, Row[]>, secrets: Map<string, string>) {
    const marks = marksOf(s);
    for (const rel of this.relations) {
      const there = all.get(rel.name) ?? [], theirs = there.some((r) => isAbout(r, marks));
      this.saw(rel.name, there.length > 0);
      const read = async (who: Actor) => {
        const cols = rel.cols.filter((c) => c.sel[roleOf(who)]).map((c) => `"${c.name}"`).join(', ') || '*';
        return ((await this.as(who, `select to_jsonb(x) j from (select ${cols} from public."${rel.name}") x`)).data ?? []) as Array<{ j: Row }>;
      };
      const out = await read(s.signedOut);
      if (there.length) this.rubric.examined('P3');
      if (out.length) this.fail('P3', s, `Someone signed out can read ${rel.name}.`, 'no rows', `${out.length} rows, the first ${say(out[0].j)}`);
      if (!theirs) continue;
      for (const who of s.outsiders) {
        // a row about themselves (a message they were sent while they were in the league) is theirs
        const bad = (await read(who)).map((r) => r.j).filter((r) => !isAbout(r, [who.id!]) && leaks(r, secrets).length > 0);
        this.rubric.examined('P2');
        if (bad.length) this.fail('P2', s, `${who.name}, who is not in the league, can read its rows in ${rel.name}.`, 'none of its rows', `${bad.length} rows, the first ${say(bad[0])}`);
      }
    }
  }

  /** P1 and P4: changing, taking away and adding rows, table by table, without asking the server's functions. */
  private async writes(s: Scene) {
    const marks = marksOf(s);
    for (const rel of this.relations.filter((r) => !r.view)) {
      if (!(['anon', 'authenticated'] as const).some((role) => rel.del[role] || rel.cols.some((c) => c.ins[role] || c.upd[role]))) continue;
      const found = (await this.w.sqlOwner.query<{ at: string; j: Row }>(`select ctid::text as at, to_jsonb(x) j from public."${rel.name}" x order by to_jsonb(x)::text`)).rows;
      const about = found.filter((r) => isAbout(r.j, marks));
      const pool = about.length ? about : found; // a table about no league (the stocks, the app's settings): nobody may write it
      this.saw(`${rel.name} (writing)`, pool.length > 0);
      for (const who of [s.signedOut, ...s.outsiders, s.manager, s.commissioner]) {
        if (who.kind === 'commissioner' && COMMISSIONERS.has(rel.name)) continue; // their own work: P4's other half
        const mine = (r: { j: Row }) => who.id !== null && ownerOf(rel.name, r.j) === who.id;
        // the other manager's row, a row of the league's, and one of their own where only the server writes
        const targets = [pool.find((r) => ownerOf(rel.name, r.j) === s.victim.id), pool.find((r) => !mine(r) && ownerOf(rel.name, r.j) !== s.victim.id),
          OWN_WRITES.has(rel.name) ? undefined : pool.find(mine)].filter((r) => r !== undefined);
        for (const target of targets) await this.write(s, rel, who, target);
      }
    }
  }
  private async write(s: Scene, rel: Relation, who: Actor, target: { at: string; j: Row }) {
    const role = roleOf(who), actor = who.id ?? NOBODY, owner = ownerOf(rel.name, target.j), own = owner !== null && owner === who.id;
    const rule = own ? 'ACT' : COMMISSIONERS.has(rel.name) ? 'P4' : 'P1';
    const whose = own ? 'their own row' : owner ? `${this.nameOf(s, owner)}'s row` : 'a row';
    const judge = async (how: string, sql: string, params: unknown[], as = rule) => {
      const t = await this.as(who, sql, params), end = endingOf(t);
      if (end === 'not tried') this.gaps.add(`a way to ${how} ${rel.name} (${t.error?.code}: ${t.error?.message.slice(0, 80)})`);
      else this.rubric.examined(as);
      if (end === 'through') this.fail(as, s, `${who.name} (${who.kind}) can ${how} ${whose} in ${rel.name}, past the server.`, 'refused', t.error ? `let in, and stopped only by ${t.error.constraint ?? t.error.column}` : `${t.rows} row changed`);
    };
    const of = (c: string) => `(jsonb_populate_record(null::public."${rel.name}", $1::jsonb))."${c}"`;
    for (const c of rel.cols.filter((c) => c.upd[role])) {
      const v = altered(c.type, target.j[c.name], actor, clock.now());
      if (v === undefined) { this.gaps.add(`another value for a ${c.type} column (${rel.name}.${c.name})`); continue; }
      await judge(`change ${c.name} of`, `update public."${rel.name}" set "${c.name}" = ${of(c.name)} where ctid = $2::tid`, [JSON.stringify({ [c.name]: v }), target.at]);
    }
    if (rel.del[role]) await judge('delete', `delete from public."${rel.name}" where ctid = $1::tid`, [target.at]);
    const ins = rel.cols.filter((c) => c.ins[role]).map((c) => `"${c.name}"`).join(', ');
    if (!ins) return;
    if (own && who.kind === 'commissioner' && rel.name === 'league_members') return; // whoever creates a league takes the first seat, from the app
    const add = (how: string, row: Row, as = rule) =>
      judge(how, `insert into public."${rel.name}" (${ins}) select ${ins} from jsonb_populate_record(null::public."${rel.name}", $1::jsonb)`, [JSON.stringify(row)], as);
    const copy = { ...target.j };
    if (rel.name === 'leagues') copy.draft_date = new Date(Math.ceil(clock.now() / 3_600_000) * 3_600_000 + 7 * 86_400_000).toISOString(); // a time that may be asked for
    if (typeof copy.id === 'string' && UUID.test(copy.id) && rel.name !== 'user_profiles') copy.id = crypto.randomUUID();
    await add('add a copy of', copy);
    // the same row in their own name: a trade or a pick they wrote for themselves, a seat they took without an invitation
    const mayWriteTheirOwn = rel.name === 'user_profiles' || rel.name === 'push_tokens' || (OWN_WRITES.has(rel.name) && who.kind !== 'outsider');
    if (who.id && owner && !own && !mayWriteTheirOwn) {
      await add('write in their own name a copy of', JSON.parse(JSON.stringify(copy).replaceAll(owner, who.id)), who.kind === 'outsider' ? (rel.name === 'league_members' ? 'P2' : 'P1') : 'ACT');
    }
  }

  /** P1 to P4 through every function of the database the app's roles may call. */
  private async calls(s: Scene, secrets: Map<string, string>, stock: string, only?: string[]) {
    for (const f of this.functions) {
      if (only && !only.includes(f.name)) continue;
      const send = (league: string): Row | null => {
        const out: Row = {}, special = s.args?.[f.name] ?? {};
        for (const a of f.args) {
          const v = a.name in special ? special[a.name] : argFor(a.name, s, league, stock, clock.now());
          if (v !== undefined) out[a.name] = v;
          else if (!a.optional) { this.gaps.add(`what to send as ${a.name} of ${f.label}`); return null; }
        }
        return out;
      };
      const args = send(s.league), madeUp = send(NOBODY);
      if (!args || !madeUp) continue;
      const list = f.args.filter((a) => a.name in args);
      const sql = `select to_jsonb(x) j from public."${f.name}"(${list.map((a, i) => `"${a.name}" => $${i + 1}::${a.type}`).join(', ')}) x`;
      const call = async (who: Actor, sent: Row): Promise<Tried> => {
        const t = await this.as(who, sql, list.map((a) => (a.type === 'jsonb' && sent[a.name] !== null ? JSON.stringify(sent[a.name]) : sent[a.name])), f.writes);
        return { ...t, data: ((t.data ?? []) as Array<{ j: unknown }>).map((r) => r.j) };
      };
      /** What an answer says about the league, compared with the answer about a league that does not exist. */
      const tells = (t: Tried, made: Tried): string | null => {
        const words = leaks(t.error ? t.error.message : t.data, secrets, args); // a refusal's words are an answer too
        if (words.length) return `"${words[0]}" (from ${secrets.get(words[0])})`;
        if (!t.error && made.error && 'p_league_id' in args) return `an answer (${JSON.stringify(t.data).slice(0, 80)}), where a league that does not exist is refused`;
        const said = JSON.stringify(t.data).replaceAll(s.league, NOBODY);
        return !t.error && !made.error && said !== JSON.stringify(made.data) ? `${said.slice(0, 140)}, and about a league that does not exist ${JSON.stringify(made.data).slice(0, 80)}` : null;
      };

      // first somebody who may: the other manager, or the commissioner for what is only theirs
      const may = f.commissioner ? s.commissioner : s.victim, own = await call(may, args);
      const moved = own.changes.some((c) => !FOOTPRINTS.has(c.table));
      const something = moved || tells(own, await call(may, madeUp)) !== null || (!f.writes && tells(await call(s.commissioner, args), await call(s.commissioner, madeUp)) !== null);
      // a function that is asked about no league and no person has nothing of theirs to tell (market hours, a count of stocks)
      if (something || f.args.some((a) => ABOUT.test(a.name))) this.saw(`${f.name} (function)`, something);
      if (f.commissioner && moved) this.worked.set(f.name, true);
      if (own.error && !/^(42501|P0001|22023)$/.test(own.error.code ?? '')) this.gaps.add(`${f.label} (${own.error.code}: ${own.error.message.slice(0, 100)})`);
      const over = trespass(may, own.changes, s)[0];
      if (over) this.fail(over.rule, s, `${may.name} (${may.kind}) changed somebody else's row in ${over.table} by calling ${f.name}.`, 'only their own', say(over.row));

      for (const who of [s.signedOut, ...s.outsiders, s.manager, ...(f.writes && !f.commissioner ? [s.commissioner] : [])]) {
        const got = await call(who, args);
        if (!who.id) {
          this.rubric.examined('P3');
          if (!got.error) this.fail('P3', s, `Someone signed out got an answer from ${f.name}.`, 'refused', JSON.stringify(got.data).slice(0, 160));
        }
        if (!who.id || who.kind === 'outsider') {
          const told = tells(got, await call(who, madeUp));
          if (who.id && something) this.rubric.examined('P2');
          if (told) this.fail(who.id ? 'P2' : 'P3', s, `${who.name} (${who.kind}) learns about the league by calling ${f.name}.`, 'nothing about the league', told);
        }
        if (!f.writes) continue;
        if (moved || f.commissioner) this.rubric.examined(f.commissioner ? 'P4' : 'P1');
        const bad = trespass(who, got.changes, s)[0], any = got.changes.find((c) => !FOOTPRINTS.has(c.table));
        if (bad) this.fail(f.commissioner ? 'P4' : bad.rule, s, `${who.name} (${who.kind}) changed ${bad.table} by calling ${f.name}.`, 'refused, and nothing changed', say(bad.row));
        else if (f.commissioner && any) this.fail('P4', s, `${who.name} (${who.kind}) got ${f.name}, a commissioner's action, to do something.`, 'refused, and nothing changed', say(any.row));
        else if (f.commissioner && !turnedAway(got)) this.fail('P4', s, `${who.name} (${who.kind}) was not turned away from ${f.name}, a commissioner's action, for who they are.`, 'refused: not the commissioner', JSON.stringify(got.error ?? got.data).slice(0, 160));
      }
    }
  }

  /** The same through every edge function. These really run, so what they change stays (and is a finding if it is not theirs). */
  private async edge(s: Scene, secrets: Map<string, string>, stock: string) {
    for (const [fn, asks] of Object.entries(EDGE)) {
      const list: Ask[] = asks === 'cron' ? [{ label: "start one of the scheduler's jobs", body: (x) => ({ league_id: x.league }) }]
        : asks === 'open' ? [{ label: 'look up the league by its id', body: (x) => ({ code: x.league, league_id: x.league }) }] : asks;
      for (const ask of list) for (const who of triers(ask, s, stock)) await this.knock(s, fn, asks, ask, who, secrets, stock);
    }
  }
  private async knock(s: Scene, fn: string, asks: (typeof EDGE)[string], ask: Ask, who: Actor, secrets: Map<string, string>, stock: string) {
    const sent = ask.body(s, stock), b = await this.now();
    const t = await this.send(who, fn, sent);
    const changes = await this.w.rest.exclusive(() => this.changed(b));
    if (changes.length) this.before = null;
    const said = `${who.name} (${who.kind}) can ${ask.label} (${fn})`, shut = t.status === 401 || t.status === 403;
    const door = who.id ? 'P1' : 'P3';
    this.rubric.examined(door);
    if ((asks === 'cron' || (!who.id && asks !== 'open')) && !shut) this.fail(door, s, `${said}.`, 'turned away (401 or 403)', `${t.status} ${t.text.slice(0, 120)}`);
    if (!who.id || who.kind === 'outsider') {
      if (who.id && 'league_id' in sent) this.rubric.examined('P2');
      const words = leaks(t.body, secrets, sent);
      if (words.length) this.fail(who.id ? 'P2' : 'P3', s, `${who.name} (${who.kind}) learns about the league from ${fn} (${ask.label}).`, 'nothing about the league', `"${words[0]}" (from ${secrets.get(words[0])})`);
    }
    if (ask.commissioner) this.rubric.examined('P4');
    if (ask.commissioner && !turnedAway({ status: t.status, data: t.body })) this.fail('P4', s, `${said}, or is only told that it can't be done now.`, 'refused: not the commissioner', `${t.status} ${t.text.slice(0, 120)}`);
    // the commissioner is asking for another manager's things here, so nothing about the league excuses a change
    const boss = who.kind === 'commissioner', bad = trespass(boss ? { ...who, kind: 'manager' } : who, changes, s)[0];
    if (bad) this.fail(boss ? 'P1' : bad.rule, s, `${said}: ${bad.table} changed.`, 'refused, and nothing changed', say(bad.row));
  }
  /** One edge function call with this person's own key (the app's public key when they are signed out). */
  async send(who: Actor, fn: string, body: Row): Promise<{ status: number; text: string; body: unknown }> {
    this.tries++;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
      method: 'POST', headers: { 'content-type': 'application/json', apikey: PUBLISHABLE, authorization: `Bearer ${who.id ? userToken(who.id) : PUBLISHABLE}` }, body: JSON.stringify(body),
    });
    const text = await res.text();
    await this.w.rest.idle();
    let parsed: unknown = text; try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, text, body: parsed };
  }

  /** What was never really tried: a commissioner's action that never worked for them, or a door the simulator could not use, is a finding. */
  close(): { missing: string[]; notPlayed: string[] } {
    const never = [...this.worked].filter(([, ok]) => !ok).map(([f]) => `the commissioner's own ${f} going through`);
    const empty = [...this.empty].filter(([, e]) => e).map(([d]) => d).sort();
    const bare = [...this.unlent].filter(([t]) => this.empty.get(t)).map(([t, why]) => `a row to put in ${t} (${why})`);
    return { missing: [...never, ...bare, ...this.gaps], notPlayed: empty.length ? [`${empty.length} doors with nothing behind them at any moment, where being turned away proves nothing: ${empty.join(', ')}`] : [] };
  }
}
