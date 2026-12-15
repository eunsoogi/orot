import { readProviderDiagnosticsBridge } from '../providers/diagnostics';

/** The At a Glance saved-report read boundaries that can turn a failure into
 * an error or empty widget (#3150). Fixed labels only. */
export type OverviewReadSite =
  | 'startup_session'
  | 'startup_reports'
  | 'startup_summary'
  | 'startup_possibility'
  | 'possibility_selection'
  | 'summary_read'
  | 'visit_questions'
  | 'daily_head'
  | 'daily_presentation';

/** A closed failure class. The error's text, statement, values and any
 * identifier are inspected here only and never leave this function. */
export type OverviewReadOutcome =
  | 'aborted'
  | 'not_open'
  | 'owner_retired'
  | 'sqlite_busy'
  | 'sqlite_locked'
  | 'sqlite_notadb'
  | 'sqlite_ioerr'
  | 'sqlite_corrupt'
  | 'sqlite_full'
  | 'sqlite_cantopen'
  | 'sqlite_readonly'
  | 'sqlite_schema'
  | 'sqlite_other'
  | 'json_decode'
  | 'undecodable'
  | 'no_displayable'
  | 'type_error'
  | 'other';

const sqlite: readonly [RegExp, OverviewReadOutcome][] = [
  [/SQLITE_BUSY|database is busy/i, 'sqlite_busy'],
  [/SQLITE_LOCKED|database (?:(?:table|schema) )?is locked/i, 'sqlite_locked'],
  [/SQLITE_NOTADB|not a database/i, 'sqlite_notadb'],
  [/SQLITE_IOERR|disk I\/O error/i, 'sqlite_ioerr'],
  [/SQLITE_CORRUPT|malformed/i, 'sqlite_corrupt'],
  [/SQLITE_FULL|database or disk is full/i, 'sqlite_full'],
  [/SQLITE_CANTOPEN|unable to open/i, 'sqlite_cantopen'],
  [/SQLITE_READONLY|readonly database/i, 'sqlite_readonly'],
  [/no such (table|column)|SQLITE_SCHEMA/i, 'sqlite_schema'],
  [/SQLITE_|sqlite/i, 'sqlite_other'],
];

export function classifyOverviewReadError(error: unknown): OverviewReadOutcome {
  try {
    const name = error instanceof Error ? error.name : '';
    const message = error instanceof Error ? error.message : String(error);
    if (name === 'AbortError' || /cancel/i.test(message)) return 'aborted';
    if (/is not open/i.test(message)) return 'not_open';
    if (/retired|owner .*(unavailable|moved|changed)/i.test(message))
      return 'owner_retired';
    for (const [pattern, outcome] of sqlite)
      if (pattern.test(message)) return outcome;
    if (error instanceof SyntaxError) return 'json_decode';
    if (error instanceof TypeError) return 'type_error';
  } catch {
    // Classification never throws into the read path.
  }
  return 'other';
}

/** Report one failed At a Glance read to the existing opt-in diagnostics
 * sink (`-OROT_PROVIDER_DIAGNOSTICS`). Nothing is sent when it is off. */
export function reportOverviewRead(
  site: OverviewReadSite,
  failure: OverviewReadOutcome | { readonly error: unknown },
) {
  try {
    const sink = readProviderDiagnosticsBridge();
    if (!sink) return;
    const outcome =
      typeof failure === 'string'
        ? failure
        : classifyOverviewReadError(failure.error);
    sink.report('overview_read', site, outcome);
  } catch {
    // Optional diagnostics never alter the read.
  }
}

/** A `.catch` handler that reports the failure and settles to `value`. */
export const reportedAs =
  <T>(site: OverviewReadSite, value: T) =>
  (error: unknown) => {
    reportOverviewRead(site, { error });
    return value;
  };
