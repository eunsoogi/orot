import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../../navigation/useNavigationPrimaryAction';
import { useNavigationRouteActions } from '../../navigation/useNavigationRouteActions';
import '../../../test-support/mocks/safeArea';
import { View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { navigationText } from '../../i18n/navigation';
import { DietFoodSearchClose } from '../DietFoodSearchClose';
import { DietEditorSheetSurface } from '../DietEditorSheetSurface';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';

const mockBackSymbols = new Map<string, string>();
jest.mock('../../navigation/NavigationGlassSurface', () => {
  const actual = jest.requireActual('../../navigation/NavigationGlassSurface');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    NavigationGlassSurface: (props: {
      actions: { testID?: string; systemImageName: string }[];
    }) => {
      for (const action of props.actions)
        if (action.testID)
          mockBackSymbols.set(action.testID, action.systemImageName);
      return createElement(actual.NavigationGlassSurface, props);
    },
  };
});

test.each(['left', 'right'] as const)(
  'uses the Back chevron and label on the %s rail',
  async side => {
    const close = jest.fn();
    await render(
      <DietFoodSearchClose
        back
        close={close}
        rail={{
          side,
          top: 0,
          bottom: 0,
          edge: 0,
          height: 480,
          controlWidth: 72,
          laneWidth: 320,
          keyboardClear: false,
        }}
        testID="food-rail-back"
      />,
    );
    expect(mockBackSymbols.get('food-rail-back')).toBe('chevron.backward');
    await fireEvent.press(
      screen.getByRole('button', {
        name: navigationText.back.accessibilityLabel,
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  },
);

test('keeps one mounted search Close on the measured Duo rail through keyboard layout', async () => {
  const close = jest.fn();
  const { width, height } = openGeometry.windowBounds;
  const keyboardHeight = height - 220;
  await render(
    <DietEditorSheetSurface
      glassClose
      onCancel={close}
      cancelTestID="search-close"
      testID="search-surface"
    >
      <View testID="food-search-results" />
    </DietEditorSheetSurface>,
  );

  const stage = screen.getByTestId('search-surface-stage');
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  const layout = (stageHeight: number) =>
    fireEvent(stage, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width, height: stageHeight } },
    });
  const mountedFrame = { x: width - 66, y: 130, width: 48, height: 400 };
  const nativeViewport = (
    viewportHeight: number,
    navigationFrame = mountedFrame,
  ) =>
    fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        ...openGeometry,
        viewportBounds: {
          ...openGeometry.windowBounds,
          height: viewportHeight,
        },
        navigationSide: 'right',
        navigationFrame,
      },
    });

  const closeButton = () =>
    screen.getByRole('button', {
      name: navigationText.close.accessibilityLabel,
    });
  expect(closeButton()).toBeVisible();
  expect(screen.queryByTestId('search-close-surface')).toBeNull();
  await layout(height);
  for (const frame of [
    { ...mountedFrame, height: 0 },
    { ...mountedFrame, height: 24 },
    { ...mountedFrame, y: -20 },
    { ...mountedFrame, y: height - 70, height: 100 },
  ]) {
    await nativeViewport(height, frame);
    expect(screen.queryByTestId('search-close-surface')).toBeNull();
    expect(closeButton()).toBeVisible();
  }
  await nativeViewport(height);
  expect(screen.getByTestId('search-close-surface')).toHaveProp(
    'layoutMode',
    'right',
  );

  // The React keyboard layout may arrive before the native viewport change.
  await layout(keyboardHeight);
  expect(screen.getByTestId('search-close-surface')).toHaveProp(
    'railAvailableHeight',
    keyboardHeight,
  );
  await nativeViewport(keyboardHeight);
  expect(screen.getByTestId('search-close-surface')).toHaveProp(
    'layoutMode',
    'right',
  );
  expect(screen.getAllByRole('button')).toEqual([closeButton()]);
  expect(screen.getByTestId('food-search-results')).toBeVisible();
  await fireEvent.press(closeButton());
  expect(close).toHaveBeenCalledTimes(1);
});

/** A new registration with the same logical ID is not the old UIKit action. */
function RegisteredCommit({
  label,
  save,
}: {
  label: string;
  save: () => void;
}) {
  useNavigationRouteActions([
    {
      id: 'edit-save',
      label,
      accessibilityLabel: label,
      testID: 'edit-save',
      systemImageName: 'checkmark',
      onPress: save,
    },
  ]);
  return null;
}

function OwnedDietRail({ label, save }: { label: string; save: () => void }) {
  const { host, actions } = useNavigationPrimaryActionHost('owned-editor');
  return (
    <NavigationPrimaryActionContext.Provider value={host}>
      <RegisteredCommit label={label} save={save} />
      <DietFoodSearchClose
        close={() => undefined}
        testID="owned-close"
        railActions={actions}
        rail={{
          side: 'right',
          top: 0,
          bottom: 0,
          edge: 0,
          height: 480,
          controlWidth: 72,
          laneWidth: 320,
          keyboardClear: false,
        }}
      />
    </NavigationPrimaryActionContext.Provider>
  );
}

test('same-ID native rail callback is retired by an actual commit re-registration', async () => {
  const first = jest.fn();
  const next = jest.fn();
  const view = await render(<OwnedDietRail label="Save first" save={first} />);
  const before = screen.getByTestId('owned-close-surface');
  const oldOwner = before.props.railActionOwner;
  expect(oldOwner).toBeTruthy();
  await view.rerender(<OwnedDietRail label="Save replacement" save={next} />);
  const after = screen.getByTestId('owned-close-surface');
  expect(after.props.railActionOwner).not.toBe(oldOwner);
  await fireEvent(after, 'action', {
    nativeEvent: { id: 'edit-save', railActionOwner: oldOwner },
  });
  expect(first).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  await fireEvent(after, 'action', {
    nativeEvent: {
      id: 'edit-save',
      railActionOwner: after.props.railActionOwner,
    },
  });
  expect(next).toHaveBeenCalledTimes(1);
});
