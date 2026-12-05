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

// Unrelated writers during the shared proof and decode keep the first native
// result and spend no recovery. A deletion reaches the card as an event
// (`OverviewWorkoutOuterProof.test.tsx`); leaving the foreground still stops it.
test.each([
  'same',
  'revoked',
  'inactive',
  'writer-keeps-retiring',
  'native-refusal',
] as const)(
  'unrelated writers keep the first workout read [%s]',
  async scenario => {
    const lane = await setup();
    const database = await openLocalAgentMemoryDatabase();
    const prior = NativeModules.OrotProviderDiagnostics;
    const pending: Promise<unknown>[] = [];
    const mutation = 'UPDATE health_observations SET ingested_at = ingested_at';
    let reproofs = 0;
    const report = jest.fn(
      (_feature: string, stage: string, outcome: string) => {
        if (stage === 'shared_reproof' && outcome === 'started') {
          reproofs++;
          if (scenario === 'revoked') lane.revoke();
          if (scenario === 'inactive') lane.transition('inactive');
          pending.push(database.execute(mutation));
          if (scenario === 'writer-keeps-retiring')
            pending.push(database.execute(mutation));
        }
        if (stage === 'shared_decode' && outcome === 'available')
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
      const available =
        scenario !== 'inactive' && scenario !== 'native-refusal';
      expect(read.result).toMatchObject(
        available
          ? { status: 'available', mean: 145 }
          : { status: 'unavailable' },
      );
      expect(reproofs).toBeGreaterThan(0);
      // No writer spends a second native read.
      expect(
        lane.queryWorkoutPeriodHeartRate.mock.calls.length,
      ).toBeLessThanOrEqual(1);
      if (available)
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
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
