import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationActionBar } from '../../navigation/NavigationActionBar';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { NavigationViewport } from '../../navigation/NavigationViewport';
import { createNavigationController } from '../../navigation/navigationController';
import { ClassificationPagedStage } from '../ClassificationPagedStage';

const modal = 'classification-expanded-reader';
const windowID = 'a4854411-f96d-4482-9fd1-c6e072137a0e';
const compactWindow = 'ef5c9e5f-820b-4d3f-8ab3-89705a37c652';
const railReceipt = '2ef619e8-610b-48c7-a543-be2bbc59ba7c';
const sensorID = 'navigation-window-geometry-sensor';
const close = 'classification-close-reader';
const top = 'classification-reader-floating-close';
const primary = 'medical-appointment-import';

const frame = (width: number, height: number) => ({
  x: 0,
  y: 0,
  width,
  height,
});

test.each(['left', 'right'] as const)(
  '%s reader should not show top Close after an authentic short lateral receipt from a new window',
  async side => {
    const importEvents = jest.fn();
    const controller = createNavigationController('medical');
    const view = await render(
      <SafeAreaProvider>
        <NavigationGeometryProvider>
          <NavigationViewport
            childHandlesSafeArea
            actionBar={
              <NavigationActionBar
                controller={controller}
                rootTabs={{ activeTab: 'records', onSelect: jest.fn() }}
              />
            }
          >
            <ClassificationPagedStage
              documents={['Private fixture only']}
              testID="classification-stage"
              actionTitle="시작"
              actionLabel="분류 시작"
              onAction={importEvents}
            />
          </NavigationViewport>
        </NavigationGeometryProvider>
      </SafeAreaProvider>,
    );
    const parent = screen.getByTestId(sensorID, {
      includeHiddenElements: true,
    });
    const reader = () => within(screen.getByTestId(modal));
    const packet = {
      windowObservationID: windowID,
      windowBounds: frame(1000, 600),
      viewportBounds: frame(1000, 600),
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      hasHinge: true,
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: side,
      navigationWidth: 48,
      attachedRailReceipt: railReceipt,
      navigationFrame: {
        x: side === 'left' ? 12 : 940,
        y: 90,
        width: 48,
        height: 440,
      },
    };
    const compact = {
      windowObservationID: compactWindow,
      windowBounds: frame(390, 844),
      viewportBounds: frame(390, 844),
      safeAreaInsets: { top: 47, right: 0, bottom: 34, left: 0 },
      hasHinge: false,
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: 'bottom',
    };
    const setChild = (nativeEvent: object) =>
      fireEvent(
        reader().getByTestId(sensorID, { includeHiddenElements: true }),
        'geometryChange',
        { nativeEvent },
      );
    const open = async () => {
      await fireEvent(screen.getByTestId('classification-stage'), 'layout', {
        nativeEvent: { layout: frame(272, 110) },
      });
      await fireEvent(
        screen.getByTestId('classification-stage-footer'),
        'layout',
        { nativeEvent: { layout: { height: 44 } } },
      );
      await fireEvent(
        screen.getByTestId('classification-text-measurement', {
          includeHiddenElements: true,
        }),
        'textLayout',
        {
          nativeEvent: {
            lines: [{ text: 'Private fixture only', height: 100 }],
          },
        },
      );
      expect(screen.getByTestId(primary)).toHaveProp(
        'accessibilityLabel',
        '전체 화면으로 내용 보기',
      );
      await fireEvent.press(screen.getByTestId(primary));
      expect(screen.getByTestId(modal)).toHaveProp(
        'presentationStyle',
        'fullScreen',
      );
    };
    try {
      await fireEvent(parent, 'geometryChange', { nativeEvent: compact });
      await open();
      expect(reader().getByTestId(top)).toBeVisible();
      const short = {
        ...packet,
        attachedRailReceipt: '0debb32a-1dbf-407b-9de2-53f904211efc',
        navigationFrame: { ...packet.navigationFrame, height: 48 },
      };
      for (const unproven of [
        { attachedRailReceipt: undefined },
        { viewportBounds: undefined },
        { navigationWidth: 47 },
        { navigationFrame: { ...short.navigationFrame, x: 500 } },
        { viewportBounds: { x: 100, y: 0, width: 800, height: 600 } },
      ]) {
        await setChild({ ...short, ...unproven });
        expect(reader().getByTestId(top)).toBeVisible();
        expect(reader().queryByTestId(close + '-surface')).toBeNull();
      }
      const formerTop = reader().getByTestId(close).props.onPress;
      expect(typeof formerTop).toBe('function');
      await setChild(short);
      expect(reader().queryByTestId(close + '-surface')).toBeNull();
      expect(reader().queryByTestId(top)).toBeNull();
      await act(async () => formerTop());
      expect(screen.getByTestId(modal)).toBeVisible();
      await setChild({ windowDetached: windowID });
      expect(reader().queryByTestId(close + '-surface')).toBeNull();
      expect(reader().queryByTestId(top)).toBeNull();
      await setChild(compact);
      expect(reader().getByTestId(top)).toBeVisible();
      await setChild(short);
      expect(reader().queryByTestId(top)).toBeNull();
      await setChild(packet);
      expect(reader().getByTestId(close + '-surface')).toHaveProp(
        'layoutMode',
        side,
      );
      expect(reader().queryByTestId(top)).toBeNull();
      // Return to a current short contour and dismiss using the original
      // native accessibility escape, not an action on the unadmitted side.
      await setChild(compact);
      await setChild(short);
      expect(reader().queryByTestId(close + '-surface')).toBeNull();
      expect(reader().queryByTestId(top)).toBeNull();
      const dismiss = screen.getByTestId(modal).props.onDismiss;
      await fireEvent(
        reader().getByTestId('classification-reader-window'),
        'accessibilityEscape',
      );
      expect(screen.queryByTestId(modal)).toBeNull();
      await act(async () => dismiss());
      expect(importEvents).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  },
);
