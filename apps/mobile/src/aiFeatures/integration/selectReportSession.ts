import type { ReportModelSelection } from '../../providers/selection/resolveSavedApiReport';

/** Reserve the cold selected model only for the existing owned report lane. */
export function selectReportSession<T>(
  resolve: (selection: ReportModelSelection) => Promise<T>,
) {
  return (signal: AbortSignal) =>
    resolve({ kind: 'report-lease', signal, basePurpose: 'conversation-text' });
}
