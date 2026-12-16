import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { attestDailyReportHistoricalDisplay } from '../../storage/dailyReportHistoricalDisplayProof';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';
import { listRecentMaterial, readProtectedOrdinaryCatalog } from '../catalog';
import { createGeneratedReportReader } from '../readers';

test.each([
  'source deleted',
  'explicitly invalidated',
  'legacy prior',
  'prior invalidated',
  'without closed-input proof',
  'replaced bytes',
] as const)(
  'Records keeps only the exact newly proved superseded Daily body (%s)',
  scenario =>
    withReopenableDatabase(async connection => {
      const { candidate } = await dailyReportRecoveryFixture(
        connection.database,
      );
      let store = createDailyReportStorage(connection.database);
      const seed =
        scenario === 'without closed-input proof'
          ? candidate
          : {
              ...candidate,
              historicalDisplayProof: attestDailyReportHistoricalDisplay({
                runId: candidate.runId,
                context: candidate.context,
                report: candidate.result.report,
              }),
            };
      expect(await store.save(seed)).toEqual({ status: 'saved' });
      const originalText = candidate.result.report.observations[0]?.text;
      const futureText = 'Unrelated synthetic successor prose';
      if (scenario === 'legacy prior')
        await connection.database.execute(
          'DELETE FROM daily_report_historical_bodies WHERE run_id=?',
          [candidate.runId],
        );
      if (scenario === 'prior invalidated')
        await store.invalidate(candidate.runId);
      const successor = {
        ...candidate,
        runId: 'synthetic-next-daily',
        mode: { kind: 'revise' as const, expectedRunId: candidate.runId },
        result: {
          ...candidate.result,
          report: {
            ...candidate.result.report,
            observations: candidate.result.report.observations.map(row => ({
              ...row,
              text: futureText,
            })),
          },
        },
      };
      expect(await store.save(successor)).toEqual({ status: 'saved' });
      expect(await store.save(candidate)).toEqual({ status: 'stale' });
      connection.reopen();
      const database = connection.database;
      store = createDailyReportStorage(database);
      const neverOpenData = jest.fn(async () => {
        throw new Error(
          'Saved Daily prose never opens a model or source session',
        );
      });
      let current = true;
      const reader = createGeneratedReportReader(
        database,
        { data: neverOpenData, records: neverOpenData },
        candidateDatabase => current && candidateDatabase === database,
      );
      const rows = () => reader.list();
      const originalRow = (await rows()).find(
        row => row.id === candidate.runId,
      );
      if (!originalRow) throw new Error('Expected exact original catalog row');
      expect(
        (await listRecentMaterial(database)).some(
          row => row.id === candidate.runId,
        ),
      ).toBe(false);
      expect(
        (await readProtectedOrdinaryCatalog(database)).some(
          row => row.id === candidate.runId,
        ),
      ).toBe(false);
      const read = () =>
        reader.read(
          originalRow,
          new AbortController().signal,
          undefined,
          undefined,
          true,
        );
      if (
        scenario === 'legacy prior' ||
        scenario === 'prior invalidated' ||
        scenario === 'without closed-input proof'
      ) {
        expect(originalRow.unavailable).toBe(true);
        expect(await read()).toBeNull();
        return;
      }
      expect(originalRow.unavailable).toBe(false);
      const body = await read();
      const shown = body?.dailyReport?.sections
        .map(section => section.content)
        .join('\n');
      expect(shown).toContain(originalText);
      expect(shown).not.toContain(futureText);
      expect(await store.lookup(candidate.context.identity)).toMatchObject({
        status: 'saved',
        runId: successor.runId,
        revision: 2,
      });
      current = false;
      expect(await read()).toBeNull();
      current = true;
      if (scenario === 'source deleted') {
        const records = createRecordRepository(database);
        await records.delete(
          'health_observation',
          candidate.lineage[0]!.localId,
        );
        expect((await rows()).some(row => row.id === candidate.runId)).toBe(
          false,
        );
      } else {
        if (scenario === 'replaced bytes') {
          await database.execute(
            "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.syntheticProbe',1) WHERE id=?",
            [candidate.runId],
          );
        } else {
          await store.invalidate(candidate.runId);
        }
        const invalid = (await rows()).find(row => row.id === candidate.runId);
        expect(invalid?.unavailable).toBe(true);
      }
      expect(await read()).toBeNull();
      expect(neverOpenData).not.toHaveBeenCalled();
    }),
);
