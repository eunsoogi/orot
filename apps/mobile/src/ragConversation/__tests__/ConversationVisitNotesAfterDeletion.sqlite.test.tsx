import '../../../test-support/mocks/conversationExecution';
import { act, screen, waitFor } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { AppState } from 'react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  documentNotice,
  photoNotice,
  shownTimes,
  undatedDocumentText,
} from '../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { evidenceCaveatCopy } from '../../nextVisitQuestions/copy';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  minute,
  saveTurn,
} from '../../storage/testSupport/joinedConversationFixture';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import {
  answerText,
  deleteQuestions,
  questionIds,
  questionText,
  saveVisitAnswer,
  visitAnswerStates,
  type QuestionId,
} from '../../storage/testSupport/visitAnswerWithFiveQuestions';
import {
  joinedScreen,
  onDevice,
  selectModel,
} from '../testSupport/joinedScreenFixture';

jest.mock('../../memory/openSavedGeneratedReportReferences');

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

const caveat = evidenceCaveatCopy.incomplete_coverage;
/** The questions and each note below them, as often as the screen has them. */
const shownNow = () => ({
  questions: questionIds.filter(id => screen.queryByText(questionText(id))),
  document: shownTimes(documentNotice),
  photo: shownTimes(photoNotice),
  caveat: shownTimes(caveat),
});

/** An answer with notes, of which only the fourth question cites a document
 * without an exam date, between two other turns. */
const withNotedAnswer = (
  run: (
    database: SqlDatabase,
    mount: () => ReturnType<ReturnType<typeof joinedScreen>['mount']>,
  ) => Promise<void>,
) =>
  withMigratedDatabase(async ({ database }) => {
    const f = joinedScreen(database, onDevice);
    jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
      ...withUnownedBookmarkCatalogFixture(f.storage),
      isCurrentDatabase: () => true,
    });
    const { id } = await selectModel(f.storage, onDevice, 'one', minute(0));
    await saveVisitAnswer(
      { db: database, storage: f.storage },
      {
        sessionId: id,
        createdAt: minute(2),
        documents: { q4: undatedDocumentText },
        visitQuestionGeneration: {
          version: 1,
          caveats: ['incomplete_coverage'],
          notices: [photoNotice],
        },
      },
    );
    await saveTurn(f.storage, id, 'after', minute(3));
    await run(database, () => f.mount());
  });

test('the remaining questions keep their notes, and the document line goes with the question that cited it', () =>
  withNotedAnswer(async (database, mount) => {
    const view = await mount();
    const all = { questions: questionIds, document: 1, photo: 1, caveat: 1 };
    await waitFor(() => expect(shownNow()).toEqual(all));
    const drop = (id: QuestionId) =>
      act(async () => {
        await deleteQuestions(database, id);
        notifyLocalSourceDeleted('local');
      });
    await drop('q1');
    await waitFor(() =>
      expect(shownNow()).toEqual({
        ...all,
        questions: ['q2', 'q3', 'q4', 'q5'],
      }),
    );
    const left = { ...all, questions: ['q2', 'q3', 'q5'], document: 0 };
    await drop('q4');
    await waitFor(() => expect(shownNow()).toEqual(left));
    await view.unmount();

    const again = await mount();
    await waitFor(() => expect(shownNow()).toEqual(left));
    await again.unmount();
  }));

test.each(visitAnswerStates.filter(({ readable }) => !readable))(
  'no note of $name is shown',
  ({ change }) =>
    withNotedAnswer(async (database, mount) => {
      await change(database);
      const view = await mount();
      await screen.findByText('Answer after');
      expect(shownNow()).toEqual({
        questions: [],
        document: 0,
        photo: 0,
        caveat: 0,
      });
      expect(screen.queryByText(answerText())).toBeNull();
      await view.unmount();
    }),
);
