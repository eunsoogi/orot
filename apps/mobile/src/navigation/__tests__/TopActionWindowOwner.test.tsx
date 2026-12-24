import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { PageHeading } from '../../layout/PageHeading';
import { mountTopActionShell } from '../testSupport/topActionShell';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

const first = '32a417bb-b3b4-4d60-9171-94fad02ca3f1';
const replacement = '32a417bb-b3b4-4d60-9171-94fad02ca3f2';
const press = jest.fn();
afterEach(() => {
  jest.restoreAllMocks();
});

function Page() {
  useNavigationRouteActions([
    {
      id: 'synthetic',
      label: 'Synthetic',
      accessibilityLabel: 'Synthetic',
      testID: 'synthetic-action',
      systemImageName: 'plus',
      onPress: press,
    },
  ]);
  return <PageHeading testID="page-title">합성 화면</PageHeading>;
}

test('a top button of a replaced window does nothing', async () => {
  const { measure } = await mountTopActionShell({
    on: 'iPhone 390',
    settings: false,
    titleID: 'page-title',
    children: <Page />,
  });
  await measure(undefined, { owner: first });
  const action = () => screen.getByTestId('synthetic-action');
  expect(action().parent).toBe(
    screen.getByTestId('navigation-floating-actions'),
  );
  await fireEvent.press(action());
  expect(press).toHaveBeenCalledTimes(1);

  const old = action().props.onPress as () => void;
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  const report = sensor.props.onGeometryChange as (event: object) => void;
  // The sensor changes the window at once. The old window can still deliver a
  // touch before the buttons of the new one are drawn.
  await act(() => {
    report({
      nativeEvent: {
        windowObservationID: replacement,
        windowBounds: { x: 0, y: 0, width: 390, height: 844 },
        safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        hasHinge: false,
        navigationSide: 'bottom',
      },
    });
    old();
  });
  expect(press).toHaveBeenCalledTimes(1);

  await measure(undefined, { owner: replacement });
  await fireEvent.press(action());
  expect(press).toHaveBeenCalledTimes(2);
});
