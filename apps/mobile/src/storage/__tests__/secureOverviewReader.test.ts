import { IOS_LIBRARY_PATH, open, type DB } from '@op-engineering/op-sqlite';
import { AppState } from 'react-native';
import { overviewShortCommitLock } from '../testSupport/overviewShortCommitLock';
import { projectOverviewMetricSnapshot } from '../../routes/overview/metricLoader';
import {
  fixture,
  preferenceValue,
  preferenceUpdatedAt,
} from '../testSupport/secureOverviewReaderFixture';

jest.mock('@op-engineering/op-sqlite', () =>
  require('../../../test-support/opSqliteMock').opSqliteMock(
    'synthetic-library',
  ),
);
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
  NativeEventEmitter: jest.fn(),
  NativeModules: {},
  Platform: { OS: 'ios' },
}));
jest.mock('../../routes/overview/metricLoader', () => ({
  projectOverviewMetricSnapshot: jest.fn(),
}));

test('production adapter opens the same existing owner and publishes only after lease release', async () => {
  const f = fixture();
  const publish = jest.fn(() => {
    f.events.push('publish');
  });
  expect(await f.read(new Date(), new AbortController().signal, publish)).toBe(
    'published',
  );
  expect(f.ready).toHaveBeenCalledTimes(1);
  expect(f.key).toHaveBeenCalledTimes(1);
  expect(f.rawWriter.execute).not.toHaveBeenCalled();
  expect(f.rawWriter.transaction).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith({
    name: 'synthetic.db',
    location: IOS_LIBRARY_PATH,
    encryptionKey: 'synthetic-key',
    readOnly: true,
    failOnCreate: true,
  });
  expect(projectOverviewMetricSnapshot).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.any(Date),
    ['sleep', 'heartRate', 'restingHeartRate', 'walkingHeartRate'],
    undefined,
    'overview-display',
  );
  expect(publish).toHaveBeenCalledWith(
    expect.objectContaining({
      selection: ['sleep', 'heartRate'],
      workoutChoiceWitness: JSON.stringify([
        preferenceUpdatedAt,
        preferenceValue,
      ]),
    }),
    expect.any(Function),
  );
  expect(f.events).toEqual(['begin', 'settled', 'close', 'publish']);
  // The first chart read asks no app-side protection witness.
  expect(f.protectedDataAvailable).not.toHaveBeenCalled();
});

// The snapshot was one committed read transaction; a later write on the
// shared connection does not retire it. Real deletions reach At a Glance
// through its committed source-deletion invalidator, which rereads.
test('a shared-connection write during reader close keeps the committed snapshot', async () => {
  const f = fixture();
  let nativeWrite: ReturnType<typeof f.writer.execute> | undefined;
  f.close.mockImplementation(() => {
    nativeWrite = f.writer.execute('DELETE FROM health_observations');
  });
  const publish = jest.fn();
  expect(await f.read(new Date(), new AbortController().signal, publish)).toBe(
    'published',
  );
  await nativeWrite;
  expect(publish).toHaveBeenCalledTimes(1);
});

test('a lock notification during the first read does not discard the chart', async () => {
  const f = fixture();
  f.close.mockImplementation(() => {
    f.event({ kind: 'protectedData', available: false });
  });
  const publish = jest.fn();
  expect(await f.read(new Date(), new AbortController().signal, publish)).toBe(
    'published',
  );
  expect(publish).toHaveBeenCalledTimes(1);
  expect(f.protectedDataAvailable).not.toHaveBeenCalled();
});

test('a real open failure stays a read failure without fallback', async () => {
  const f = fixture();
  jest.mocked(open).mockImplementationOnce(() => {
    throw new Error('Synthetic open failure.');
  });
  const publish = jest.fn();
  await expect(
    f.read(new Date(), new AbortController().signal, publish),
  ).rejects.toThrow('Protected Overview read unavailable.');
  expect(publish).not.toHaveBeenCalled();
  expect(f.protectedDataAvailable).not.toHaveBeenCalled();
});

test('legacy workout choice yields a protected receipt for the grouped heart card', async () => {
  jest.mocked(projectOverviewMetricSnapshot).mockClear();
  const f = fixture();
  const publish = jest.fn(() => {
    f.events.push('publish');
  });
  await expect(
    f.read.readWorkoutChoice(new AbortController().signal, publish),
  ).resolves.toBe('published');
  expect(publish).toHaveBeenCalledWith({
    witness: JSON.stringify([preferenceUpdatedAt, preferenceValue]),
    expires: expect.any(Number),
  });
  expect(projectOverviewMetricSnapshot).not.toHaveBeenCalled();
  expect(f.events).toEqual(['begin', 'settled', 'close', 'publish']);
});

test('keeps the non-iOS chart compatibility route without borrowing native storage', async () => {
  const platform = jest.requireMock('react-native').Platform;
  platform.OS = 'android';
  try {
    const f = fixture();
    const publish = jest.fn();
    await expect(
      f.read(new Date(), new AbortController().signal, publish),
    ).resolves.toBe('unavailable');
    expect(f.ready).not.toHaveBeenCalled();
    expect(f.protectedDataAvailable).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  } finally {
    platform.OS = 'ios';
  }
});

test('the first protected chart waits for React Native to report startup phase', async () => {
  const f = fixture();
  const phase = AppState.currentState;
  AppState.currentState = 'unknown';
  let notifyActive = () => {};
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    notifyActive = () => listener('active');
    return { remove: jest.fn() };
  });
  try {
    const publish = jest.fn();
    const result = f.read(new Date(), new AbortController().signal, publish);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(f.ready).not.toHaveBeenCalled();
    expect(f.protectedDataAvailable).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    AppState.currentState = 'active';
    notifyActive();
    await expect(result).resolves.toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
  } finally {
    AppState.currentState = phase;
  }
});

test('legacy reader close does not authorize a protected projection', async () => {
  const f = fixture(false);
  const publish = jest.fn();
  await expect(
    f.read(new Date(), new AbortController().signal, publish),
  ).resolves.toBe('discarded');
  expect(f.readerExecute).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();
});

test('a held chart publishes its committed snapshot once while a shared-connection writer runs', async () => {
  const f = fixture();
  const publish = jest.fn(() => f.events.push('publish'));
  let releaseSql!: () => void;
  let reached!: () => void;
  const sqlGate = new Promise<void>(resolve => {
    releaseSql = resolve;
  });
  const reading = new Promise<void>(resolve => {
    reached = resolve;
  });
  let first = true;
  const execute = f.readerExecute.getMockImplementation()!;
  f.readerExecute.mockImplementation(async (sql, bindings) => {
    const rows = await execute(sql, bindings);
    if (first && sql.includes('health_context_generation')) {
      first = false;
      reached();
      await sqlGate;
    }
    return rows;
  });
  const result = f.read(new Date(), new AbortController().signal, publish);
  await reading;
  const mutating = f.writer.execute('DELETE FROM health_observations');
  releaseSql();
  await mutating;
  await expect(result).resolves.toBe('published');
  // One reader connection, no writer wait, no reborrow.
  expect(f.events.join(',')).toBe('begin,settled,close,publish');
  expect(publish).toHaveBeenCalledTimes(1);
});

test.each([
  ['ordinary', true],
  ['committed', true],
  ['ordinary', false],
] as const)(
  '%s protected chart reads only once with a SQLite commit lock (release=%s)',
  async (mode, releaseDuringRead) => {
    const f = fixture();
    const locked = await overviewShortCommitLock(releaseDuringRead);
    const publish = jest.fn();
    jest.mocked(open).mockReturnValue({
      ...locked.handle,
      closeOwnedPhysical: locked.close,
    } as unknown as DB);
    try {
      const read = mode === 'ordinary' ? f.read : f.read.readCommitted;
      const snapshot = read(new Date(), new AbortController().signal, publish);
      if (releaseDuringRead) {
        await expect(snapshot).resolves.toBe('published');
        expect(publish).toHaveBeenCalledTimes(1);
      } else {
        await expect(snapshot).rejects.toThrow(
          'Protected Overview read unavailable.',
        );
        expect(publish).not.toHaveBeenCalled();
      }
      locked.verifySingleWait();
    } finally {
      await locked.finish();
    }
  },
);
