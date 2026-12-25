import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import type { VisitQuestion } from '@orot/domain';
import { everyRead } from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import { withReviewOverResults } from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { questionSourcesOutOfUse } from '../sourcesOutOfUse';
import {
  expected,
  missing,
  outOfUse,
  runStage,
} from '../testSupport/citationsOfMarkedSources';
import { launch } from '../testSupport/deletedMemoryText';
import { asBefore } from '../testSupport/earlierMemoryBuild';
import { insert, storeSource } from '../testSupport/markedSources';
import {
  cell,
  marks,
  stages,
  type MarkName,
} from '../testSupport/sourceMarkTable';

const names = Object.keys(marks) as MarkName[];

describe.each(stages)('at %s', stage => {
  let run: Awaited<ReturnType<typeof runStage>>;
  beforeAll(() =>
    withReviewOverResults(async (s, f) => {
      run = await runStage(s, f, stage);
    }),
  );
  test.each(names)(
    'AI uses what is saved over every kind of source as the table says: %s',
    mark => {
      const { cases, out } = run;
      expect(missing(mark, cases, stage)).toEqual([]);
      expect(outOfUse(mark, cases, one => out.has(one.id))).toEqual(
        outOfUse(mark, cases, one => expected(one, stage)),
      );
    },
  );

  const ofPeriods = names.filter(
    mark => cell(mark, 'health_period', stage).outcome !== 'never',
  );
  // A new save over a period is another issue. See the table.
  if (stage !== 'another save')
    test.each(ofPeriods)('a memory over a health period: %s', mark =>
      withReviewOverResults(
        async s => {
          const db = s.database;
          const [memory] = await s.stored();
          if (stage === 'the upgrade') await asBefore(db);
          if (mark === 'its content was edited')
            await s.records.put('health_observation', {
              ...s.observation,
              value: { ...s.observation.value, amount: 99 } as never,
            });
          if (mark === 'saved_period_record_marks')
            await db.execute(
              `UPDATE ${mark} SET closed = 1 WHERE report_kind = 'reviewed_memory' AND report_id = ?`,
              [memory!.id],
            );
          if (stage === 'the upgrade') await launch(db);
          const { outcome } = cell(mark, 'health_period', stage);
          expect(await s.aiReads()).toEqual(
            outcome === 'kept' ? everyRead('v0') : everyRead(),
          );
        },
        { kind: 'period' },
      ),
    );
});

const label = { revision: 'synthetic', label: 'Synthetic' };
/** What a question can cite beside a record that it names by its ID only. */
const beside: Readonly<Record<string, object>> = {
  nothing: {},
  'an excerpt': { evidenceSpanIds: ['source-a-span'] },
  'a meal': {
    conversationSources: [{ ...label, kind: 'meal_record', id: 'meal' }],
  },
  'a health period': { healthContextSources: [{ id: 'period' }] },
  'an AI result': {
    generatedArtifactSources: [
      { ...label, kind: 'generated_conversation', id: 'answer' },
    ],
  },
};
test('a deleted record is found whatever else its question cites', () =>
  withReviewOverResults(async (s, f) => {
    await storeSource(f, 'meal_record', 'meal');
    await storeSource(f, 'generated_conversation', 'answer');
    await storeSource(f, 'symptom_entry', 'kept');
    await storeSource(f, 'symptom_entry', 'deleted');
    await insert(s.database, 'source_deletion_tombstones', {
      source_id: 'deleted',
    });
    const outOf = (id: string, sources: object) =>
      questionSourcesOutOfUse(s.database, [
        {
          ...{ evidenceSpanIds: [], ...sources, ...s.over(id) },
        } as unknown as VisitQuestion,
      ]);
    for (const [name, sources] of Object.entries(beside))
      expect({
        name,
        kept: await outOf('kept', sources),
        deleted: await outOf('deleted', sources),
      }).toEqual({ name, kept: [], deleted: ['deleted'] });
  }));
