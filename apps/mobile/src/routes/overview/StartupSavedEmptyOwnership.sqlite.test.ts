import {
  prepareBorrowedDatabase,
  withMigratedConnection,
} from '../../../test-support/withMigratedDatabase';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { readStartupOverviewReports } from './readStartupOverviewReports';

test.each(['retire', 'replaced'] as const)(
  'verified-empty saved-report admission expires when its own owner is %s',
  async kind => {
    const f = openFinalSaveSqlite(true);
    const input = new AbortController();
    let owns = true;
    try {
      await prepareBorrowedDatabase(f.database);
      const reports = await readStartupOverviewReports({
        selected: new Set(['summary', 'possibility']),
        database: f.database,
        isCurrentDatabase: candidate => owns && candidate === f.database,
        signal: input.signal,
      });
      expect(reports.summary.status).toBe('verified-empty');
      expect(reports.possibility.status).toBe('verified-empty');
      expect(reports.current()).toBe(true);
      await expect(reports.confirm()).resolves.toBe(true);
      if (kind === 'retire') reports.retire();
      else owns = false;
      expect(input.signal.aborted).toBe(false);
      expect(reports.current()).toBe(false);
      await expect(reports.confirm()).resolves.toBe(false);
      reports.retire();
    } finally {
      input.abort();
      f.close();
    }
  },
);

test('unavailable database is not represented as verified empty', async () => {
  await withMigratedConnection(openFinalSaveSqlite(true), async f => {
    const reports = await readStartupOverviewReports({
      selected: new Set(['summary', 'possibility']),
      database: f.database,
      isCurrentDatabase: () => false,
      signal: new AbortController().signal,
    });
    expect(reports.summary.status).not.toBe('verified-empty');
    expect(reports.possibility.status).not.toBe('verified-empty');
    expect(reports.current()).toBe(false);
    await expect(reports.confirm()).resolves.toBe(false);
    reports.retire();
  });
});
