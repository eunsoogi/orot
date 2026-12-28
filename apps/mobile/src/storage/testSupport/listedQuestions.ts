import type { VisitQuestion } from '@orot/domain';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { markCurrentVisitPeriod } from '../legacyVisitPeriodQuarantine';
import {
  appendVisitQuestionPeriod,
  setupVisitQuestionPeriods,
} from '../visitQuestionPeriods';
import { citedRecords } from './recordsForVisitQuestions';
import { generated, type Fixture } from './savedResearchOverOneRecord';
import { withSavedReports } from './savedReportsOverOneRecord';
import { saveNamedSummary } from './savedResultsInSearch';
import { saveQuestion, visit, type Opened } from './savedVisitQuestion';

/** One visit whose list of saved questions grows during a test. */
export const appointmentId = 'visit-of-list';
/** What the listed questions cite, one after the other. Each question over a
 * saved result cites its own result, each result its own record, and each
 * health-period question its own distinct 1-day window. */
const kinds = ['answer', 'summary', 'document', 'record', 'period'] as const;
const resultId = (index: number) => `${kinds[index % kinds.length]}-${index}`;
export const recordId = (index: number) => `record-${index}`;
const questionId = (index: number) => `listed-${index}`;
export const questionIds = (indexes: readonly number[]) =>
  indexes.map(questionId);
export const upTo = (count: number) =>
  Array.from({ length: count }, (_, i) => i);
const isResult = (index: number) => index % kinds.length < 2;
const isPeriod = (index: number) => kinds[index % kinds.length] === 'period';

const periodWindow = (slot: number) => {
  const start = new Date(Date.UTC(2026, 7, 1 + slot));
  const end = new Date(Date.UTC(2026, 7, 2 + slot));
  return {
    fromInclusive: start.toISOString(),
    toExclusive: end.toISOString(),
    timeZone: 'UTC',
  };
};

const renamed = <Value>(value: Value, ...names: [string, string][]): Value =>
  JSON.parse(
    names.reduce(
      (text, [from, to]) => text.replaceAll(from, to),
      JSON.stringify(value),
    ),
  );

/** Saved answers, summaries, and per-window heart-rate samples, by the app's
 * own stores. All underlying records are inserted before any list is read so
 * only the number of listed questions differs between reads. */
async function saveResults(f: Fixture, most: number) {
  await f.db.transaction(setupVisitQuestionPeriods);
  const sources = new Map<number, SavedSummarySource>();
  for (const index of upTo(most).filter(isPeriod)) {
    const slot = Math.floor(index / kinds.length);
    const effectiveAt = new Date(Date.UTC(2026, 7, 1 + slot, 8)).toISOString();
    await f.repository.put('health_observation', {
      ...healthObservation(`period-hr-${slot}`, 'heart_rate', effectiveAt),
      ingestedAt: '2026-10-01T00:00:00.000Z',
    });
  }
  for (const index of upTo(most).filter(isResult)) {
    const id = recordId(index);
    await f.repository.put('health_observation', {
      ...healthObservation(id, 'heart_rate', '2026-09-01T08:00:00.000Z'),
      ingestedAt: '2026-10-01T00:00:00.000Z',
    });
    const row = await f.repository.get('health_observation', id);
    const over = renamed(
      f.personal,
      [`"${f.inside.id}"`, `"${id}"`],
      [f.personal.reference.sourceRevision, fingerprint(row)],
    ) as SavedSummarySource;
    const result = resultId(index);
    if (kinds[index % kinds.length] === 'answer') {
      await f.save(result, { sources: [over], citations: [over.reference] });
      const saved = await f.storage.read(result);
      sources.set(
        index,
        generated('generated_conversation', result, 'conversation_turn', saved),
      );
    } else {
      await saveNamedSummary(f, result, over);
      const saved = await f.summaryStorage.read(result);
      sources.set(
        index,
        generated('generated_summary', result, 'symptom_summary', saved),
      );
    }
  }
  return sources;
}

/** One question of each kind through the app's own save. The other questions
 * are the same rows with their own ID, cited result, or distinct health window. */
async function questionLists(
  opened: Opened,
  sources: ReadonlyMap<number, SavedSummarySource>,
) {
  const { database, repository } = opened;
  Object.assign(opened.data, createLocalEvidenceData(database));
  const names = {
    document: 'an excerpt of a document',
    record: 'a health record',
    period: 'a health period',
  };
  const templates: VisitQuestion[] = [];
  for (const [index, kind] of kinds.entries()) {
    const own = sources.get(index);
    const cited = own ? undefined : citedRecords[names[kind as 'record']]!;
    await cited?.store?.(opened);
    const source = own
      ? { ...own.reference, content: 'Synthetic' }
      : await cited!.cite(opened);
    const id = `template-${kind}`;
    expect(
      await saveQuestion(opened, {
        ...{ id, source: source as never },
        validate: async () => true,
      }),
    ).toBe('saved');
    templates.push((await repository.get('visit_question', id))!);
  }
  await repository.put('appointment', visit(appointmentId));
  for (const kind of kinds)
    await repository.delete('visit_question', `template-${kind}`);
  return async (from: number, to: number) => {
    for (const index of upTo(to).slice(from)) {
      const position = index % kinds.length;
      const template = templates[position]!;
      const first = sources.get(position);
      const own = sources.get(index);
      let question: VisitQuestion = {
        ...renamed(
          template,
          [`visit-of-${template.id}`, appointmentId],
          [template.id, questionId(index)],
          ...(first && own
            ? ([
                [`"${resultId(position)}"`, `"${resultId(index)}"`],
                [
                  first.reference.sourceRevision!,
                  own.reference.sourceRevision!,
                ],
              ] as [string, string][])
            : []),
        ),
        position: position + 1,
      };
      if (isPeriod(index) && question.healthContextSources?.length) {
        const slot = Math.floor(index / kinds.length);
        const window = periodWindow(slot);
        const scope = {
          kind: 'health_context_period' as const,
          version: 1 as const,
          topic: 'measurements' as const,
          window,
        };
        const report = await readHealthContextReport(database, window, [
          'measurements',
        ]);
        question = {
          ...question,
          healthContextSources: [
            {
              scope,
              revision: healthContextRevision(scope, report),
              deletionGeneration: report.deletionGeneration,
            },
          ],
        };
      }
      // The app's save writes these three together.
      await repository.transaction(async (writer, tx) => {
        await writer.put('visit_question', question);
        await markCurrentVisitPeriod(tx!, question);
        for (const period of question.healthContextSources ?? [])
          await appendVisitQuestionPeriod(tx!, question.id, period);
      });
    }
  };
}

/** The saved results are all there from the start, so only the number of listed
 * questions differs between two reads. */
export const withListedQuestions = async (
  most: number,
  verify: (
    opened: Opened,
    add: Awaited<ReturnType<typeof questionLists>>,
  ) => Promise<void>,
) => {
  let sources: ReadonlyMap<number, SavedSummarySource>;
  await withSavedReports(
    async f => {
      sources = await saveResults(f, most);
    },
    async opened => verify(opened, await questionLists(opened, sources)),
  );
};
