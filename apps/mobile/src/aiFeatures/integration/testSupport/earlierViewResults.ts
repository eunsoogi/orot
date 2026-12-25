import type { RecordRepository, SqlDatabase } from '@orot/storage';
import {
  evidenceSpan,
  sourceRecord,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { savedDailyReports } from '../../../routes/overview/testSupport/overviewDailyArtifactTestFixture';
import { stockSender } from '../../../routes/overview/testSupport/overviewPossibilityFixture';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { todayIdentity } from '../dailyReportTodayIdentity';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import type { AiFeatureLocalData } from '../localData';
import { prepareConversationVisitRetention } from '../prepareConversationVisitRetention';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';
import {
  reportProvider,
  reportService,
} from './dailyReportFailureStageFixtures';
import { generatedVisitFixtureResult } from './expectPreparedVisitDisplayParity';
import type { FileConversation } from './savedFileConversationFixture';
import { earlierResultViews, viewClock } from './viewAnswerRecords';

/** Today's Daily Report, and in the same conversation a possibility report and
 * prepared visit questions. The app's own writers save each of them; only the
 * text of the model is synthetic. */
export async function earlierViewResults(
  database: SqlDatabase,
  records: RecordRepository,
) {
  const measured = new Date(viewClock.getTime() - 3_600_000).toISOString();
  const today = (await records.get('health_observation', 'mass-1'))!;
  await records.put('health_observation', {
    ...today,
    id: 'mass-today',
    effectiveAt: measured,
    recordedAt: measured,
    ingestedAt: measured,
  });
  await records.put('source_record', sourceRecord as never);
  await records.put('evidence_span', evidenceSpan as never);

  const day = todayIdentity()!;
  let reports = 0;
  const run = reportService(database, reportProvider(), {
    createRunId: () => `synthetic-report-${++reports}`,
    now: () => new Date().toISOString(),
  });
  const report = (mode: Parameters<typeof run>[0]['mode']) =>
    run({
      timeZone: day.timeZone,
      scope: {},
      mode,
      signal: new AbortController().signal,
    });
  const saved = await report({ kind: 'reuse_or_generate' });
  if (saved.status !== 'completed')
    throw new Error('No earlier Daily Report: ' + JSON.stringify(saved));

  /** The saved turn of each view, by its ID. */
  const turns = new Map<string, string>();
  return {
    hooks: {
      overviewDailyReport: savedDailyReports(day, () => database, run),
    },
    sources: (data: () => AiFeatureLocalData): Partial<AiFeatureLocalData> => ({
      summaryArtifactDiscovery: async registry =>
        createSummaryArtifactDiscovery({
          database,
          storage: createSymptomSummaryStorage(database),
          data: data(),
          registry,
        }),
    }),
    /** The two turns of the conversation, once for all launches. */
    async save(
      app: FileConversation,
      registry: LocalEvidenceReferenceRegistry,
    ) {
      if (turns.size) return;
      const { activeId } = app.store.getSnapshot();
      const send = async (
        view: string,
        question: string,
        sender: Parameters<typeof app.store.send>[1],
      ) => {
        app.store.setDraft(activeId, question);
        await app.store.send(activeId, sender);
        const { error } = app.session();
        if (error) throw new Error('No earlier result: ' + error);
        turns.set(view, app.shown().at(-1)!.retainedTurnId!);
      };
      const read = createHealthContextReader(database);
      const window = {
        fromInclusive: new Date(
          viewClock.getTime() - 5 * 86_400_000,
        ).toISOString(),
        toExclusive: viewClock.toISOString(),
        timeZone: day.timeZone,
      };
      const item = registerHealthContextEvidence({
        registry,
        read,
        report: await read(window, ['measurements']),
        scope: {
          kind: 'health_context_period',
          version: 1,
          topic: 'measurements',
          window,
        },
      });
      const stock = stockSender({ item, registry });
      await send(
        'overview_possibility',
        'What is possible?',
        (question, history, signal, observer) =>
          stock.send(question, history, signal, observer, {
            entryKey: 'synthetic-possibilities',
            intent: 'possibilities',
            typedPossibilityReport: true,
          }),
      );
      const visit = (await records.get('appointment', 'visit-1'))!;
      const result = generatedVisitFixtureResult(visit);
      const loadLocalData = async () => app.data;
      const answer = 'Synthetic prepared questions.';
      await send(
        'prepared_visit_questions',
        'What should I ask?',
        async (question, _, signal, observer) => {
          const candidate = await prepareConversationVisitRetention({
            result,
            question,
            answer,
            loadLocalData,
            registry,
            registerSource: createVisitQuestionSourceService(
              registry,
              loadLocalData,
            ).registerVisitQuestionSource,
          })(signal!);
          await observer!.onRetentionCandidate!(
            { ...candidate, ...app.selected.selection },
            signal!,
          );
          return {
            status: 'answer',
            answer,
            citations: [],
            visitQuestions: {
              appointment: result.appointment,
              review: result.review,
              validateSource: async () => true,
            },
          };
        },
      );
    },
    changes: (view: string) => Object.hasOwn(earlierResultViews, view),
    /** An edit replaces the Daily Report, or changes what a turn was based on. */
    async change(view: string, how: 'delete' | 'edit') {
      if (view === 'overview_daily_report') {
        if (how === 'delete')
          return database.execute('UPDATE daily_report_heads SET deleted = 1');
        const next = await report({
          kind: 'revise',
          expectedRunId: `synthetic-report-${reports}`,
        });
        if (next.status !== 'completed')
          throw new Error(
            'The report was not replaced: ' + JSON.stringify(next),
          );
        return;
      }
      if (how === 'delete')
        return database.execute(
          'DELETE FROM conversation_artifacts WHERE id = ?',
          [turns.get(view)!],
        );
      return view === 'overview_possibility'
        ? records.delete('health_observation', 'mass-1')
        : records.put('evidence_span', {
            ...evidenceSpan,
            text: 'Edited synthetic text',
          } as never);
    },
  };
}
