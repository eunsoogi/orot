import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { Appointment, AppointmentRepository } from '@orot/storage';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { bindAppointmentRepositoryOwner } from '../../storage/appointmentRepositoryOwner';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecordSourceNavigationProvider } from '../RecordSourceNavigation';
import { installReportAppState } from '../testSupport/generatedReportPublicSourceFixture';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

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
    bindA(a.repository);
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
    const scene = (repository: AppointmentRepository) => (
      <RecordSourceNavigationProvider>
        <NavigationRouteAdapter controller={controller}>
          {actions => (
            <AppRouteContent
              {...props}
              actions={actions}
              appointmentRepository={repository}
            />
          )}
        </NavigationRouteAdapter>
      </RecordSourceNavigationProvider>
    );
    const view = await render(scene(a.repository));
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

    await view.rerender(scene(bindA({ ...a.repository })));
    if (mode === 'editor')
      expect(screen.getByTestId('appointment-note-input')).toHaveDisplayValue(
        'Unsaved A note',
      );
    else expect(screen.getByTestId('appointment-select-A-clinic')).toBe(aRow);
    await move('background');
    aCurrent = false;
    await move('active');
    expect(refreshAppointments).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('appointment-select-A-clinic')).toBeNull();
    expect(screen.queryByTestId('appointment-note-input')).toBeNull();
    await view.rerender(scene(b.repository));
    await act(() => finish([next]));
    await act(() => finishA([original]));
    expect(screen.queryByTestId('appointment-select-A-clinic')).toBeNull();
    expect(
      await screen.findByTestId('appointment-select-B-clinic'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('appointment-edit-B-clinic'));
    expect(screen.getByTestId('appointment-note-input')).toHaveDisplayValue('');
  },
);
