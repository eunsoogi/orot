import {
  act,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { openLocalRecordQueryService } from '../../agent/localRecordQuery';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { openLocalStorage } from '../../storage/secureDatabase';
import { useAppOverviewData } from '../useAppOverviewData';
import { useOverviewSavedVisitPreview } from './useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from './useOverviewVisitQuestionsArtifact';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';

jest.mock('../../agent/localRecordQuery');
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
}));

test.each(['saved', 'empty', 'primary-failed'] as const)(
  'confirmed startup awaits the exact local appointment and supports %s saved questions without an agent query',
  async mode => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture();
    const sessions = createConversationSessions();
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      if (mode === 'saved') await f.save();
      if (mode === 'primary-failed')
        jest
          .mocked(openLocalStorage)
          .mockRejectedValue(new Error('Canonical read failed'));
      else jest.mocked(openLocalStorage).mockResolvedValue(f.records);
      jest
        .mocked(openLocalRecordQueryService)
        .mockRejectedValue(new Error('Independent query adapter not ready'));
      jest.mocked(conversationExecutionNative).mockReturnValue({
        bridgeAvailable: true,
        currentPhase: () => 'active',
        protectedDataAvailable: async () => true,
        begin: async () => true,
        isActive: async () => true,
        end: jest.fn(),
        subscribe: () => () => {},
      });
      const appointments = createAppointmentRepository(f.records, f.database);
      const loadAppointments = async () => {
        await held;
        return appointments;
      };
      const loadRecordings = async () => [];
      const runtime = createAppointmentReminderRuntime(loadAppointments);
      const loadSaved: AiFeatureServices['loadSavedVisitQuestions'] = jest.fn(
        appointmentId =>
          loadSavedVisitQuestionState({
            appointmentId,
            records: f.records,
            sourceReader: createLocalHealthEvidenceRepository(f.database),
            readHealthContext: f.read,
            registry: new LocalEvidenceReferenceRegistry(),
          }),
      );
      const prepare = jest.fn();
      const services = {
        resolveSource: () => undefined,
        registerVisitQuestionSource: (
          source: Parameters<
            AiFeatureServices['registerVisitQuestionSource']
          >[0],
        ) => source,
      };
      function Mounted() {
        const overview = useAppOverviewData(loadAppointments, loadRecordings);
        const preview = useOverviewSavedVisitPreview({
          appointment: overview.nextAppointment,
          active: true,
          loadSaved,
        });
        const visit = useOverviewVisitQuestionsArtifact(
          {
            ...{ services, prepare, theme },
            active: true,
            appointment: overview.nextAppointment,
            store: sessions,
            onOpenSource: jest.fn(),
          },
          preview,
        );
        return (
          <>
            <Text testID="startup-appointment-status">
              {overview.appointmentState}
            </Text>
            {overview.nextAppointment ? (
              <Text>{overview.nextAppointment.id}</Text>
            ) : null}
            {visit}
          </>
        );
      }
      view = await render(
        <AppointmentReminderProvider runtime={runtime}>
          <Mounted />
        </AppointmentReminderProvider>,
      );
      expect(
        screen.getByTestId('startup-appointment-status'),
      ).toHaveTextContent('loading');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(loadSaved).not.toHaveBeenCalled();
      await act(async () => release());
      await screen.findByText(f.prepared.appointment.id);
      const action = screen.getByTestId(
        'overview-artifact-visit-questions-create',
      );
      const widget = within(
        screen.getByTestId('overview-artifact-visit-questions'),
      );
      if (mode === 'primary-failed') {
        expect(await widget.findByRole('alert')).toBeVisible();
        expect(action).toBeDisabled();
      } else {
        await waitFor(() => expect(action).toBeEnabled());
        expect(widget.queryByRole('alert')).toBeNull();
      }
      expect(
        screen.getByTestId('startup-appointment-status'),
      ).toHaveTextContent('ready');
      if (mode === 'saved')
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
      else
        expect(
          screen.queryByTestId('overview-saved-visit-questions'),
        ).toBeNull();
      expect(loadSaved).toHaveBeenCalledWith(f.prepared.appointment.id);
      expect(openLocalRecordQueryService).not.toHaveBeenCalled();
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      release();
      await view?.unmount();
      sessions.dispose();
      f.close();
      AppState.currentState = phase;
      jest.useRealTimers();
      jest.clearAllMocks();
    }
  },
);
