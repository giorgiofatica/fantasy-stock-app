/**
 * activityApi: the three member reads behind League › Activity and the Claims report (20261212500000). Active members only (the server's
 * gate); a manager who has left reads nothing. Through the capture seam; an `error` or an unreadable reply is a failed read.
 */
import { seamRpc } from '../game/seamCalls';
import { activityArgs, parseActivity, parseReport, parseReportDays, type ActivityRow, type ReportRow } from './activity';

export async function readActivityPage(leagueId: string, cursor: ActivityRow | null): Promise<ActivityRow[] | null> {
  try {
    const { data, error } = await seamRpc('get_league_activity', activityArgs(leagueId, cursor));
    return error ? null : parseActivity(data);
  } catch {
    return null;
  }
}

export async function readReportDays(leagueId: string): Promise<string[] | null> {
  try {
    const { data, error } = await seamRpc('get_claims_report_days', { p_league_id: leagueId });
    return error ? null : parseReportDays(data);
  } catch {
    return null;
  }
}

export async function readReport(leagueId: string, runDate: string): Promise<ReportRow[] | null> {
  try {
    const { data, error } = await seamRpc('get_claims_report', { p_league_id: leagueId, p_run_date: runDate });
    return error ? null : parseReport(data);
  } catch {
    return null;
  }
}
