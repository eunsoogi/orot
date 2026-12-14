import { createRecordRepository, runMigrations } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { ensureHealthContextGeneration } from '../generation';
import { createDailyReportCalendarWindow } from '../dailyReportWindow';
import { readDailyReportPrimarySources } from '../dailyReportPrimarySources';

function day() {
  // A 25-hour civil day; the two local 01:30 occurrences differ by one hour.
  const result = createDailyReportCalendarWindow({
    requestedAt: '2026-11-01T17:00:00-05:00',
    localDate: '2026-11-01',
    timeZone: 'America/New_York',
  });
  if (result.status !== 'ready') throw Error('Missing test day');
  return result.context;
}

function point(id: string, start: string, end?: string) {
  return {
    ...healthObservation(id, 'heart_rate', start, undefined, undefined, end),
    ingestedAt: '2026-11-01T22:00:00Z',
  };
}

test.each(['canonical', 'missing', 'same-name shape mismatch'] as const)(
  'keeps complete exact eligibility, index=%s',
  async shape => {
    const f = openFinalSaveSqlite(true);
    const db = f.database;
    const context = day();
    const repo = createRecordRepository(db);
    try {
      await runMigrations(db);
      await ensureHealthContextGeneration(db);
      const rows = [
        point('first-0130', '2026-11-01T01:30:00-04:00'),
        point('second-0130', '2026-11-01T01:30:00-05:00'),
        point(
          'cross-midnight',
          '2026-10-31T23:30:00-04:00',
          '2026-11-01T00:30:00-04:00',
        ),
        point(
          'long-legacy-interval',
          '2026-10-20T11:00:00-04:00',
          '2026-11-01T00:30:00-04:00',
        ),
        point(
          'at-start-interval',
          '2026-11-01T00:00:00-04:00',
          '2026-11-01T00:30:00-04:00',
        ),
        point('before', '2026-10-31T23:59:59-04:00'),
        point(
          'ends-at-start',
          '2026-10-31T23:00:00-04:00',
          '2026-11-01T00:00:00-04:00',
        ),
        point('exact-cutoff', '2026-11-01T17:00:00-05:00'),
        {
          ...point('ingested-after', '2026-11-01T16:00:00-05:00'),
          ingestedAt: '2026-11-01T17:01:00-05:00',
        },
        point(
          'end-after-cutoff',
          '2026-11-01T16:00:00-05:00',
          '2026-11-01T17:01:00-05:00',
        ),
        point('stale', '2026-11-01T16:00:00-05:00'),
      ];
      for (const record of rows) await repo.put('health_observation', record);
      await db.execute(
        "INSERT INTO transcript_artifact_staleness (artifact_kind, artifact_id, transcript_id, superseded_segment_id, current_segment_id, invalidated_at) VALUES ('health_observation','stale','synthetic-transcript','old-segment','current-segment','2026-11-01T21:00:00Z')",
      );
      if (shape !== 'canonical')
        await db.execute('DROP INDEX health_context_heart_covering');
      if (shape === 'same-name shape mismatch')
        await db.execute(
          'CREATE INDEX health_context_heart_covering ON health_observations (id) WHERE id IS NULL',
        );
      const ids = async (purpose: 'report' | 'eligibility') => {
        let result:
          Awaited<ReturnType<typeof readDailyReportPrimarySources>> | undefined;
        await db.transaction(async tx => {
          result = await readDailyReportPrimarySources(
            tx,
            context,
            {},
            undefined,
            purpose,
          );
        });
        return result?.values.map(value => value.record.id).sort();
      };
      const statements: string[] = [];
      f.hooks.afterStatement = sql => statements.push(sql);
      const eligible = await ids('eligibility');
      expect(
        statements.some(sql => sql.includes('AS observation_cohort')),
      ).toBe(shape === 'canonical');
      expect(eligible).toEqual([
        'at-start-interval',
        'cross-midnight',
        'first-0130',
        'long-legacy-interval',
        'second-0130',
      ]);
      expect(eligible).toEqual(await ids('report'));
      // Invalid raw JSON cannot silently enter the installed expression-index
      // cohort; a valid JSON row missing typed data still fails the full reader.
      await expect(
        db.execute(
          "UPDATE health_observations SET payload_json='{' WHERE id='second-0130'",
        ),
      ).rejects.toThrow();
      // Keep the full-validation error even when another candidate already qualifies.
      await db.execute(
        "UPDATE health_observations SET payload_json=json_remove(payload_json,'$.value') WHERE id='first-0130'",
      );
      await expect(ids('eligibility')).rejects.toThrow();
      await expect(ids('report')).rejects.toThrow();
    } finally {
      f.close();
    }
  },
);
