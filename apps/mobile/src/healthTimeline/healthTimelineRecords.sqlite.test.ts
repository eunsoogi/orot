import { createRecordRepository, runMigrations } from '@orot/storage';
import {
  appointment,
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  timelineIdentity,
  timelineSections,
} from './healthTimelinePresentation';
import {
  readTimelinePage,
  readTimelineRecord,
  timelineDay,
  timelinePageSize,
  timelineRange,
} from './healthTimelineRecords';

test('pages exact mixed-source identities across offsets and local day boundaries', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const beforeMidnight = new Date(2026, 9, 8, 23, 59).toISOString();
    const midnight = new Date(2026, 9, 9).toISOString();
    const exclusiveEnd = new Date(2026, 9, 10).toISOString();
    const range = timelineRange('2026-10-08', '2026-10-09')!;
    const query = { range, kind: null, calendarAllowed: true };
    const offsetMidnight = new Date(Date.parse(midnight) + 9 * 3600000)
      .toISOString()
      .replace('Z', '+09:00');

    await repository.put(
      'medication_definition',
      medicationDefinition('medication-1', midnight),
    );
    await repository.put('dose_event', {
      ...importedDoseEvent('shared', offsetMidnight, 'skipped'),
      ingestedAt: exclusiveEnd,
    });
    await repository.put(
      'appointment',
      appointment('manual-visit', beforeMidnight, 'completed', false),
    );
    await repository.put('encounter', {
      id: 'recorded-visit',
      encounterKind: 'outpatient',
      effectiveAt: midnight,
      recordedAt: midnight,
      ingestedAt: midnight,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    await repository.put(
      'appointment',
      appointment('calendar-visit', midnight, 'completed', true),
    );
    await repository.put(
      'appointment',
      appointment('scheduled', midnight, 'scheduled', true),
    );
    await repository.put('health_observation', {
      ...healthObservation('exclusive', 'body_mass', exclusiveEnd),
      ingestedAt: exclusiveEnd,
    });
    await repository.put('symptom_entry', {
      id: 'shared',
      effectiveAt: midnight,
      recordedAt: midnight,
      ingestedAt: midnight,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      description: 'Synthetic symptom',
      status: 'active',
    });
    for (let index = 0; index < timelinePageSize; index++)
      await repository.put('health_observation', {
        ...healthObservation('row-' + index, 'body_mass', midnight),
        ingestedAt: exclusiveEnd,
      });

    const first = await readTimelinePage(database, query);
    expect(first.records).toHaveLength(timelinePageSize);
    expect(first.next).toBeDefined();
    const second = await readTimelinePage(database, query, first.next);
    expect(second.next).toBeUndefined();
    const complete = [...first.records, ...second.records];
    const ids = complete.map(timelineIdentity);
    expect(ids).toHaveLength(timelinePageSize + 5);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('symptom_entry:shared');
    expect(ids.at(-1)).toBe('appointment:manual-visit');
    expect(ids).toContain('dose_event:shared');
    expect(timelineSections(complete).map(section => section.key)).toEqual([
      '2026-10-09',
      '2026-10-08',
    ]);

    const doses = await readTimelinePage(database, {
      ...query,
      kind: 'dose_event',
    });
    expect(doses.records).toEqual([
      expect.objectContaining({ medicationName: 'Synthetic medication' }),
    ]);
    const visits = await readTimelinePage(database, {
      ...query,
      kind: 'appointment',
      calendarAllowed: false,
    });
    expect(visits.records.map(timelineIdentity)).toEqual([
      'encounter:recorded-visit',
      'appointment:manual-visit',
    ]);
    expect(
      await readTimelineRecord(
        database,
        { kind: 'appointment', id: 'calendar-visit' },
        false,
      ),
    ).toBeNull();
    expect(
      await readTimelineRecord(
        database,
        { kind: 'dose_event', id: 'shared' },
        true,
      ),
    ).toEqual(doses.records[0]);

    await database.execute(
      'INSERT INTO legacy_symptom_deleted (id) VALUES (?)',
      ['shared'],
    );
    expect(
      (await readTimelinePage(database, { ...query, kind: 'symptom_entry' }))
        .records,
    ).toEqual([]);
    expect(
      await readTimelineRecord(
        database,
        { kind: 'symptom_entry', id: 'shared' },
        true,
      ),
    ).toBeNull();
    await repository.delete('dose_event', 'shared');
    expect(
      await readTimelineRecord(
        database,
        { kind: 'dose_event', id: 'shared' },
        true,
      ),
    ).toBeNull();
  } finally {
    close();
  }
});

test('uses inclusive local calendar days and rejects invalid dates', () => {
  const range = timelineRange('2026-03-08', '2026-03-08')!;
  expect(timelineDay(new Date(range.from))).toBe('2026-03-08');
  expect(timelineDay(new Date(Date.parse(range.to) - 1))).toBe('2026-03-08');
  expect(timelineDay(new Date(range.to))).toBe('2026-03-09');
  expect(timelineRange('2026-02-30', '2026-03-08')).toBeNull();
  expect(timelineRange('2026-03-09', '2026-03-08')).toBeNull();
});
