import '../../../test-support/mocks/conversationExecution';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationVisitTurn } from '../../aiFeatures/integration/conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { useOverviewSavedVisitPreview } from './useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from './useOverviewVisitQuestionsArtifact';

jest.mock('../../aiFeatures/integration/contextualConversationOpening', () => ({
  startContextualConversationOpening: () => ({
    done: Promise.resolve(),
    dispose: jest.fn(),
  }),
}));
jest.mock('../../aiFeatures/integration/visitQuestionsRouteOperations', () => ({
  defaultVisitQuestionRouteOperations: {
    loadAppointment: jest.fn(),
    generate: jest.fn(),
  },
}));

test.each([
  'saved success',
  'empty success',
  'saved failure',
  'empty failure',
  'empty no usable topic',
  'saved source changed',
] as const)(
  'stock typed Overview Visit with real protected rows: %s',
  async mode => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture();
    const db = f.database;
    const hasSaved = mode.startsWith('saved');
    const storage = createConversationArtifactStorage(db);
    let counter = 0;
    const store = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => `visit-saved-generation-${++counter}`,
        now: () => now,
      }),
    });
    let view: Awaited<ReturnType<typeof render>> | undefined;
    const generatedText = '어떤 내용을 다음 진료에서 확인하면 좋을까요?';
    const generatedRationale = '진료 목표를 먼저 확인할 수 있어요.';
    const row = f.prepared.appointment;
    const registry = new LocalEvidenceReferenceRegistry();
    const repository = createLocalHealthEvidenceRepository(db);
    const option = createAppleSelectionOption('available');
    const data = { ...localData([]).data, repository };
    const loadSaved = (appointmentId: string) =>
      loadSavedVisitQuestionState({
        appointmentId,
        records: f.records,
        sourceReader: repository,
        readHealthContext: f.read,
        registry,
      });
    const register = jest.fn();
    const run = createConversationVisitTurn({
      loadLocalData: async () => data,
      registry,
      loadSaved,
      registerSource: register,
    });
    const prepare: NonNullable<
      ConversationScreenProps['prepareVisitQuestions']
    > = (question, _history, signal, observer, context) =>
      run({
        question,
        signal: signal!,
        observer,
        context,
        resolveSelectedAi: async () => ({
          status: 'ready',
          provider: option.provider,
          option,
          modelId: option.modelId,
          selection: {
            providerId: option.provider.id,
            modelId: option.modelId,
          },
          recipient: 'synthetic on-device',
          remoteProcessing: false,
        }),
        confirmConsent: async () => false,
      });
    const generate = jest.mocked(defaultVisitQuestionRouteOperations.generate);
    const services = {
      resolveSource: registry.resolve.bind(registry),
      registerVisitQuestionSource: register,
    };
    const runtime = createAppointmentReminderRuntime(async () =>
      createAppointmentRepository(f.records, db),
    );
    function Mounted() {
      const saved = useOverviewSavedVisitPreview({
        appointment: row,
        active: true,
        loadSaved,
      });
      return (
        useOverviewVisitQuestionsArtifact(
          {
            appointment: row,
            active: true,
            store,
            prepare,
            services,
            theme,
            onOpenSource: jest.fn(),
          },
          saved,
        ) ?? null
      );
    }
    try {
      if (hasSaved) await f.save();
      const before = await f.records.list('visit_question');
      const saved = await loadSaved(row.id);
      expect(saved.status).toBe('ready');
      if (saved.status !== 'ready')
        throw new Error('Synthetic saved load unavailable.');
      if (hasSaved) {
        expect(saved.questions).toHaveLength(1);
        expect(
          await registry.revalidateEvidence(
            saved.questions[0]!.citations,
            new AbortController().signal,
          ),
        ).toBe(true);
        expect(
          await f.prepared.revalidateEvidence(saved.questions[0]!.citations),
        ).toBe(false);
      }
      jest
        .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
        .mockResolvedValue(row);
      generate.mockReset().mockImplementation(async input => {
        await input.beforeResearch?.();
        if (mode === 'saved source changed')
          await f.records.put('health_observation', {
            ...f.observation,
            value: { kind: 'quantity', amount: 160, unit: 'count/min' },
          });
        expect(input.request).toContain('Prepare questions directly');
        if (mode === 'empty no usable topic')
          return {
            status: 'needs_clarification',
            message: 'Synthetic no usable topic',
          };
        return mode.endsWith('failure')
          ? { status: 'unavailable', message: 'Synthetic failure' }
          : {
              status: 'ready',
              questions: [
                {
                  kind: 'clarification',
                  questionText: generatedText,
                  rationale: generatedRationale,
                  priority: 'important',
                  citations: [],
                },
              ],
              caveats: [],
              validateSource: reference =>
                f.prepared.revalidateEvidence([reference]),
            };
      });
      jest.mocked(conversationExecutionNative).mockReturnValue({
        bridgeAvailable: true,
        currentPhase: () => 'active',
        protectedDataAvailable: async () => true,
        begin: async () => true,
        isActive: async () => true,
        end: () => {},
        subscribe: () => () => {},
      });
      view = await render(
        <AppointmentReminderProvider runtime={runtime}>
          <Mounted />
        </AppointmentReminderProvider>,
      );
      if (hasSaved) await visitCard.saved(f.question.questionText);
      const action = screen.getByTestId(
        'overview-artifact-visit-questions-create',
      );
      await waitFor(() => expect(action).toBeEnabled());
      await fireEvent.press(action);
      await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
      if (
        mode.endsWith('failure') ||
        mode === 'saved source changed' ||
        mode === 'empty no usable topic'
      ) {
        await visitCard.failedGeneration(hasSaved);
        expect(screen.queryByDisplayValue(generatedText)).toBeNull();
        if (mode === 'empty no usable topic')
          expect(await storage.listCompletionIdentities()).toEqual([]);
      } else {
        await waitFor(async () =>
          expect(await storage.listCompletionIdentities()).toHaveLength(1),
        );
        await visitCard.generated(generatedText, generatedRationale);
        expect(
          screen.queryByTestId('overview-saved-visit-questions'),
        ).toBeNull();
        if (mode === 'saved success')
          expect(
            screen.getByDisplayValue(f.question.questionText),
          ).toBeVisible();
      }
      expect(await f.records.list('visit_question')).toEqual(before);
    } finally {
      await view?.unmount();
      store.dispose();
      f.close();
      AppState.currentState = prior;
      jest.useRealTimers();
    }
  },
);
