import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { prepareOtherCatalogRemoval } from '../../generatedReports/otherCatalogExclusions';
import { launch } from '../testSupport/deletedMemoryText';
import {
  savedAt,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';
import {
  answerId,
  deleteQuestions,
  questionIds,
  saveVisitAnswer,
  visitId,
} from '../testSupport/visitAnswerWithFiveQuestions';

test.each(['review', 'records'])(
  '%s leaves a linked transcript pending for recap recovery and keeps the request',
  path =>
    withSavedReports(
      async f => {
        await launch(f.db);
        await saveVisitAnswer(f);
        await f.db.execute(
          "INSERT INTO source_records(id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('rec',?,?,?,json_object('sourceKind','audio_recording'))",
          [savedAt, savedAt, savedAt],
        );
        await f.db.execute(
          "INSERT INTO transcript_segments(id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('segment',?,?,?,json_object('recordingSourceId','rec'))",
          [savedAt, savedAt, savedAt],
        );
        await f.db.execute(
          "INSERT INTO recap_bindings VALUES ('rec', ?, 1, 'completed')",
          [visitId],
        );
        await f.db.execute("INSERT INTO recap_results VALUES ('rec', '{}', 1)");
        if (path === 'review') await deleteQuestions(f.db, ...questionIds);
        else {
          const row = (await listGeneratedReports(f.db, undefined, true)).find(
            r => r.origin === 'visit',
          )!;
          const run = await prepareOtherCatalogRemoval(f.db, row, {
            current: () => true,
            confirmProtected: async () => true,
          });
          expect(await run?.()).toBe(true);
        }
        // Same eligibility conditions as useRecapRecovery, plus the pending work state.
        expect(
          (
            await f.db.execute(
              `SELECT b.work_status FROM recap_bindings b LEFT JOIN recap_results r ON r.recording_id=b.recording_id
 JOIN transcript_segments t ON json_extract(t.payload_json,'$.recordingSourceId')=b.recording_id
 WHERE b.appointment_id=? AND COALESCE(r.saved,0)=0`,
              [visitId],
            )
          ).rows,
        ).toEqual([{ work_status: 'pending' }]);
      },
      async opened => {
        expect(
          await opened.storage.readSessionPresentationMany('selected', 0, [
            answerId,
          ]),
        ).toMatchObject([
          { status: 'authored', question: 'Synthetic request' },
        ]);
      },
    ),
);
