import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createRecordRepository } from '@orot/storage';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import { launch } from '../testSupport/deletedMemoryText';
import { savedHealthPattern } from '../testSupport/savedHealthPatternFixture';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  questionText,
  saveVisitAnswer,
  visitId,
} from '../testSupport/visitAnswerWithFiveQuestions';
import { questionCopies, type CopyChoice } from '../visitQuestionCopies';

test('excludes closed rewritten health-pattern answers while keeping visible rewritten ordinary answers and skipping changed selections', () =>
  withSavedReports(
    async f => {
      await launch(f.db);
      await saveVisitAnswer(f, { createdAt: '2026-10-05T09:00:00.000Z' });
      const sentence = questionText('q4');

      // Rewritten healthPattern answer that lost its completedPattern status -> closed to all readers.
      await f.save('closed-pattern', {
        createdAt: '2026-10-05T10:00:00.000Z',
        question: 'Pattern question',
        answer: `Closed pattern mentioning ${sentence}`,
        sources: [f.personal],
        citations: [f.personal.reference],
        healthPattern: savedHealthPattern,
      });
      await f.db.execute(
        `UPDATE conversation_artifacts
         SET result_json = json_set(result_json, '$.healthPattern.status', 'altered')
         WHERE id = 'closed-pattern'`,
      );
      await f.db.execute(
        "INSERT OR IGNORE INTO conversation_invalid_parents (id) VALUES ('closed-pattern')",
      );

      // Rewritten ordinary answer -> remains visible on screen, so it stays selectable.
      await f.save('visible-rewritten-ordinary', {
        createdAt: '2026-10-05T10:05:00.000Z',
        question: 'Ordinary question',
        answer: `Visible ordinary mentioning ${sentence}`,
      });
      await f.db.execute(
        "INSERT OR IGNORE INTO conversation_invalid_parents (id) VALUES ('visible-rewritten-ordinary')",
      );

      const notice = await questionCopies(f.db, { ids: ['q4'] });
      expect(notice.answers.map(a => a.id)).toEqual([
        'visible-rewritten-ordinary',
      ]);
      expect(notice.reports).toBe(0);

      // Mutate the selected ordinary answer after the notice was prepared.
      await f.db.execute(
        `UPDATE conversation_artifacts
         SET result_json = json_set(result_json, '$.answer', ?)
         WHERE id = 'visible-rewritten-ordinary'`,
        [`Changed after notice mentioning ${sentence}`],
      );

      const choice: CopyChoice = {
        notice,
        selected: new Set(['visible-rewritten-ordinary']),
        skipped: 0,
      };
      await f.db.transaction(async tx => {
        await deletePreparedVisitQuestions(tx, visitId, ['q4'], choice);
      });
      expect(choice.skipped).toBe(1);
      expect(await f.storage.read('visible-rewritten-ordinary')).toBeDefined();
      expect(await f.storage.read('closed-pattern')).toBeDefined();
    },
    async () => {},
  ));

test('compares each question against its own creation time and excludes earlier answers', () =>
  withSavedReports(
    async f => {
      await launch(f.db);
      await saveVisitAnswer(f, {
        id: 'prep-a',
        createdAt: '2026-10-05T09:00:00.000Z',
      });

      const qBOriginal = 'Original second-batch question?';
      const qBEdited = 'Edited second-batch question?';
      const prepA = (await f.storage.read('prep-a'))!;
      await f.save('prep-b', {
        createdAt: '2026-10-05T11:00:00.000Z',
        question: 'Second batch request',
        answer: 'Prepared second batch',
        sources: prepA.sources,
        visitQuestions: {
          appointmentId: visitId,
          source: prepA.visitQuestions!.source,
          candidates: [
            {
              identity: { id: 'qB' },
              questionText: qBOriginal,
              rationale: 'Reason B',
              priority: 'important',
              citations: [],
            },
          ],
        },
      });
      const repository = createRecordRepository(f.db);
      await repository.put('visit_question', {
        ...question('qB', visitId, 4, []),
        recordedAt: '2026-10-05T11:00:00.000Z',
        ingestedAt: '2026-10-05T11:00:00.000Z',
        questionText: qBEdited,
      });

      // Standalone saved question with no preparing answer uses its own recordedAt (11:30).
      const qStandaloneText = 'Standalone question without preparing answer?';
      await repository.put('visit_question', {
        ...question('qStandalone', visitId, 5, []),
        recordedAt: '2026-10-05T11:30:00.000Z',
        ingestedAt: '2026-10-05T11:30:00.000Z',
        questionText: qStandaloneText,
      });

      // 10:00 answer predates both qB (11:00) and qStandalone (11:30).
      await f.save('earlier-coincidental', {
        createdAt: '2026-10-05T10:00:00.000Z',
        question: 'Earlier question',
        answer: `Earlier text with ${qBOriginal} and ${qStandaloneText}`,
      });
      // 12:00 answer contains both qB's original and edited wording -> listed once.
      await f.save('later-after-b', {
        createdAt: '2026-10-05T12:00:00.000Z',
        question: 'Later question',
        answer: `Later text with ${qBOriginal} and ${qBEdited}`,
      });

      const notice = await questionCopies(f.db, {
        ids: ['q1', 'qB', 'qStandalone'],
      });
      expect(notice.answers.map(a => a.id)).toEqual(['later-after-b']);

      const choice: CopyChoice = {
        notice,
        selected: new Set(['later-after-b']),
        skipped: 0,
      };
      await f.db.transaction(async tx => {
        await deletePreparedVisitQuestions(
          tx,
          visitId,
          ['q1', 'qB', 'qStandalone'],
          choice,
        );
      });
      expect(choice.skipped).toBe(0);
      expect(await f.storage.read('later-after-b')).toBeNull();
      expect(await f.storage.read('earlier-coincidental')).toBeDefined();
    },
    async () => {},
  ));

test('keeps choice.skipped at zero when question deletion rolls back', () =>
  withSavedReports(
    async f => {
      await launch(f.db);
      await saveVisitAnswer(f, { createdAt: '2026-10-05T09:00:00.000Z' });
      const sentence = questionText('q4');
      await f.save('later-copy', {
        createdAt: '2026-10-05T10:00:00.000Z',
        question: 'Later question',
        answer: `Answer quoting ${sentence}`,
      });
      const notice = await questionCopies(f.db, { ids: ['q4'] });
      // Add a new matching answer after the notice so deleteChosenCopies sees skipped = 1.
      await f.save('added-after-notice', {
        createdAt: '2026-10-05T10:05:00.000Z',
        question: 'Added later',
        answer: `New answer quoting ${sentence}`,
      });
      const choice: CopyChoice = {
        notice,
        selected: new Set(['later-copy']),
        skipped: 0,
      };
      // Include a non-existent question ID so deleteSelection throws and rolls back.
      await expect(
        f.db.transaction(async tx => {
          await deletePreparedVisitQuestions(
            tx,
            visitId,
            ['q4', 'missing-question'],
            choice,
          );
        }),
      ).rejects.toThrow('The prepared question group changed during deletion.');
      expect(choice.skipped).toBe(0);
      expect(await f.storage.read('later-copy')).toBeDefined();
    },
    async () => {},
  ));
