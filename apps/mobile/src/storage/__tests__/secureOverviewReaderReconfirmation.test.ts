import { open } from '@op-engineering/op-sqlite';
import { projectOverviewMetricSnapshot } from '../../routes/overview/metricLoader';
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

function held<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

test.each(['commit', 'pending', 'cancel', 'deny'] as const)(
  'chart admits one fresh physical read only while reconfirmation stays authorized: %s',
  async mode => {
    const f = fixture();
    jest.mocked(open).mockClear();
    jest.mocked(projectOverviewMetricSnapshot).mockClear();
    const firstWriter = held<{ rows: never[] }>();
    const confirming = held<void>();
    const secondWriter = held<void>();
    const confirmation = held<boolean>();
    const signal = new AbortController();
    const publish = jest.fn();
    const newPreference = JSON.stringify(['heartRate']);
    let latestPreference = preferenceValue;
    f.readerExecute.mockImplementation(async (sql, bindings) => {
      if (sql === 'PRAGMA data_version') return { rows: [{ data_version: 8 }] };
      if (sql.includes('health_context_generation'))
        return { rows: [{ ready: 1 }] };
      if (bindings?.[0] !== 'home:metric-selection:v1') return { rows: [] };
      return {
        rows: [
          {
            checkpoint_key: 'home:metric-selection:v1',
            value: latestPreference,
            updated_at: preferenceUpdatedAt,
          },
        ],
      };
    });
    f.rawWriter.execute
      .mockImplementationOnce(() => firstWriter.promise)
      .mockImplementationOnce(async () => {
        if (mode === 'pending') await secondWriter.promise;
        latestPreference = newPreference;
        return { rows: [] };
      });
    f.protectedDataAvailable
      .mockResolvedValueOnce(true)
      .mockImplementationOnce(() => {
        confirming.resolve();
        return confirmation.promise;
      });
    const firstWrite = f.writer.execute(
      'INSERT INTO synthetic_probe VALUES (1)',
    );
    const result = f.read(new Date(), signal.signal, publish);
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(f.protectedDataAvailable).toHaveBeenCalledTimes(1);
      firstWriter.resolve({ rows: [] });
      await Promise.race([
        confirming.promise,
        result.then(outcome => {
          throw new Error(`Chart settled before reconfirmation: ${outcome}`);
        }),
      ]);
      expect(open).not.toHaveBeenCalled();
      const write =
        mode === 'commit' || mode === 'pending'
          ? f.writer.execute('UPDATE synthetic_probe SET selection = ?', [
              newPreference,
            ])
          : undefined;
      if (mode === 'commit') await write;
      expect(publish).not.toHaveBeenCalled();
      if (mode === 'cancel') signal.abort();
      confirmation.resolve(mode !== 'deny');
      if (mode === 'pending') {
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.protectedDataAvailable).toHaveBeenCalledTimes(2);
        expect(open).not.toHaveBeenCalled();
        secondWriter.resolve();
        await write;
      }
      if (mode === 'commit' || mode === 'pending') {
        await expect(result).resolves.toBe('published');
        expect(open).toHaveBeenCalledTimes(1);
        expect(f.close).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledWith(
          expect.objectContaining({
            selection: ['heartRate'],
            workoutChoiceWitness: JSON.stringify([
              preferenceUpdatedAt,
              newPreference,
            ]),
          }),
        );
      } else {
        await expect(result).resolves.toBe('discarded');
        expect(open).not.toHaveBeenCalled();
        expect(projectOverviewMetricSnapshot).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
      }
    } finally {
      signal.abort();
      firstWriter.resolve({ rows: [] });
      secondWriter.resolve();
      confirmation.resolve(false);
      await firstWrite;
    }
  },
);
