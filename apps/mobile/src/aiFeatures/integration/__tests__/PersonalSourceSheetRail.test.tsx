import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ScrollView, View } from 'react-native';
import { AppText } from '../../../layout/AppText';
import { pageHeadingStyles } from '../../../layout/pageHeadingPresentation';
import { navigationText } from '../../../i18n/navigation';
import { NavigationGeometryProvider } from '../../../navigation/NavigationGeometryProvider';
import {
  PersonalSourceSheet,
  PersonalSourceSheetStatus,
} from '../PersonalSourceSheet';

const mockViewport = { width: 880, height: 760, fontScale: 1, scale: 2 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockViewport,
}));

const liveRailReceipt = '788359e3-eaaa-44b6-adf2-343a921ea405';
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
          attachedRailReceipt: liveRailReceipt,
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
    expect(sheet).toHaveProp('presentationStyle', 'overFullScreen');
    expect(sheet).toHaveProp('allowSwipeDismissal', false);
    const modalSensor = () =>
      within(screen.getByTestId(sheetID)).getByTestId(sensorID, {
        includeHiddenElements: true,
      });
    const surface = () => screen.getByTestId(surfaceID);
    expect(screen.queryByTestId(surfaceID)).toBeNull();
    // A preserving presenter can establish a lateral policy, never a live
    // top control before the modal receives its own compact geometry.
    expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
    expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
    expect(screen.getByTestId(headingID)).toBeVisible();
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: geometry(side, false),
    });
    expect(screen.queryByTestId(surfaceID)).toBeNull();
    expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
    expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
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
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: {
        ...geometry(side),
        dockedKeyboardFrame: { x: 100, y: 70, width: 680, height: 690 },
      },
    });
    expect(surface()).toHaveProp('layoutMode', side);
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: {
        ...geometry(side),
        dockedKeyboardFrame: { x: 0, y: 70, width: 880, height: 690 },
      },
    });
    expect(surface()).toHaveProp('layoutMode', side);
    expect(surface()).toHaveProp('actions', []);
    expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
    expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: geometry(side),
    });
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
      nativeEvent: {
        id: 'page:close-personal-source',
        railActionOwner: surface().props.railActionOwner,
      },
    });
    await fireEvent(screen.getByTestId(sheetID), 'requestClose');
    expect(close).toHaveBeenCalledTimes(1);
  },
);

test('the compact source sheet keeps one close target outside its scrolling content', async () => {
  const close = jest.fn();
  await render(
    <PersonalSourceSheet close={close}>
      <ScrollView testID="source-scroll">
        <AppText>합성 소스</AppText>
      </ScrollView>
    </PersonalSourceSheet>,
  );
  const overlay = screen.getByTestId('modal-direct-bottom-dock');
  expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
  expect(overlay).toHaveProp('pointerEvents', 'box-none');
  const button = within(overlay).getByRole('button', {
    name: navigationText.close.accessibilityLabel,
  });
  expect(button).toHaveStyle({ width: 44, height: 44 });
  const scroll = screen.getByTestId('source-scroll');
  expect(within(scroll).queryByRole('button')).toBeNull();
  await fireEvent.scroll(scroll, {
    nativeEvent: { contentOffset: { x: 0, y: 92 } },
  });
  expect(screen.getByTestId('modal-direct-bottom-dock')).toBe(overlay);
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
});

test('an initially compact sheet follows a later measured rail only when that axis fits its own viewport', async () => {
  const close = jest.fn();
  await render(
    <PersonalSourceSheet close={close}>
      <AppText>합성 소스</AppText>
    </PersonalSourceSheet>,
  );
  const sheet = screen.getByTestId(sheetID);
  const sensor = within(sheet).getByTestId(sensorID, {
    includeHiddenElements: true,
  });
  const window = geometry('right').windowBounds;
  const measure = (x: number, width: number) =>
    fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        ...geometry('right'),
        windowObservationID: '22486980-d496-40a3-86e8-4cfe1674a462',
        viewportBounds: { ...window, x, width, y: 110, height: 650 },
      },
    });
  // A four-point overlap with the physical contour is not a usable rail
  // aperture or proof of a speculative compact dock in this reader.
  await measure(60, window.width - 120);
  expect(screen.queryByTestId(surfaceID)).toBeNull();
  expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
  expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
  expect(screen.getByTestId(headingID)).toBeVisible();
  // Its own truly disjoint, currently attached sheet can own direct Close.
  await measure(60, window.width - 180);
  expect(screen.queryByTestId(surfaceID)).toBeNull();
  expect(screen.getByTestId('modal-direct-bottom-dock')).toBeVisible();

  await measure(0, window.width);
  expect(screen.getByTestId(surfaceID)).toHaveProp('layoutMode', 'right');
  expect(screen.getByTestId(surfaceID)).toHaveProp('railAvailableHeight', 650);
  expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
  expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
  expect(sheet).toHaveProp('presentationStyle', 'pageSheet');
  expect(sheet).toHaveProp('allowSwipeDismissal', true);
  await fireEvent(screen.getByTestId(surfaceID), 'action', {
    nativeEvent: {
      id: 'page:close-personal-source',
      railActionOwner: screen.getByTestId(surfaceID).props.railActionOwner,
    },
  });
  await fireEvent(sheet, 'requestClose');
  expect(close).toHaveBeenCalledTimes(1);
});
