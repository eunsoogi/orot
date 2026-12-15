import '../test-support/mocks/backupReady';
import '../test-support/mocks/conversationExecution';
import '../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../test-support/displayTransitions';
import { installNativeModule } from '../test-support/installNativeModule';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import App from '../App';
import { createAppointmentStore } from '../test-support/appointmentStore';
import * as AppAi from '../src/routes/AppConversationScene';
import { visitHealthFixture } from '../src/agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../src/agent/visitQuestions/testSupport/persistenceFixtures';
import { createAiFeatureServices } from '../src/aiFeatures/integration/featureServices';
import { consent } from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../src/aiFeatures/integration/savedVisitQuestions';
import { defaultVisitQuestionRouteOperations } from '../src/aiFeatures/integration/visitQuestionsRouteOperations';
import { createLocalHealthEvidenceRepository } from '../src/healthEvidence/localEvidenceRepository';
import { captureOverviewCreate } from '../src/routes/overview/testSupport/overviewCreateContinuity';
import {
  create,
  fixture,
  upcoming,
} from '../src/routes/overview/testSupport/overviewVisitContinuityFixture';

test.each(['saved', 'generated'] as const)(
  'stock App preserves the mounted %s Visit through foreground return and file-access notifications',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    const app = captureDisplayTransitions();
    const commits = monitorDisplayCommits();
    const generated = await fixture();
    const saved = await visitHealthFixture();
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
    const restoreModule = installNativeModule('ConversationExecutionModule', {
      begin: async () => true,
      end: jest.fn(),
      isActive: async () => true,
      protectedDataAvailable: generated.confirmProtection,
      overviewSceneReadiness,
      overviewChartForegroundStamp: async () =>
        scene === 'ready' ? { lock, window, active: activeEpoch } : null,
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    });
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
    let release: ((value: boolean) => void) | undefined;
    try {
      if (mode === 'saved') await saved.save();
      view = await render(
        <App
          loadAppointments={loadAppointments}
          loadRecordings={async () => []}
        />,
        { wrapper: commits.wrapper },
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
      const daily = captureOverviewCreate(
        'overview-artifact-daily-report-create',
      );
      const stable = () => {
        daily();
        expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      };
      stable();
      commits.watch(stable);
      await exerciseDisplayTransitions(app, stable);
      const sceneReads = overviewSceneReadiness.mock.calls.length;

      await act(async () => {
        scene = 'pending';
        app.move('background');
      });
      expect(privateBody()).toBe(displayed);
      expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      const proof = new Promise<boolean>(resolve => {
        release = resolve;
      });
      generated.confirmProtection.mockImplementation(() => proof);
      await act(async () => app.move('active'));
      expect(privateBody()).toBe(displayed);
      expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      expect(screen.getByTestId('overview-overview-sections', hidden)).toBe(
        dashboard,
      );
      expect(overviewSceneReadiness).toHaveBeenCalledTimes(sceneReads);
      await act(async () => {
        scene = 'ready';
        activeEpoch++;
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'overview-scene',
        });
      });
      expect(privateBody()).toBe(displayed);
      expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      await act(async () => release?.(true));
      expect(await waitForBody()).toBe(displayed);
      expect(screen.getByTestId('overview-overview-sections')).toBe(dashboard);
      expect(readSaved).toHaveBeenCalledTimes(savedReads);
      expect(readGeneratedAppointment).toHaveBeenCalledTimes(generatedReads);
      expect(loadAppointments).toHaveBeenCalledTimes(appReads);
      expect(generated.prepare).toHaveBeenCalledTimes(prepared);
      expect(commits.stop()).toBeGreaterThan(0);
      await fireEvent.press(screen.getByTestId('navigation-tab-records'));
      await screen.findByTestId('records-title');
      await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
      expect(await waitForBody()).toBeVisible();
      expect(screen.getByTestId('overview-overview-sections')).toBe(dashboard);
      expect(readSaved).toHaveBeenCalledTimes(savedReads);
      expect(readGeneratedAppointment).toHaveBeenCalledTimes(generatedReads);

      await act(async () => {
        scene = 'pending';
        app.move('background');
      });
      await act(async () => {
        scene = 'denied';
        app.move('active');
      });
      expect(privateBody({ includeHiddenElements: false })).toBe(displayed);
      expect(readSaved).toHaveBeenCalledTimes(savedReads);
      expect(readGeneratedAppointment).toHaveBeenCalledTimes(generatedReads);

      await act(async () => {
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        });
      });
      expect(privateBody()).toBe(displayed);
      expect(readSaved).toHaveBeenCalledTimes(savedReads);
      expect(readGeneratedAppointment).toHaveBeenCalledTimes(generatedReads);
    } finally {
      commits.stop();
      await act(async () => release?.(false));
      await view?.unmount();
      restoreModule();
      supplyServices.mockRestore();
      readGeneratedAppointment.mockRestore();
      generated.close();
      saved.close();
      app.restore();
      jest.useRealTimers();
    }
  },
);
