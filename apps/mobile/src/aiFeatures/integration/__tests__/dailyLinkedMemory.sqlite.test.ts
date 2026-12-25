import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import {
  writeAgentMemoryWithdrawal,
  writeExactAgentMemoryDeletion,
} from '../../../storage/agentMemoryDeletionMarkers';
import { readDailyLink } from '../dailyLinkedSource';
import { fingerprint } from '../evidenceUtils';
import { prepareLinkedRows } from '../testSupport/dailyLinkedRows';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';

test.each([
  ['whose source was removed', writeAgentMemoryWithdrawal],
  ['that the person deleted', writeExactAgentMemoryDeletion],
])('a daily report links no memory %s', async (_name, stopUse) => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    const { memory } = await prepareLinkedRows(database);
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (calendar.status !== 'ready') throw new Error('No synthetic day.');
    const link = () =>
      readDailyLink(
        database,
        r.memory,
        calendar.context,
        {
          kind: 'health_observation',
          localId: reportObservation.id,
          revision: fingerprint(reportObservation),
        },
        () => true,
      );
    expect(await link()).toMatchObject({ id: memory.id });
    await stopUse(database, memory.id);
    expect(await link()).toBeUndefined();
  } finally {
    close();
  }
});
