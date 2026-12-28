import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import {
  publishCarriedSummary,
  readCarriedSummary,
} from '../carriedSummaryStore';
import { carriedRevision } from '../carriedSummaryRevision';
import { readClosedToModelUse } from '../closedToModelUse';
import { launch } from '../testSupport/deletedMemoryText';
import { insertMemory, memoryOver } from '../testSupport/memoriesOverSources';
import {
  directReports,
  expectReportsKept,
  saveReportsOn,
} from '../testSupport/reportsBuiltOnResult';
import {
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import {
  expectClosed,
  expectShown,
  generated,
  saveResearch,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';
import {
  closed,
  counts,
  deliver,
  endCall,
  said,
} from '../testSupport/savedVoiceCall';
import {
  answerId as id,
  deleteQuestions,
  opening,
  placesOf,
  questionText,
  saveVisitAnswer,
  visitAnswerSource,
} from '../testSupport/visitAnswerWithFiveQuestions';

/** A summary for the next answer and a stored tool result, both with a
 * sentence of the fourth question. */
async function carryOver(f: Fixture, word: string) {
  const { visitQuestions } = (await f.storage.read(id))!;
  expect(
    await publishCarriedSummary(f.db, {
      claims: [`Summary of ${word}`],
      sources: [
        {
          kind: 'turn',
          id,
          revision: carriedRevision.turn(visitQuestions),
          sessionId: 'selected',
        },
      ],
      settled: [],
      createdAt: savedAt,
    }),
  ).toBe(true);
  await f.db.execute(
    "INSERT INTO conversation_tool_events (session_id, message_id, created_at, run_id, call_id, event_json) VALUES ('selected', 'later', ?, 'run', 'call', json_object('text', ?))",
    [savedAt, word],
  );
  await f.db.execute(
    "INSERT INTO conversation_tool_dependencies (session_id, run_id, call_id, artifact_id, record_kind, record_id) VALUES ('selected', 'run', 'call', ?1, 'generated_conversation', ?1)",
    [id],
  );
}

test('each deletion erases the summary and the tool result with a deleted sentence', () =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f, { initialResponse: opening });
      for (const question of ['q4', 'q5'] as const) {
        await carryOver(f, questionText(question));
        const word = new RegExp(questionText(question).slice(0, -1));
        expect(await placesOf(f.db, word)).toEqual(
          expect.arrayContaining([
            'carried_summary.body',
            'conversation_tool_events.event_json',
          ]),
        );
        await deleteQuestions(f.db, question);
        expect(await placesOf(f.db, word)).toEqual([]);
        expect(await readCarriedSummary(f.db)).toBeUndefined();
      }
    },
    async ({ database }) => {
      expect(await readCarriedSummary(database)).toBeUndefined();
      expect(await placesOf(database, /MARKER-[45]/)).toEqual([]);
    },
  ));

test('a summary of another turn stays', () =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f);
      await f.save('other');
      expect(
        await publishCarriedSummary(f.db, {
          claims: ['Summary of another turn'],
          sources: [
            { kind: 'turn', id: 'other', revision: '', sessionId: 'selected' },
          ],
          settled: [],
          createdAt: savedAt,
        }),
      ).toBe(true);
      await deleteQuestions(f.db, 'q4');
    },
    async ({ database }) => {
      expect((await readCarriedSummary(database))?.claims).toEqual([
        'Summary of another turn',
      ]);
    },
  ));

test('what was built on the earlier questions stays on display and closed to models', () =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f, { records: [f.personal] });
      const source = await visitAnswerSource(f);
      await saveReportsOn(f, source);
      await saveResearch(f, source);
      await deleteQuestions(f.db, 'q4');
    },
    async opened => {
      await expectReportsKept(opened);
      await expectShown(opened);
      await expectClosed(opened);
      const closedOnes = await readClosedToModelUse(opened.database, [
        id,
        ...directReports,
      ]);
      expect([...closedOnes].sort()).toEqual([...directReports].sort());
    },
  ));

test('a memory and a voice call over the earlier questions are closed as well', () =>
  withSavedReports(
    async f => {
      await launch(f.db);
      await saveVisitAnswer(f);
      const source = await visitAnswerSource(f);
      await insertMemory(
        f.db,
        memoryOver('kept', [
          { id: `generated-artifact:generated_conversation:${id}` },
        ]),
      );
      const delivery = await deliver(f, [source]);
      await endCall(f, [delivery!]);
      expect((await counts(f))[2]).toBeGreaterThan(0);
      const lines = await said(f);
      await deleteQuestions(f.db, 'q4');
      // The part of the call that followed the delivery is closed.
      expect((await said(f)).length).toBeLessThan(lines.length);
      expect(await closed(f, id)).toBe(false);
    },
    async ({ database }) => {
      const { rows } = await database.execute(
        'SELECT memory_id FROM saved_memory_changes',
      );
      expect(rows).toEqual([{ memory_id: 'kept' }]);
    },
  ));

test('an answer built after the deletion can be used, until the next one', () =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f);
      await deleteQuestions(f.db, 'q4');
      const source = await visitAnswerSource(f);
      await f.save('after', {
        sources: [source],
        citations: [source.reference],
      });
      expect(await closed(f, 'after')).toBe(false);
      expect(await f.storage.read('after')).not.toBeNull();
      await deleteQuestions(f.db, 'q5');
      expect(await closed(f, 'after')).toBe(true);
      expect(await closed(f, id)).toBe(false);
    },
    async opened => {
      expect(await opened.conversation('after')).not.toBeNull();
    },
  ));

test('an answer that a deleted source had closed does not open again', () =>
  withSavedReports(
    async f => {
      const summary = generated(
        'generated_summary',
        'health-summary',
        'symptom_summary',
        await f.summaryStorage.read('health-summary'),
      );
      await saveVisitAnswer(f, { records: [summary] });
      await f.db.execute(
        "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
      );
      expect(await closed(f, id)).toBe(true);
      await deleteQuestions(f.db, 'q4');
      expect(await closed(f, id)).toBe(true);
    },
    async opened => {
      expect(await opened.conversation(id)).not.toBeNull();
      expect((await readClosedToModelUse(opened.database, [id])).has(id)).toBe(
        true,
      );
    },
  ));
