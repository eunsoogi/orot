import { VisitQuestionCreateSchema } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { protectedSqlRead } from '../guardedMutationBoundary';
import {
  officialVisitPeriodAvailable,
  setupOfficialVisitPeriodPolicy,
} from '../legacyOfficialVisitPeriodQuarantine';
import { legacyVisitPeriodAvailable } from '../legacyVisitPeriodQuarantine';
import { ensureSavedReportSourceEdits } from '../savedReportSourceEdits';
import { periodContributorFixture } from '../testSupport/periodContributorFixture';
import { restsOnEditedSource } from '../visitGeneratedSourcePolicy';

/** A voice call sends a result only while it can prove that nothing was
 * written since the read, and a schema statement that changes nothing counts
 * as a write. The last recheck of a saved question must therefore only read. */
test('checking a saved visit question or answer again only reads', async () => {
  const f = await periodContributorFixture(
    'workout_duration',
    'measurements',
    true,
    true,
  );
  try {
    const at = '2026-10-05T00:00:00Z';
    const question = VisitQuestionCreateSchema.parse({
      id: 'synthetic-question',
      questionText: 'Synthetic question',
      rationale: 'Synthetic rationale',
      priority: 'routine',
      position: 1,
      appointmentId: 'appointment',
      evidenceSpanIds: [],
      healthContextSources: [
        {
          scope: f.source.scope,
          revision: f.source.revision,
          deletionGeneration: f.source.deletionGeneration,
        },
      ],
      generatedArtifactSources: [
        {
          kind: 'generated_summary',
          type: 'daily_report',
          id: 'synthetic-report',
          revision: 'synthetic-revision',
        },
      ],
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'derived', sourceRecordIds: ['synthetic-period'] },
      reviewState: { status: 'unreviewed' },
    });
    await f.repository.put('visit_question', question);
    const check = (observe: (sql: string) => void) =>
      f.database.transaction(async tx => {
        const observed: SqlExecutor = {
          execute(sql, bindings) {
            observe(sql);
            return tx.execute(sql, bindings);
          },
        };
        await legacyVisitPeriodAvailable(observed, question);
        await officialVisitPeriodAvailable(observed, {
          id: 'synthetic-answer',
        } as never);
        await restsOnEditedSource(observed, question.generatedArtifactSources);
      });
    await f.database.transaction(async tx => {
      await setupOfficialVisitPeriodPolicy(tx);
      await ensureSavedReportSourceEdits(tx);
    });
    await check(() => {});
    const again: string[] = [];
    await check(sql => again.push(sql));
    expect(again.length).toBeGreaterThan(0);
    expect(again.filter(sql => !protectedSqlRead(sql))).toEqual([]);
  } finally {
    f.close();
  }
});
