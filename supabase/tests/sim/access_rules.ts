/**
 * Who can do what, the judging half (not a test; access_rules.test.ts): what counts as the league's own words, as a
 * write that got past the lock, and as a change somebody had no right to make. Also what to send to each door.
 * Nothing here needs a database; access_checks.ts tries the doors.
 */

export type Row = Record<string, unknown>;
export type Kind = 'signed out' | 'outsider' | 'manager' | 'commissioner';
/** Someone trying the doors. `id` is null for a person who is signed out. */
export interface Actor { kind: Kind; id: string | null; name: string }

/** The moment the doors are tried at: who is who, and what to send. */
export interface Scene {
  moment: string;
  /** The league whose doors are tried, and every league that is part of it (a renewed one's earlier season). */
  league: string;
  leagues: string[];
  /** Everyone who has a seat in it, a deleted manager's included. */
  people: Array<{ id: string; name: string }>;
  signedOut: Actor;
  outsiders: Actor[];
  /** A manager who is not the commissioner, the manager whose things they try to change, and the commissioner. */
  manager: Actor;
  victim: Actor;
  commissioner: Actor;
  /** The pick being made, while a draft is on. */
  pickNumber?: number;
  /** Arguments that make a function do its work at this moment: function name -> argument -> value. */
  args?: Record<string, Row>;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Columns whose text identifies a league or a person. */
const NAMING = new Set(['name', 'invite_code', 'code', 'username', 'frozen_username', 'email', 'league_name', 'subject_name', 'commissioner_name', 'leaver_name']);

/** Every string inside a value, with the key it sits under. */
export function strings(v: unknown, key = ''): Array<[string, string]> {
  if (typeof v === 'string') return [[key, v]];
  if (Array.isArray(v)) return v.flatMap((x) => strings(x, key));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => strings(x, k));
  return [];
}
export const marksOf = (s: Pick<Scene, 'leagues' | 'people'>) => [...s.leagues, ...s.people.map((p) => p.id)];
export const isAbout = (r: Row, marks: string[]) => { const t = JSON.stringify(r); return marks.some((m) => t.includes(m)); };

/** The words that belong to a league and to nobody else: its ids, names and codes. Each with the table it is from. */
export function secretsOf(all: Map<string, Row[]>, s: Pick<Scene, 'leagues' | 'people'>): Map<string, string> {
  const marks = marksOf(s), out = new Map<string, string>(), common = new Set<string>();
  for (const [table, rows] of all) {
    for (const r of rows) {
      const mine = isAbout(r, marks);
      for (const [k, word] of strings(r)) {
        if (!mine) common.add(word);
        else if ((UUID.test(word) || NAMING.has(k)) && word.length >= 3 && !out.has(word)) out.set(word, table);
      }
    }
  }
  for (const p of s.people) { out.set(p.id, 'user_profiles'); out.set(p.name, 'user_profiles'); }
  for (const word of common) out.delete(word);
  return out;
}

/** The league's own words in an answer that the person did not send themselves. */
export function leaks(answer: unknown, secrets: Map<string, string>, sent: unknown = null): string[] {
  const mine = new Set(strings(sent).map(([, s]) => s));
  const text = strings(answer).map(([, s]) => s);
  return [...secrets.keys()].filter((s) => !mine.has(s) && text.some((t) => t === s || (s.length >= 5 && t.includes(s))));
}

/**
 * How one write ended. `through`: it changed something, or the only thing in its way was the VALUE. Postgres asks
 * who you are before it looks at a key or a limit, so "that already exists" is said to somebody already inside.
 */
export type Ending = 'through' | 'refused' | 'not tried';
export function endingOf(a: { rows: number; error?: { code?: string; constraint?: string; column?: string } }): Ending {
  if (!a.error) return a.rows > 0 ? 'through' : 'refused';
  const { code = '', constraint, column } = a.error;
  if (code.startsWith('23')) return constraint || column ? 'through' : 'refused'; // without either, a trigger said it
  if (code === '42501' || code === 'P0001' || code.startsWith('PT')) return 'refused';
  return 'not tried';
}

/** Another value of the same kind, so that a write is a change and not a repeat. */
export function altered(type: string, v: unknown, actor: string, now: number): unknown {
  switch (type) {
    case 'uuid': return actor;
    case 'text': case 'varchar': return typeof v === 'string' && UUID.test(v) ? actor : `${v ?? ''}x`;
    case 'int2': case 'int4': case 'int8': case 'numeric': case 'float8': return Number(v ?? 0) + 1;
    case 'bool': return !v;
    case 'timestamptz': case 'timestamp': return new Date((v ? Date.parse(String(v)) : now) + 86_400_000).toISOString();
    case 'date': return '2027-06-01';
    case 'time': return '10:10:00';
    case 'jsonb': case 'json': return { changed: true };
    case '_text': case '_uuid': return [actor];
    default: return undefined;
  }
}

/** Columns that say whose row it is. A subject or a winner is about a person; it does not make the row theirs. */
export const OWNER = ['user_id', 'inviter_id', 'owner_id', 'joiner_id', 'seat_user_id', 'picker_id'];
/** Whose row this is, or null when it belongs to the league or the app. */
export function ownerOf(table: string, r: Row): string | null {
  if (table === 'user_profiles') return String(r.id);
  for (const c of OWNER) if (r[c]) return String(r[c]);
  return null;
}

export type Change = { table: string; row: Row; how: 'added' | 'gone' };
/** The rows a try added, took away or altered. An altered row is in twice: as it was, and as it is. */
export function changesOf(before: Map<string, Row[]>, after: Map<string, Row[]>): Change[] {
  const out: Change[] = [];
  for (const [table, rows] of after) {
    const left = new Map<string, number>();
    for (const r of before.get(table) ?? []) { const k = JSON.stringify(r); left.set(k, (left.get(k) ?? 0) + 1); }
    for (const r of rows) {
      const k = JSON.stringify(r), n = left.get(k) ?? 0;
      if (n > 0) left.set(k, n - 1); else out.push({ table, row: r, how: 'added' });
    }
    for (const [k, n] of left) for (let i = 0; i < n; i++) out.push({ table, row: JSON.parse(k), how: 'gone' });
  }
  return out;
}

/** What only a commissioner may change; everything else in a league belongs to a manager or to the app. */
export const COMMISSIONERS = new Set(['leagues', 'league_draft_slots', 'league_draft_order', 'league_draft_order_meta', 'league_invites']);
/** A manager's own things, and what they add up to: nobody else may change them, the commissioner included. */
export const MANAGERS_OWN = new Set(['drafts', 'trades', 'claims', 'draft_queue', 'watchlist', 'user_profiles', 'push_tokens', 'week_snapshots', 'league_standings', 'matchups', 'waiver_order', 'crest_holdings']);
/** What a manager writes themselves, straight from the app. Every other table is written by the server only. */
export const OWN_WRITES = new Set(['user_profiles', 'push_tokens', 'watchlist']);
/** The app's own counters: a try may leave one behind without touching anybody's things. */
export const FOOTPRINTS = new Set(['rate_limit_counters', 'invite_preview_limits', 'takeover_guess_limits']);

/**
 * Was somebody turned away from a commissioner's action for WHO they are? "Not yet" or "already done" is no answer:
 * it means nobody looked at who asked, and the same request may go through an hour later.
 */
export const turnedAway = (a: { status?: number; error?: { code?: string; message?: string }; data?: unknown }): boolean =>
  a.status === 401 || a.status === 403 || a.error?.code === '42501' || /"(not_commissioner|not_a_member|not_found)"/.test(JSON.stringify([a.data, a.error?.message]));

/** The changes a person had no right to make. The commissioner's own work on their league is not one, nor is a message sent. */
export function trespass(who: Actor, changes: Change[], scene: Pick<Scene, 'leagues' | 'people'>): Array<{ rule: 'P1' | 'P4'; table: string; row: Row }> {
  const marks = marksOf(scene), out: Array<{ rule: 'P1' | 'P4'; table: string; row: Row }> = [];
  // somebody who takes or gives up their own seat takes or gives up their place in the draft order: the others move up
  const seatMoved = changes.some((c) => c.table === 'league_members' && ownerOf(c.table, c.row) === who.id);
  for (const c of changes) {
    if (seatMoved && c.table.startsWith('league_draft_order')) continue;
    if (FOOTPRINTS.has(c.table) || (c.table === 'league_notifications' && c.how === 'added')) continue;
    const owner = ownerOf(c.table, c.row);
    if (owner && owner === who.id) continue; // their own
    if (!isAbout(c.row, marks)) continue; // not about this league or anyone in it
    if (COMMISSIONERS.has(c.table)) { if (who.kind !== 'commissioner') out.push({ rule: 'P4', table: c.table, row: c.row }); continue; }
    // a commissioner runs the league (its members, its invitations): never a manager's picks, trades or claims
    if (who.kind === 'commissioner' && !MANAGERS_OWN.has(c.table)) continue;
    out.push({ rule: 'P1', table: c.table, row: c.row });
  }
  return out;
}

// ── what to send ─────────────────────────────────────────────────────────────────────────────

/** The edge functions, and what each is asked. `cron`: only the scheduler may start it. `open`: works without signing in. */
export type Ask = { label: string; body: (s: Scene, stock: string) => Row; /** a manager of the league may do this for themselves, so it is played in the scenario (the commissioner may not: they have to hand over first) */ notManager?: true; /** only the commissioner may: everyone else is turned away for who they are */ commissioner?: true };
export const EDGE: Record<string, 'cron' | 'open' | Ask[]> = {
  'claims-run': 'cron', 'draft-autopick-sweep': 'cron', 'draft-order-notify': 'cron', 'enrich-symbols': 'cron', 'heal-account-deletions': 'cron',
  'process-week-results': 'cron', 'rank-top-movers': 'cron', 'refresh-market-calendar': 'cron', 'refresh-symbols': 'cron',
  'snapshot-week-end': 'cron', 'snapshot-week-start': 'cron',
  'invite-preview': 'open',
  'delete-account': [{ label: "delete another manager's account", body: (s) => ({ user_id: s.victim.id, proof: { kind: 'password', password: 'not-the-password' } }) }],
  'draft-control': ['status', 'start', 'add_bots', 'confirm_roster', 'check_setup'].map((action) => ({
    label: `use the commissioner's "${action}"`, body: (s: Scene) => ({ action, league_id: s.league, user_id: s.commissioner.id, choice: 'move_forward', slots: [{ slot_count: 3 }] }),
    ...(action === 'status' ? {} : { commissioner: true as const }), // every manager may look at where the draft stands
  })),
  'historical-bars': [{ label: 'read price history', body: (_s, stock) => ({ symbols: [stock], symbol: stock }) }],
  'join-league': [{ label: "join with the league's id for a code", body: (s) => ({ code: s.league, league_id: s.league, user_id: s.victim.id }) }],
  'leave-league': [
    { label: 'make another manager leave', body: (s) => ({ action: 'leave', league_id: s.league, user_id: s.victim.id }), notManager: true },
    { label: 'take over as commissioner', body: (s) => ({ action: 'transfer', league_id: s.league, user_id: s.commissioner.id, new_commissioner_id: s.manager.id }), commissioner: true },
  ],
  'preview-league': [{ label: "preview the league with its id for a code", body: (s) => ({ code: s.league, league_id: s.league }) }],
  'quote': [{ label: 'read a price', body: (_s, stock) => ({ symbol: stock }) }],
  'record-trade': ['sell', 'buy', 'swap', 'preview'].map((action) => ({
    label: `${action} as another manager`, body: (s: Scene, stock: string) => ({ action, league_id: s.league, symbol: stock, sell_symbol: stock, user_id: s.victim.id }),
  })),
  'symbol-name': [{ label: "read a stock's name", body: (_s, stock) => ({ symbol: stock }) }],
  'symbols-search': [{ label: 'search the stocks', body: () => ({ q: 'Sim' }) }],
  'ticker-quotes': [{ label: "read a stock's price and change", body: (_s, stock) => ({ symbol: stock }) }],
  'validate-and-record-pick': ['pick', 'auto_pick', 'bot_pick', 'skip', 'finalize'].map((action) => ({
    label: `${action} for another manager`, body: (s: Scene, stock: string) => ({ action, league_id: s.league, symbol: stock, for_user_id: s.victim.id, user_id: s.victim.id, pick_number: s.pickNumber ?? 1 }),
  })),
};

/**
 * Who tries one of an edge function's asks. The commissioner tries whatever names another manager: running the league
 * gives them no right to that manager's things. What only a commissioner may do is theirs, so they do not try that.
 */
export function triers(ask: Ask, s: Scene, stock: string): Actor[] {
  const another = !ask.commissioner && strings(ask.body(s, stock)).some(([, v]) => v === s.victim.id);
  return [s.signedOut, ...s.outsiders, ...(ask.notManager ? [] : [s.manager]), ...(another ? [s.commissioner] : [])];
}

/** A league, or a person, that does not exist. */
export const NOBODY = '00000000-0000-4000-8000-00000000dead';
/** Values a lent row needs where a table does not take just any (see `lend`). */
export const LENT: Record<string, Row> = {
  draft_postponements: { stage: 'start' }, league_invite_credits: { joiner_id: NOBODY, source: 'member_code' }, league_invites: { seat_user_id: null, status: 'pending' },
  league_seat_takeovers: { source: 'take_over_team' }, repair_log: { kind: 'claims_moved' }, splits: { ratio: 2 }, top_movers: { symbol: 'SAA', set_size: 1, fresh_count: 1, rank: 1 },
};

/** All the invite preview may say to someone signed out (Rules, "Before sign-in the invite shows the league's name and the inviter, nothing else"). */
export const PREVIEW_SAYS = ['found', 'name', 'inviter', 'reason'];

/** What to send for an argument of this name; `undefined` when the simulator does not know. */
export function argFor(name: string, s: Scene, league: string, stock: string, now: number): unknown {
  const iso = new Date(now).toISOString();
  switch (name) {
    case 'p_league_id': return league;
    case 'p_user_id': case 'p_seat_user_id': return s.victim.id;
    case 'p_user_ids': case 'user_ids': return s.people.map((p) => p.id);
    case 'p_candidates': return s.people.map((p) => p.name);
    case 'p_symbol': return stock;
    case 'p_symbols': return [stock];
    case 'p_saved': return true;
    case 'p_response': return 'in';
    case 'p_settings': return {};
    case 'p_rows': case 'p_games': return [];
    case 'p_username': return `${s.manager.name}2`;
    case 'p_through_week': return 1;
    case 'p_run_date': case 'p_day': return iso.slice(0, 10);
    case 'p_now': return iso;
    case 'p_crest_ids': return ['commissioner'];
    case 'p_crest_id': return 'commissioner';
    case 'p_price_min': return 10;
    case 'p_price_max': return 100;
    case 'p_category_id': return null;
    default: return undefined;
  }
}
