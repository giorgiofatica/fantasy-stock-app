/**
 * Unique-index / unique-constraint CLAIMS found in the repo, and their grading against
 * db-snapshot.json. Pure (no fs, no process state) so it is unit-testable by import:
 *
 *   node --test scripts/arch-index-claims.test.mjs
 *
 * Why: db-snapshot.json used to record no indexes (STATUS item 38), so a migration's
 * `CREATE UNIQUE INDEX`, or an `ON CONFLICT (cols)` that REQUIRES one, could not be
 * checked against prod. Without a matching unique index Postgres raises 42P10 on every
 * such upsert, and a migration applying cleanly says nothing about the index existing.
 *
 * Verdict scope rule (CLAUDE.md partial-state #5): a table is graded only if the snapshot
 * carries `indexes` AND `uniqueConstraints` for THAT table, with the fields that decide
 * whether an index can arbitrate ON CONFLICT (index `valid` + `immediate`, constraint
 * `deferrable`). Anything else is returned as `unexamined`, never as clean.
 */

const IDENT = '"?([a-z_][a-z0-9_]*)"?';
const normCol = (c) => c.trim().replace(/^public\./i, '').replace(/"/g, '').replace(/\s+/g, ' ').toLowerCase();
/** Split a column list on top-level commas. Returns null if it contains an expression. */
export function parseCols(list) {
  const cols = list.split(',').map(normCol).filter(Boolean);
  if (!cols.length) return null;
  if (cols.some((c) => !/^[a-z_][a-z0-9_]*$/.test(c))) return null; // expression / opclass / ordering: not examinable here
  return cols;
}
const keyOf = (cols) => [...cols].sort().join(',');
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
/** A WHERE predicate, normalised for comparison/merging only (never evaluated). */
const normPred = (p) => (p ? p.replace(/\s+/g, ' ').trim().toLowerCase() : '');

/**
 * @param {string} file  repo-relative path
 * @param {string} text  comment-stripped content for .sql, raw for .ts/.tsx
 * @returns claims: {kind:'on_conflict'|'create_unique_index'|'add_unique_constraint', table, cols|null, rawCols, name?, partial, predicate, file, line}
 */
export function scanClaims(file, text) {
  const out = [];
  const push = (c, idx) => out.push({ file, line: lineOf(text, idx), ...c });
  if (file.endsWith('.sql')) {
    for (const m of text.matchAll(new RegExp(`insert\\s+into\\s+(?:public\\.)?${IDENT}[^;]*?\\bon\\s+conflict\\s*\\(([^)]*)\\)(?:\\s*where\\b([\\s\\S]*?)\\bdo\\b)?`, 'gi')))
      push({ kind: 'on_conflict', table: m[1].toLowerCase(), cols: parseCols(m[2]), rawCols: m[2].trim(), partial: m[3] !== undefined, predicate: normPred(m[3]) }, m.index);
    for (const m of text.matchAll(new RegExp(`create\\s+unique\\s+index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?(?:public\\.)?${IDENT}\\s+on\\s+(?:only\\s+)?(?:public\\.)?${IDENT}\\s*(?:using\\s+\\w+\\s*)?\\(([^;]*?)\\)\\s*(?:where\\b([^;]*))?`, 'gi')))
      push({ kind: 'create_unique_index', name: m[1].toLowerCase(), table: m[2].toLowerCase(), cols: parseCols(m[3]), rawCols: m[3].trim(), partial: m[4] !== undefined, predicate: normPred(m[4]) }, m.index);
    for (const m of text.matchAll(new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(?:public\\.)?${IDENT}\\s+add\\s+constraint\\s+${IDENT}\\s+unique\\s*\\(([^)]*)\\)`, 'gi')))
      push({ kind: 'add_unique_constraint', name: m[2].toLowerCase(), table: m[1].toLowerCase(), cols: parseCols(m[3]), rawCols: m[3].trim(), partial: false, predicate: '' }, m.index);
  } else {
    // supabase-js: .from('t') ... .upsert(rows, { onConflict: 'a,b' }) in one statement.
    for (const m of text.matchAll(/\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)[^;]*?onConflict:\s*['"]([^'"]+)['"]/gi))
      push({ kind: 'on_conflict', table: m[1].toLowerCase(), cols: parseCols(m[2]), rawCols: m[2].trim(), partial: false, predicate: '' }, m.index);
  }
  return out;
}

/**
 * DROP INDEX / DROP CONSTRAINT names with positions, so a later drop retires an earlier claim.
 * Index names are schema-wide; constraint names are per TABLE, so a constraint drop records the
 * ALTER TABLE it belongs to and only retires a claim on that table.
 */
export function scanDrops(file, text) {
  const out = [];
  for (const m of text.matchAll(new RegExp(`drop\\s+index\\s+(?:concurrently\\s+)?(?:if\\s+exists\\s+)?(?:public\\.)?${IDENT}`, 'gi')))
    out.push({ kind: 'index', name: m[1].toLowerCase(), table: null, file, line: lineOf(text, m.index) });
  for (const m of text.matchAll(new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(?:public\\.)?${IDENT}[^;]*?\\bdrop\\s+constraint\\s+(?:if\\s+exists\\s+)?${IDENT}`, 'gi')))
    out.push({ kind: 'constraint', name: m[2].toLowerCase(), table: m[1].toLowerCase(), file, line: lineOf(text, m.index) });
  return out;
}

const pos = (a, b) => (a.file !== b.file ? (a.file < b.file ? -1 : 1) : a.line - b.line);

/**
 * Drop claims whose named index/constraint a LATER statement drops: an index claim by DROP INDEX,
 * a constraint claim by DROP CONSTRAINT on the SAME table. ON CONFLICT claims always stay.
 */
export function liveClaims(claims, drops) {
  const retires = (d, c) => d.name === c.name && pos(d, c) > 0 &&
    (c.kind === 'create_unique_index' ? d.kind === 'index' : d.kind === 'constraint' && d.table === c.table);
  return claims.filter((c) => !c.name || !drops.some((d) => retires(d, c)));
}

/**
 * Per-table: does the snapshot carry GRADABLE index data? Both arrays, and every entry carries
 * the fields that decide arbiter eligibility. An index left invalid by a failed CREATE ... CONCURRENTLY,
 * or a DEFERRABLE constraint (whose backing index is not `immediate`), cannot arbitrate ON CONFLICT,
 * so data without those fields cannot support a "satisfied" verdict and is not graded.
 */
export const hasIndexData = (t) =>
  Array.isArray(t?.indexes) && Array.isArray(t?.uniqueConstraints) &&
  t.indexes.every((i) => typeof i?.valid === 'boolean' && typeof i?.immediate === 'boolean' && typeof i?.partial === 'boolean') &&
  t.uniqueConstraints.every((u) => typeof u?.deferrable === 'boolean');

/**
 * Stable fingerprint of the claims and drops, for gen-architecture's sourceIndex: a changed
 * onConflict column list on an unchanged `.from(t)` call must make the map stale.
 */
export function claimFingerprint(claims, drops) {
  return [
    ...claims.map((c) => `${c.file}:${c.line} ${c.kind} ${c.table} (${c.rawCols})${c.name ? ` ${c.name}` : ''}${c.partial ? ` where ${c.predicate}` : ''}`),
    ...drops.map((d) => `${d.file}:${d.line} drop ${d.name}`),
  ].sort();
}

/**
 * Grade claims against snapshot tables (array of snapshot `tables` entries).
 * @returns {{rows, unexamined, checked, tablesWithData, tablesTotal, captured}}
 *  rows       drift rows {table, severity, claim, live, note, sites}
 *  unexamined [{table, reason, claim}] -- every claim we did NOT grade, with why
 */
export function gradeClaims(claims, snapTables) {
  const byTable = new Map(snapTables.map((t) => [t.name, t]));
  const tablesWithData = snapTables.filter(hasIndexData).length;
  const rows = [];
  const unexamined = [];
  let checked = 0;
  // Merge identical claims (same table/kind/columns/name/predicate) so a hot upsert is one row, not
  // twenty. The predicate is part of the key: two partial upserts with different WHEREs are different claims.
  const merged = new Map();
  for (const c of claims) {
    const k = [c.kind, c.table, c.cols ? keyOf(c.cols) : `expr:${c.rawCols}`, c.name ?? '', c.partial ? `p:${c.predicate ?? ''}` : ''].join('|');
    if (!merged.has(k)) merged.set(k, { ...c, sites: [] });
    merged.get(k).sites.push(`${c.file}:${c.line}`);
  }
  for (const c of merged.values()) {
    const label = `${c.kind === 'on_conflict' ? 'ON CONFLICT' : c.kind === 'create_unique_index' ? `CREATE UNIQUE INDEX ${c.name}` : `ADD CONSTRAINT ${c.name} UNIQUE`} (${c.rawCols}) on ${c.table}`;
    const t = byTable.get(c.table);
    if (!t) { unexamined.push({ table: c.table, claim: label, reason: 'table is not in the snapshot' }); continue; }
    if (!hasIndexData(t)) { unexamined.push({ table: c.table, claim: label, reason: 'snapshot has no gradable index data for this table (captured before indexes, validity and deferrability were recorded)' }); continue; }
    if (!c.cols) { unexamined.push({ table: c.table, claim: label, reason: 'expression or ordered column list; only plain column lists are compared' }); continue; }
    const want = keyOf(c.cols);
    // ON CONFLICT needs an ARBITER: a non-deferrable unique constraint, or a VALID, IMMEDIATE unique
    // index (a deferrable constraint's backing index is not immediate, so it drops out too). A
    // DECLARATION only needs the unique to exist and be valid: a migration that declares a constraint
    // DEFERRABLE on purpose (claims_pending_order_key) is satisfied by exactly that.
    const arbiter = c.kind === 'on_conflict';
    const seen = new Set();
    const candidates = [
      ...t.uniqueConstraints.filter((u) => !arbiter || !u.deferrable).map((u) => ({ name: u.name, cols: u.columns, partial: false })),
      ...t.indexes.filter((i) => i.unique && i.valid && (!arbiter || i.immediate)).map((i) => ({ name: i.name, cols: i.columns, partial: i.partial })),
    ].filter((i) => Array.isArray(i.cols) && i.cols.every((x) => typeof x === 'string'))
      // a constraint and the index backing it share a name: one unit, listed once
      .filter((i) => (seen.has(i.name) ? false : (seen.add(i.name), true)));
    const sameCols = candidates.filter((i) => keyOf(i.cols) === want);
    // Name alone never satisfies a claim (CREATE UNIQUE INDEX IF NOT EXISTS keeps a pre-existing,
    // differently-defined index). A non-partial match on the columns satisfies any claim. A partial
    // index only serves a claim whose WHERE implies its predicate, which we do not compare: a partial
    // claim met only by partial indexes is NOT EXAMINED; a plain claim can never use one, so drift.
    // A PARTIAL index DECLARATION is about its predicate too (which rows it constrains): no index on
    // the columns is drift, but any match, full or partial, leaves the predicate unverified.
    if (c.kind !== 'on_conflict' && c.partial && sameCols.length) {
      unexamined.push({ table: c.table, claim: label, reason: `declared as a partial unique index; ${sameCols.map((i) => i.name).join(', ')} covers the columns but its WHERE predicate is not compared` });
      continue;
    }
    if (sameCols.some((i) => !i.partial)) { checked++; continue; }
    if (c.partial && sameCols.length) {
      unexamined.push({ table: c.table, claim: label, reason: `only a partial unique index matches (${sameCols.map((i) => i.name).join(', ')}); WHERE predicates are not compared` });
      continue;
    }
    checked++;
    const have = candidates.map((i) => `${i.name} (${i.cols.join(', ')}${i.partial ? ', partial' : ''})`);
    const named = c.name ? [...t.indexes, ...t.uniqueConstraints].find((i) => i.name === c.name) : null;
    const sameName = named ? ` An index or constraint with the same name exists but has different columns or cannot arbitrate (invalid, deferrable or partial): ${named.name} (${(named.columns || []).join(', ')}).` : '';
    rows.push({
      table: c.table,
      severity: c.kind === 'on_conflict' ? 'high' : 'medium',
      claim: label,
      live: (have.length ? `no usable unique index/constraint on exactly (${c.cols.join(', ')}); usable unique on this table: ${have.join(' · ')}` : `no usable unique index/constraint on exactly (${c.cols.join(', ')}); the table has no valid, immediate unique index or constraint in the snapshot`) + sameName,
      note: c.kind === 'on_conflict'
        ? 'ON CONFLICT (cols) needs a unique index or constraint on exactly those columns; without it Postgres raises 42P10 on every call. Either the index was never applied to prod or the snapshot is stale — re-capture before concluding.'
        : 'A migration declares this unique index/constraint (and no later migration drops it) but the snapshot has none matching. It may never have been applied, or the snapshot is stale.',
      sites: c.sites.sort(),
    });
  }
  return { rows, unexamined, checked, tablesWithData, tablesTotal: snapTables.length, captured: tablesWithData > 0 };
}
