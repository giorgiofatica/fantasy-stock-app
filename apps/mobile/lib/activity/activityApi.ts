/**
 * activityApi: the three member reads behind League › Activity and the Claims report (20261212500000). Active members only (the server's
 * gate); a manager who has left reads nothing. Through the capture seam; an `error` or an unreadable reply is a failed read.
 */
import { seamRpc } from '../game/seamCalls';
import { activityArgs, readActivityReply, readReportDaysReply, readReportReply, type ActivityRow, type ReportDays, type ReportRow } from './activity';

export async function readActivityPage(leagueId: string, cursor: ActivityRow | null): Promise<ActivityRow[] | null> {
  try {
    return readActivityReply(await seamRpc('get_league_activity', activityArgs(leagueId, cursor)));
  } catch {
    return null;
  }
}

export async function readReportDays(leagueId: string): Promise<ReportDays | null> {
  try {
    return readReportDaysReply(await seamRpc('get_claims_report_days', { p_league_id: leagueId }));
  } catch {
    return null;
  }
}

export async function readReport(leagueId: string, runDate: string): Promise<ReportRow[] | null> {
  try {
    return readReportReply(await seamRpc('get_claims_report', { p_league_id: leagueId, p_run_date: runDate }));
  } catch {
    return null;
  }
}
