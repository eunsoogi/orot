import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { dailyReportDeviceIdentity } from '../dailyReportFeature';
import {
  mockDailyDeviceZone,
  observeDailyDispatchSql,
} from '../testSupport/observeDailyDispatchSql';
import { createDailyReportService } from '../dailyReportService';
import {
  pauseDailyConversation,
  warmCheckpoints,
} from '../testSupport/pauseDailyConversation';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
let mockOwnerCurrent = true;
let mockProtected = true;
jest.mock('../../../agent/execution/dailyReportWarmSettingsOwner', () => ({
  readDailyReportWarmSettingsOwner: async () => ({
    isCurrent: () => mockOwnerCurrent,
    identity: 'synthetic-fixed-grant',
  }),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => mockProtected,
  ),
);
test.each([
  'current',
  'deletion',
  'changed-selection',
  'lock',
  'Stop',
  'day-change',
  'zone-change',
  'held-zone',
  'held-lock',
  'silent-lock-after-sql',
  'held-Stop',
  'continued-background',
] as const)(
  'only original eligible Daily Continue can dispatch: %s',
  async boundary => {
    let movedDay = false;
    let checkedDispatchRow = false;
    let activeZone = 'UTC';
    const timezone = mockDailyDeviceZone(() => activeZone);
    mockOwnerCurrent = true;
    mockProtected = true;
    AppState.currentState = 'active';
    const db = openSqliteTestDatabase(':memory:');
    const model = reportProvider();
    const generate = jest.spyOn(model, 'generate');
    const holdAuth =
      boundary.startsWith('held-') ||
      boundary === 'continued-background' ||
      boundary === 'silent-lock-after-sql';
    let seenAuth!: () => void, releaseAuth!: () => void;
    const authReached = new Promise<void>(resolve => {
      seenAuth = resolve;
    });
    const authGate = new Promise<void>(resolve => {
      releaseAuth = resolve;
    });
    const authorize = jest.fn(async () => {
      if (holdAuth) {
        seenAuth();
        await authGate;
      }
      return 'authorized' as const;
    });
    try {
      await prepareReportDatabase(db.database);
      let authorized = false;
      const database = observeDailyDispatchSql(db.database, () => {
        if (boundary === 'silent-lock-after-sql' && authorized)
          [checkedDispatchRow, mockProtected] = [true, false];
      });
      const service = createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'synthetic-one',
        consent: { authorize },
        isWarmDayCurrent: admitted =>
          !movedDay &&
          dailyReportDeviceIdentity('2035-01-01T12:00:00Z')?.key ===
            admitted.key,
        async resolveSelected() {
          return selectedReportProvider(model, true);
        },
      });
      const { sessions, begin, pending, resume } = await pauseDailyConversation(
        db.database,
        service,
      );
      expect(generate).not.toHaveBeenCalled();
      expect(authorize).not.toHaveBeenCalled();
      const cont = resume();
      expect(cont).toBeDefined();
      expect(await warmCheckpoints(db.database)).toMatchObject([
        { phase: 'paused' },
      ]);
      if (boundary === 'deletion')
        await createRecordRepository(db.database).delete(
          'health_observation',
          reportObservation.id,
        );
      if (boundary === 'changed-selection') mockOwnerCurrent = false;
      if (boundary === 'lock') mockProtected = false;
      if (boundary === 'Stop') sessions.cancel(1);
      if (boundary === 'day-change') movedDay = true;
      if (boundary === 'zone-change') activeZone = 'Europe/London';
      cont?.();
      cont?.();
      if (holdAuth) {
        await Promise.race([
          authReached,
          pending.then(() => {
            throw Error('Report never entered held authorization');
          }),
        ]);
        if (boundary === 'held-zone') activeZone = 'Europe/London';
        if (boundary === 'held-lock') mockProtected = false;
        if (boundary === 'held-Stop') sessions.cancel(1);
        if (boundary === 'continued-background')
          AppState.currentState = 'background';
        authorized = true;
        releaseAuth();
      }
      await pending;
      if (boundary === 'silent-lock-after-sql')
        expect(checkedDispatchRow).toBe(true);
      if (
        boundary === 'current' ||
        boundary === 'deletion' ||
        boundary === 'continued-background'
      ) {
        expect(begin).toHaveBeenCalledTimes(2);
        expect(generate.mock.calls.length).toBeGreaterThan(0);
        expect(
          (await warmCheckpoints(db.database)).some(
            row => row.phase === 'paused',
          ),
        ).toBe(false);
      } else {
        expect(generate).not.toHaveBeenCalled();
        if (holdAuth) expect(authorize.mock.calls.length).toBeGreaterThan(0);
        else expect(authorize.mock.calls.length).toBe(0);
        expect(resume()).toBeUndefined();
      }
    } finally {
      timezone.mockRestore();
      releaseAuth();
      db.close();
    }
  },
);
