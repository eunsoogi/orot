import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { VisitQuestionCreateSchema, type VisitQuestion } from '@orot/domain';
import {
  everyRead,
  type ReviewMemoryScene,
} from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import { withReviewOverResults } from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { questionSourcesOutOfUse } from '../sourcesOutOfUse';
import {
  expected,
  missing,
  outOfUse,
  runStage,
  type Case,
} from '../testSupport/citationsOfMarkedSources';
import {
  closedToEachUse,
  storeAnswersOver,
} from '../testSupport/closedMemoryReaders';
import { launch } from '../testSupport/deletedMemoryText';
import { asBefore } from '../testSupport/earlierMemoryBuild';
import { sourceTables } from '../testSupport/leftMarks';
import { insert, storeSource } from '../testSupport/markedSources';
import {
  cell,
  marks,
  stages,
  type MarkName,
} from '../testSupport/sourceMarkTable';
import { questionsLeftOutOfMemory } from '../visitReviewMemory';

const names = Object.keys(marks) as MarkName[];

/** Leave this mark on the version of the period that the memory cites. */
async function changePeriod(s: ReviewMemoryScene, mark: MarkName, id: string) {
  const db = s.database;
  if (mark === 'its content was edited')
    return s.records.put('health_observation', {
      ...s.observation,
      value: { ...s.observation.value, amount: 99 } as never,
    });
  if (mark === 'saved_period_record_marks')
    return db.execute(
      `UPDATE ${mark} SET closed = 1 WHERE report_kind = 'reviewed_memory' AND report_id = ?`,
      [id],
    );
  if (mark === 'nothing') return undefined;
  const [memory] = await s.stored();
  const { sourceIds } = memory!.meta.provenance as { sourceIds: string[] };
  return insert(db, 'agent_memory_removed_sources', {
    source_id: sourceIds.find(one => one.startsWith('health-period-version-')),
  });
}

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
      const { cases, uses } = run;
      expect(missing(mark, cases, stage)).toEqual([]);
      const by = (isOut: (use: string, one: Case) => boolean) =>
        Object.keys(uses).flatMap(use =>
          outOfUse(mark, cases, one => isOut(use, one)).map(
            name => `${name} | ${use}`,
          ),
        );
      expect(by((use, { id }) => uses[use]!.has(id))).toEqual(
        by((_use, one) => expected(one, stage)),
      );
    },
  );

  const ofPeriods = names.filter(
    mark => cell(mark, 'health_period', stage).outcome !== 'never',
  );
  if (stage !== 'another save')
    test.each(ofPeriods)('a memory over a health period: %s', mark =>
      withReviewOverResults(
        async s => {
          const db = s.database;
          const id = (await s.stored())[0]!.id;
          if (stage === 'the upgrade') await asBefore(db);
          await storeAnswersOver(s, [id]);
          await changePeriod(s, mark, id);
          if (stage === 'the upgrade') await launch(db);
          const { outcome } = cell(mark, 'health_period', stage);
          const uses = await closedToEachUse(s, [id]);
          for (const [use, out] of Object.entries(uses))
            expect({ use, out: out.has(id) }).toEqual({
              use,
              out: outcome === 'out',
            });
          expect(await s.aiReads()).toEqual(
            outcome === 'kept' ? everyRead('v0') : everyRead(),
          );
        },
        { kind: 'period' },
      ),
    );
  // A new save over an edited record of a period is another issue. See the table.
  else
    test.each(ofPeriods)('a question over a health period: %s', mark =>
      withReviewOverResults(
        async s => {
          const { outcome } = cell(mark, 'health_period', stage);
          await changePeriod(s, mark, (await s.stored())[0]!.id);
          const [row] = await s.questionRows();
          const question = VisitQuestionCreateSchema.parse(
            JSON.parse(String(row!.payload_json)),
          );
          const saved = new Set([question.id]);
          expect(
            await questionsLeftOutOfMemory(s.database, [question], saved),
          ).toEqual(outcome === 'out' ? saved : new Set());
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

test('the marks that are a column belong to one kind of source', () =>
  withReviewOverResults(async s => {
    const { rows } = await s.database.execute(
      `SELECT t.name AS held, c.name AS mark FROM sqlite_master t, pragma_table_info(t.name) c
        WHERE t.type = 'table' AND c.name IN ('supersedes_id', 'deleted_at', 'hidden', 'generation')
          AND t.name IN (SELECT value FROM json_each(?)) ORDER BY t.name, c.name`,
      [JSON.stringify([...sourceTables, 'conversation_artifact_sessions'])],
    );
    expect(rows.map(({ held, mark }) => `${held}.${mark}`)).toEqual([
      'conversation_artifact_sessions.generation',
      'conversation_artifact_sessions.hidden',
      'manual_history_entries.supersedes_id',
      'meal_entries.deleted_at',
    ]);
  }));
