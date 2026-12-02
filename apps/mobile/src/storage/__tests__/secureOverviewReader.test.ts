import { IOS_LIBRARY_PATH, open } from '@op-engineering/op-sqlite';
import { AppState } from 'react-native';
import { projectOverviewMetricSnapshot } from '../../routes/overview/metricLoader';
import { awaitIndependentReadSettlementResult } from '../protectedReadEpoch';
import {
  fixture,
  preferenceValue,
  preferenceUpdatedAt,
} from '../testSupport/secureOverviewReaderFixture';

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

test.each(['visible', 'covered'] as const)(
  'a held chart with same-owner writer retirement reborrows only while %s',
  async visibility => {
    const f = fixture();
    const route = new AbortController();
    const publish = jest.fn(() => f.events.push('publish'));
    const latch = () => {
      let release!: () => void;
      const pending = new Promise<void>(resolve => {
        release = resolve;
      });
      return { release, pending };
    };
    const sqlGate = latch();
    const reading = latch();
    const writer = latch();
    const dispatched = latch();
    let first = true;
    const execute = f.readerExecute.getMockImplementation()!;
    f.readerExecute.mockImplementation(async (sql, bindings) => {
      const rows = await execute(sql, bindings);
      if (first && sql.includes('health_context_generation')) {
        first = false;
        reading.release();
        await sqlGate.pending;
      }
      return rows;
    });
    f.rawWriter.execute.mockImplementationOnce(async () => {
      dispatched.release();
      await writer.pending;
      f.events.push('writer-settled');
      return { rows: [] };
    });
    const result = f.read(
      new Date(),
      new AbortController().signal,
      publish,
      undefined,
      () => ({ signal: route.signal, current: () => !route.signal.aborted }),
    );
    let mutating: ReturnType<typeof f.writer.execute> | undefined;
    try {
      await reading.pending;
      mutating = f.writer.execute('DELETE FROM health_observations');
      sqlGate.release();
      await dispatched.pending;
      expect(f.close).toHaveBeenCalledTimes(1);
      expect(publish).not.toHaveBeenCalled();
      if (visibility === 'covered') {
        route.abort();
        await expect(result).resolves.toBe('discarded');
        expect(f.close).toHaveBeenCalledTimes(1);
      } else {
        writer.release();
        await mutating;
        await expect(result).resolves.toBe('published');
        expect(f.events.join(',')).toBe(
          'begin,close,writer-settled,begin,settled,close,publish',
        );
        expect(publish).toHaveBeenCalledTimes(1);
      }
    } finally {
      sqlGate.release();
      writer.release();
      await mutating;
    }
  },
);
