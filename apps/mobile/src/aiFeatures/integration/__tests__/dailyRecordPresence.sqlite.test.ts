import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import type { RecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { readDailyOverviewEligibility } from '../dailyReportOverviewEligibility';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import {
  recording,
  segment,
} from '../testSupport/dailyReportTranscriptFixture';

const earlier = '2034-12-20T01:00:00Z';
const midnight = '2035-01-01T00:00:00.000Z';
const common = {
  effectiveAt: earlier,
  recordedAt: earlier,
  ingestedAt: earlier,
  provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
};

async function presence(
  seed: (records: RecordRepository) => Promise<unknown>,
  options: { now?: string; failOn?: RegExp; seen?: string[] } = {},
) {
  const { database, close, hooks } = openFinalSaveSqlite(true);
  try {
    await prepareBorrowedDatabase(database);
    const records = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, records, () => true);
    await seed(records);
    hooks.beforeStatement = query => {
      options.seen?.push(query);
      if (options.failOn?.test(query)) throw new Error('synthetic failure');
    };
    return await readDailyOverviewEligibility({
      identity: createDailyReportIdentity('2035-01-01', 'UTC'),
      signal: new AbortController().signal,
      now: options.now ?? midnight,
      timeZone: 'UTC',
      openOwner: async () => ({ database, current: () => true }),
    });
  } finally {
    close();
  }
}

const earlierRecord: Record<
  string,
  (records: RecordRepository) => Promise<unknown>
> = {
  measurement: records =>
    records.put('health_observation', { ...reportObservation, ...common }),
  sleep: records =>
    records.put('health_observation', {
      ...common,
      id: 'synthetic-sleep',
      observationKind: 'other',
      concept: 'sleep',
      endedAt: '2034-12-20T04:00:00Z',
      value: { kind: 'text', text: 'asleepCore' },
    }),
  symptom: records =>
    records.put('symptom_entry', {
      ...common,
      id: 'synthetic-symptom',
      description: '합성 증상',
      status: 'resolved',
      resolvedAt: '2034-12-20T05:00:00Z',
    }),
  dose: records =>
    records.put('dose_event', {
      ...common,
      id: 'synthetic-dose',
      eventKind: 'taken',
      medicationAssertionId: 'synthetic-rx',
    }),
  appointment: records =>
    records.put('appointment', {
      ...common,
      id: 'synthetic-visit',
      status: 'scheduled',
    }),
  'imported document': records =>
    records.put('source_record', {
      ...common,
      id: 'synthetic-document',
      sourceKind: 'medical_document',
    }),
  'recording transcript': async records => {
    const source = recording('synthetic-recording', earlier);
    await records.put('source_record', source);
    await records.transcripts.append([segment(source)]);
  },
};

test.each(Object.keys(earlierRecord))(
  'an earlier %s is a record of another day, never an absence',
  async kind => {
    expect(await presence(earlierRecord[kind]!)).toBe('other-day');
  },
);

test('records of kinds the report never reads leave the app without records', async () => {
  expect(
    await presence(async records => {
      await records.put(
        'source_record',
        recording('synthetic-untranscribed', earlier),
      );
      await records.put('health_observation', {
        ...common,
        id: 'synthetic-allergy',
        observationKind: 'allergy',
        concept: 'allergy',
        value: { kind: 'text', text: '합성 알레르기' },
      });
    }),
  ).toBe('none');
});

test('the first instant of the day already sees a night that crossed midnight', async () => {
  expect(
    await presence(records =>
      records.put('symptom_entry', {
        ...common,
        id: 'synthetic-ongoing',
        description: '합성 지속 증상',
        status: 'active',
      }),
    ),
  ).toBe('today');
});

test('a failed look at other days claims nothing', async () => {
  expect(
    await presence(earlierRecord.measurement!, {
      failOn: /^SELECT 1 FROM health/,
    }),
  ).toBeUndefined();
});

test('a day full of records is told by opening one of them', async () => {
  const seen: string[] = [];
  const now = '2035-01-01T12:00:00.000Z';
  expect(
    await presence(
      async records => {
        for (let hour = 1; hour < 10; hour += 1)
          await records.put('health_observation', {
            ...reportObservation,
            ...common,
            id: `synthetic-today-${hour}`,
            effectiveAt: `2035-01-01T0${hour}:00:00Z`,
            ingestedAt: `2035-01-01T0${hour}:00:00Z`,
          });
      },
      { now, seen },
    ),
  ).toBe('today');
  const opened = seen.filter(query => query.includes('payload_bytes'));
  expect(opened).toEqual([expect.stringMatching(/ LIMIT 1$/)]);
});
