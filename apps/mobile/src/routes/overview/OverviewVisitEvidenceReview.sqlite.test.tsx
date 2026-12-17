import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createAppointmentRepository } from '@orot/storage';
import { t } from '../../i18n';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationVisitTurn } from '../../aiFeatures/integration/conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createVisitQuestionSourceService } from '../../aiFeatures/integration/visitQuestionSourceRegistration';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { useOverviewSavedVisitPreview } from './useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from './useOverviewVisitQuestionsArtifact';
import {
  installOverviewVisitEvidenceContext,
  overviewVisitProvider,
  question,
} from './testSupport/overviewVisitEvidenceFixture';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));
beforeAll(installFingerprint);
test.each([
  'populated',
  'empty',
  'remote generic empty',
  'read failed',
] as const)(
  'Overview Visit uses the authorized SQLite result before showing review: %s',
  async mode => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture('sleep');
    const db = f.database;
    const row = f.prepared.appointment;
    const storage = createConversationArtifactStorage(db);
    const registry = new LocalEvidenceReferenceRegistry();
    const repository = createLocalHealthEvidenceRepository(db);
    let counter = 0;
    const createStore = () =>
      createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => `real-overview-visit-${++counter}`,
          now: () => now,
        }),
      });
    let store = createStore();
    const read = installOverviewVisitEvidenceContext(
      f,
      mode === 'read failed',
      mode === 'populated',
    );
    const { provider, requests, selection, option } = overviewVisitProvider(
      mode === 'populated',
      mode === 'remote generic empty',
    );
    const loadSaved = (appointmentId: string) =>
      loadSavedVisitQuestionState({
        appointmentId,
        records: f.records,
        sourceReader: repository,
        readHealthContext: f.read,
        registry,
      });
    const loadLocalData = async () => ({
      ...localData([]).data,
      repository,
      readHealthContext: f.read,
    });
    const { registerVisitQuestionSource: register } =
      createVisitQuestionSourceService(registry, loadLocalData);
    const run = createConversationVisitTurn({
      loadLocalData,
      registry,
      loadSaved,
      registerSource: register,
    });
    const confirm = jest.fn(async () => mode === 'remote generic empty');
    const prepare: NonNullable<
      ConversationScreenProps['prepareVisitQuestions']
    > = (request, _history, signal, observer, context) =>
      run({
        question: request,
        signal: signal!,
        observer,
        context,
        resolveSelectedAi: async () => ({
          status: 'ready',
          provider,
          option,
          modelId: option.modelId,
          selection,
          recipient:
            mode === 'remote generic empty'
              ? 'Synthetic remote'
              : 'Synthetic on-device',
          remoteProcessing: false,
        }),
        confirmConsent: confirm,
      });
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
    const mount = () =>
      render(
        <AppointmentReminderProvider runtime={runtime}>
          <Mounted />
        </AppointmentReminderProvider>,
      );
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: () => {},
      subscribe: () => () => {},
    });
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      if (mode !== 'populated')
        await f.records.delete('health_observation', f.observation.id);
      expect(await f.records.list('visit_question')).toEqual([]);
      view = await mount();
      const button = screen.getByTestId(
        'overview-artifact-visit-questions-create',
      );
      await waitFor(() => expect(button).toBeEnabled());
      await fireEvent.press(button);
      const scopedNotice = t('overview.widget.visit.recentHealthEmpty');
      const genericNotice = t('ragConversation.noEvidence');
      if (mode === 'populated') {
        await visitCard.generated(question);
        const card = visitCard.card();
        expect(card.getByTestId('inline-visit-review')).toBeVisible();
        expect(card.getByTestId('inline-visit-select-1')).toBeVisible();
        expect(card.queryByTestId('overview-saved-visit-questions')).toBeNull();
        expect(await f.records.list('visit_question')).toEqual([]);
        expect(requests).toHaveLength(2);
        expect(JSON.stringify(requests[1])).toContain('same admitted evidence');
        for (const [index, shouldSave] of [true, false, false].entries()) {
          const select = card.getByTestId(`inline-visit-select-${index}`);
          if (
            (select.props.accessibilityState?.checked === true) !==
            shouldSave
          )
            await fireEvent.press(select);
        }
        expect(card.getByTestId('inline-visit-select-0')).toBeChecked();
        expect(card.getByTestId('inline-visit-save')).toBeEnabled();
        await fireEvent.press(card.getByTestId('inline-visit-save'));
        await waitFor(async () => {
          expect(
            (await f.records.list('visit_question')).map(
              value => value.questionText,
            ),
          ).toEqual([question]);
        });
        await view.unmount();
        store.dispose();
        store = createStore();
        view = await mount();
        await visitCard.saved(question);
      } else {
        if (mode === 'empty') {
          expect(await visitCard.card().findByText(scopedNotice)).toBeVisible();
          expect(visitCard.card().queryByText(genericNotice)).toBeNull();
        } else if (mode === 'remote generic empty') {
          expect(
            await visitCard.card().findByText(genericNotice),
          ).toBeVisible();
          expect(visitCard.card().queryByText(scopedNotice)).toBeNull();
        } else {
          await visitCard.failedGeneration(false);
          expect(visitCard.card().queryByText(scopedNotice)).toBeNull();
          expect(visitCard.card().queryByText(genericNotice)).toBeNull();
        }
        expect(
          visitCard.card().queryByText('진료 목표를 알려 주시겠어요?'),
        ).toBeNull();
        expect(
          visitCard.card().queryByTestId('inline-visit-review'),
        ).toBeNull();
        expect(await storage.listCompletionIdentities()).toEqual([]);
        expect(await f.records.list('visit_question')).toEqual([]);
      }
      expect(read).toHaveBeenCalledTimes(1);
      if (mode === 'remote generic empty') expect(confirm).toHaveBeenCalled();
      else expect(confirm).not.toHaveBeenCalled();
    } finally {
      await view?.unmount();
      store.dispose();
      f.close();
      AppState.currentState = prior;
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  },
);
