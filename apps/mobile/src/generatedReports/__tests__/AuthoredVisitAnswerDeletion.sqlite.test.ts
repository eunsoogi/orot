import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { prepareOtherCatalogRemoval } from '../otherCatalogExclusions';
import { createVisitQuestionRecordRepository } from '@orot/storage';
import { createManualVisitRecords } from '../../ragConversation/manualVisitRecordService';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';

test.each([
  ['generated_summary', 'manual_confirmation'],
  ['generated_conversation', 'user_edit'],
  ['generated_summary', 'historical answer'],
  ['visit_questions', 'manual_confirmation'],
  ['visit_questions', 'historical answer'],
  ['visit_questions', 'restore failure'],
] as const)(
  'deletes %s while preserving independent answers: %s',
  async (kind, scenario) => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-visit-answer-retention-'));
    const path = join(dir, 'records.sqlite');
    const f = await setup(path);
    let open = true;
    try {
      const date = '2026-10-05T00:00:00.000Z';
      const id = 'synthetic-parent';
      const conversation = kind === 'generated_conversation';
      // Only the deletion of the questions themselves detaches the answers.
      const questions = kind === 'visit_questions';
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
      const sources = [
        conversation
          ? { kind, id, type: 'conversation_turn', revision: 'r1' }
          : {
              kind: 'generated_summary',
              id,
              type: 'disease_possibilities',
              revision: 'r1',
            },
      ];
      const write = (table: string, key: string, payload: object) =>
        f.db.execute(
          `INSERT INTO ${table}(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)`,
          [key, date, date, date, JSON.stringify(payload)],
        );
      await write('appointments', 'visit', {});
      await write('visit_questions', 'prepared', {
        appointmentId: 'visit',
        generatedArtifactSources: sources,
      });
      const original = {
        id: 'official',
        effectiveAt: date,
        recordedAt: date,
        ingestedAt: date,
        provenance: { origin: 'user_reported', sourceRecordIds: [id] },
        reviewState: { status: 'unreviewed' },
        questionText: 'Synthetic deleted question body',
        questionRevision: 'v1:1',
        appointmentId: 'visit',
        questionId: 'prepared',
        questionSources: [{ generatedArtifactSources: sources }],
        revision: 1,
        sourceMethod:
          scenario === 'user_edit' ? 'ai_generated' : 'manual_confirmed',
        editOrigin:
          scenario === 'user_edit' ? 'user_edit' : 'manual_confirmation',
        answer: 'Synthetic authored answer',
      };
      await write('visit_question_records', 'official', original);
      if (scenario === 'historical answer') {
        const replace = (payload: object) =>
          f.db.execute(
            "UPDATE visit_question_records SET payload_json=? WHERE id='official'",
            [JSON.stringify(payload)],
          );
        await replace({
          ...original,
          revision: 2,
          editOrigin: 'user_edit',
          answer: 'Synthetic revised official answer',
        });
        await replace({
          ...original,
          revision: 3,
          sourceMethod: 'ai_generated',
          editOrigin: 'ai_analysis',
          answer: null,
        });
      }
      const read = () =>
        f.db.execute(
          'SELECT id,payload_json FROM visit_question_records ORDER BY id',
        );
      const neighbor = {
        ...original,
        id: 'neighbor',
        sourceMethod: 'manual_confirmed',
        editOrigin: 'manual_confirmation',
        questionId: 'elsewhere',
        questionSources: [],
      };
      await write('visit_question_records', 'neighbor', neighbor);
      const before = await read();
      const allRevisions =
        'SELECT * FROM visit_question_record_history ORDER BY record_id,revision';
      const savedHistory = (await f.db.execute(allRevisions)).rows;
      const catalog = await listGeneratedReports(f.db, undefined, true);
      const recent = await listRecentMaterial(f.db);
      const deletedId = questions ? 'visit' : id;
      const row = catalog.find(item => item.id === deletedId);
      if (!row) throw new Error('Missing synthetic material');
      const prepare = conversation
        ? prepareConversationCatalogRemoval
        : prepareOtherCatalogRemoval;
      const remove = await prepare(f.db, row, {
        current: () => true,
        confirmProtected: async () => true,
      });
      if (scenario === 'restore failure') {
        await f.db
          .execute(`CREATE TRIGGER refuse_detached_answer BEFORE INSERT ON visit_question_records
          WHEN json_extract(NEW.payload_json, '$.sourceDeleted') = 1
          BEGIN SELECT RAISE(ABORT, 'synthetic restore failure'); END`);
        await expect(remove?.()).rejects.toThrow('synthetic restore failure');
        expect((await read()).rows).toEqual(before.rows);
        expect(await listGeneratedReports(f.db, undefined, true)).toEqual(
          catalog,
        );
        expect(await listRecentMaterial(f.db)).toEqual(recent);
        return;
      }

      expect(await remove?.()).toBe(true);
      expect(
        (
          await f.db.execute(
            // The installed schema stays; no captured answer or marker does.
            `SELECT id FROM generated_material_authored_visit_stage
             UNION ALL SELECT singleton FROM generated_material_authored_visit_capture`,
          )
        ).rows,
      ).toEqual([]);
      expect(
        (await read()).rows.find(record => record.id === 'neighbor'),
      ).toEqual(before.rows.find(record => record.id === 'neighbor'));
      expect(
        (await listGeneratedReports(f.db)).map(item => item.id),
      ).not.toContain(deletedId);
      expect(
        (await listRecentMaterial(f.db)).map(item => item.id),
      ).not.toContain(deletedId);
      // The deleted Conversation report retains its own authored prompt only.
      if (conversation)
        expect(await f.display([id])).toEqual([
          {
            id,
            sessionId: 'selected',
            createdAt: date,
            question: 'Synthetic question',
            status: 'authored',
          },
        ]);
      const [originalTable, originalId] = questions
        ? ['visit_questions', 'prepared']
        : [
            conversation ? 'conversation_artifacts' : 'symptom_summary_runs',
            id,
          ];
      expect(
        (
          await f.db.execute(`SELECT id FROM ${originalTable} WHERE id=?`, [
            originalId,
          ])
        ).rows,
      ).toEqual([]);
      f.close();
      open = false;
      const reopened = openSqliteTestDatabase(path);
      try {
        if (!questions) {
          // The questions and the answers built on the result stay as saved.
          expect(
            (
              await reopened.database.execute(
                'SELECT id,payload_json FROM visit_question_records ORDER BY id',
              )
            ).rows,
          ).toEqual(before.rows);
          expect((await reopened.database.execute(allRevisions)).rows).toEqual(
            savedHistory,
          );
          return;
        }
        const answers = await createManualVisitRecords(
          reopened.database,
        ).loadDeletedSourceAnswers('visit');
        expect(answers).toHaveLength(1);
        expect(answers[0]).toMatchObject({
          id: 'official',
          sourceDeleted: true,
          answer:
            scenario === 'historical answer'
              ? 'Synthetic revised official answer'
              : original.answer,
          questionText: '',
        });
        expect(answers[0]).not.toHaveProperty('questionSources');
        expect(answers[0]).not.toHaveProperty('automaticSource');
        const history = await createVisitQuestionRecordRepository(
          reopened.database,
        ).history('official');
        expect(history.at(-1)).toEqual(answers[0]);
        expect(history[0]?.answer).toEqual(original.answer);
        expect(history).toHaveLength(scenario === 'historical answer' ? 2 : 1);
        expect(
          history.every(
            revision => revision.sourceDeleted && !revision.questionText,
          ),
        ).toBe(true);
        // The editor captured the original ID and revision before deletion.
        // A restored answer may still have that revision after reopening.
        const official = createVisitQuestionRecordRepository(reopened.database);
        await expect(
          official.edit({
            id: 'official',
            expectedRevision: answers[0]!.revision,
            answer: 'Late stale edit',
          }),
        ).rejects.toThrow('The official answer changed before editing.');
        expect(await official.history('official')).toEqual(history);
        expect(
          await createManualVisitRecords(
            reopened.database,
          ).loadDeletedSourceAnswers('visit'),
        ).toEqual(answers);
        expect(
          (await listRecentMaterial(reopened.database)).map(item => item.id),
        ).not.toContain(deletedId);
      } finally {
        reopened.close();
      }
    } finally {
      if (open) f.close();
      rmSync(dir, { force: true, recursive: true });
    }
  },
);
