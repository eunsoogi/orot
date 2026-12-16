import '../../../test-support/mocks/conversationExecution';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import type { Appointment } from '@orot/domain';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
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

const cases = [
  'saved',
  'empty',
  'error',
  'mismatched',
  'denied',
  'locked-after-display',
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
        ['saved', 'replaced', 'denied', 'locked-after-display'].includes(mode)
      )
        await f.save();
      let notify:
        | Parameters<
            NonNullable<
              ReturnType<typeof conversationExecutionNative>
            >['subscribe']
          >[0]
        | undefined;
      jest.mocked(conversationExecutionNative).mockReturnValue({
        bridgeAvailable: true,
        currentPhase: () => 'active',
        protectedDataAvailable: async () => {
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
        if (mode === 'error' || mode === 'denied')
          throw new Error('Synthetic repository read failed.');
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
      await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      if (mode === 'replaced') {
        // Same identifier, different canonical revision while the old request is held.
        await view.rerender(
          tree({ ...appointment, note: 'Synthetic replacement' }),
        );
        expect(screen.queryByText(f.question.questionText)).toBeNull();
      }
      await act(async () => release());
      await waitFor(() =>
        expect(screen.getByTestId('preview-read-status')).toHaveTextContent(
          // The owner's appointment is the settled list row; a replaced
          // revision is read directly rather than re-checked against the list.
          mode === 'saved' ||
            mode === 'locked-after-display' ||
            mode === 'replaced'
            ? 'populated'
            : mode === 'empty'
              ? 'empty'
              : 'unavailable',
        ),
      );
      if (mode === 'locked-after-display') {
        const body = screen.getByText(f.question.questionText);
        await act(async () =>
          notify?.({ kind: 'protectedData', available: false }),
        );
        expect(screen.getByTestId('preview-read-status')).toHaveTextContent(
          'populated',
        );
        expect(screen.getByText(f.question.questionText)).toBe(body);
      } else if (mode === 'saved') {
        expect(screen.getByText(f.question.questionText)).toBeVisible();
        await view.rerender(
          tree({ ...appointment, id: 'synthetic-selection-change' }),
        );
        expect(screen.queryByText(f.question.questionText)).toBeNull();
        expect(screen.queryByText('populated')).toBeNull();
        // A real selection change reads that appointment's own saved state.
        await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
        expect(load.mock.calls[1]).toEqual(['synthetic-selection-change']);
        return;
      } else if (mode === 'replaced') {
        expect(screen.getByText(f.question.questionText)).toBeVisible();
        expect(load.mock.calls).toEqual([[appointment.id], [appointment.id]]);
        return;
      } else {
        expect(screen.queryByText(f.question.questionText)).toBeNull();
      }
      expect(load.mock.calls).toEqual([[appointment.id]]);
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
