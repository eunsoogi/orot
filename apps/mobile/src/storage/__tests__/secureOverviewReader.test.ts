import { IOS_LIBRARY_PATH, open, type DB } from '@op-engineering/op-sqlite';
import { AppState, NativeEventEmitter, NativeModules } from 'react-native';
import { projectOverviewMetricSnapshot } from '../../routes/overview/metricLoader';
import { createSecureOverviewReader } from '../secureOverviewReader';
import {
  awaitIndependentReadSettlementResult,
  guardedNativeDatabase,
} from '../protectedReadEpoch';

jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
  NativeEventEmitter: jest.fn(),
  NativeModules: {},
  Platform: { OS: 'ios' },
}));
jest.mock('../../routes/overview/metricLoader', () => ({
  projectOverviewMetricSnapshot: jest.fn(),
}));

const preferenceKey = 'home:metric-selection:v1';
const preferenceValue = JSON.stringify([
  'sleep',
  'workoutHeartRate',
  'heartRate',
]);
const preferenceUpdatedAt = '2035-01-15T00:00:00Z';

function fixture(physicalClose = true) {
  const events: string[] = [];
  const rawWriter = {
    execute: jest.fn(async () => ({ rows: [] })),
    transaction: jest.fn(async () => {}),
  };
  const writer = guardedNativeDatabase(rawWriter) as unknown as DB;
  const execute = jest.fn(async (sql: string, bindings?: unknown[]) =>
    sql === 'PRAGMA data_version'
      ? { rows: [{ data_version: 7 }] }
      : sql.includes('health_context_generation')
        ? { rows: [{ ready: 1 }] }
        : sql.startsWith(
              'SELECT checkpoint_key, value, updated_at FROM healthkit_sync_checkpoints',
            ) && bindings?.[0] === preferenceKey
          ? {
              rows: [
                {
                  checkpoint_key: preferenceKey,
                  value: preferenceValue,
                  updated_at: preferenceUpdatedAt,
                },
              ],
            }
          : { rows: [] },
  );
  const close = jest.fn(() => {
    events.push('close');
  });
  jest.mocked(open).mockReturnValue({
    execute,
    transaction: async (work: Parameters<DB['transaction']>[0]) => {
      events.push('begin');
      await work({ execute } as unknown as Parameters<
        Parameters<DB['transaction']>[0]
      >[0]);
      events.push('settled');
    },
    close,
    ...(physicalClose && { closeOwnedPhysical: async () => close() }),
  } as unknown as DB);
  // Drive the real neutral witness through the same native event and read
  // surfaces it uses on iOS, including protection loss during DB close.
  let event: (value: unknown) => void = () => {};
  const unsubscribe = jest.fn();
  const unsubscribePhase = jest.fn();
  const protectedDataAvailable = jest.fn(async () => true);
  NativeModules.ConversationExecutionModule = { protectedDataAvailable };
  jest.mocked(AppState.addEventListener).mockReturnValue({
    remove: unsubscribePhase,
  });
  Object.assign(NativeEventEmitter.prototype, {
    addListener(name: string, listener: (value: unknown) => void) {
      expect(name).toBe('ConversationExecutionChanged');
      event = listener;
      return { remove: unsubscribe };
    },
  });
  jest
    .mocked(projectOverviewMetricSnapshot)
    .mockResolvedValue({ metrics: {}, quantityTruncated: false });
  const key = jest.fn(async () => 'synthetic-key');
  const ready = jest.fn(async () => undefined);
  const read = createSecureOverviewReader(
    ready,
    () => writer,
    key,
    'synthetic.db',
  );
  return {
    read,
    writer,
    rawWriter,
    readerExecute: execute,
    key,
    ready,
    events,
    close,
    unsubscribe,
    unsubscribePhase,
    protectedDataAvailable,
    event: (value: unknown) => event(value),
  };
}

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
  );
  expect(publish).toHaveBeenCalledWith(
    expect.objectContaining({
      selection: ['sleep', 'heartRate'],
      workoutChoiceWitness: JSON.stringify([
        preferenceUpdatedAt,
        preferenceValue,
      ]),
    }),
  );
  expect(f.events).toEqual(['begin', 'settled', 'close', 'publish']);
  expect(f.protectedDataAvailable).toHaveBeenCalledTimes(2);
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  expect(f.unsubscribePhase).toHaveBeenCalledTimes(1);
});

test.each(['writer', 'protected-data'] as const)(
  'production adapter rejects %s revocation at synchronous close',
  async kind => {
    const f = fixture();
    let nativeWrite: ReturnType<typeof f.writer.execute> | undefined;
    f.close.mockImplementation(() => {
      if (kind === 'writer')
        nativeWrite = f.writer.execute('DELETE FROM health_observations');
      else f.event({ kind: 'protectedData', available: false });
    });
    const publish = jest.fn();
    expect(
      await f.read(new Date(), new AbortController().signal, publish),
    ).toBe('discarded');
    await nativeWrite;
    expect(publish).not.toHaveBeenCalled();
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
    expect(f.unsubscribePhase).toHaveBeenCalledTimes(1);
  },
);

test('a delayed native protection event cannot turn an SQL/open error into fallback', async () => {
  const f = fixture();
  f.protectedDataAvailable
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  jest.mocked(open).mockImplementationOnce(() => {
    throw new Error('Synthetic protection unavailable before event delivery.');
  });
  const publish = jest.fn();
  await expect(
    f.read(new Date(), new AbortController().signal, publish),
  ).resolves.toBe('discarded');
  expect(publish).not.toHaveBeenCalled();
  expect(f.protectedDataAvailable).toHaveBeenCalledTimes(2);
  expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  expect(f.unsubscribePhase).toHaveBeenCalledTimes(1);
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
  expect(await awaitIndependentReadSettlementResult(f.writer, 25)).toBe(
    'settlement_failed',
  );
});
