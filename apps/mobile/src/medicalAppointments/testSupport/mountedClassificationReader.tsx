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
import { installClassificationModalWitnesses } from './classificationModalWitnesses';

export const readerModal = 'classification-expanded-reader';
export const readerWindowID = 'a4854411-f96d-4482-9fd1-c6e072137a0e';
export const readerClose = 'classification-close-reader';
export const readerTopClose = 'floating-modal-action-overlay';

const compactWindow = 'ef5c9e5f-820b-4d3f-8ab3-89705a37c652';
const railReceipt = '2ef619e8-610b-48c7-a543-be2bbc59ba7c';
const sensorID = 'navigation-window-geometry-sensor';
const primary = 'medical-appointment-import';
const document = 'Private fixture only';

const frame = (width: number, height: number) => ({
  x: 0,
  y: 0,
  width,
  height,
});

/** Mount the actual reader and both otherwise independent window sensors. */
export async function mountClassificationReader(side: 'left' | 'right') {
  const witnesses = installClassificationModalWitnesses();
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
            documents={[document]}
            testID="classification-stage"
            actionTitle="시작"
            actionLabel="분류 시작"
            onAction={importEvents}
          />
        </NavigationViewport>
      </NavigationGeometryProvider>
    </SafeAreaProvider>,
  );
  const parent = screen.getByTestId(sensorID, { includeHiddenElements: true });
  const reader = () => within(screen.getByTestId(readerModal));
  const packet = {
    windowObservationID: readerWindowID,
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
  const setParent = (nativeEvent: object) =>
    fireEvent(parent, 'geometryChange', { nativeEvent });
  const setChild = (nativeEvent: object) => {
    witnesses.geometry(nativeEvent);
    return fireEvent(
      reader().getByTestId(sensorID, { includeHiddenElements: true }),
      'geometryChange',
      { nativeEvent },
    );
  };
  const open = async (presentationStyle: 'fullScreen' | 'overFullScreen') => {
    await fireEvent(screen.getByTestId('classification-stage'), 'layout', {
      nativeEvent: { layout: frame(272, 110) },
    });
    await fireEvent(
      screen.getByTestId('classification-stage-footer'),
      'layout',
      {
        nativeEvent: { layout: { height: 44 } },
      },
    );
    await fireEvent(
      screen.getByTestId('classification-text-measurement', {
        includeHiddenElements: true,
      }),
      'textLayout',
      {
        nativeEvent: { lines: [{ text: document, height: 100 }] },
      },
    );
    expect(screen.getByTestId(primary)).toHaveProp(
      'accessibilityLabel',
      '전체 화면으로 내용 보기',
    );
    await fireEvent.press(screen.getByTestId(primary));
    expect(screen.getByTestId(readerModal)).toHaveProp(
      'presentationStyle',
      presentationStyle,
    );
  };
  const escape = async () => {
    const dismiss = screen.getByTestId(readerModal).props.onDismiss;
    await fireEvent(
      reader().getByTestId('classification-reader-window'),
      'accessibilityEscape',
    );
    expect(screen.queryByTestId(readerModal)).toBeNull();
    await act(async () => dismiss());
    expect(importEvents).not.toHaveBeenCalled();
  };
  return {
    importEvents,
    reader,
    packet,
    compact,
    setParent,
    setChild,
    open,
    escape,
    unmount: async () => {
      await view.unmount();
      witnesses.restore();
    },
  };
}
