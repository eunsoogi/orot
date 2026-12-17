import { reportOrdinaryPhoneGeometry } from '../test-support/reportOrdinaryPhoneGeometry';
import {
  requestSharedBack,
  expectSharedBackEnabled,
  getSharedBack,
} from '../test-support/requestSharedBack';
import '../test-support/mocks/backupReady';
import '../test-support/mocks/bloodPressureImport';
import '../test-support/mocks/observationImport';
import '../test-support/mocks/safeArea';
import { pressAlertButton } from '../test-support/pressAlertButton';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { RetainedAppointmentRouteFixture } from '../test-support/RetainedAppointmentRouteFixture';
import { navigationText } from '../src/i18n/navigation';
import { createAppointmentStore } from '../test-support/appointmentStore';

test.each([false, true])(
  'uses one guarded route and blocks entry exit during save (compact=%s)',
  async compactChrome => {
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const store = createAppointmentStore();
    const create = store.repository.create.bind(store.repository);
    let finishSave!: () => void;
    const pendingSave = new Promise<void>(resolve => {
      finishSave = resolve;
    });
    store.repository.create = jest.fn(async input => {
      await pendingSave;
      return create(input);
    });
    // The owner removed classification's manual entry. Keep its editor guards independently observable.
    await render(
      <RetainedAppointmentRouteFixture
        repository={store.repository}
        compactChrome={compactChrome}
      />,
    );
    await screen.findByTestId('appointment-add');
    expect(screen.getAllByTestId('navigation-action-bar-overlay')).toHaveLength(
      1,
    );
    expect(screen.queryByTestId('appointments-back')).toBeNull();
    await fireEvent.press(await screen.findByTestId('appointment-add'));
    await fireEvent.changeText(
      screen.getByTestId('appointment-clinic-input'),
      '새봄의원',
    );
    if (compactChrome) {
      await reportOrdinaryPhoneGeometry();
      expect(screen.queryByTestId('navigation-back')).toBeNull();
    }
    expect(getSharedBack().kind).toBe(compactChrome ? 'gesture' : 'visible');
    await requestSharedBack();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]?.[0]).toBe(navigationText.leaveUnsaved.title);
    await pressAlertButton(alert, 0);
    expect(screen.getByTestId('appointment-clinic-input')).toHaveProp(
      'value',
      '새봄의원',
    );
    await fireEvent.changeText(
      screen.getByTestId('appointment-date-input'),
      '2035-06-02',
    );
    await fireEvent.changeText(
      screen.getByTestId('appointment-time-input'),
      '09:00',
    );
    // Keep the event pending while asserting the storage operation's disabled controls.
    const save = fireEvent.press(screen.getByTestId('appointment-save'));
    await waitFor(() =>
      expect(store.repository.create).toHaveBeenCalledTimes(1),
    );
    expectSharedBackEnabled(false);
    await requestSharedBack();
    expect(screen.getByTestId('appointment-clinic-input')).toHaveProp(
      'value',
      '새봄의원',
    );
    expect(alert).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('navigation-home')).toBeNull();
    await act(async () => {
      finishSave();
      await save;
    });
    await waitFor(() => expectSharedBackEnabled());
    await requestSharedBack();
    expect(
      await screen.findByTestId('retained-appointment-route-return'),
    ).toBeTruthy();
    alert.mockRestore();
  },
);
