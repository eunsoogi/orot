import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createRecordRepository } from '@orot/storage';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { prepareOtherCatalogRemoval } from '../../generatedReports/otherCatalogExclusions';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import { launch } from '../testSupport/deletedMemoryText';
import { insertMemory, memoryOver } from '../testSupport/memoriesOverSources';
import { savedHealthPattern } from '../testSupport/savedHealthPatternFixture';
import {
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import { endCall } from '../testSupport/savedVoiceCall';
import {
  answerId,
  placesOf,
  questionText,
  saveVisitAnswer,
  visitAnswerSource,
  visitId,
} from '../testSupport/visitAnswerWithFiveQuestions';
import { questionCopies, type CopyChoice } from '../visitQuestionCopies';

test('lists edited and original wording matches once, counts reports/memories/calls without deleting them, and deletes only chosen unchanged answers', () =>
  withSavedReports(
    async f => {
      await launch(f.db);
      await saveVisitAnswer(f, { createdAt: '2026-10-05T09:00:00.000Z' });
      const original = questionText('q4');
      const edited = 'Edited synthetic visit question?';

      const repository = createRecordRepository(f.db);
      await repository.put('visit_question', {
        ...(await repository.get('visit_question', 'q4'))!,
        questionText: edited,
      });

      // Later ordinary answer matching both original and edited wording -> listed once.
      await f.save('later-chosen', {
        createdAt: '2026-10-05T10:00:00.000Z',
        question: 'Follow-up question about q4',
        answer: `Quoted original "${original}" and edited "${edited}".`,
      });
      await f.save('later-unselected', {
        createdAt: '2026-10-05T10:05:00.000Z',
        question: 'Another follow-up',
        answer: `Keep this answer with ${edited}`,
      });
      // Disease Possibility & Health Pattern answers -> counted only as reports.
      await f.save('possibility-report', {
        createdAt: '2026-10-05T10:10:00.000Z',
        question: 'Possibilities request',
        answer: `Possibility report mentioning ${original}`,
        entryIntent: 'possibilities',
      });
      await f.save('pattern-report', {
        createdAt: '2026-10-05T10:12:00.000Z',
        question: 'Pattern request',
        answer: `Health pattern mentioning ${edited}`,
        sources: [f.personal],
        citations: [f.personal.reference],
        healthPattern: savedHealthPattern,
      });
      await f.db.execute(
        `INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json)
         VALUES ('summary-report', ?, 'synthetic-model', json_object('summary', ?))`,
        [savedAt, `Summary quoting ${original}`],
      );
      await insertMemory(
        f.db,
        memoryOver(`Memory quoting ${edited}`, [await visitAnswerSource(f)]),
      );
      await endCall(f, undefined, [
        ['assistant', `Call caption quoting ${original}`],
      ]);

      const notice = await questionCopies(f.db, { ids: ['q4'] });
      expect(notice.answers.map(a => a.id)).toEqual([
        'later-chosen',
        'later-unselected',
      ]);
      expect([notice.reports, notice.memories, notice.calls]).toEqual([
        3, 1, 1,
      ]);

      const choice: CopyChoice = {
        notice,
        selected: new Set(['later-chosen']),
        skipped: 0,
      };
      await f.db.transaction(async tx => {
        await deletePreparedVisitQuestions(tx, visitId, ['q4'], choice);
      });
      expect(choice.skipped).toBe(0);
      expect(await f.storage.read('later-chosen')).toBeNull();
      expect((await f.storage.read('later-unselected'))?.answer).toBe(
        `Keep this answer with ${edited}`,
      );
      // Reports, memories, and voice calls remain intact.
      expect(await f.storage.read('possibility-report')).toBeDefined();
      expect(await f.storage.read('pattern-report')).toBeDefined();
      expect(
        (
          await f.db.execute(
            "SELECT count(*) AS n FROM symptom_summary_runs WHERE id = 'summary-report'",
          )
        ).rows[0].n,
      ).toBe(1);
      for (const table of [
        'agent_memory_records',
        'conversation_voice_observed_captions',
      ]) {
        expect(
          (await f.db.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0].n,
        ).toBe(1);
      }
    },
    async opened => {
      const presentation = await opened.storage.readSessionPresentationMany(
        'selected',
        0,
        ['later-chosen', 'later-unselected'],
      );
      expect(presentation).toMatchObject([
        { status: 'authored', question: 'Follow-up question about q4' },
        {
          status: 'complete',
          answer: expect.stringContaining('Keep this answer with'),
        },
      ]);
      expect(await placesOf(opened.database, /Quoted original/)).toEqual([]);
      const promptTurns = await opened.storage.readProtectedPromptHistory(
        'selected',
        0,
        ['later-chosen', 'later-unselected'],
        new AbortController().signal,
      );
      expect(JSON.stringify(promptTurns)).not.toContain('Quoted original');
      expect(JSON.stringify(promptTurns)).toContain('Keep this answer with');
    },
  ));

test('records path deletes whole list with chosen later answer, counts newly added matches as skipped, and keeps user messages', () =>
  withSavedReports(
    async f => {
      await launch(f.db);
      await saveVisitAnswer(f, { createdAt: '2026-10-05T09:00:00.000Z' });
      const sentence = questionText('q1');

      await f.save('records-selected', {
        createdAt: '2026-10-05T10:00:00.000Z',
        question: 'User prompt for records-selected',
        answer: `Selected copy of ${sentence}`,
      });
      await f.save('records-unselected', {
        createdAt: '2026-10-05T10:05:00.000Z',
        question: 'User prompt for records-unselected',
        answer: `Unselected copy of ${sentence}`,
      });

      const notice = await questionCopies(f.db, { appointment: visitId });
      expect(notice.answers.map(a => a.id)).toEqual([
        'records-selected',
        'records-unselected',
      ]);

      await f.save('records-added-later', {
        createdAt: '2026-10-05T10:15:00.000Z',
        question: 'User prompt for records-added-later',
        answer: `Newly added copy of ${sentence}`,
      });

      const row = (await listGeneratedReports(f.db, undefined, true)).find(
        r => r.origin === 'visit',
      )!;
      const run = await prepareOtherCatalogRemoval(f.db, row, {
        current: () => true,
        confirmProtected: async () => true,
      });
      const choice: CopyChoice = {
        notice,
        selected: new Set(['records-selected']),
        skipped: 0,
      };
      expect(await run?.(choice)).toBe(true);
      expect(choice.skipped).toBe(1);
      expect(await f.storage.read('records-selected')).toBeNull();
      expect(await f.storage.read('records-unselected')).toBeDefined();
      expect(await f.storage.read('records-added-later')).toBeDefined();
      expect(
        await f.storage.readSessionPresentationMany('selected', 0, [
          answerId,
          'records-selected',
        ]),
      ).toMatchObject([
        { status: 'authored', question: 'Synthetic request' },
        { status: 'authored', question: 'User prompt for records-selected' },
      ]);
    },
    async () => {},
  ));
