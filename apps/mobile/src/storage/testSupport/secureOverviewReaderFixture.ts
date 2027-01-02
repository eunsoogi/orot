import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { open, type DB } from '../officialDatabaseClient';
import { AppState, NativeEventEmitter } from 'react-native';
import { projectOverviewMetricSnapshot } from '../../routes/overview/metricLoader';
import { createSecureOverviewReader } from '../secureOverviewReader';
import { guardedNativeDatabase } from '../protectedReadEpoch';

const setExecution = mockNativeModulePerTest('ConversationExecutionModule');

const preferenceKey = 'home:metric-selection:v1';
export const preferenceValue = JSON.stringify([
  'sleep',
  'workoutHeartRate',
  'heartRate',
]);
export const preferenceUpdatedAt = '2035-01-15T00:00:00Z';

export function fixture(physicalClose = true) {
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
    closeAsync: async () => close(),
    ...(physicalClose && { closeOwnedPhysical: async () => close() }),
  } as unknown as DB);
  // Drive the real neutral witness through the same native event and read
  // surfaces it uses on iOS, including protection loss during DB close.
  let event: (value: unknown) => void = () => {};
  const unsubscribe = jest.fn();
  const unsubscribePhase = jest.fn();
  const protectedDataAvailable = jest.fn(async () => true);
  setExecution({ protectedDataAvailable });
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
