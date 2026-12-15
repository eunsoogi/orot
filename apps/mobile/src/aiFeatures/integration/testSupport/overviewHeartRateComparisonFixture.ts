import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { NativeModules } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';

/** Synthetic selected and alternate trackers around both local week boundaries. */
export function overviewHeartRateComparisonFixture() {
  const oldBridge = NativeModules.ConversationExecutionModule;
  const oldFingerprint = NativeModules.OrotConsentFingerprint;
  const now = new Date(2035, 0, 21, 16);
  jest.useFakeTimers({
    now,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const generations = [
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
  ];
  let generation = generations[0];
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: async () => generation,
  };
  NativeModules.OrotConsentFingerprint = {
    sha256: async (value: string) =>
      require('node:crypto').createHash('sha256').update(value).digest('hex'),
  };
  const { database: raw, close } = openSqliteTestDatabase(':memory:');
  const database = guardedNativeDatabase(raw);
  const records = createRecordRepository(database);
  const put = (
    id: string,
    day: number,
    hour: number,
    amount: number,
    source = 'chosen-synthetic-tracker',
  ) => {
    const at = new Date(2035, 0, day, hour).toISOString();
    return records.put('health_observation', {
      id,
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      observationKind: 'measurement',
      concept: 'heart_rate',
      value: { kind: 'quantity', amount, unit: 'count/min' },
      reviewState: { status: 'unreviewed' },
      provenance: {
        origin: 'imported',
        sourceRecordIds: [],
        source: { system: 'healthkit', sourceIdentifier: source },
      },
    });
  };

  return {
    now,
    database,
    put,
    retireGeneration() {
      generation = generations[1];
    },
    async seed() {
      await prepareBorrowedDatabase(database);
      await put('older-first', 7, 0, 65.8);
      await put('older-second', 7, 13, 66);
      await put('recent-first', 14, 0, 73.8);
      await put('recent-last', 20, 23, 75.4);
      // Today's samples decide the tracker but do not contribute to either week.
      await put('partial-first', 21, 0, 111);
      await put('partial-second', 21, 1, 113);
      for (const [index, day] of [7, 8, 13, 14, 20].entries())
        await put(
          'alternate-' + index,
          day,
          10,
          150,
          'other-synthetic-tracker',
        );
    },
    close() {
      close();
      NativeModules.ConversationExecutionModule = oldBridge;
      NativeModules.OrotConsentFingerprint = oldFingerprint;
      jest.useRealTimers();
    },
  };
}
