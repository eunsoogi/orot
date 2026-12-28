import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import type { VisitQuestion } from '@orot/domain';
import { saveReviewedVisitQuestions } from '../../agent/visitQuestions/persistence';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import {
  candidate,
  evidenceSpan,
  input,
  repository,
  sourceRecord,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
} from '../localDataClearEvents';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  answerId as id,
  deleteQuestions,
  isMarkedRewritten,
  opening,
  placesOf,
  saveVisitAnswer,
} from '../testSupport/visitAnswerWithFiveQuestions';

test('the notice names the changed answer at every deletion', () =>
  withSavedReports(
    async f => {
      await f.repository.put('source_record', sourceRecord as never);
      await f.repository.put('evidence_span', evidenceSpan as never);
      const candidates = ['검사', '기록', '증상', '생활'].map(
        (word, index) => ({
          ...candidate,
          identity: { id: `n${index}` },
          questionText: `이 ${word} 메모를 진료에서 어떻게 확인하면 좋을까요?`,
        }),
      );
      const named: (readonly string[])[] = [];
      const stop = subscribeLocalSourceDeletion(() => {
        named.push([
          ...(sourceDeletionDetailsInDispatch()?.scopedDerivedDeletion
            ?.invalidatedArtifactIds ?? []),
        ]);
      });
      let rows: readonly VisitQuestion[] = [];
      /** Saves the list as the review does: what is not in it is deleted. */
      const save = async (count: number) => {
        const revisions = new Map(
          rows.map(row => [row.id, localEvidenceFingerprint(row)]),
        );
        const saved = await saveReviewedVisitQuestions({
          ...input(repository()),
          repository: f.repository,
          expectedSavedQuestions: [...revisions].map(
            ([question, revision]) => ({
              id: question,
              revision,
            }),
          ),
          questions: candidates.slice(0, count).map(question => ({
            ...question,
            identity: {
              id: question.identity.id,
              ...(rows.length
                ? { expectedRevision: revisions.get(question.identity.id)! }
                : {}),
            },
          })),
        });
        rows = saved.questions;
      };
      try {
        await save(4);
        const { visitQuestions } = (await f.storage.read('visit'))!;
        await f.save(id, {
          sources: (await f.storage.read('visit'))!.sources,
          visitQuestions: {
            ...visitQuestions!,
            candidates: candidates.map(question => ({
              ...question,
              citations: [],
            })),
          },
        });
        for (const count of [3, 2, 1]) await save(count);
      } finally {
        stop();
      }
      expect(named).toEqual([[id], [id], [id]]);
    },
    async opened => {
      expect(await isMarkedRewritten(opened.database)).toBe(false);
      expect(await opened.conversation(id)).not.toBeNull();
    },
  ));

test('a database of the earlier version gets the rule when it is opened', () =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f, { initialResponse: opening });
      const { rows } = await f.db.execute(
        "SELECT sql FROM sqlite_master WHERE name = 'conversation_parent_update'",
      );
      await f.db.execute('DROP TRIGGER conversation_parent_update');
      // The mark for every change, which the earlier version wrote.
      await f.db.execute(
        `CREATE TRIGGER conversation_parent_update AFTER UPDATE ON conversation_artifacts
          WHEN OLD.result_json IS NOT NEW.result_json BEGIN
          INSERT INTO conversation_invalid_parents (id) SELECT OLD.id; END`,
      );
      await f.db.execute('DROP TABLE visit_answers_with_deleted_questions');
      expect(String(rows[0]!.sql)).toContain(
        'visit_answers_with_deleted_questions',
      );
    },
    async opened => {
      await deleteQuestions(opened.database, 'q4');
      expect(await isMarkedRewritten(opened.database)).toBe(false);
      expect(await opened.conversation(id)).not.toBeNull();
      expect(await placesOf(opened.database, /MARKER-4/)).toEqual([]);
    },
  ));
