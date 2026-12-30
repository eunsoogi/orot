import { visitRecordOutlivedSource, type SqlDatabase } from '../src';
import { installPreviousVisitDeletionTriggers } from './previousVisitDeletionTriggers';
import { documentId, spanId, withListFile } from './visitAnswerSourceDeletionSupport';

const refused = 'Deleted evidence cannot be reinserted.';
const period = {
  scope: {
    kind: 'health_context_period' as const,
    version: 1 as const,
    topic: 'sleep' as const,
    window: {
      fromInclusive: '2026-10-01T00:00:00Z',
      toExclusive: '2026-10-05T00:00:00Z',
      timeZone: 'UTC',
    },
  },
  revision: 'synthetic-revision',
  deletionGeneration: 0,
};

/** Writes the whole stored row again with another payload. */
async function replaceRow(database: SqlDatabase, question: { readonly id: string }) {
  const { rows } = await database.execute<Record<string, string | number | null>>(
    'SELECT * FROM visit_questions WHERE id = ?',
    [question.id],
  );
  const row = { ...rows[0]!, payload_json: JSON.stringify(question) };
  const columns = Object.keys(row);
  await database.execute(
    `INSERT OR REPLACE INTO visit_questions (${columns.join(', ')})
     VALUES (${columns.map(() => '?').join(', ')})`,
    Object.values(row),
  );
}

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
        { generation: { version: 1 as const, caveats: [], sources: [] } },
        { healthContextSources: [period] },
      ]) {
        const changed = { ...question, questionText: '고친 질문?', ...change };
        await expect(records.put('visit_question', changed)).rejects.toThrow(refused);
        // A replacing insert deletes the stored row, so it must not get past the guard.
        await expect(replaceRow(database, changed)).rejects.toThrow(refused);
      }
      await expect(
        database.execute('UPDATE visit_questions SET id = ? WHERE id = ?', ['other', question.id]),
      ).rejects.toThrow(refused);
      expect(await records.get('visit_question', question.id)).toEqual(question);
      // The same insert takes an edit that keeps everything the question names.
      const edited = { ...question, questionText: '고친 질문?' };
      await replaceRow(database, edited);
      expect(await records.get('visit_question', question.id)).toEqual(edited);

      await records.delete('visit_question', question.id);
      await expect(records.put('visit_question', question)).rejects.toThrow(refused);
      // A question that was being written when its source went is still saved,
      // and it stays out of every new use.
      const late = { ...question, id: 'new-question' };
      await records.put('visit_question', late);
      expect(await records.get('visit_question', late.id)).toEqual(late);
      expect(await visitRecordOutlivedSource(database, 'visit_question', late.id)).toBe(true);
    },
  );
});
