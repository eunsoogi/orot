import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { Appointment, AppointmentRepository } from '@orot/storage';
import { AppState, NativeModules, type AppStateStatus } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { AppointmentPreparationRoute } from '../AppointmentPreparationRoute';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../AppointmentReminderContext';
import { withAppointmentChangeEvents } from '../../appointments/appointmentChangeEvents';
import { notifyReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { buildAppointmentReminder } from '../reminderPlan';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => mockFocused,
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

jest.mock('../AppointmentPreparationSnapshotSurface', () => ({
  AppointmentPreparationSnapshotSurface: require('react-native').View,
  get hasAppointmentPreparationSnapshotSurface() {
    return mockHasNativeSurface;
  },
}));

let mockHasNativeSurface: boolean;
let mockFocused = true;

test.each(['native', 'fallback', 'expired reminder'])(
  'preparation lifecycle: %s',
  async scenario => {
    const hasSurface = scenario !== 'fallback';
    mockHasNativeSurface = hasSurface;
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const callbacks = new Set<(phase: AppStateStatus) => void>();
    const subscription = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_name, listener) => {
        callbacks.add(listener);
        return {
          remove: () => {
            callbacks.delete(listener);
          },
        };
      });
    const protection = new Set<(event: ConversationExecutionEvent) => void>();
    const priorNative = NativeModules.ConversationExecutionModule;
    let generation = '00000000-0000-0000-0000-000000000001';
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: async () => generation,
    };
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      begin: async () => false,
      end: jest.fn(),
      isActive: async () => false,
      protectedDataAvailable: async () => true,
      subscribe(listener) {
        protection.add(listener);
        return () => {
          protection.delete(listener);
        };
      },
    });
    const phase = (state: AppStateStatus) => {
      AppState.currentState = state;
      for (const callback of callbacks) callback(state);
    };
    const visit: Appointment = {
      id: 'picked',
      effectiveAt: new Date(Date.now() + 86_400_000).toISOString(),
      recordedAt: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
      reviewState: { status: 'unreviewed' },
      clinicLabel: 'Synthetic clinic',
      status: 'scheduled',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
    };
    let source = visit;
    const list = jest.fn(async () => [source]);
    const repository = withAppointmentChangeEvents({
      list,
      cancel: async () => {
        source = { ...source, status: 'cancelled' };
      },
    } as unknown as AppointmentRepository);
    const runtime = createAppointmentReminderRuntime(async () => repository);
    jest.spyOn(runtime.coordinator, 'reconcile').mockResolvedValue();
    const target = buildAppointmentReminder(
      [visit],
      { appointmentId: visit.id, leadMinutes: 60 },
      Date.now(),
    )!;
    runtime.targets.set('preparation', target);
    const load = jest.fn(async (appointmentId: string) => ({
      status: 'ready' as const,
      appointmentId,
      questions: [],
      caveats: [] as const,
      restorationNotice: '',
    }));
    try {
      const preparation = () => (
        <AppointmentReminderProvider runtime={runtime}>
          <AppointmentPreparationRoute
            routeKey="preparation"
            loadSavedQuestions={load}
          />
        </AppointmentReminderProvider>
      );
      const view = await render(preparation());
      const settledClinic = await screen.findByText('Synthetic clinic');
      expect(list).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenCalledTimes(1);
      if (!hasSurface) {
        await act(() => phase('background'));
        await act(() => phase('active'));
        await screen.findByText('Synthetic clinic');
        expect(list).toHaveBeenCalledTimes(4);
        expect(load).toHaveBeenCalledTimes(2);
        await view.unmount();
        return;
      }
      mockFocused = false;
      await view.rerender(preparation());
      const clock = jest.spyOn(Date, 'now');
      if (scenario === 'expired reminder')
        clock.mockReturnValue(Date.parse(visit.effectiveAt) + 1);
      mockFocused = true;
      try {
        await view.rerender(preparation());
      } finally {
        clock.mockRestore();
      }
      if (scenario === 'expired reminder') {
        expect(screen.queryByText('Synthetic clinic')).toBeNull();
        expect(list).toHaveBeenCalledTimes(2);
        expect(load).toHaveBeenCalledTimes(1);
        await view.unmount();
        return;
      }
      expect(screen.getByText('Synthetic clinic')).toBe(settledClinic);
      for (const background of [false, true]) {
        await act(() => phase('inactive'));
        if (background) await act(() => phase('background'));
        await act(() => phase('active'));
        expect(screen.queryByText('Synthetic clinic')).toBeTruthy();
      }
      expect(list).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenCalledTimes(1);

      await act(() => {
        for (const listener of protection)
          listener({ kind: 'protectedData', available: false });
      });
      expect(screen.queryByText('Synthetic clinic')).toBeNull();
      await act(() => phase('active'));
      expect(load).toHaveBeenCalledTimes(1);
      await act(() => {
        for (const listener of protection)
          listener({ kind: 'protectedData', available: true });
      });
      await screen.findByText('Synthetic clinic');
      expect(load).toHaveBeenCalledTimes(2);

      await act(() => notifyReviewedQuestionCommit('another-visit'));
      expect(load).toHaveBeenCalledTimes(2);
      await act(() => notifyReviewedQuestionCommit(visit.id));
      await screen.findByText('Synthetic clinic');
      expect(load).toHaveBeenCalledTimes(3);

      // A lock/unlock can finish while JS missed both bridge notifications.
      await act(() => phase('background'));
      generation = '00000000-0000-0000-0000-000000000002';
      await act(() => phase('active'));
      await screen.findByText('Synthetic clinic');
      expect(load).toHaveBeenCalledTimes(4);

      // Native cover admission needs a fresh, exact-generation read even if JS
      // missed both lock notifications and had already completed foreground work.
      expect(
        screen.getByTestId('appointment-preparation').props
          .presentationGeneration,
      ).toBeUndefined();
      let resolveGeneration!: (value: string) => void;
      const generationRead = new Promise<string>(resolve => {
        resolveGeneration = resolve;
      });
      NativeModules.ConversationExecutionModule.encounterProtectedDataGeneration =
        () => generationRead;
      await act(() =>
        fireEvent(
          screen.getByTestId('appointment-preparation'),
          'localized',
          9,
        ),
      );
      expect(screen.queryByText('Synthetic clinic')).toBeNull();
      expect(
        screen.getByTestId('appointment-preparation').props
          .presentationGeneration,
      ).toBeUndefined();
      expect(load).toHaveBeenCalledTimes(4);
      await act(() => resolveGeneration(generation));
      await screen.findByText('Synthetic clinic');
      expect(
        screen.getByTestId('appointment-preparation').props
          .presentationGeneration,
      ).toBe(9);
      expect(load).toHaveBeenCalledTimes(5);
      await act(() =>
        fireEvent(
          screen.getByTestId('appointment-preparation'),
          'localized',
          8,
        ),
      );
      expect(
        screen.getByTestId('appointment-preparation').props
          .presentationGeneration,
      ).toBe(9);
      expect(load).toHaveBeenCalledTimes(5);

      // A stock writer such as unified calendar import does not pass through the reminder wrapper.
      await act(async () => repository.cancel(visit.id));
      await waitFor(() =>
        expect(screen.queryByText('Synthetic clinic')).toBeNull(),
      );
      expect(load).toHaveBeenCalledTimes(5);
      await view.unmount();
    } finally {
      subscription.mockRestore();
      NativeModules.ConversationExecutionModule = priorNative;
      AppState.currentState = previous;
    }
  },
);
