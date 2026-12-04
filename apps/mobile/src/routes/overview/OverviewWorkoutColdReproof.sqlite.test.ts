import { NativeModules } from 'react-native';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { readOverviewHeartWorkout } from './readOverviewHeartWorkout';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  'same',
  'revoked',
  'deleted',
  'inactive',
  'writer-keeps-retiring',
  'native-refusal',
] as const)(
  'replacement preparation waits for the same owner without spending the native recovery [%s]',
  async scenario => {
    const lane = await setup();
    const database = await openLocalAgentMemoryDatabase();
    const prior = NativeModules.OrotProviderDiagnostics;
    const pending: Promise<unknown>[] = [];
    const mutation = 'UPDATE health_observations SET ingested_at = ingested_at';
    let reproofs = 0;
    let decoded = 0;
    const report = jest.fn(
      (_feature: string, stage: string, outcome: string) => {
        if (stage === 'shared_reproof' && outcome === 'started') {
          reproofs++;
          if (
            reproofs === 1 ||
            reproofs === 3 ||
            (scenario === 'writer-keeps-retiring' && reproofs === 4)
          ) {
            if (reproofs === 3 && scenario === 'revoked') lane.revoke();
            if (reproofs === 3 && scenario === 'inactive')
              lane.transition('inactive');
            pending.push(
              reproofs === 3 && scenario === 'deleted'
                ? lane.repository.delete('health_observation', lane.first.id)
                : database.execute(mutation),
            );
          }
        }
        if (
          stage === 'shared_decode' &&
          outcome === 'available' &&
          ++decoded === 1
        )
          pending.push(database.execute(mutation));
      },
    );
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
      ...resultFor(q),
      mean: 145,
      ...(scenario === 'native-refusal' ? { status: 'unavailable' } : {}),
    }));
    const abort = new AbortController();
    try {
      const read = await readOverviewHeartWorkout(
        abort,
        () => true,
        new Date(),
      );
      await Promise.all(pending);
      // A lock notification is not a read gate; it reads like 'same'.
      const recovers = scenario === 'same' || scenario === 'revoked';
      expect(read.result).toMatchObject(
        recovers
          ? { status: 'available', mean: 120 }
          : { status: 'unavailable' },
      );
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        recovers ? 2 : 1,
      );
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      if (scenario === 'writer-keeps-retiring') expect(reproofs).toBe(4);
      if (scenario === 'same') {
        const outcomes = report.mock.calls
          .filter(
            ([, stage, outcome]) =>
              (stage === 'shared_decode' ||
                stage === 'shared_finalproof' ||
                stage === 'shared_reproof') &&
              outcome !== 'started',
          )
          .map(([, stage, outcome]) => [stage, outcome]);
        expect(outcomes).toEqual([
          ['shared_reproof', 'cancelled'],
          ['shared_reproof', 'completed'],
          ['shared_decode', 'available'],
          ['shared_finalproof', 'cancelled'],
          ['shared_reproof', 'cancelled'],
          ['shared_reproof', 'completed'],
          ['shared_decode', 'available'],
          ['shared_finalproof', 'completed'],
        ]);
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts);
      }
    } finally {
      abort.abort();
      await Promise.all(pending);
      NativeModules.OrotProviderDiagnostics = prior;
      await lane.close();
    }
  },
);

test('a workout epoch lost before cohort collection recovers independently', async () => {
  const lane = await setup();
  const abort = new AbortController();
  const database = await openLocalAgentMemoryDatabase();
  const execute = lane.statements.getMockImplementation()!;
  let writer: Promise<unknown> | undefined;
  lane.statements.mockImplementation((sql, ...args) => {
    if (!writer && sql.includes('FROM healthkit_sync_checkpoints')) {
      writer = database.execute(
        'UPDATE health_observations SET ingested_at = ingested_at',
      );
    }
    return execute(sql, ...args);
  });
  try {
    const read = await readOverviewHeartWorkout(abort, () => true, new Date());
    expect(writer).toBeDefined();
    expect(read.result).toMatchObject({ status: 'available', mean: 120 });
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
  } finally {
    abort.abort();
    await writer;
    await lane.close();
  }
});
