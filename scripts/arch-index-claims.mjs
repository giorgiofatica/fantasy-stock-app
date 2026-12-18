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
 * carries `indexes` AND `uniqueConstraints` for THAT table. Anything else is returned as
 * `unexamined`, never as clean.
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

/**
 * @param {string} file  repo-relative path
 * @param {string} text  comment-stripped content for .sql, raw for .ts/.tsx
 * @returns claims: {kind:'on_conflict'|'create_unique_index'|'add_unique_constraint', table, cols|null, rawCols, name?, partial?, file, line}
 */
export function scanClaims(file, text) {
  const out = [];
  const push = (c, idx) => out.push({ file, line: lineOf(text, idx), ...c });
  if (file.endsWith('.sql')) {
    for (const m of text.matchAll(new RegExp(`insert\\s+into\\s+(?:public\\.)?${IDENT}[^;]*?\\bon\\s+conflict\\s*\\(([^)]*)\\)(\\s*where\\b)?`, 'gi')))
      push({ kind: 'on_conflict', table: m[1].toLowerCase(), cols: parseCols(m[2]), rawCols: m[2].trim(), partial: !!m[3] }, m.index);
    for (const m of text.matchAll(new RegExp(`create\\s+unique\\s+index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?(?:public\\.)?${IDENT}\\s+on\\s+(?:only\\s+)?(?:public\\.)?${IDENT}\\s*(?:using\\s+\\w+\\s*)?\\(([^;]*?)\\)\\s*(where\\b)?`, 'gi')))
      push({ kind: 'create_unique_index', name: m[1].toLowerCase(), table: m[2].toLowerCase(), cols: parseCols(m[3]), rawCols: m[3].trim(), partial: !!m[4] }, m.index);
    for (const m of text.matchAll(new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(?:public\\.)?${IDENT}\\s+add\\s+constraint\\s+${IDENT}\\s+unique\\s*\\(([^)]*)\\)`, 'gi')))
      push({ kind: 'add_unique_constraint', name: m[2].toLowerCase(), table: m[1].toLowerCase(), cols: parseCols(m[3]), rawCols: m[3].trim(), partial: false }, m.index);
  } else {
    // supabase-js: .from('t') ... .upsert(rows, { onConflict: 'a,b' }) in one statement.
    for (const m of text.matchAll(/\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)[^;]*?onConflict:\s*['"]([^'"]+)['"]/gi))
      push({ kind: 'on_conflict', table: m[1].toLowerCase(), cols: parseCols(m[2]), rawCols: m[2].trim(), partial: false }, m.index);
  }
  return out;
}

/** DROP INDEX / DROP CONSTRAINT names with positions, so a later drop retires an earlier claim. */
export function scanDrops(file, text) {
  const out = [];
  for (const m of text.matchAll(new RegExp(`drop\\s+index\\s+(?:concurrently\\s+)?(?:if\\s+exists\\s+)?(?:public\\.)?${IDENT}`, 'gi')))
    out.push({ name: m[1].toLowerCase(), file, line: lineOf(text, m.index) });
  for (const m of text.matchAll(new RegExp(`drop\\s+constraint\\s+(?:if\\s+exists\\s+)?${IDENT}`, 'gi')))
    out.push({ name: m[1].toLowerCase(), file, line: lineOf(text, m.index) });
  return out;
}

const pos = (a, b) => (a.file !== b.file ? (a.file < b.file ? -1 : 1) : a.line - b.line);

/** Drop claims whose named index/constraint a LATER statement drops. ON CONFLICT claims always stay. */
export function liveClaims(claims, drops) {
  return claims.filter((c) => !c.name || !drops.some((d) => d.name === c.name && pos(d, c) > 0));
}

/** Per-table: does the snapshot carry index data at all (both keys, arrays)? */
export const hasIndexData = (t) => Array.isArray(t?.indexes) && Array.isArray(t?.uniqueConstraints);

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
  // Merge identical claims (same table/kind/columns/name) so a hot upsert is one row, not twenty.
  const merged = new Map();
  for (const c of claims) {
    const k = [c.kind, c.table, c.cols ? keyOf(c.cols) : `expr:${c.rawCols}`, c.name ?? '', c.partial ? 'p' : ''].join('|');
    if (!merged.has(k)) merged.set(k, { ...c, sites: [] });
    merged.get(k).sites.push(`${c.file}:${c.line}`);
  }
  for (const c of merged.values()) {
    const label = `${c.kind === 'on_conflict' ? 'ON CONFLICT' : c.kind === 'create_unique_index' ? `CREATE UNIQUE INDEX ${c.name}` : `ADD CONSTRAINT ${c.name} UNIQUE`} (${c.rawCols}) on ${c.table}`;
    const t = byTable.get(c.table);
    if (!t) { unexamined.push({ table: c.table, claim: label, reason: 'table is not in the snapshot' }); continue; }
    if (!hasIndexData(t)) { unexamined.push({ table: c.table, claim: label, reason: 'snapshot has no index data for this table (captured before indexes were recorded)' }); continue; }
    if (!c.cols) { unexamined.push({ table: c.table, claim: label, reason: 'expression or ordered column list; only plain column lists are compared' }); continue; }
    checked++;
    const want = keyOf(c.cols);
    // A unique constraint and a non-partial unique index both satisfy ON CONFLICT (cols). A partial
    // unique index only does when the claim carries the matching WHERE; we cannot compare predicates
    // here, so partial-vs-partial counts as a match and anything else must be non-partial.
    const candidates = [
      ...t.uniqueConstraints.map((u) => ({ name: u.name, cols: u.columns, partial: false })),
      ...t.indexes.filter((i) => i.unique).map((i) => ({ name: i.name, cols: i.columns, partial: !!i.partial })),
    ].filter((i) => Array.isArray(i.cols));
    const byCols = candidates.some((i) => keyOf(i.cols) === want && (c.partial ? true : !i.partial));
    const byName = c.name && candidates.some((i) => i.name === c.name);
    const ok = c.kind === 'on_conflict' ? byCols : byCols || byName;
    if (ok) continue;
    const have = candidates.map((i) => `${i.name} (${i.cols.join(', ')}${i.partial ? ', partial' : ''})`);
    rows.push({
      table: c.table,
      severity: c.kind === 'on_conflict' ? 'high' : 'medium',
      claim: label,
      live: have.length ? `no unique index/constraint on exactly (${c.cols.join(', ')}); unique on this table: ${have.join(' · ')}` : `no unique index/constraint on exactly (${c.cols.join(', ')}); the table has NO unique index or constraint in the snapshot`,
      note: c.kind === 'on_conflict'
        ? 'ON CONFLICT (cols) needs a unique index or constraint on exactly those columns; without it Postgres raises 42P10 on every call. Either the index was never applied to prod or the snapshot is stale — re-capture before concluding.'
        : 'A migration declares this unique index/constraint (and no later migration drops it) but the snapshot has none matching. It may never have been applied, or the snapshot is stale.',
      sites: c.sites.sort(),
    });
  }
  return { rows, unexamined, checked, tablesWithData, tablesTotal: snapTables.length, captured: tablesWithData > 0 };
}
