import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { notifyLocalSourceDeleted } from '../src/storage/localDataClearEvents';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import App from '../App';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import * as AppAi from '../src/routes/AppConversationScene';
import { visitHealthFixture } from '../src/agent/visitQuestions/testing/healthContextFixture';
import { now } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import { createAiFeatureServices } from '../src/aiFeatures/integration/featureServices';
import { consent } from '../src/aiFeatures/integration/featureServiceFixtures';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../src/aiFeatures/integration/savedVisitQuestions';
import { defaultVisitQuestionRouteOperations } from '../src/aiFeatures/integration/visitQuestionsRouteOperations';
import { createLocalHealthEvidenceRepository } from '../src/healthEvidence/localEvidenceRepository';
import { captureOverviewAppState } from '../src/routes/overview/testSupport/overviewHeartForegroundFixture';
import {
  create,
  fixture,
  upcoming,
} from '../src/routes/overview/testSupport/overviewVisitContinuityFixture';

jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const returnMetrics: object[] = [];
afterAll(() => {
  if (
    (globalThis as { process?: { env: Record<string, string | undefined> } })
      .process?.env.VISIT_RETURN_METRICS
  )
    console.log(JSON.stringify(returnMetrics));
});

test.each(['saved', 'generated'] as const)(
  'stock App keeps the mounted %s Visit card through a return that commits an unrelated HealthKit deletion',
  async mode => {
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const app = captureOverviewAppState();
    const generated = await fixture();
    const saved = await visitHealthFixture();
    const oldModule = NativeModules.ConversationExecutionModule;
    const execution = jest.requireActual<
      typeof import('../src/ragConversation/conversationExecutionNative')
    >('../src/ragConversation/conversationExecutionNative');
    jest
      .mocked(conversationExecutionNative)
      .mockImplementation(execution.conversationExecutionNative);
    let scene: 'ready' | 'pending' | 'denied' = 'ready';
    const lock = '00000000-0000-4000-8000-000000000111';
    const window = '00000000-0000-4000-8000-000000000222';
    let activeEpoch = 1;
    const overviewSceneReadiness = jest.fn(async () => scene);
    NativeModules.ConversationExecutionModule = {
      begin: async () => true,
      end: jest.fn(),
      isActive: async () => true,
      protectedDataAvailable: generated.confirmProtection,
      overviewSceneReadiness,
      overviewChartForegroundStamp: async () =>
        scene === 'ready' ? { lock, window, active: activeEpoch } : null,
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    const appointment =
      mode === 'saved' ? saved.prepared.appointment : upcoming;
    const appointments = createAppointmentStore([appointment]);
    const loadAppointments = jest.fn(async () => appointments.repository);
    const readSaved = jest.fn((appointmentId: string) =>
      loadSavedVisitQuestionState({
        appointmentId,
        records: saved.records,
        sourceReader: createLocalHealthEvidenceRepository(saved.database),
        readHealthContext: saved.read,
        registry: new LocalEvidenceReferenceRegistry(),
      }),
    );
    const readGeneratedAppointment = jest
      .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
      .mockImplementation(async (_now, id) =>
        id === appointment.id ? appointment : null,
      );
    const actual = AppAi.useAppAiServices;
    const services = {
      ...createAiFeatureServices(consent, {}),
      loadSavedVisitQuestions: readSaved,
      conversationSessionOptions: () => generated.sessionOptions,
      prepareVisitQuestionTurn: (
        input: Parameters<
          NonNullable<
            ReturnType<
              typeof createAiFeatureServices
            >['prepareVisitQuestionTurn']
          >
        >[0],
      ) =>
        generated.prepare(
          input.question,
          [],
          input.signal,
          input.observer,
          input.context,
        ),
    };
    const supplyServices = jest
      .spyOn(AppAi, 'useAppAiServices')
      .mockImplementation(dependencies => ({
        ...actual(dependencies),
        services,
      }));
    const hidden = { includeHiddenElements: true };
    const privateBody = (options = hidden) =>
      mode === 'saved'
        ? screen.queryByText(saved.question.questionText, options)
        : screen.queryByTestId('inline-visit-select-0', options);
    const waitForBody = () =>
      mode === 'saved'
        ? screen.findByText(saved.question.questionText)
        : screen.findByTestId('inline-visit-select-0');
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      if (mode === 'saved') await saved.save();
      view = await render(
        <App
          loadAppointments={loadAppointments}
          loadRecordings={async () => []}
        />,
      );
      if (mode === 'generated') {
        await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
        await fireEvent.press(screen.getByTestId(create));
      }
      const displayed = await waitForBody();
      expect(displayed).toBeVisible();
      const dashboard = screen.getByTestId('overview-overview-sections');
      const savedReads = readSaved.mock.calls.length;
      const generatedReads = readGeneratedAppointment.mock.calls.length;
      const appReads = loadAppointments.mock.calls.length;
      expect(savedReads).toBeGreaterThan(0);
      if (mode === 'generated') expect(generatedReads).toBeGreaterThan(0);
      const prepared = generated.prepare.mock.calls.length;
      const sceneReads = overviewSceneReadiness.mock.calls.length;

      const visitCard = screen.getByTestId('overview-artifact-visit-questions');
      // A real return: inactive, background, then a foreground workout sync
      // that commits an unrelated HealthKit deletion, then active again.
      await act(async () => app.move('inactive'));
      await act(async () => app.move('background'));
      expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      await act(async () =>
        notifyLocalSourceDeleted('healthkit', new Set(['unrelated-sample'])),
      );
      expect(screen.getByTestId('overview-artifact-visit-questions')).toBe(
        visitCard,
      );
      // The conversation store may republish its own turn after a committed
      // deletion; the Visit body must stay on screen either way.
      expect(privateBody({ includeHiddenElements: false })).toBeVisible();
      await act(async () => app.move('active'));
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      returnMetrics.push({
        mode,
        savedReads: readSaved.mock.calls.length - savedReads,
        appointmentReads:
          readGeneratedAppointment.mock.calls.length - generatedReads,
        appointmentListReads: loadAppointments.mock.calls.length - appReads,
      });
      if (mode === 'saved')
        expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      else expect(privateBody({ includeHiddenElements: false })).toBeVisible();
      expect(screen.getByTestId('overview-artifact-visit-questions')).toBe(
        visitCard,
      );
      expect(screen.getByTestId('overview-overview-sections')).toBe(dashboard);
      // The saved preview re-reads once for the committed deletion, in place;
      // the generated turn and the appointment are not read again.
      expect(readSaved).toHaveBeenCalledTimes(savedReads + 1);
      expect(readGeneratedAppointment).toHaveBeenCalledTimes(generatedReads);
      expect(loadAppointments).toHaveBeenCalledTimes(appReads);
      expect(overviewSceneReadiness).toHaveBeenCalledTimes(sceneReads);
      expect(generated.prepare).toHaveBeenCalledTimes(prepared);
    } finally {
      await view?.unmount();
      NativeModules.ConversationExecutionModule = oldModule;
      supplyServices.mockRestore();
      readGeneratedAppointment.mockRestore();
      generated.close();
      saved.close();
      app.restore();
      AppState.currentState = originalPhase;
      jest.useRealTimers();
    }
  },
);
