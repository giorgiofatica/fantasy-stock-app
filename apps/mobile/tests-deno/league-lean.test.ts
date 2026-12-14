// League without the small lines (Giorgio, 2026-12-12, "yes to league"; board #call-lean-league).
import { assert, assertEquals } from 'jsr:@std/assert';
import { gainColumnWidth, GAIN_MIN } from '../lib/game/leagueView.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const table = SOURCES['components/game/StandingsTable.tsx'];
const schedule = SOURCES['components/game/ScheduleList.tsx'];
const league = SOURCES['app/(tabs)/league.tsx'];

Deno.test('Standings has no column head: the rows start under the tabs', () => {
  for (const gone of ['HeadLabel', 'styles.head}', 'throughLabel', 'text="W–L"', 'text="Season gain"']) assert(!table.includes(gone), `${gone} is still drawn`);
  assert(!league.includes('throughLabel') && !league.includes('standingsColumnLabel'));
  // Week 1 still has no leading rank: that fact stays.
  assert(league.includes('nothingScored={throughWeek === 0}'));
});

Deno.test('the gain column is as wide as its widest amount, never under 86', () => {
  assertEquals(gainColumnWidth(1, []), GAIN_MIN);
  assertEquals(gainColumnWidth(1, ['+$1.00']), GAIN_MIN);
  const wide = gainColumnWidth(1, ['+$1.00', '−$1,207.42']);
  assert(wide > GAIN_MIN, 'a long amount widens the column, so every record lines up');
  assert(gainColumnWidth(2, ['−$1,207.42']) > wide);
  // The amounts stop at 1.3x, so does the column.
  assertEquals(gainColumnWidth(1.3, ['−$1,207.42']), gainColumnWidth(3, ['−$1,207.42']));
  assert(table.includes('gainWidth: gainColumnWidth(fontScale, figures.map((f) => f.gainText))'));
});

Deno.test('VoiceOver still says what the head said: "record" and "season gain" on each standings row', () => {
  assert(/<ManagerRow[\s\S]*?\bsayRecord\b/.test(table));
  const row = SOURCES['components/sp/gn/ManagerRow.tsx'];
  assert(row.includes("${sayRecord ? 'record ' : ''}${record}, ${gainText} season gain"));
  // History stays exactly as it was.
  assert(!SOURCES['components/game/HistoryList.tsx'].includes('sayRecord'));
});

Deno.test('Schedule drops "vs", "Next" and the playoff line; VoiceOver keeps "against" and "next"', () => {
  assert(!schedule.includes('Then the playoffs') && !schedule.includes('playoffLine'));
  assert(!league.includes('playoffLine'));
  assert(schedule.includes('<ScheduleWeekRow key={r.week} row={r} neutralResult lean />'));
  assert(schedule.includes("r.opponent === null ? '' : lean ? keepName(r.opponent) : vsOpponentLabel(keepName(r.opponent))"));
  assert(schedule.includes("r.state === 'next' && !lean ? ("));
  assert(schedule.includes('`against ${r.opponent}`') && schedule.includes('`${wk}, ${what}, next`'));
});

Deno.test('the season recap shares the row and stays as it was', () => {
  const recap = SOURCES['components/game/SeasonRecap.tsx'];
  const row = recap.slice(recap.indexOf('<ScheduleWeekRow'), recap.indexOf('/>', recap.indexOf('<ScheduleWeekRow')));
  assert(row.length > 0 && !row.includes('lean'));
});
