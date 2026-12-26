import '../../../test-support/mocks/conversationExecution';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  minute,
  saveTurn,
} from '../../storage/testSupport/joinedConversationFixture';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import {
  answerText,
  deleteQuestions,
  opening,
  questionIds,
  questionText,
  saveVisitAnswer,
} from '../../storage/testSupport/visitAnswerWithFiveQuestions';
import { ArchivedConversationVisitQuestions } from '../ArchivedConversationVisitQuestions';
import { conversationExecutionNative } from '../conversationExecutionNative';
import {
  cloud,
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

const questionsShown = () =>
  questionIds.filter(id => screen.queryByText(questionText(id)));

/** The answer is in the current conversation, or in an earlier one that the
 * change of the model ended. */
test.each(['current', 'earlier'] as const)(
  'an open screen drops the deleted questions of an answer in the %s conversation',
  place =>
    withMigratedDatabase(async ({ database }) => {
      const move = installReportAppState();
      const native = reportNativeWitness();
      jest.mocked(conversationExecutionNative).mockReturnValue(native.adapter);
      const f = joinedScreen(
        database,
        onDevice,
        undefined,
        undefined,
        (message, sessionId, store) => (
          <ArchivedConversationVisitQuestions
            key={message.archivedVisitBookmark?.key}
            message={message}
            sessionId={sessionId}
            store={store}
            theme={createNextVisitQuestionsTheme(false)}
          />
        ),
      );
      const open = jest.mocked(openSavedGeneratedReportReferences);
      open.mockResolvedValue({
        ...withUnownedBookmarkCatalogFixture(f.storage),
        isCurrentDatabase: () => true,
      });
      const { id } = await selectModel(f.storage, onDevice, 'one', minute(0));
      await saveTurn(f.storage, id, 'before', minute(1));
      await saveVisitAnswer(
        { db: database, storage: f.storage },
        { sessionId: id, createdAt: minute(2), initialResponse: opening },
      );
      await saveTurn(f.storage, id, 'after', minute(3));
      if (place === 'earlier') {
        const next = await selectModel(f.storage, cloud, 'two', minute(4));
        await saveTurn(f.storage, next.id, 'newest', minute(5));
        f.use(cloud);
      }
      const view = await f.mount();
      try {
        await waitFor(() => expect(questionsShown()).toEqual(questionIds));
        expect(screen.getByText(opening.text)).toBeTruthy();

        for (const [gone, left] of [
          ['q4', ['q1', 'q2', 'q3', 'q5']],
          ['q5', ['q1', 'q2', 'q3']],
        ] as const) {
          await act(async () => {
            await deleteQuestions(database, gone);
            notifyLocalSourceDeleted('local');
          });
          await waitFor(() => expect(questionsShown()).toEqual(left));
          expect(screen.getByText(answerText())).toBeTruthy();
          expect(screen.queryByText(opening.text)).toBeNull();
          expect(screen.getByText('Answer before')).toBeTruthy();
          expect(screen.getByText('Answer after')).toBeTruthy();
        }

        // Leaving, locking, unlocking and returning neither change it nor
        // read it again.
        const shown = screen.getByText(questionText('q1'));
        const reads = f.pageStarts.length;
        const opens = open.mock.calls.length;
        const same = () => {
          expect(screen.getByText(questionText('q1'))).toBe(shown);
          expect(questionsShown()).toEqual(['q1', 'q2', 'q3']);
          expect(screen.getByText(answerText())).toBeTruthy();
        };
        for (const step of [
          () => move('inactive'),
          () => move('background'),
          () => act(async () => native.set(false, true)),
          () => act(async () => native.set(true, true)),
          () => move('active'),
        ]) {
          await step();
          same();
        }
        expect(open).toHaveBeenCalledTimes(opens);
        expect(f.pageStarts).toHaveLength(reads);
      } finally {
        await view.unmount();
      }
    }),
);
