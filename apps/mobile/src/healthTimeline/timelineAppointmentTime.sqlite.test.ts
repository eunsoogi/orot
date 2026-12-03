import { createRecordRepository, runMigrations } from '@orot/storage';
import { appointment } from '../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  timelineIdentity,
  timelineSections,
} from './healthTimelinePresentation';
import {
  readTimelinePage,
  timelineDay,
  timelinePageSize,
  timelineRange,
} from './healthTimelineRecords';
import { timelineRecordTime } from './timelineAppointmentTime';

test('a Seoul floating appointment retains its June 3 wall clock after moving to New York', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const original = appointment(
      'floating-visit',
      '2026-06-02T15:15:00Z',
      'completed',
      true,
    );
    await repository.put('appointment', {
      ...original,
      calendarEventSnapshot: {
        ...original.calendarEventSnapshot!,
        timeZoneIdentifier: null,
        floatingStartAt: '2026-06-03T00:15:00.000',
      },
    });
    await repository.put('appointment', {
      ...appointment(
        'manual-override',
        '2026-06-02T15:15:00Z',
        'completed',
        true,
      ),
      startTimeAuthority: 'manual',
      calendarEventSnapshot: {
        ...original.calendarEventSnapshot!,
        timeZoneIdentifier: null,
        floatingStartAt: '2026-06-03T00:15:00.000',
      },
    });
    const june3 = timelineRange('2026-06-03', '2026-06-03')!;
    const options = { kind: 'appointment' as const, calendarAllowed: true };
    const page = await readTimelinePage(database, { ...options, range: june3 });
    const floating = page.records.find(
      row => row.record.id === 'floating-visit',
    )!;
    expect(timelineSections([floating]).map(section => section.key)).toEqual([
      '2026-06-03',
    ]);
    const date = new Date(timelineRecordTime(floating));
    expect([date.getHours(), date.getMinutes()]).toEqual([0, 15]);
    const june2 = timelineRange('2026-06-02', '2026-06-02')!;
    const preceding = await readTimelinePage(database, {
      ...options,
      range: june2,
    });
    const manualDay = timelineDay(new Date(original.effectiveAt));
    expect(preceding.records.map(timelineIdentity)).toEqual(
      manualDay === '2026-06-02' ? ['appointment:manual-override'] : [],
    );
    expect(page.records.some(row => row.record.id === 'manual-override')).toBe(
      manualDay === '2026-06-03',
    );
    // Fill the newest page with later wall-clock starts whose stored instants tie.
    for (let index = 0; index < timelinePageSize; index++)
      await repository.put('appointment', {
        ...original,
        id: 'later-visit-' + index,
        calendarEventSnapshot: {
          ...original.calendarEventSnapshot!,
          timeZoneIdentifier: null,
          floatingStartAt: '2026-06-03T14:00:00.000',
        },
      });
    const head = await readTimelinePage(database, { ...options, range: june3 });
    expect(head.records).toHaveLength(timelinePageSize);
    expect(head.next).toBeDefined();
    const tail = await readTimelinePage(
      database,
      { ...options, range: june3 },
      head.next,
    );
    const ids = [...head.records, ...tail.records].map(timelineIdentity);
    expect(new Set(ids).size).toBe(ids.length);
    expect(tail.records.map(timelineIdentity)).toContain(
      'appointment:floating-visit',
    );
  } finally {
    close();
  }
});
