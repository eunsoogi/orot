// Synthetic data only: which caveats and notices the question card shows, in a
// Conversation message and in Overview, which has no answer text above it.
import { useSyncExternalStore } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  documentNotice,
  expectLinesInOrder,
  mealNotice,
  photoNotice,
  shownTimes,
} from '../../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import {
  appointment,
  candidate,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { evidenceCaveatCopy } from '../../../nextVisitQuestions/copy';
import { generateInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitGeneration';
import { inlineReviewRemove } from '../../../nextVisitQuestions/inlineVisitReview';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { ConversationMessage } from '../../../ragConversation/ConversationMessage';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { ConversationVisitQuestions } from '../../../ragConversation/conversationVisitQuestions';
import { OverviewVisitQuestionsEditor } from '../../../routes/overview/OverviewVisitQuestionsEditor';
import { ConversationVisitQuestionCard } from '../ConversationVisitQuestionCard';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureServices } from '../featureServices';
import { restoreConversationVisitQuestions } from '../restoreConversationVisitQuestions';
import type { VisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

const savedCaveat = evidenceCaveatCopy.conflicting_records;
const ownCaveat = evidenceCaveatCopy.incomplete_coverage;
const savedText = '저장한 합성 질문을 확인할까요?';
const newText = '새 합성 질문을 확인할까요?';
/** The saved list holds the meal line, the new generation the photo line. */
const loadSaved: AiFeatureServices['loadSavedVisitQuestions'] = async () => ({
  status: 'ready',
  appointmentId: appointment.id,
  questions: [
    {
      ...candidate,
      questionText: savedText,
      kind: 'clarification',
      citations: [],
      undatedDocumentIds: ['undated-document'],
      identity: { id: 'saved', expectedRevision: 'saved-revision' },
      position: 1,
    },
  ],
  caveats: ['conflicting_records', 'truncated_results'],
  localNotices: [mealNotice],
  restorationNotice: '합성 복원 안내',
});
const signal = new AbortController().signal;
const newQuestion = {
  ...candidate,
  kind: 'clarification' as const,
  questionText: newText,
  citations: [],
};

async function generated(): Promise<ConversationVisitQuestions> {
  const result = await generateInlineVisitReview({
    ownerKey: 'owner',
    appointmentId: appointment.id,
    loadSaved,
    signal,
    isCurrentOwner: () => true,
    createId: () => 'new',
    generate: async () => ({
      status: 'ready' as const,
      questions: [newQuestion],
      caveats: ['incomplete_coverage' as const],
      localNotices: [photoNotice],
    }),
  });
  if (result.status !== 'ready') throw new Error('Synthetic run failed.');
  return {
    appointment,
    review: result.review as ConversationVisitQuestions['review'],
    validateSource: async () => true,
  };
}

async function restored(withNew: boolean): Promise<ConversationVisitQuestions> {
  const visit = await restoreConversationVisitQuestions({
    appointmentId: appointment.id,
    ownerKey: 'owner',
    loadSaved,
    registry: new LocalEvidenceReferenceRegistry(),
    signal,
    candidates: withNew ? [{ ...newQuestion, identity: { id: 'new' } }] : [],
    loadAppointment: async () => appointment,
  });
  if (!visit) throw new Error('Synthetic visit was not restored.');
  return visit;
}

/** Mounts the message of an answer whose text holds the photo line, as the
 * conversation turn writes it. */
async function show(place: string, visitQuestions: ConversationVisitQuestions) {
  const store = createConversationSessions();
  store.setDraft(1, '합성 질문');
  await store.send(1, async () => ({
    status: 'answer',
    answer: `합성 안내\n\n${photoNotice}`,
    citations: [],
    visitQuestions,
  }));
  const save = jest.fn(
    async (input: Parameters<VisitQuestionRouteOperations['save']>[0]) => {
      expect(input.questions.map(question => question.identity?.id)).toEqual([
        'saved',
        'new',
      ]);
      return {
        questions: input.questions.map(question => ({
          ...question,
          identity: {
            id: question.identity!.id,
            expectedRevision: 'committed',
          },
        })),
        caveats: [
          'conflicting_records',
          'truncated_results',
          'incomplete_coverage',
        ] as const,
        localNotices: [mealNotice, photoNotice],
        memoryStatus: 'saved' as const,
        validateSource: async () => true,
      };
    },
  );
  const shared = {
    sessionId: 1,
    store,
    operations: { save } as unknown as VisitQuestionRouteOperations,
    services: {
      resolveSource: () => undefined,
      registerVisitQuestionSource: (
        reference: Parameters<
          AiFeatureServices['registerVisitQuestionSource']
        >[0],
      ) => reference,
    },
    onOpenSource: () => undefined,
    onRegenerate: () => undefined,
    theme,
  };
  function View() {
    const message = useSyncExternalStore(store.subscribe, store.getSnapshot)
      .sessions[0]!.messages[1]!;
    return place === 'Overview' ? (
      <OverviewVisitQuestionsEditor
        {...shared}
        message={message}
        current={() => true}
        revalidate={async () => true}
      />
    ) : (
      <ConversationMessage
        message={message}
        onOpenSource={() => undefined}
        onLinkError={() => undefined}
        renderVisitQuestions={item => (
          <ConversationVisitQuestionCard {...shared} message={item} />
        )}
      />
    );
  }
  await render(<View />);
  return { store, save };
}

describe.each(['Conversation', 'Overview'])('%s', place => {
  test('new questions show what their own generation holds, not the saved list', async () => {
    const { store } = await show(place, await generated());
    expectLinesInOrder(
      place === 'Overview'
        ? [newText, photoNotice, ownCaveat]
        : [newText, ownCaveat],
    );
    // Once in the message: the answer text in Conversation, the card in Overview.
    expect(shownTimes(photoNotice)).toBe(1);
    for (const line of [savedCaveat, mealNotice, documentNotice])
      expect(screen.queryByText(line)).toBeNull();
    store.dispose();
  });

  test('only saved questions show the saved list', async () => {
    const { store } = await show(place, await restored(false));
    expectLinesInOrder([savedText, documentNotice, mealNotice, savedCaveat]);
    expect(
      screen.queryByTestId('next-visit-caveat-truncated_results'),
    ).toBeNull();
    store.dispose();
  });

  test('the saved list speaks again after the new questions are removed', async () => {
    const visit = await generated();
    const { store } = await show(place, visit);
    const { id } = store.getSnapshot().sessions[0]!.messages[1]!;
    await act(async () => {
      store.updateVisitQuestionReview(
        1,
        id,
        inlineReviewRemove(visit.review, 'new'),
      );
    });
    expect(screen.queryByText(newText)).toBeNull();
    expectLinesInOrder([savedText, documentNotice, mealNotice, savedCaveat]);
    expect(screen.queryByText(ownCaveat)).toBeNull();
    store.dispose();
  });

  test('new questions restored after a restart show no caveat of the saved list', async () => {
    const { store } = await show(place, await restored(true));
    expect(screen.getByText(newText)).toBeVisible();
    expect(screen.queryByTestId('next-visit-caveats')).toBeNull();
    for (const line of [savedCaveat, ownCaveat, mealNotice, documentNotice])
      expect(screen.queryByText(line)).toBeNull();
    store.dispose();
  });

  test('a save keeps the lines of the saved and the newly saved questions', async () => {
    const { store, save } = await show(place, await generated());
    await fireEvent.press(screen.getByTestId('inline-visit-select-1'));
    await fireEvent.press(screen.getByTestId('inline-visit-save'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await screen.findByText(savedCaveat);
    expectLinesInOrder([
      newText,
      documentNotice,
      mealNotice,
      ...(place === 'Overview' ? [photoNotice] : []),
      savedCaveat,
      ownCaveat,
    ]);
    expect(shownTimes(photoNotice)).toBe(1);
    store.dispose();
  });
});
