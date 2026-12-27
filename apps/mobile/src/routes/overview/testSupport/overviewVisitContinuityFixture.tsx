import { AppState } from 'react-native';
import { installOverviewNativeSceneFixture } from './overviewNativeSceneFixture';
import {
  appointment,
  candidate,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import type { ConversationVisitQuestions } from '../../../ragConversation/conversationVisitQuestions';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { setup } from '../../../ragConversation/testSupport/continuousSessionFixture';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from '../useOverviewVisitQuestionsArtifact';
export function Mounted(props: OverviewVisitQuestionsOwner) {
  return useOverviewVisitQuestionsArtifact(props) ?? null;
}
export const upcoming = {
  ...appointment,
  effectiveAt: '2038-01-01T12:00:00.000Z',
};
export const create = 'overview-artifact-visit-questions-create';
const originalPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = originalPhase;
});
export async function fixture() {
  let unlocked = true;
  const confirmPresentationProtection = jest.fn(async () => unlocked);
  const scene = installOverviewNativeSceneFixture({
    protectedDataAvailable: confirmPresentationProtection,
  });
  let nativePhase: 'active' | 'inactive' | 'background' = 'active';
  const confirmProtection = jest.fn(async () => unlocked);
  const observers = new Set<
    Parameters<
      NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
    >[0]
  >();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => nativePhase,
    protectedDataAvailable: confirmProtection,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      observers.add(listener);
      return () => observers.delete(listener);
    },
  });
  const retention = await setup();
  const sessionOptions = { retention: retention.options.retention };
  const store = createConversationSessions(sessionOptions);
  type Validate = ConversationVisitQuestions['validateSource'];
  const sourceValid = jest.fn<ReturnType<Validate>, Parameters<Validate>>(
    async () => true,
  );
  type Prepare = NonNullable<ConversationScreenProps['prepareVisitQuestions']>;
  const prepare = jest.fn<ReturnType<Prepare>, Parameters<Prepare>>(
    async (question, _history, signal, observer, context) => {
      if (context?.appointmentId !== upcoming.id)
        throw new Error('wrong visit');
      const answer = '합성 진료 질문을 준비했어요.';
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer,
          providerId: 'synthetic',
          modelId: 'synthetic',
          sources: [],
          citations: [],
        },
        signal!,
      );
      return {
        status: 'answer',
        answer,
        citations: [],
        visitQuestions: {
          appointment: upcoming,
          review: createInlineVisitReview(
            'overview-synthetic',
            [],
            [candidate],
            [],
            () => 'question-1',
          ),
          validateSource: sourceValid,
        },
      };
    },
  );
  const loadAppointment = jest.fn(async (_now: string, id?: string) =>
    id === upcoming.id ? upcoming : null,
  );
  const props = {
    active: true,
    appointment: upcoming,
    store,
    prepare,
    theme,
    services: {
      resolveSource: () => undefined,
      registerVisitQuestionSource: reference => reference,
    },
    onOpenSource: jest.fn(),
    operations: {
      loadAppointment,
      generate: async () => {
        throw new Error('The existing selected sender owns generation.');
      },
      save: async input => ({
        questions: input.questions.map(question => ({
          ...question,
          identity: { id: 'question-1', expectedRevision: 'saved-1' },
        })),
        caveats: [],
        validateSource: sourceValid,
        memoryStatus: 'saved',
      }),
    },
  } satisfies OverviewVisitQuestionsOwner;
  return {
    phase(
      next: typeof nativePhase = AppState.currentState === 'active'
        ? 'active'
        : 'background',
    ) {
      nativePhase = next;
      scene.status(next === 'active' ? 'ready' : 'pending');
      for (const observer of [...observers])
        observer({ kind: next === 'active' ? 'foreground' : 'phase' });
    },
    props,
    sessionOptions,
    confirmProtection,
    confirmPresentationProtection,
    store,
    prepare,
    sourceValid,
    loadAppointment,
    database: retention.database,
    protect(next: boolean) {
      unlocked = next;
      if (next) scene.unlock();
      else scene.lock();
      for (const observer of observers)
        observer({ kind: 'protectedData', available: next });
    },
    close() {
      store.dispose();
      retention.store.dispose();
      retention.close();
      scene.restore();
    },
  };
}
