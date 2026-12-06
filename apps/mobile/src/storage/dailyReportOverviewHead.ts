import { reportOverviewRead } from './overviewReadDiagnostics';
import type { SqlDatabase } from '@orot/storage';

type OverviewHeadState = 'missing' | 'deleted';

/** Only absence or an explicit tombstone can skip schema preparation. A
 * live or malformed head still needs the full saved-report proof. */
export async function readOverviewDailyHead(
  database: SqlDatabase,
  key: string,
  current: () => boolean,
) {
  const probe: { state?: OverviewHeadState } = {};
  try {
    await database.transaction(async tx => {
      if (!current()) return;
      const result = await tx.execute(
        'SELECT deleted FROM daily_report_heads WHERE identity_key = ?',
        [key],
      );
      if (result.rows.length === 0) probe.state = 'missing';
      else if (result.rows[0]?.deleted === 1) probe.state = 'deleted';
    });
    return probe.state;
  } catch (error) {
    // Failure cannot establish either absence or a tombstone.
    reportOverviewRead('daily_head', { error });
    return undefined;
  }
}
