import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import type { Appointment } from '@orot/domain';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { useOverviewSavedVisitPreviewState } from './useOverviewSavedVisitPreview';

jest.mock('../../ragConversation/conversationExecutionNative');

const cases = [
  'saved',
  'empty',
  'error',
  'mismatched',
  'denied',
  'locked-after-display',
  'lock-before-initial-status',
  'replaced',
] as const;
test.each(cases)(
  'the exact existing saved Visit preview reports %s without speculative readiness',
  async mode => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture();
    const appointment = f.prepared.appointment;
    const runtime = createAppointmentReminderRuntime(async () =>
      createAppointmentRepository(f.records, f.database),
    );
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      if (
        [
          'saved',
          'replaced',
          'denied',
          'locked-after-display',
          'lock-before-initial-status',
        ].includes(mode)
      )
        await f.save();
      let notify:
        | Parameters<
            NonNullable<
              ReturnType<typeof conversationExecutionNative>
            >['subscribe']
          >[0]
        | undefined;
      const initialHeld =
        mode === 'denied' || mode === 'lock-before-initial-status';
      jest.mocked(conversationExecutionNative).mockReturnValue({
        bridgeAvailable: true,
        currentPhase: () => 'active',
        protectedDataAvailable: async () => {
          if (initialHeld) await gate;
          return mode !== 'denied';
        },
        begin: async () => true,
        isActive: async () => true,
        end: jest.fn(),
        subscribe: callback => {
          notify = callback;
          return () => {
            notify = undefined;
          };
        },
      });
      const load = jest.fn<
        ReturnType<AiFeatureServices['loadSavedVisitQuestions']>,
        Parameters<AiFeatureServices['loadSavedVisitQuestions']>
      >(async appointmentId => {
        await gate;
        if (mode === 'error') throw new Error('Synthetic saved read failed.');
        const result = await loadSavedVisitQuestionState({
          appointmentId,
          records: f.records,
          sourceReader: createLocalHealthEvidenceRepository(f.database),
          readHealthContext: f.read,
          registry: new LocalEvidenceReferenceRegistry(),
        });
        return mode === 'mismatched'
          ? { ...result, appointmentId: 'synthetic-different-visit' }
          : result;
      });
      function Owner({ selected }: { selected: Appointment | null }) {
        const preview = useOverviewSavedVisitPreviewState({
          appointment: selected,
          active: true,
          loadSaved: load,
        });
        return (
          <>
            <Text testID="preview-read-status">{preview.status}</Text>
            {preview.content}
          </>
        );
      }
      const tree = (selected: Appointment | null) => (
        <AppointmentReminderProvider runtime={runtime}>
          <Owner selected={selected} />
        </AppointmentReminderProvider>
      );
      view = await render(tree(appointment));
      expect(screen.getByTestId('preview-read-status')).toHaveTextContent(
        'pending',
      );
      expect(screen.queryByTestId('overview-saved-visit-questions')).toBeNull();
      if (!initialHeld)
        await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      if (mode === 'replaced') {
        // Same identifier, different canonical revision while the old request is held.
        await view.rerender(
          tree({ ...appointment, note: 'Synthetic replacement' }),
        );
        expect(screen.queryByText(f.question.questionText)).toBeNull();
      }
      if (mode === 'lock-before-initial-status')
        await act(async () =>
          notify?.({ kind: 'protectedData', available: false }),
        );
      await act(async () => release());
      await waitFor(() =>
        expect(screen.getByTestId('preview-read-status')).toHaveTextContent(
          mode === 'saved' || mode === 'locked-after-display'
            ? 'populated'
            : mode === 'empty'
              ? 'empty'
              : 'unavailable',
        ),
      );
      if (mode === 'locked-after-display') {
        expect(screen.getByText(f.question.questionText)).toBeVisible();
        await act(async () =>
          notify?.({ kind: 'protectedData', available: false }),
        );
        expect(screen.getByTestId('preview-read-status')).toHaveTextContent(
          'unavailable',
        );
        expect(screen.queryByText(f.question.questionText)).toBeNull();
      } else if (mode === 'saved') {
        expect(screen.getByText(f.question.questionText)).toBeVisible();
        await view.rerender(
          tree({ ...appointment, id: 'synthetic-selection-change' }),
        );
        expect(screen.queryByText(f.question.questionText)).toBeNull();
        expect(screen.queryByText('populated')).toBeNull();
      } else {
        expect(screen.queryByText(f.question.questionText)).toBeNull();
      }
      if (initialHeld) {
        expect(load).not.toHaveBeenCalled();
        expect(
          screen.queryByTestId('overview-saved-visit-questions'),
        ).toBeNull();
      } else {
        expect(load.mock.calls).toEqual([[appointment.id]]);
      }
    } finally {
      release();
      await view?.unmount();
      f.close();
      AppState.currentState = previous;
      jest.useRealTimers();
      jest.clearAllMocks();
    }
  },
);
