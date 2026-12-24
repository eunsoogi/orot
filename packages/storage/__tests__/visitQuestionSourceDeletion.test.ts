import { visitRecordOutlivedSource } from '../src';
import { installPreviousVisitDeletionTriggers } from './previousVisitDeletionTriggers';
import { documentId, spanId, withListFile } from './visitAnswerSourceDeletionSupport';

const refused = 'Deleted evidence cannot be reinserted.';

test('a question that outlived its source takes an edit, also in a database with the old triggers', async () => {
  await withListFile(
    async (x) => {
      await installPreviousVisitDeletionTriggers(x.database);
    },
    async (x) => {
      await x.records.sourceRecords.delete(documentId);
      const edited = {
        ...x.question,
        questionText: '고친 질문을 "다시" 물어볼까요?',
        rationale: '고친 이유예요.',
        priority: 'important' as const,
        position: 3,
        recordedAt: '2026-12-01T00:00:00.000Z',
        ingestedAt: '2026-12-01T00:00:00.000Z',
        reviewState: {
          status: 'reviewed' as const,
          reviewerId: 'local-user',
          reviewedAt: '2026-12-01T00:00:00.000Z',
        },
      };
      await x.records.put('visit_question', edited);
      expect(await x.records.get('visit_question', x.question.id)).toEqual(edited);
      // The edit does not bring it back into use.
      expect(await visitRecordOutlivedSource(x.database, 'visit_question', x.question.id)).toBe(
        true,
      );
    },
  );
});

test('a question that outlived its source accepts no other change and does not come back', async () => {
  await withListFile(
    async (x) => {
      await x.records.sourceRecords.delete(documentId);
    },
    async (x) => {
      const { question, records, database } = x;
      const { provenance } = question;
      for (const change of [
        { evidenceSpanIds: [spanId, 'another-span'] },
        { evidenceSpanIds: [] },
        {
          provenance: {
            ...provenance,
            sourceRecordIds: [...provenance.sourceRecordIds, documentId],
          },
        },
        { appointmentId: 'another-appointment' },
        { effectiveAt: '2026-12-01T00:00:00.000Z' },
      ])
        await expect(
          records.put('visit_question', { ...question, questionText: '고친 질문?', ...change }),
        ).rejects.toThrow(refused);
      await expect(
        database.execute('UPDATE visit_questions SET id = ? WHERE id = ?', ['other', question.id]),
      ).rejects.toThrow(refused);
      expect(await records.get('visit_question', question.id)).toEqual(question);

      await records.delete('visit_question', question.id);
      await expect(records.put('visit_question', question)).rejects.toThrow(refused);
      // A new question cannot cite the deleted source either.
      await expect(
        records.put('visit_question', { ...question, id: 'new-question' }),
      ).rejects.toThrow(refused);
    },
  );
});
