import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { Appointment, AppointmentRepository } from '@orot/storage';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { bindAppointmentRepositoryOwner } from '../../storage/appointmentRepositoryOwner';
import { openLocalAppointmentRepository } from '../../appointments/localRepository';
import {
  createAppointmentReminderRuntime,
  defaultReminderAppointmentLoader,
} from '../../appointmentReminders/AppointmentReminderContext';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecordSourceNavigationProvider } from '../RecordSourceNavigation';
import { installReportAppState } from '../testSupport/generatedReportPublicSourceFixture';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';
import { t } from '../../i18n';
import { withAppointmentChangeEvents } from '../../appointments/appointmentChangeEvents';
import { expectSharedPageHeading } from '../../layout/pageHeadingTestSupport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../../appointments/localRepository', () => ({
  openLocalAppointmentRepository: jest.fn(),
}));

const originalPhase = AppState.currentState;
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.restoreAllMocks();
});

function appointment(id: string): Appointment {
  const now = new Date().toISOString();
  return {
    id,
    effectiveAt: new Date(Date.now() + 3_600_000).toISOString(),
    recordedAt: now,
    ingestedAt: now,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    status: 'scheduled',
    clinicLabel: id,
  };
}

test.each(['list', 'editor'] as const)(
  'retains the %s on normal return and replaces it on repository change',
  async mode => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const original = appointment('A-clinic');
    const a = createAppointmentStore([original]);
    let aCurrent = true;
    const owner = {};
    const bindA = (repository: AppointmentRepository) =>
      bindAppointmentRepositoryOwner(repository, owner, () => aCurrent);
    const rawA = bindA(withAppointmentChangeEvents(a.repository));
    const runtime = createAppointmentReminderRuntime(
      defaultReminderAppointmentLoader,
    );
    const rawLoad = jest.mocked(openLocalAppointmentRepository);
    rawLoad.mockResolvedValue(rawA);
    let finishA!: (rows: Appointment[]) => void;
    a.list.mockResolvedValueOnce([original]).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishA = resolve;
        }),
    );
    const next = appointment('B-clinic');
    const b = createAppointmentStore([next]);
    let finish!: (rows: Appointment[]) => void;
    b.list.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    const refreshAppointments = jest.fn(async () => {});
    const props = { ...recordsRouteTestProps(), refreshAppointments };
    const controller =
      createNavigationController<AppNavigationRoute>('appointments');
    const scene = (
      repository: AppointmentRepository | null,
      appointmentState = props.appointmentState,
    ) => (
      <RecordSourceNavigationProvider>
        <NavigationRouteAdapter controller={controller}>
          {actions => (
            <AppRouteContent
              {...props}
              actions={actions}
              appointmentRepository={repository}
              appointmentState={appointmentState}
            />
          )}
        </NavigationRouteAdapter>
      </RecordSourceNavigationProvider>
    );
    const view = await render(scene(await runtime.load()));
    const aRow = await screen.findByTestId('appointment-select-A-clinic');
    await fireEvent.press(aRow);
    if (mode === 'editor') {
      await fireEvent.press(screen.getByTestId('appointment-edit-A-clinic'));
      await fireEvent.changeText(
        screen.getByTestId('appointment-note-input'),
        'Unsaved A note',
      );
    }
    await move('background');
    await move('active');
    if (mode === 'editor')
      expect(screen.getByTestId('appointment-note-input')).toHaveDisplayValue(
        'Unsaved A note',
      );
    else {
      expect(screen.getByTestId('appointment-select-A-clinic')).toBe(aRow);
      expect(aRow.props.accessibilityState.selected).toBe(true);
    }
    expect(a.list).toHaveBeenCalledTimes(1);

    rawLoad.mockResolvedValue(bindA({ ...a.repository }));
    await view.rerender(scene(await runtime.load()));
    if (mode === 'editor')
      expect(screen.getByTestId('appointment-note-input')).toHaveDisplayValue(
        'Unsaved A note',
      );
    else expect(screen.getByTestId('appointment-select-A-clinic')).toBe(aRow);
    expect(a.list).toHaveBeenCalledTimes(1);
    // An actual same-owner commit starts the read that will finish after retirement.
    await act(async () => {
      await rawA.update(original.id, { note: 'External A edit' });
    });
    expect(a.list).toHaveBeenCalledTimes(2);
    await move('background');
    aCurrent = false;
    await move('active');
    expect(refreshAppointments).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('appointment-select-A-clinic')).toBeNull();
    expect(screen.queryByTestId('appointment-note-input')).toBeNull();
    expect(screen.getByTestId('appointment-repository-loading')).toBeVisible();
    // Loading, failure and the editor keep the Settings page title.
    expectSharedPageHeading(
      screen.getByTestId('appointment-repository-loading-title'),
      t('appointments.title'),
    );
    expect(screen.queryByTestId('route-load-error-content')).toBeNull();
    expect(screen.queryByTestId('route-load-retry')).toBeNull();
    await view.rerender(scene(null, 'failed'));
    expect(screen.getByTestId('route-load-error-content')).toBeVisible();
    expect(screen.getByTestId('route-load-retry')).toBeVisible();
    expectSharedPageHeading(
      screen.getByTestId('route-load-error-title'),
      t('appointments.title'),
    );
    rawLoad.mockResolvedValue(b.repository);
    await view.rerender(scene(await runtime.load(), 'ready'));
    await act(() => finish([next]));
    await act(() => finishA([original]));
    expect(screen.queryByTestId('appointment-select-A-clinic')).toBeNull();
    expect(
      await screen.findByTestId('appointment-select-B-clinic'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('appointment-edit-B-clinic'));
    expect(screen.getByTestId('appointment-note-input')).toHaveDisplayValue('');
    expectSharedPageHeading(
      screen.getByTestId('appointment-form-title'),
      t('appointments.form.editTitle'),
    );
  },
);
