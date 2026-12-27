/**
 * The two logs (not a test). `log.txt`: one line per step in plain words with the sim clock in PT.
 * `log.jsonl`: every request and reply in full. Both are kept in memory and written by the reporter.
 * A season that keeps trying something for days can fill more than one file can hold, and then its whole report would be
 * lost: past `most` characters the requests are no longer kept, and both logs say from when.
 */
import type { JobRun } from './scheduler.ts';

const PT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23',
});
export const pt = (ms: number) => PT.format(new Date(ms)).replace(',', '') + ' PT';

export class SimLog {
  lines: string[] = [];
  jsonl: string[] = [];
  steps = 0;
  constructor(readonly dir: string, private now: () => number, private most = 200_000_000) {}
  private size = 0;
  say(text: string) { this.lines.push(`${pt(this.now())}: ${text}`); this.steps++; }
  job(r: JobRun) {
    if (r.kind === 'handler') this.say(`job ${r.job} -> ${r.fn}: ${r.status !== undefined && r.status < 300 ? 'accepted' : `HTTP ${r.status}`}`); // 200 vs 202 depends on a real timer, so only the class is logged
    else if (r.kind === 'sql' && r.note) this.say(`job ${r.job}: ${r.note}`);
  }
  request(e: { method: string; url: string; status: number; reqBody?: unknown; resBody?: string }) {
    if (this.size > this.most) return;
    const at = new Date(this.now()).toISOString(), line = JSON.stringify({ at, ...e });
    this.jsonl.push(line);
    this.size += line.length;
    if (this.size <= this.most) return;
    this.jsonl.push(JSON.stringify({ at, note: 'the log is full: later requests are not in it' }));
    this.say('the log of requests is full: later ones are not in it');
  }
}
