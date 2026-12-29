import '../../../test-support/mocks/deviceKeychain';
import type { HealthContextTopic } from '../../healthEvidence/healthContext/types';
import type { TypedHeartRateCategory } from '../../healthEvidence/typedHeartRateEvidence';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { healthKitSample } from '../commonObservations/testSupport';
import type { CommonObservationFeature } from '../commonObservations/types';
import { doseSample, medication } from '../medications/testSupport';
import { sample as sleepSample } from '../sleep/testSupport/sleepImporterFixtures';
import {
  ask,
  beforeQuestion,
  closed,
  common,
  definitions,
  doses,
  later,
  sleep,
  type F,
  type Sync,
} from '../testSupport/closedAnswerSyncFixture';
import type { HealthKitSampleSnapshot } from '../types';

// Decision 16 of #4624: which syncs of Apple Health close an answer.
beforeEach(beforeQuestion);

const at = (hour: number) => ({
  startDate: `2026-10-04T${hour}:00:00.000Z`,
  endDate: `2026-10-04T${hour}:05:00.000Z`,
});
const quantity = (feature: CommonObservationFeature) => ({
  sync: common(feature),
  first: healthKitSample(feature, { id: 'first', ...at(10) }),
  next: healthKitSample(feature, { id: 'next', ...at(11) }),
  edited: { value: 71 },
});
const kinds: Record<
  string,
  {
    topic: HealthContextTopic;
    typedHeartRateCategory?: TypedHeartRateCategory;
    sync: Sync;
    first: HealthKitSampleSnapshot;
    next: HealthKitSampleSnapshot;
    edited: Partial<HealthKitSampleSnapshot>;
  }
> = {
  steps: { topic: 'activity', ...quantity('steps') },
  'heart rate': { topic: 'measurements', ...quantity('heartRate') },
  'resting heart rate': {
    topic: 'measurements',
    typedHeartRateCategory: 'resting_heart_rate',
    ...quantity('restingHeartRate'),
  },
  sleep: {
    topic: 'sleep',
    sync: sleep,
    first: sleepSample('first', { categoryValue: 3 }),
    next: sleepSample('next', {
      startDate: '2026-10-02T00:30:00.000Z',
      endDate: '2026-10-02T01:30:00.000Z',
      categoryValue: 4,
    }),
    edited: { categoryValue: 5 },
  },
  medication: {
    topic: 'medications',
    sync: doses,
    first: { ...doseSample('notLogged', 'Health'), id: 'first' },
    next: { ...doseSample('taken', 'Health'), id: 'next' },
    edited: { doseStatusName: 'taken', doseStatus: 4 },
  },
};

describe.each(Object.keys(kinds))('%s', name => {
  const { topic, typedHeartRateCategory, sync, first, next, edited } =
    kinds[name]!;
  const answered = async () => {
    beforeQuestion();
    const f = await setup();
    await definitions(f);
    await sync(f, [first]);
    await ask(f, topic, typedHeartRateCategory);
    expect(await closed(f)).toBe(false);
    return f;
  };

  test('ordinary syncs of the same day close nothing', async () => {
    const f = await answered();
    try {
      // Each time the app opens: nothing new, the same samples sent again
      // (also after a full reread), and samples taken since.
      await sync(f, []);
      await sync(f, [first]);
      await definitions(f);
      await sync(f, [first, next]);
      // A sample that came after the answer goes away again.
      await sync(f, [], ['next']);
      expect(await closed(f)).toBe(false);
    } finally {
      f.close();
    }
  });

  test('a changed value or a deleted sample closes the answer', async () => {
    for (const change of [
      (f: F) => sync(f, [{ ...first, ...edited } as HealthKitSampleSnapshot]),
      (f: F) => sync(f, [], ['first']),
      // An app that rewrites a sample deletes it and adds it with a new ID.
      (f: F) => sync(f, [{ ...first, id: 'again' }], ['first']),
    ]) {
      const f = await answered();
      try {
        await change(f);
        expect(await closed(f)).toBe(true);
      } finally {
        f.close();
      }
    }
  });
});

test('statistics that are added to a resting heart rate close nothing', async () => {
  const f = await setup();
  try {
    const { first } = kinds['resting heart rate']!;
    await common('restingHeartRate')(f, [first]);
    await ask(f, 'measurements', 'resting_heart_rate');
    await common('restingHeartRate')(f, [
      {
        ...first,
        heartRateSampleSummary: {
          minimum: 60,
          maximum: 75,
          mean: first.value!,
          count: 4,
        },
      },
    ]);
    const { rows } = await f.db.execute(
      "SELECT 1 FROM health_observations WHERE json_extract(payload_json, '$.heartRateSampleSummary.count') = 4",
    );
    expect(rows).toHaveLength(1);
    expect(await closed(f)).toBe(false);
  } finally {
    f.close();
  }
});

test.each([
  ['a new medication is added', [{}, medication('other', '다른 약')], false],
  ['a medication is archived', [{ isArchived: true }], true],
  ['a medication gets a nickname', [{ nickname: '아침 약' }], false],
] as const)('medication list: %s', async (_, change, expected) => {
  const f = await setup();
  try {
    await definitions(f);
    await doses(f, [kinds.medication!.first]);
    await ask(f, 'medications');
    await definitions(f, ...change);
    expect(await closed(f)).toBe(expected);
  } finally {
    f.close();
  }
});

test('a symptom comes from the person, and only its edit or deletion closes the answer', async () => {
  for (const change of ['none', 'edited', 'deleted'] as const) {
    beforeQuestion();
    const f = await setup();
    try {
      const entry = {
        id: 'symptom',
        effectiveAt: '2026-10-03T00:00:00.000Z',
        ingestedAt: '2026-10-03T00:00:00.000Z',
        recordedAt: '2026-10-03T00:00:00.000Z',
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        description: '두통',
      };
      const put = (value: object) =>
        f.repository.put('symptom_entry', value as never);
      await put(entry);
      await ask(f, 'symptoms');
      await put({ ...entry, id: 'later', ingestedAt: later() });
      if (change === 'edited') await put({ ...entry, description: '어지러움' });
      // The deletion is fenced first; its other steps can still be pending.
      if (change === 'deleted')
        await f.db.execute(
          "INSERT INTO legacy_symptom_deleted (id) VALUES ('symptom')",
        );
      expect(await closed(f)).toBe(change !== 'none');
    } finally {
      f.close();
    }
  }
});
