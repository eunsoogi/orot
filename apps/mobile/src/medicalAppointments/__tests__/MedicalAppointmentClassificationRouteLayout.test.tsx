import { act, screen } from '@testing-library/react-native';
import {
  columnsAxis,
  renderMedicalRoute,
  setWindowSize,
} from '../testSupport/MedicalAppointmentClassificationLayoutTestSupport';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(34),
);

test.each([
  { layout: 'compact', width: 390, fontScale: 1, direction: 'column' },
  { layout: 'expanded', width: 1000, fontScale: 1, direction: 'column' },
  {
    layout: 'narrow large-text',
    width: 760,
    fontScale: 1.5,
    direction: 'column',
  },
])(
  'keeps both appointment routes screen-owned in $layout space',
  async ({ width, fontScale, direction }) => {
    await setWindowSize(width, fontScale);
    const controller = await renderMedicalRoute();

    expect(columnsAxis()).toBe(direction);
    expect(screen.getByTestId('medical-appointment-fullscreen')).toBeTruthy();
    expect(
      screen.queryByTestId(
        `navigation-route-columns-${controller.getSnapshot().currentRoute.key}`,
      ),
    ).toBeNull();

    await act(async () => {
      controller.push('medical-manual');
    });
    const manualRouteKey = controller.getSnapshot().currentRoute.key;
    expect(screen.getByTestId('manual-route')).toBeTruthy();
    expect(
      screen.queryByTestId(`navigation-route-columns-${manualRouteKey}`),
    ).toBeNull();
  },
);
