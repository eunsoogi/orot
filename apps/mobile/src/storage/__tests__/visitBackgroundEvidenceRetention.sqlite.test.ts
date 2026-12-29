import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { bindArchivedVisitBookmark } from '../archivedVisitBookmarkIdentity';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import {
  VISIT_SESSION_ID,
  VISIT_TURN_ID,
} from '../testSupport/visitBackgroundEvidenceFixture';
import { prepareAndPersistVisitTurn } from '../testSupport/visitBackgroundEvidenceRun';

jest.setTimeout(60_000);

beforeEach(() => {
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

test.each([25, 50])(
  'persists, reopens, and saves questions with 1-3 citations after reading %i prior AI results in pages of 8',
  async count => {
    const run = await prepareAndPersistVisitTurn({ count, questionCount: 3 });
    try {
      expect(run.bookmark).toBeTruthy();
      expect(run.preview?.questions.map(q => q.id)).toEqual([
        'vq-bg-1',
        'vq-bg-2',
        'vq-bg-3',
      ]);
      expect(run.modelRead?.metadata.id).toBe(VISIT_TURN_ID);
      expect(run.carriedKind).toBe('visit_questions');
      expect(run.carriedReport?.entry.kind).toBe('visit_questions');

      // Persist the 3 prepared questions (with 1, 2, and 3 citations) then delete a subset.
      const repo = createRecordRepository(run.database);
      expect(run.candidates.map(c => c.citations.length)).toEqual([1, 2, 3]);
      for (const [index, candidate] of run.candidates.entries()) {
        await repo.put('visit_question', {
          ...question(candidate.identity!.id, appointment.id, index + 1, []),
          questionText: candidate.questionText,
        });
      }

      // Delete a subset of prepared questions and verify remaining stay readable.
      await run.database.transaction(async tx => {
        await deletePreparedVisitQuestions(tx, appointment.id, ['vq-bg-1']);
      });
      const afterDelete = await run.reopenedStorage.read(VISIT_TURN_ID);
      expect(
        afterDelete?.visitQuestions?.candidates.map(c => c.identity?.id),
      ).toEqual(['vq-bg-2', 'vq-bg-3']);
      const [refreshed] = await run.reopenedStorage.readSessionPresentationMany(
        VISIT_SESSION_ID,
        0,
        [VISIT_TURN_ID],
      );
      const refreshedBookmark =
        refreshed && 'archivedVisitBookmark' in refreshed
          ? refreshed.archivedVisitBookmark
          : undefined;
      expect(refreshedBookmark).toBeTruthy();
      expect(refreshedBookmark?.revision).not.toBe(
        run.bookmark ? run.bookmark.revision : undefined,
      );
      const refreshedPreview = await run.refs.readArchivedVisitBookmarkPreview({
        marker: bindArchivedVisitBookmark(refreshedBookmark!, 0),
        lease: { id: VISIT_SESSION_ID, version: 0 },
        current: () => true,
      });
      expect(refreshedPreview?.questions.map(q => q.id)).toEqual([
        'vq-bg-2',
        'vq-bg-3',
      ]);
    } finally {
      run.close();
    }
  },
);
