import { createRecordRepository } from '@orot/storage';
import {
  setup,
  date,
} from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
  type SourceDeletionDetails,
} from '../../../storage/localDataClearEvents';
import { shownReportPresence } from '../../../routes/overview/shownReportPresence';
import { localEvidenceFingerprint } from '../evidence';
import { saveReviewedVisitQuestions } from '../persistence';
import {
  appointment,
  candidate,
  evidenceSpan,
  input,
  repository,
  sourceRecord,
} from '../testSupport/persistenceFixtures';

test.each(['whole', 'partial'] as const)(
  'committed Visit omission reports exact rows and %s archive cascades, while failed omission is silent',
  async archive => {
    const f = await setup();
    const records = createRecordRepository(f.db);
    const events: Array<SourceDeletionDetails | undefined> = [];
    const stop = subscribeLocalSourceDeletion(() => {
      events.push(sourceDeletionDetailsInDispatch());
    });
    try {
      await records.put('appointment', appointment);
      await records.put('source_record', sourceRecord as never);
      await records.put('evidence_span', evidenceSpan as never);
      const a = { ...candidate, identity: { id: 'synthetic-omitted' } };
      const b = {
        ...candidate,
        identity: { id: 'synthetic-retained' },
        questionText: '이 기록을 다음 진료 때 어떻게 설명할까요?',
      };
      const base = { ...input(repository()), repository: records };
      const saved = await saveReviewedVisitQuestions({
        ...base,
        questions: [a, b],
        expectedSavedQuestions: [],
      });
      expect(events).toEqual([]);
      const expectedSavedQuestions = saved.questions.map(row => ({
        id: row.id,
        revision: localEvidenceFingerprint(row),
      }));
      await f.db.execute(
        "INSERT INTO conversation_artifacts(id, session_id, created_at, result_json) VALUES (?, 'selected', ?, ?)",
        [
          'synthetic-visit-draft',
          date,
          JSON.stringify({
            visitQuestions: {
              appointmentId: appointment.id,
              candidates: [
                { identity: a.identity },
                ...(archive === 'partial' ? [{ identity: b.identity }] : []),
              ],
            },
          }),
        ],
      );
      await f.save('synthetic-derived');
      await f.save('synthetic-unrelated');
      await f.db.execute(
        "INSERT INTO conversation_artifact_sources VALUES ('synthetic-derived', 'generated_conversation', 'synthetic-visit-draft')",
      );
      const affected = shownReportPresence(f.db);
      affected.showArtifact('synthetic-derived');
      const unaffected = shownReportPresence(f.db);
      unaffected.showArtifact('synthetic-unrelated');
      await Promise.all([affected.settle(), unaffected.settle()]);
      const apply = () =>
        saveReviewedVisitQuestions({
          ...base,
          expectedSavedQuestions,
          questions: [
            {
              ...b,
              identity: {
                id: b.identity.id,
                expectedRevision: expectedSavedQuestions.find(
                  row => row.id === b.identity.id,
                )!.revision,
              },
            },
          ],
        });
      await f.db.execute(
        "CREATE TRIGGER reject_synthetic_visit_edit BEFORE UPDATE ON visit_questions BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END",
      );
      await expect(apply()).rejects.toThrow('synthetic rollback');
      expect(events).toEqual([]);
      expect(await records.get('visit_question', a.identity.id)).not.toBeNull();
      expect(await f.storage.read('synthetic-derived')).not.toBeNull();
      await f.db.execute('DROP TRIGGER reject_synthetic_visit_edit');
      await apply();
      expect(events).toHaveLength(1);
      expect(events[0]?.scopedDerivedDeletion?.visitQuestionIds).toEqual(
        new Set([a.identity.id, b.identity.id]),
      );
      // A full removal marks the root; a partial rewrite can instead mark its descendant.
      expect(events[0]?.artifactIds).toEqual(
        new Set([
          archive === 'whole' ? 'synthetic-visit-draft' : 'synthetic-derived',
        ]),
      );
      expect(
        events[0]?.scopedDerivedDeletion?.invalidatedArtifactIds,
      ).toContain('synthetic-visit-draft');
      expect(affected.affects('local', undefined, events[0])).toBe(true);
      expect(unaffected.affects('local', undefined, events[0])).toBe(false);
      expect(unaffected.affects('local', undefined, undefined)).toBe(true);
      expect(await records.get('visit_question', a.identity.id)).toBeNull();
      expect(await f.storage.read('synthetic-derived')).toBeNull();
      expect(await f.storage.read('synthetic-unrelated')).not.toBeNull();
    } finally {
      stop();
      f.close();
    }
  },
);
