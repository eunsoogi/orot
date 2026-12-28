import '../../../test-support/mocks/conversationExecution';
import {
  afterRestart,
  closedToAll,
  hidden,
  shown,
  usable,
} from '../testSupport/readersOfVisitAnswer';
import {
  answerId as id,
  deleteQuestions,
  isMarkedRewritten,
  rewriteAnswer,
} from '../testSupport/visitAnswerWithFiveQuestions';

const candidates = '$.visitQuestions.candidates';
const without = `json_remove(result_json, '${candidates}[4]', '$.initialResponse')`;
const reversed = (json: string) =>
  `json_set(${json}, '${candidates}', json((SELECT json_group_array(json(value)) FROM (
    SELECT value FROM json_each(${json}, '${candidates}') ORDER BY key DESC))))`;
/** Writes that are not only the deletion of questions. In all of them the
 * fifth question is in the list of deleted ones. */
const rewrites: Record<string, string> = {
  'the reply text changes with it': `json_set(${without}, '$.answer', 'Rewritten')`,
  'the sources change with it': `json_set(${without}, '$.sources', json('[]'))`,
  'the citations change with it': `json_set(${without}, '$.citations', json('[{}]'))`,
  'the visit changes with it': `json_set(${without}, '$.visitQuestions.appointmentId', 'other')`,
  'another question changes with it': `json_set(${without}, '${candidates}[0].questionText', 'Edited?')`,
  'the order changes with it': reversed(without),
  'a question that was not deleted goes with it': `json_remove(${without}, '${candidates}[0]')`,
  'the opening stays': `json_remove(result_json, '${candidates}[4]')`,
  'only the opening goes': "json_remove(result_json, '$.initialResponse')",
  'only the order changes': reversed(
    "json_remove(result_json, '$.initialResponse')",
  ),
  'only spaces change': "result_json || ' '",
  'the whole list goes': `json_remove(${without}, '${candidates}')`,
  'the list becomes empty': `json_set(${without}, '${candidates}', json('[]'))`,
  'a question is added': `json_insert(${without}, '${candidates}[#]', json_set(json_extract(result_json, '${candidates}[0]'), '$.identity.id', 'new'))`,
};
test.each(Object.entries(rewrites))(
  'an answer rewritten in any other way stays unavailable everywhere: %s',
  (_name, result) =>
    afterRestart(
      async f => {
        await f.db.execute(
          "INSERT INTO deleted_generated_visit_questions (id) VALUES ('q5')",
        );
        await rewriteAnswer(f.db, result);
      },
      async opened => {
        expect(await isMarkedRewritten(opened.database)).toBe(true);
        expect(await shown(opened)).toMatchObject(hidden);
        expect(await usable(opened)).toMatchObject(closedToAll);
      },
      false,
    ),
);

test('a rewrite after a deletion takes the answer away', () =>
  afterRestart(
    async f => {
      await deleteQuestions(f.db, 'q5');
      await rewriteAnswer(
        f.db,
        "json_set(result_json, '$.answer', 'Rewritten')",
      );
    },
    async opened => {
      expect(await shown(opened)).toMatchObject(hidden);
      expect(await usable(opened)).toMatchObject(closedToAll);
    },
    false,
  ));

test('an answer that an earlier version hid stays closed, also after one more deletion', () =>
  afterRestart(
    async f => {
      await deleteQuestions(f.db, 'q5');
      // The earlier version wrote this mark and knew no reduced answers.
      await f.db.execute('DELETE FROM visit_answers_with_deleted_questions');
      await f.db.execute(
        'INSERT INTO conversation_invalid_parents (id) VALUES (?)',
        [id],
      );
    },
    async opened => {
      expect(await shown(opened)).toMatchObject(hidden);
      await deleteQuestions(opened.database, 'q4');
      expect(await shown(opened)).toMatchObject(hidden);
      expect(await usable(opened)).toMatchObject(closedToAll);
    },
    false,
  ));
