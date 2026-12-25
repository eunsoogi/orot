import { visitRecordOutlivedSource } from '../src';
import { runMigrations } from '../src/migrations';
import { installPreviousVisitDeletionTriggers } from './previousVisitDeletionTriggers';
import {
  answer,
  answers,
  documentId,
  listWithAnswers,
  spanId,
  withListFile,
} from './visitAnswerSourceDeletionSupport';

test('a list and its answers outlive a cited document, also in a database with the old triggers', async () => {
  let saved: Awaited<ReturnType<typeof answers>> = [];
  await withListFile(
    async (x) => {
      await x.saveManual();
      await x.saveAutomatic();
      saved = await answers(x);
      expect(saved).toHaveLength(2);
      await installPreviousVisitDeletionTriggers(x.database);
    },
    async (x) => {
      // Opening replaced the triggers and changed no saved row.
      expect(await x.records.get('visit_question', x.question.id)).toEqual(x.question);
      expect(await answers(x)).toEqual(saved);
      await runMigrations({
        ...x.database,
        transaction: async () => {
          throw new Error('Current triggers must not be written again.');
        },
      });

      expect(await x.records.sourceRecords.delete(documentId)).toBe(true);

      expect(await x.records.get('visit_question', x.question.id)).toEqual(x.question);
      expect(await answers(x)).toEqual(saved);
      expect(await x.records.sourceRecords.get(documentId)).toBeNull();
      expect(await x.records.evidenceSpans.get(spanId)).toBeNull();
      for (const { id } of saved) {
        expect(await visitRecordOutlivedSource(x.database, 'visit_question_record', id)).toBe(true);
      }
      expect(await visitRecordOutlivedSource(x.database, 'visit_question', x.question.id)).toBe(
        true,
      );
    },
  );
});

test('a kept answer can be changed and cleared, but accepts nothing else', async () => {
  await withListFile(
    async (x) => {
      await x.saveManual();
      await x.records.sourceRecords.delete(documentId);
    },
    async (x) => {
      const [first] = await answers(x);
      const changed = await x.official.edit({
        id: first.id,
        expectedRevision: 1,
        answer: '  두 달 뒤에 "다시" 확인해요.  ',
      });
      expect(changed).toEqual({
        ...first,
        answer: '두 달 뒤에 "다시" 확인해요.',
        revision: 2,
        editOrigin: 'user_edit',
        recordedAt: changed.recordedAt,
        ingestedAt: changed.ingestedAt,
      });
      expect(await answers(x)).toEqual([changed]);
      const cleared = await x.official.edit({ id: first.id, expectedRevision: 2, answer: null });
      expect(cleared.answer).toBeNull();
      expect(await answers(x)).toEqual([cleared]);
      expect(await x.official.history(first.id)).toEqual([first, changed, cleared]);

      const refused = 'Deleted evidence cannot be reinserted.';
      const write = (path: string, value: string) =>
        x.database.execute(
          `UPDATE visit_question_records SET payload_json = json_set(payload_json, ?, json(?)) WHERE id = ?`,
          [path, value, first.id],
        );
      await expect(write('$.questionText', '"Rewritten"')).rejects.toThrow(refused);
      await expect(write('$.provenance.sourceRecordIds', `["${spanId}","x"]`)).rejects.toThrow(
        refused,
      );
      await expect(
        x.database.execute('UPDATE visit_question_records SET id = ? WHERE id = ?', [
          'other',
          first.id,
        ]),
      ).rejects.toThrow(refused);
      await expect(
        x.records.put('visit_question', { ...x.question, evidenceSpanIds: [spanId, 'x'] }),
      ).rejects.toThrow(refused);
      // Nor does the row come back once it is gone.
      const { rows } = await x.database.execute('SELECT * FROM visit_question_records');
      await x.records.delete('visit_question', x.question.id);
      expect(await answers(x)).toEqual([]);
      await expect(
        x.database.execute(
          `INSERT INTO visit_question_records (id, effective_at, recorded_at, ingested_at, payload_json)
           VALUES (?, ?, ?, ?, ?)`,
          ['id', 'effective_at', 'recorded_at', 'ingested_at', 'payload_json'].map((column) =>
            String(rows[0][column]),
          ),
        ),
      ).rejects.toThrow(refused);
      await expect(x.records.put('visit_question', x.question)).rejects.toThrow(refused);
    },
  );
});

test('a kept question still gets its first answer, which names no deleted source', async () => {
  const x = await listWithAnswers();
  try {
    await x.records.sourceRecords.delete(documentId);
    const saved = await x.saveManual();
    expect(saved).toMatchObject({ answer, provenance: { sourceRecordIds: [] } });
    // Its question is out of use, so the answer is too.
    expect(await visitRecordOutlivedSource(x.database, 'visit_question_record', saved.id)).toBe(
      true,
    );
  } finally {
    x.close();
  }
});

test('erasing all data removes a kept list with its answers', async () => {
  const x = await listWithAnswers();
  try {
    await x.saveManual();
    const automatic = await x.saveAutomatic();
    await x.official.edit({ id: automatic.id, expectedRevision: 1, answer });
    await x.records.sourceRecords.delete(documentId);
    await x.records.deleteAllLocalData();
    for (const table of [
      'visit_questions',
      'visit_question_records',
      'visit_question_record_history',
    ])
      expect((await x.database.execute(`SELECT * FROM ${table}`)).rows).toEqual([]);
  } finally {
    x.close();
  }
});

test('a list that an earlier version deleted does not come back', async () => {
  await withListFile(
    async (x) => {
      await x.saveManual();
      await installPreviousVisitDeletionTriggers(x.database);
      await x.records.sourceRecords.delete(documentId);
    },
    async (x) => {
      expect(await x.records.list('visit_question')).toEqual([]);
      expect(await answers(x)).toEqual([]);
      await expect(x.records.put('visit_question', x.question)).rejects.toThrow(
        'Deleted evidence cannot be reinserted.',
      );
    },
  );
});
