/**
 * node --test scripts/arch-index-claims.test.mjs
 * Hermetic: imports the pure module, plus one subprocess build against an OLD snapshot.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scanClaims, scanDrops, liveClaims, gradeClaims, claimFingerprint } from './arch-index-claims.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const weekSnap = (extra = {}) => ({ name: 'week_snapshots', ...extra });
const claim = scanClaims('supabase/functions/x/index.ts',
  "await sb.from('week_snapshots').upsert(rows, { onConflict: 'league_id,user_id,week_number,symbol' });");

test('scanner: finds TS onConflict, SQL ON CONFLICT, CREATE UNIQUE INDEX; drop retires the index claim', () => {
  assert.equal(claim[0].table, 'week_snapshots');
  assert.deepEqual(claim[0].cols, ['league_id', 'user_id', 'week_number', 'symbol']);
  const sql = scanClaims('supabase/migrations/1.sql',
    'create unique index if not exists u1 on public.matchups (league_id, week_number, team1_user_id);\n' +
    'insert into public.t (a,b) values (1,2) on conflict (a, b) do nothing;');
  assert.deepEqual(sql.map((c) => c.kind).sort(), ['create_unique_index', 'on_conflict']);
  const drops = scanDrops('supabase/migrations/2.sql', 'drop index if exists u1;');
  assert.equal(liveClaims(sql, drops).length, 1);
});

test('(a) OLD snapshot without index keys -> nothing graded, everything "unexamined"', () => {
  const r = gradeClaims(claim, [weekSnap()]);
  assert.equal(r.rows.length, 0);
  assert.equal(r.checked, 0);
  assert.equal(r.captured, false);
  assert.equal(r.unexamined.length, 1);
  assert.match(r.unexamined[0].reason, /no gradable index data/);
});

test('(b) snapshot with index data but no matching unique index -> drift row', () => {
  const r = gradeClaims(claim, [weekSnap({
    uniqueConstraints: [{ name: 'week_snapshots_pkey', columns: ['id'], deferrable: false }],
    indexes: [{ name: 'idx_ws_league', unique: false, columns: ['league_id'], partial: false, valid: true, immediate: true }],
  })]);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].severity, 'high');
  assert.equal(r.checked, 1);
});

test('(c) matching unique index (any column order) or constraint -> no row', () => {
  const idx = gradeClaims(claim, [weekSnap({ uniqueConstraints: [], indexes: [
    { name: 'u', unique: true, columns: ['symbol', 'week_number', 'user_id', 'league_id'], partial: false, valid: true, immediate: true }] })]);
  assert.equal(idx.rows.length, 0); assert.equal(idx.checked, 1);
  const con = gradeClaims(claim, [weekSnap({ indexes: [], uniqueConstraints: [
    { name: 'c', columns: ['league_id', 'user_id', 'week_number', 'symbol'], deferrable: false }] })]);
  assert.equal(con.rows.length, 0);
});

test('a partial unique index does not satisfy a plain ON CONFLICT', () => {
  const r = gradeClaims(claim, [weekSnap({ uniqueConstraints: [], indexes: [
    { name: 'u', unique: true, columns: ['league_id', 'user_id', 'week_number', 'symbol'], partial: true, valid: true, immediate: true }] })]);
  assert.equal(r.rows.length, 1);
});

test('generator on the committed (old) snapshot says "not examined", never clean', () => {
  const root = mkdtempSync(join(tmpdir(), 'arch-idx-'));
  try {
    mkdirSync(join(root, 'scripts'));
    for (const f of ['gen-architecture.mjs', 'arch-call-sites.mjs', 'arch-index-claims.mjs', 'architecture-viewer.html'])
      cpSync(join(REPO, 'scripts', f), join(root, 'scripts', f));
    cpSync(join(REPO, 'supabase'), join(root, 'supabase'), { recursive: true });
    cpSync(join(REPO, 'apps'), join(root, 'apps'), { recursive: true, filter: (s) => !s.includes('node_modules') });
    mkdirSync(join(root, 'docs/architecture'), { recursive: true });
    const snap = JSON.parse(readFileSync(join(REPO, 'docs/architecture/db-snapshot.json'), 'utf8'));
    for (const t of snap.tables) { delete t.indexes; delete t.uniqueConstraints; }
    writeFileSync(join(root, 'docs/architecture/db-snapshot.json'), JSON.stringify(snap));
    const b = spawnSync(process.execPath, [join(root, 'scripts/gen-architecture.mjs')], { cwd: root, encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const doc = JSON.parse(readFileSync(join(root, 'docs/architecture/architecture.json'), 'utf8'));
    assert.equal(doc.indexCoverage.captured, false);
    assert.equal(doc.indexCoverage.checked, 0);
    assert.ok(doc.indexCoverage.unexamined > 0);
    assert.ok(doc.unverified.some((u) => u.scope === 'dbSnapshot.indexes' && /not examined/i.test(u.reason)));
    assert.ok(!doc.drift.some((d) => d.field === 'unique_index'));
    // Copilot #749: the claims themselves and the grader's code are fingerprinted, so --check sees them change.
    assert.ok(Array.isArray(doc.sourceIndex.indexClaims) && doc.sourceIndex.indexClaims.length > 0, 'indexClaims missing from sourceIndex');
    assert.match(String(doc.sourceIndex.indexGrader), /^sha256:/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- Copilot review on #749 (2026-12-17) ----
const COLS = ['league_id', 'user_id', 'week_number', 'symbol'];
const idx = (o) => ({ name: 'u', unique: true, columns: COLS, partial: false, valid: true, immediate: true, ...o });
const graded = (indexes, uniqueConstraints = [], claims = claim) => gradeClaims(claims, [weekSnap({ indexes, uniqueConstraints })]);

test('an INVALID unique index (failed CREATE ... CONCURRENTLY) cannot arbitrate ON CONFLICT -> row', () => {
  assert.equal(graded([idx({ valid: false })]).rows.length, 1);
});

test('a DEFERRABLE unique constraint and its backing index cannot arbitrate ON CONFLICT -> row', () => {
  const r = graded([idx({ name: 'c', immediate: false })], [{ name: 'c', columns: COLS, deferrable: true }]);
  assert.equal(r.rows.length, 1);
});

test('index data without validity/deferrability (older capture shape) is not graded', () => {
  const r = graded([{ name: 'u', unique: true, columns: COLS, partial: false }]);
  assert.equal(r.rows.length, 0); assert.equal(r.checked, 0);
  assert.equal(r.unexamined.length, 1);
});

test('a partial ON CONFLICT met only by a partial index is NOT EXAMINED (predicates not compared), never clean', () => {
  const sql = scanClaims('supabase/migrations/3.sql',
    'insert into public.week_snapshots (league_id,user_id,week_number,symbol) values (1,2,3,4) on conflict (league_id,user_id,week_number,symbol) where entered_mid_week do nothing;');
  const r = graded([idx({ partial: true })], [], sql);
  assert.equal(r.rows.length, 0); assert.equal(r.checked, 0);
  assert.match(r.unexamined[0].reason, /partial/);
  // ...but a non-partial index on the same columns satisfies it.
  assert.equal(graded([idx({})], [], sql).checked, 1);
});

test('ON CONFLICT claims with different WHERE predicates are kept apart, not merged', () => {
  const sql = scanClaims('supabase/migrations/4.sql',
    'insert into public.week_snapshots (a) values (1) on conflict (league_id,user_id,week_number,symbol) where x do nothing;\n' +
    'insert into public.week_snapshots (a) values (1) on conflict (league_id,user_id,week_number,symbol) where y do nothing;');
  assert.equal(graded([], [], sql).rows.length + graded([], [], sql).unexamined.length, 2);
});

test('CREATE UNIQUE INDEX claim: a same-NAMED index on different columns is drift, not a match', () => {
  const sql = scanClaims('supabase/migrations/5.sql',
    'create unique index if not exists u on public.week_snapshots (league_id, user_id, week_number, symbol);');
  const r = graded([idx({ columns: ['league_id'] })], [], sql);
  assert.equal(r.rows.length, 1);
  assert.match(r.rows[0].live, /same name/);
});

test('fingerprint changes when an onConflict column list changes on the same .from() call', () => {
  const other = scanClaims('supabase/functions/x/index.ts',
    "await sb.from('week_snapshots').upsert(rows, { onConflict: 'league_id,user_id,week_number' });");
  assert.notDeepEqual(claimFingerprint(claim, []), claimFingerprint(other, []));
});

// ---- Copilot review 2 on #749 ----
test('a DROP CONSTRAINT on another table does not retire a same-named constraint claim', () => {
  const add = scanClaims('supabase/migrations/6.sql', 'alter table public.week_snapshots add constraint uq unique (league_id, user_id, week_number, symbol);');
  const otherDrop = scanDrops('supabase/migrations/7.sql', 'alter table public.trades drop constraint if exists uq;');
  assert.equal(liveClaims(add, otherDrop).length, 1);
  const sameDrop = scanDrops('supabase/migrations/7.sql', 'alter table public.week_snapshots drop constraint if exists uq;');
  assert.equal(liveClaims(add, sameDrop).length, 0);
  // an index drop never retires a constraint claim, nor a constraint drop an index claim
  const idxClaim = scanClaims('supabase/migrations/6.sql', 'create unique index uq on public.week_snapshots (league_id, user_id, week_number, symbol);');
  assert.equal(liveClaims(idxClaim, sameDrop).length, 1);
  assert.equal(liveClaims(add, scanDrops('supabase/migrations/7.sql', 'drop index if exists uq;')).length, 1);
});

test('a PARTIAL CREATE UNIQUE INDEX declaration is not verified by a full index on the same columns', () => {
  const sql = scanClaims('supabase/migrations/8.sql',
    "create unique index claims_one on public.week_snapshots (league_id, user_id, week_number, symbol) where status = 'pending';");
  const r = graded([idx({ name: 'other' })], [], sql);
  assert.equal(r.rows.length, 0); assert.equal(r.checked, 0);
  assert.match(r.unexamined[0].reason, /predicate/);
  assert.equal(graded([], [], sql).rows.length, 1, 'no index at all on those columns is still drift');
});

test('generator: supabase/migrations/deferred/ is not scanned for claims (held from db push)', () => {
  const src = readFileSync(join(REPO, 'scripts/gen-architecture.mjs'), 'utf8');
  const block = src.slice(src.indexOf('const claimFiles'), src.indexOf('const allClaims'));
  assert.match(block, /migrations\/deferred\//);
});

// ---- first real capture (2026-12-18) ----
test('a DEFERRABLE constraint still satisfies its own ADD CONSTRAINT declaration (only ON CONFLICT needs an immediate arbiter)', () => {
  const sql = scanClaims('supabase/migrations/9.sql',
    'alter table public.week_snapshots add constraint c unique (league_id, user_id, week_number, symbol) deferrable initially immediate;');
  const r = graded([idx({ name: 'c', immediate: false })], [{ name: 'c', columns: COLS, deferrable: true }], sql);
  assert.equal(r.rows.length, 0); assert.equal(r.checked, 1);
  // ...while an ON CONFLICT on those columns is still drift
  assert.equal(graded([idx({ name: 'c', immediate: false })], [{ name: 'c', columns: COLS, deferrable: true }]).rows.length, 1);
  // ...and an INVALID index never satisfies a declaration
  const ci = scanClaims('supabase/migrations/9.sql', 'create unique index c on public.week_snapshots (league_id, user_id, week_number, symbol);');
  assert.equal(graded([idx({ name: 'c', valid: false })], [], ci).rows.length, 1);
});

test('the drift row lists each usable unique once (a constraint and its backing index are one unit)', () => {
  const r = graded([idx({ name: 'week_snapshots_pkey', columns: ['id'] })], [{ name: 'week_snapshots_pkey', columns: ['id'], deferrable: false }]);
  assert.equal((r.rows[0].live.match(/week_snapshots_pkey/g) || []).length, 1);
});
