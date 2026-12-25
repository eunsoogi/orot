import { materialValues } from '../../../aiFeatures/integration/materialValues';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  earlier,
  expectRecalculation,
  expectReuse,
  firstEnd,
  initialRecord,
  later,
  withMovingHealthFixture,
} from '../testSupport/healthToolLatency/movingHealthFixture';

const between = '2026-11-20T17:00:30.000Z';

test.each([
  '2026-11-20T12:00:00-05:00',
  '2026-11-20T17:00:00.0000001Z',
  between,
])(
  'a stored observation at %s enters the later half-open period',
  async effectiveAt => {
    await withMovingHealthFixture(async ({ call, records, newReader }) => {
      await records.put('health_observation', {
        ...initialRecord,
        id: 'future',
        effectiveAt,
      });
      const first = await call(firstEnd);
      expect(materialValues(first.batch.items[1]!.content)).not.toContain(
        effectiveAt,
      );
      const second = await call(later);
      expectRecalculation(second, later);
      expect(materialValues(second.batch.items[1]!.content)).toContain(
        effectiveAt,
      );
      expect(second.batch).toEqual((await newReader()(later)).batch);
    });
  },
);

test('the exact new end is still exclusive, even across a sub-millisecond advance', async () => {
  await withMovingHealthFixture(async ({ call, records }) => {
    await records.put('health_observation', {
      ...initialRecord,
      id: 'boundary',
      effectiveAt: later,
    });
    const first = await call(firstEnd);
    const atEnd = await call(later);
    expectReuse(first, atEnd);
    const after = '2026-11-20T17:01:00.0000001Z';
    const fresh = await call(after);
    expectRecalculation(fresh, after);
    expect(materialValues(fresh.batch.items[1]!.content)).toContain(later);
  });
});

test('the repeated days path also detects an occurrence without a write', async () => {
  jest.useFakeTimers({ now: Date.parse(firstEnd) });
  try {
    await withMovingHealthFixture(async ({ call, records }) => {
      await records.put('health_observation', {
        ...initialRecord,
        id: 'scheduled',
        effectiveAt: between,
      });
      const input = { days: 2 };
      const first = await call(firstEnd, input);
      expect(materialValues(first.batch.items[1]!.content)).not.toContain(
        between,
      );
      jest.setSystemTime(Date.parse(later));
      const next = await call(later, input);
      expectRecalculation(next, later);
      expect(materialValues(next.batch.items[1]!.content)).toContain(between);
    });
  } finally {
    jest.useRealTimers();
  }
});

test('the inclusive ingestion cutoff admits an older occurrence exactly at the new end', async () => {
  await withMovingHealthFixture(async ({ call, records }) => {
    const at = '2026-11-20T16:40:00Z';
    await records.put('health_observation', {
      ...initialRecord,
      id: 'late',
      effectiveAt: at,
      ingestedAt: later,
    });
    const first = await call(firstEnd);
    expect(materialValues(first.batch.items[1]!.content)).not.toContain(at);
    const second = await call(later);
    expectRecalculation(second, later);
    expect(materialValues(second.batch.items[1]!.content)).toContain(at);
  });
});

test.each(['registration', 'dose', 'prescription', 'legacy onset'])(
  'a previously stored %s enters the next period',
  async kind => {
    await withMovingHealthFixture(
      async ({ call, records, database, newReader }) => {
        const metadata = {
          recordedAt: earlier,
          ingestedAt: earlier,
          provenance: initialRecord.provenance,
          reviewState: initialRecord.reviewState,
        };
        if (kind === 'legacy onset') {
          await records.put('symptom_entry', {
            ...metadata,
            id: 'symptom',
            effectiveAt: earlier,
            status: 'active',
            description: 'New onset',
          });
          await database.execute(
            "UPDATE symptom_entries SET payload_json = json_set(payload_json, '$.startedAt', ?) WHERE id = ?",
            [between, 'symptom'],
          );
        } else if (kind === 'prescription') {
          await records.put('medication_assertion', {
            ...metadata,
            id: 'prescription',
            effectiveAt: between,
            medicationName: 'Prescription',
            assertionKind: 'prescribed',
          });
        } else {
          await records.put(
            'medication_definition',
            medicationDefinition(
              'medication-1',
              kind === 'dose' ? earlier : later,
            ),
          );
          if (kind === 'dose')
            await records.put('dose_event', {
              ...importedDoseEvent('dose', between, 'taken'),
              ...metadata,
            });
        }
        const first = await call(firstEnd);
        const next = await call(later);
        expectRecalculation(next, later);
        const index = kind === 'legacy onset' ? 4 : 0;
        const text = kind === 'registration' ? 'Synthetic medication' : between;
        expect(materialValues(first.batch.items[index]!.content)).not.toContain(
          text,
        );
        expect(materialValues(next.batch.items[index]!.content)).toContain(
          text,
        );
        expect(next.batch).toEqual((await newReader()(later)).batch);
      },
    );
  },
);

test.each(['sleep', 'heart_rate'])(
  'a %s interval crossing the old end can change facts without a new start',
  async concept => {
    await withMovingHealthFixture(async ({ call, records, newReader }) => {
      const sleep = concept === 'sleep';
      const start = '2026-11-20T16:59:00Z';
      await records.put('health_observation', {
        ...healthObservation(
          'interval',
          sleep ? 'HKCategoryTypeIdentifierSleepAnalysis' : concept,
          start,
        ),
        ingestedAt: firstEnd,
        endedAt: sleep ? '2026-11-20T17:02:00Z' : later,
      });
      if (!sleep)
        await records.put('health_observation', {
          ...initialRecord,
          id: 'workout',
          concept: 'workout_duration',
          endedAt: between,
          value: { kind: 'quantity', amount: 30, unit: 'min' },
        });
      const first = await call(firstEnd);
      const next = await call(later);
      expectRecalculation(next, later);
      const index = sleep ? 3 : 1;
      const before = materialValues(first.batch.items[index]!.content);
      const after = materialValues(next.batch.items[index]!.content);
      expect(before).toContain(
        sleep ? '"observedAsleepSeconds":60' : '"context":"unknown"',
      );
      expect(after).toContain(
        sleep ? '"observedAsleepSeconds":120' : '"context":"workout_overlap"',
      );
      expect(next.batch).toEqual((await newReader()(later)).batch);
    });
  },
);
