import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import '../../../test-support/mocks/bottomSafeArea';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/focusedNavigator';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import {
  attached,
  ordinary,
} from '../../navigation/testSupport/physicalRailHarness';
import type { ReactElement } from 'react';
import type { AppointmentRepository } from '@orot/storage';
import { createAppointmentStore } from '../../../test-support/appointmentStore';
import AppointmentsScreen from '../../appointments/AppointmentsScreen';
import MedicalAppointmentRoute from '../../medicalAppointments/MedicalAppointmentRoute';
import type { CalendarBridge } from '../../calendar/types';
import type { CalendarAutoSyncState } from '../../calendar/calendarAutoSync';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { reportRegisteredActionHeading } from '../../navigation/testSupport/registeredActionHeading';
const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
beforeEach(() => {
  mockMeasureInWindow();
  const viewport = { ...originalWindow, width: 390, height: 760, fontScale: 1 };
  Dimensions.set({ window: viewport, screen: viewport });
});
afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});
async function reportGeometry(nativeEvent: object) {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent },
  );
}
async function mountRoute(name: string, child: ReactElement, width = 390) {
  const viewport = { ...Dimensions.get('window'), width, height: 760 };
  Dimensions.set({ window: viewport, screen: viewport });
  await render(
    <NavigationRouteAdapter
      controller={createNavigationController(name)}
      compactChrome
      contentLayoutOwner={appContentLayoutOwner}
      scrollable={route => appRouteIsScrollable(route, 'records')}
    >
      {() => child}
    </NavigationRouteAdapter>,
  );
  if (width === 390) await reportOrdinaryPhoneGeometry();
  else
    await reportGeometry({
      ...ordinary,
      windowBounds: { x: 0, y: 0, width, height: 760 },
      hasHinge: true,
      systemTopBarFrame: { x: 0, y: 0, width, height: 50 },
    });
}
function readyAppointmentRoute(
  name: string,
  repository: AppointmentRepository,
) {
  return name === 'medical-manual' ? (
    <MedicalAppointmentRoute
      bridge={{} as CalendarBridge}
      calendarSync={{} as CalendarAutoSyncState}
      manual
      onOpenCalendarSettings={jest.fn()}
      loadAppointments={async () => repository}
    />
  ) : (
    <AppointmentsScreen fullNavigationLane repository={repository} />
  );
}
async function expectNaturalAction(
  titleID: string,
  actionIDs: string[],
  width = 390,
) {
  expect(await screen.findByTestId(titleID)).toBeVisible();
  const pending = screen.getByTestId('navigation-direct-pending-dock');
  for (const id of actionIDs) {
    expect(within(pending).getByTestId(id)).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(screen.getAllByTestId(id)).toHaveLength(1);
  }
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  // Actual stock shared title must supply its band; no fabricated donor.
  const scroll = screen.queryByTestId('appointments-scroll');
  const columns = screen.queryByTestId('appointments-columns');
  const layout = StyleSheet.flatten(columns?.props.style);
  await reportRegisteredActionHeading(width, 760, 120);
  const top = screen.getByTestId('navigation-hosted-route-actions');
  for (const id of actionIDs) {
    expect(within(top).getByTestId(id)).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getAllByTestId(id)).toHaveLength(1);
  }
  expect(screen.queryByTestId('navigation-direct-pending-dock')).toBeNull();
  expect(screen.getAllByTestId(titleID)).toHaveLength(1);
  if (scroll && columns) {
    expect(screen.getByTestId('appointments-scroll')).toBe(scroll);
    expect(screen.getByTestId('appointments-columns')).toBe(columns);
    expect(StyleSheet.flatten(columns.props.style)).toEqual(layout);
  }
}
test.each(['appointments', 'medical-manual'])(
  'stock %s list uses its own short title for Add',
  async name => {
    const store = createAppointmentStore([]);
    await mountRoute(name, readyAppointmentRoute(name, store.repository));
    await expectNaturalAction('appointments-title', ['appointment-add']);
  },
);
test.each(['appointments', 'medical-manual'])(
  'stock %s editor uses its own short title for Save and Close',
  async name => {
    const store = createAppointmentStore([]);
    await mountRoute(name, readyAppointmentRoute(name, store.repository));
    await fireEvent.press(await screen.findByTestId('appointment-add'));
    expect(screen.getByTestId('appointment-clinic-input')).toBeVisible();
    await expectNaturalAction('appointment-form-title', [
      'appointment-save',
      'appointment-form-cancel',
    ]);
  },
);
test.each([true, false])(
  'stock Medical repository error manual=%s lends its existing title for Retry',
  async manual => {
    await mountRoute(
      manual ? 'medical-manual' : 'medical',
      <MedicalAppointmentRoute
        bridge={{} as CalendarBridge}
        calendarSync={{} as CalendarAutoSyncState}
        manual={manual}
        onOpenCalendarSettings={jest.fn()}
        loadAppointments={async () => {
          throw Error('synthetic unavailable');
        }}
      />,
    );
    await screen.findByTestId('medical-appointments-retry');
    await expectNaturalAction('medical-appointments-title', [
      'medical-appointments-retry',
    ]);
  },
);
test('the existing editor body remains one viewport across compact fit, measured no-fit and re-fit', async () => {
  const store = createAppointmentStore([]);
  await mountRoute(
    'appointments',
    readyAppointmentRoute('appointments', store.repository),
  );
  await expectNaturalAction('appointments-title', ['appointment-add']);
  await fireEvent.press(screen.getByTestId('appointment-add'));
  const input = screen.getByTestId('appointment-clinic-input');
  await fireEvent.changeText(input, 'Synthetic unsaved clinic');
  const scroller = screen.getByTestId('appointments-scroll');
  const panel = screen.getByTestId('appointment-form');
  await expectNaturalAction('appointment-form-title', [
    'appointment-save',
    'appointment-form-cancel',
  ]);
  await reportRegisteredActionHeading(390, 760, 348);
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  const bottom = within(screen.getByTestId('navigation-direct-pending-dock'));
  for (const id of ['appointment-save', 'appointment-form-cancel']) {
    expect(bottom.getByTestId(id)).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getAllByTestId(id)).toHaveLength(1);
  }
  expect(screen.getByTestId('appointment-clinic-input')).toHaveDisplayValue(
    'Synthetic unsaved clinic',
  );
  expect(screen.getByTestId('appointment-form')).toBe(panel);
  expect(screen.getByTestId('appointments-scroll')).toBe(scroller);
  expect(
    screen.container.queryAll(
      node => node.type === 'RCTScrollView' && node.props.horizontal !== true,
    ),
  ).toHaveLength(1);
  await expectNaturalAction('appointment-form-title', [
    'appointment-save',
    'appointment-form-cancel',
  ]);
  expect(screen.getByTestId('appointment-form')).toBe(panel);
  expect(screen.getByTestId('appointment-clinic-input')).toHaveDisplayValue(
    'Synthetic unsaved clinic',
  );
});
test.each(['left', 'right'] as const)(
  'Duo without a side uses its real heading; an attached %s rail keeps actions side-owned',
  async side => {
    const store = createAppointmentStore([]);
    await mountRoute(
      'appointments',
      readyAppointmentRoute('appointments', store.repository),
      880,
    );
    await expectNaturalAction('appointments-title', ['appointment-add'], 880);
    await fireEvent.press(screen.getByTestId('appointment-add'));
    await fireEvent.changeText(
      screen.getByTestId('appointment-note-input'),
      'Synthetic unsaved note',
    );
    await expectNaturalAction(
      'appointment-form-title',
      ['appointment-save', 'appointment-form-cancel'],
      880,
    );
    const scroller = screen.getByTestId('appointments-scroll');
    const panel = screen.getByTestId('appointment-form');
    await reportGeometry(
      attached(side, side === 'left' ? leftSplitGeometry : openGeometry),
    );
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.queryByTestId('navigation-direct-pending-dock')).toBeNull();
    const rail = screen.getByTestId('navigation-page-action-surface');
    expect(rail).toHaveProp('layoutMode', side);
    expect(within(rail).getByTestId('appointment-save')).toBeVisible();
    expect(within(rail).getByTestId('appointment-form-cancel')).toBeVisible();
    expect(screen.getByTestId('appointments-scroll')).toBe(scroller);
    expect(screen.getByTestId('appointment-form')).toBe(panel);
    expect(screen.getByTestId('appointment-note-input')).toHaveDisplayValue(
      'Synthetic unsaved note',
    );
  },
);
