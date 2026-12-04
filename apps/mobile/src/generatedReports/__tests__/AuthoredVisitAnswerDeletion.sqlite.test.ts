import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { prepareOtherCatalogRemoval } from '../otherCatalogExclusions';
import { AuthoredVisitAnswerDeletionError } from '../preserveAuthoredVisitAnswers';

test.each([
  ['generated_summary', 'manual_confirmation'],
  ['generated_conversation', 'user_edit'],
  ['generated_summary', 'historical answer'],
] as const)(
  'preserves the original and authored official history when deleting %s with %s',
  async (kind, scenario) => {
    const f = await setup();
    try {
      const date = '2026-10-05T00:00:00.000Z';
      const id = 'synthetic-parent';
      const conversation = kind === 'generated_conversation';
      if (conversation) {
        await f.save(id, { entryIntent: 'possibilities' });
      } else {
        await createSymptomSummaryStorage(f.db).prepareRetentionGuards();
        await f.db.execute(
          'INSERT INTO symptom_summary_runs VALUES (?,?,?,?)',
          [
            id,
            date,
            'synthetic',
            JSON.stringify({
              id,
              analysis: { hypotheses: [] },
              sources: [],
              providerId: 'local',
              modelId: 'synthetic',
            }),
          ],
        );
        await f.db.execute(
          'INSERT INTO summary_period_policy (summary_id,status) VALUES (?,?)',
          [id, 'current'],
        );
      }
      const sources = [{ kind, id }];
      const write = (table: string, key: string, payload: object) =>
        f.db.execute(
          `INSERT INTO ${table}(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)`,
          [key, date, date, date, JSON.stringify(payload)],
        );
      await write('visit_questions', 'prepared', {
        appointmentId: 'visit',
        generatedArtifactSources: sources,
      });
      const original = {
        appointmentId: 'visit',
        questionId: 'prepared',
        questionSources: [{ generatedArtifactSources: sources }],
        revision: 1,
        sourceMethod:
          scenario === 'user_edit' ? 'ai_generated' : 'manual_confirmed',
        editOrigin:
          scenario === 'historical answer' ? 'manual_confirmation' : scenario,
        answer: 'Synthetic authored answer',
      };
      await write('visit_question_records', 'official', original);
      if (scenario === 'historical answer')
        await f.db.execute(
          "UPDATE visit_question_records SET payload_json=? WHERE id='official'",
          [
            JSON.stringify({
              ...original,
              revision: 2,
              sourceMethod: 'ai_generated',
              editOrigin: 'ai_analysis',
              answer: null,
            }),
          ],
        );
      const read = async () => {
        const tables = [
          conversation ? 'conversation_artifacts' : 'symptom_summary_runs',
          'visit_questions',
          'visit_question_records',
          'visit_question_record_history',
          'conversation_invalid_summaries',
          'conversation_deleted_artifacts',
        ];
        return Promise.all(
          tables.map(table =>
            f.db.execute(`SELECT * FROM ${table} ORDER BY 1`),
          ),
        );
      };
      const before = await read();
      const catalog = await listGeneratedReports(f.db, undefined, true);
      const recent = await listRecentMaterial(f.db);
      const row = catalog.find(item => item.id === id);
      if (!row) throw new Error('Missing synthetic material');
      const prepare = conversation
        ? prepareConversationCatalogRemoval
        : prepareOtherCatalogRemoval;
      const remove = await prepare(f.db, row, {
        current: () => true,
        confirmProtected: async () => true,
      });
      await expect(remove?.()).rejects.toBeInstanceOf(
        AuthoredVisitAnswerDeletionError,
      );
      expect((await read()).map(result => result.rows)).toEqual(
        before.map(result => result.rows),
      );
      expect(await listGeneratedReports(f.db, undefined, true)).toEqual(
        catalog,
      );
      expect(await listRecentMaterial(f.db)).toEqual(recent);
    } finally {
      f.close();
    }
  },
);
