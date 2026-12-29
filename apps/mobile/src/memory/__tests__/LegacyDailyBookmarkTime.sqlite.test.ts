import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/deviceKeychain';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { readBookmarksClosedToQuestions } from '../../storage/bookmarksClosedToQuestions';
import { generatedMaterialSelection } from '../../ragConversation/generatedMaterialSelection';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import * as protection from '../../ragConversation/conversationRecordingPickerPage';

test.each(['exact', 'missing', 'null'] as const)(
  'a previously offered Daily bookmark is display-only if its original lacks save time: %s',
  state =>
    withReopenableDatabase(async f => {
      const db = guardedNativeDatabase(f.database);
      const { candidate } = await dailyReportRecoveryFixture(db);
      const original = candidate.result.report;
      const reportId = candidate.runId;
      const sessionId = 'legacy-bookmark-session';
      const artifactId = 'legacy-bookmark-card';
      const stamp = '2035-01-01T12:02:00.000Z';
      const archive = createConversationArtifactStorage(db);
      await archive.createSession(sessionId, await archive.currentGeneration());
      const turn = {
        id: artifactId,
        sessionId,
        createdAt: stamp,
        question: 'Synthetic question',
        answer: 'Synthetic report',
        providerId: 'local',
        modelId: 'fixture',
        status: 'complete' as const,
        sources: [],
        citations: [],
        dailyReport: {
          identity: candidate.context.identity,
          runId: reportId,
          revision: 1,
        },
      };
      if (state === 'exact') {
        // The usual current stock writer still grants exactly its own pick.
        expect(await createDailyReportStorage(db).save(candidate)).toEqual({
          status: 'saved',
        });
        await archive.startRequest({
          id: artifactId,
          sessionId,
          sessionVersion: 0,
          question: turn.question,
          createdAt: stamp,
        });
        await archive.append(turn);
        expect(
          await archive.bookmarkDailyReport({
            artifactId,
            lease: { id: sessionId, version: 0 },
            current: () => true,
          }),
        ).toBe(true);
      } else {
        // Original synthetic legacy bytes (not a new admitted model turn or
        // bookmark write). The app's current writer would reject this shape.
        const body: Partial<typeof original> = { ...original };
        delete body.generatedAt;
        await db.transaction(async tx => {
          await tx.execute(
            'INSERT INTO symptom_summary_runs VALUES (?,?,?,?)',
            [
              reportId,
              original.generatedAt,
              candidate.context.provider.modelId,
              JSON.stringify({
                context: candidate.context,
                report:
                  state === 'null' ? { ...body, generatedAt: null } : body,
                lineage: candidate.lineage,
                inputLineage: 'complete',
              }),
            ],
          );
          await tx.execute(
            'INSERT INTO daily_report_revisions (identity_key,revision,run_id) VALUES (?,1,?)',
            [candidate.context.identity.key, reportId],
          );
          await tx.execute(
            'INSERT INTO daily_report_heads (identity_key,active_run_id,revision,deleted) VALUES (?,?,1,0)',
            [candidate.context.identity.key, reportId],
          );
          await tx.execute(
            'INSERT INTO conversation_artifacts (id,session_id,created_at,result_json) VALUES (?,?,?,?)',
            [artifactId, sessionId, stamp, JSON.stringify(turn)],
          );
          await tx.execute(
            'INSERT INTO saved_generated_report_refs (report_id,artifact_id,saved_at) VALUES (?,?,?)',
            [reportId, artifactId, stamp],
          );
        });
      }
      const snapshot = () =>
        db.execute(
          'SELECT r.result_json,a.result_json AS answer,b.saved_at FROM symptom_summary_runs r JOIN saved_generated_report_refs b ON b.report_id=r.id JOIN conversation_artifacts a ON a.id=b.artifact_id WHERE r.id=?',
          [reportId],
        );
      const before = (await snapshot()).rows;
      expect(before).toHaveLength(1);
      expect(await archive.listSavedGeneratedReportReferences()).toContainEqual(
        expect.objectContaining({ artifactId }),
      );
      const shown = await archive.readSavedGeneratedReportReference(
        artifactId,
        () => true,
      );
      expect(shown).toMatchObject({
        runId: reportId,
        report: {
          observations: [expect.objectContaining({ text: 'Synthetic report' })],
        },
      });
      expect(
        (
          await readBookmarksClosedToQuestions(db, [
            { kind: 'daily', id: artifactId },
          ])
        ).has(artifactId),
      ).toBe(state !== 'exact');
      const permission = jest
        .spyOn(protection, 'currentRecordingProtection')
        .mockResolvedValue(true);
      try {
        const picker = await generatedMaterialSelection(db, () => true);
        expect(picker).toBeDefined();
        const row = picker!.rows.find(item => item.kind === 'daily');
        if (state === 'exact') {
          expect(row).toBeDefined();
          const pick = await picker!.pick(row!);
          expect((await pick?.read())?.content).toContain('Synthetic report');
          const held = await pick!.holdRevision();
          expect(held?.current()).toBe(true);
          // The actual owner publishes a successor while the old pick exists.
          // Re-use checks retire it; the same original remains on display.
          expect(
            await createDailyReportStorage(db).save({
              ...candidate,
              runId: 'synthetic-bookmark-successor',
              mode: { kind: 'revise', expectedRunId: reportId },
              result: {
                ...candidate.result,
                report: {
                  ...original,
                  generatedAt: '2035-01-01T12:03:00Z',
                  observations: original.observations.map(c => ({
                    ...c,
                    text: 'Distinct successor',
                  })),
                },
              },
            }),
          ).toEqual({ status: 'saved' });
          expect(held?.current()).toBe(false);
          expect(await pick!.read()).toBeUndefined();
          held?.dispose();
          expect(
            await archive.readSavedGeneratedReportReference(
              artifactId,
              () => true,
            ),
          ).toMatchObject({
            runId: reportId,
            report: {
              observations: [
                expect.objectContaining({ text: 'Synthetic report' }),
              ],
            },
          });
          const refreshed = await generatedMaterialSelection(db, () => true);
          expect(refreshed).toBeDefined();
          expect(refreshed!.rows.some(item => item.kind === 'daily')).toBe(
            false,
          );
        } else {
          expect(row).toBeUndefined();
        }
      } finally {
        permission.mockRestore();
      }
      expect((await snapshot()).rows).toEqual(before);
    }),
);
