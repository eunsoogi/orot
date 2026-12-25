import { useSyncExternalStore } from 'react';
import { render } from '@testing-library/react-native';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import type { VisitQuestionCandidate } from '../../../agent/visitQuestions/taskContract';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { ConversationVisitQuestionCard } from '../ConversationVisitQuestionCard';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import {
  installSavedQuestionSave,
  press,
  savedRows,
} from './savedQuestionSaveFixture';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
export const newText = '새로 만든 질문을 진료에서 어떻게 물어볼까요?';

/** The card in Conversation over the saved questions and one new question,
 * which is selected. `cited` gives the new question the period as its source. */
export async function conversation(
  arrange: (f: Fixture) => Promise<unknown>,
  review: (
    scene: {
      readonly f: Fixture;
      readonly before: Awaited<ReturnType<typeof savedRows>>;
      readonly reopen: () => ReturnType<typeof loadSavedVisitQuestionState>;
    } & Awaited<ReturnType<typeof installSavedQuestionSave>>,
  ) => Promise<void>,
  { cited = false } = {},
) {
  const f = await visitHealthFixture('sleep');
  const store = createConversationSessions();
  try {
    await arrange(f);
    const registry = new LocalEvidenceReferenceRegistry();
    const reopen = () =>
      loadSavedVisitQuestionState({
        appointmentId: appointment.id,
        records: f.records,
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
        registry,
      });
    const saved = await reopen();
    if (saved.status !== 'ready') throw new Error('The saved list was hidden.');
    const added: VisitQuestionCandidate = {
      ...(cited ? {} : { kind: 'clarification' as const }),
      questionText: newText,
      rationale: '진료에서 확인할 수 있어요.',
      priority: 'routine',
      citations: cited ? [f.item] : [],
    };
    const sessionId = store.getSnapshot().activeId;
    store.setDraft(sessionId, '진료 질문');
    await store.send(sessionId, async () => ({
      status: 'answer',
      answer: '질문을 준비했어요.',
      citations: [],
      visitQuestions: {
        appointment,
        review: createInlineVisitReview(
          'turn',
          saved.questions,
          [added],
          saved.caveats,
          () => 'new-question',
        ),
        validateSource: (reference, signal) =>
          registry.revalidateEvidence([reference], signal),
      },
    }));
    const ports = await installSavedQuestionSave(f);
    function View() {
      const { sessions } = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
      );
      return (
        <ConversationVisitQuestionCard
          message={sessions[0]!.messages[1]!}
          sessionId={sessionId}
          store={store}
          operations={defaultVisitQuestionRouteOperations}
          services={{
            resolveSource: reference => registry.resolve(reference),
            registerVisitQuestionSource: reference => reference,
          }}
          onOpenSource={() => undefined}
          onRegenerate={() => undefined}
          theme={theme}
        />
      );
    }
    const view = await render(<View />);
    await press(`inline-visit-select-${saved.questions.length}`);
    await review({ f, before: await savedRows(f), reopen, ...ports });
    await view.unmount();
  } finally {
    store.dispose();
    f.close();
  }
}
