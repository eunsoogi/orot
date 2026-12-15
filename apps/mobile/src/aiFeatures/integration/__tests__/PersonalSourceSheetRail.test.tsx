import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { AppText } from '../../../layout/AppText';
import { pageHeadingStyles } from '../../../layout/pageHeadingPresentation';
import { navigationText } from '../../../i18n/navigation';
import { NavigationGeometryProvider } from '../../../navigation/NavigationGeometryProvider';
import {
  PersonalSourceSheet,
  PersonalSourceSheetStatus,
} from '../PersonalSourceSheet';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const mockViewport = { width: 880, height: 760, fontScale: 1, scale: 2 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockViewport,
}));

const sheetID = 'conversation-personal-source-sheet';
const surfaceID = 'conversation-personal-source-close-surface';
const contentID = 'conversation-personal-source-content';
const sensorID = 'navigation-window-geometry-sensor';
const headingID = 'ai-feature-source-heading';

function geometry(side: 'left' | 'right', measured = true) {
  return {
    windowBounds: { x: 0, y: 0, width: 880, height: 760 },
    safeAreaInsets: {
      top: 34,
      right: 0,
      bottom: 16,
      left: side === 'left' ? 84 : 0,
    },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    ...(measured
      ? {
          navigationFrame: {
            x: side === 'left' ? 16 : 816,
            y: 38,
            width: 48,
            height: 680,
          },
          navigationSide: side,
        }
      : {}),
  };
}

test.each(['left', 'right'] as const)(
  'the expanded window uses its measured %s rail and leaves the source lane clear',
  async side => {
    const close = jest.fn();
    const host = (phase?: 'loading' | 'unavailable' | 'populated') => (
      <NavigationGeometryProvider>
        {phase ? (
          <PersonalSourceSheet close={close}>
            {phase === 'populated' ? (
              <View testID="synthetic-record">
                <AppText>합성 기록</AppText>
              </View>
            ) : (
              <PersonalSourceSheetStatus
                unavailable={phase === 'unavailable'}
              />
            )}
          </PersonalSourceSheet>
        ) : null}
      </NavigationGeometryProvider>
    );
    const rendered = await render(host());
    await fireEvent(
      screen.getByTestId(sensorID, { includeHiddenElements: true }),
      'geometryChange',
      {
        nativeEvent: geometry(side),
      },
    );
    await rendered.rerender(host('loading'));
    const sheet = screen.getByTestId(sheetID);
    expect(sheet).toHaveProp('presentationStyle', 'fullScreen');
    expect(sheet).toHaveProp('allowSwipeDismissal', false);
    const modalSensor = () =>
      within(screen.getByTestId(sheetID)).getByTestId(sensorID, {
        includeHiddenElements: true,
      });
    const surface = () => screen.getByTestId(surfaceID);
    expect(surface()).toHaveProp('layoutMode', 'bottom');
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: geometry(side, false),
    });
    expect(surface()).toHaveProp('layoutMode', 'bottom');
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: geometry(side),
    });
    const content = () => screen.getByTestId(contentID);
    expect(content()).toHaveStyle(pageHeadingStyles.inset);
    expect(content()).toHaveStyle(
      side === 'left' ? { marginLeft: 84 } : { marginRight: 72 },
    );
    expect(within(content()).queryByTestId(surfaceID)).toBeNull();
    expect(surface()).toHaveProp('layoutMode', side);
    expect(surface()).toHaveProp('actions', [
      expect.objectContaining({
        systemImageName: 'xmark',
        railAnchor: 'top',
        accessibilityLabel: navigationText.close.accessibilityLabel,
      }),
    ]);
    expect(within(content()).getByTestId(headingID)).toBeVisible();
    expect(
      within(content()).getByTestId('ai-feature-source-loading'),
    ).toBeVisible();
    await rendered.rerender(host('unavailable'));
    expect(
      within(content()).getByTestId('ai-feature-source-unavailable'),
    ).toHaveProp('accessibilityRole', 'alert');
    expect(surface()).toHaveProp('layoutMode', side);
    await rendered.rerender(host('populated'));
    expect(within(content()).getByTestId('synthetic-record')).toBeVisible();
    await fireEvent(surface(), 'action', {
      nativeEvent: { id: 'page:close-personal-source' },
    });
    await fireEvent(screen.getByTestId(sheetID), 'requestClose');
    expect(close).toHaveBeenCalledTimes(1);
  },
);
