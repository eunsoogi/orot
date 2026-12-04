import { AuthoredVisitAnswerDeletionError } from '../preserveAuthoredVisitAnswers';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { listGeneratedReports } from '../catalog';
import { prepareOtherCatalogRemoval } from '../otherCatalogExclusions';

test('deletes copied visit candidates and AI answer revisions while preserving the appointment and other candidates', async () => {
  const f = await setup();
  try {
    const time = '2035-01-01T00:00:00Z';
    const insert = (table: string, id: string, payload: object) =>
      f.db.execute(
        `INSERT INTO ${table}(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)`,
        [id, time, time, time, JSON.stringify(payload)],
      );
    await insert('appointments', 'visit', {});
    await insert('visit_questions', 'question', { appointmentId: 'visit' });
    await insert('visit_question_records', 'ai-copy', {
      appointmentId: 'visit',
      questionId: 'question',
      sourceMethod: 'ai_generated',
      editOrigin: 'ai_analysis',
      revision: 1,
    });
    await insert('visit_question_records', 'authored', {
      appointmentId: 'visit',
      questionId: 'question',
      sourceMethod: 'manual_confirmed',
      editOrigin: 'manual_confirmation',
      revision: 1,
    });
    const draft = (appointmentId: string, ids: readonly string[]) =>
      JSON.stringify({
        visitQuestions: {
          appointmentId,
          candidates: ids.map(id => ({
            identity: { id },
            questionText: 'Synthetic ' + id,
          })),
        },
      });
    for (const [id, raw] of [
      ['exact-copy', draft('visit', ['question'])],
      ['mixed-copy', draft('visit', ['question', 'unsaved'])],
      ['foreign', draft('another-visit', ['question'])],
    ])
      await f.db.execute(
        'INSERT INTO conversation_artifacts VALUES (?,?,?,?)',
        [id, 'selected', time, raw!],
      );
    const row = (await listGeneratedReports(f.db, undefined, true)).find(
      item => item.key === 'visit:visit',
    );
    if (!row) throw new Error('Missing synthetic visit');
    const authority = {
      current: () => true,
      confirmProtected: async () => true,
    };
    const blocked = await prepareOtherCatalogRemoval(f.db, row, authority);
    await expect(blocked?.()).rejects.toBeInstanceOf(
      AuthoredVisitAnswerDeletionError,
    );
    expect(
      (await f.db.execute('SELECT id FROM conversation_artifacts')).rows,
    ).toHaveLength(3);
    expect(
      (await f.db.execute('SELECT id FROM visit_question_records')).rows,
    ).toHaveLength(2);
    // This simulates the separate official-answer authorization.
    await f.db.execute(
      "DELETE FROM visit_question_records WHERE id='authored'",
    );
    const remove = await prepareOtherCatalogRemoval(f.db, row, authority);
    expect(await remove?.()).toBe(true);
    await expect(
      insert('visit_questions', 'question', { appointmentId: 'visit' }),
    ).rejects.toThrow('Deleted generated question cannot be restored.');

    expect(
      (
        await f.db.execute(
          'SELECT id,result_json FROM conversation_artifacts ORDER BY id',
        )
      ).rows,
    ).toEqual([
      { id: 'foreign', result_json: draft('another-visit', ['question']) },
      { id: 'mixed-copy', result_json: draft('visit', ['unsaved']) },
    ]);
    for (const table of [
      'visit_questions',
      'visit_question_records',
      'visit_question_record_history',
    ])
      expect((await f.db.execute(`SELECT * FROM ${table}`)).rows).toEqual([]);
    expect((await f.db.execute('SELECT id FROM appointments')).rows).toEqual([
      { id: 'visit' },
    ]);
  } finally {
    f.close();
  }
});
