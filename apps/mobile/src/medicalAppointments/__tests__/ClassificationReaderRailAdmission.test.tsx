import '../../../test-support/mocks/safeArea';
import {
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
const open = 'medical-appointment-import';
const sideRail = 'navigation-right-rail';
const sensorID = 'navigation-window-geometry-sensor';
const firstWindow = 'a4854411-f96d-4482-9fd1-c6e072137a0e';
const anotherWindow = 'ef5c9e5f-820b-4d3f-8ab3-89705a37c652';
const attachedRail = '2ef619e8-610b-48c7-a543-be2bbc59ba7c';

type ChangesBeforeOpen =
  | 'settled'
  | 'legacy'
  | 'settled-detached'
  | 'settled-detached-tokenless'
  | 'unresolved'
  | 'detached'
  | 'other-window'
  | 'reattached-same-window'
  | 'reattached-other-window'
  | 'missing-window'
  | 'invalid-window'
  | 'unattached-rail'
  | 'late-foreign-detach'
  | 'fresh-owner'
  | 'different-frame'
  | 'nested-sensor';
type Case = readonly [
  'left' | 'right' | 'ordinary',
  ChangesBeforeOpen,
  'overFullScreen' | 'fullScreen',
];

const cases: readonly Case[] = [
  ['left', 'settled', 'overFullScreen'],
  ['right', 'settled', 'overFullScreen'],
  ['right', 'legacy', 'overFullScreen'],
  ['left', 'settled-detached', 'fullScreen'],
  ['right', 'settled-detached', 'fullScreen'],
  ['right', 'settled-detached-tokenless', 'fullScreen'],
  ['ordinary', 'settled', 'fullScreen'],
  ['left', 'unresolved', 'overFullScreen'],
  ['right', 'unresolved', 'overFullScreen'],
  ['right', 'late-foreign-detach', 'overFullScreen'],
  ['right', 'detached', 'fullScreen'],
  ['right', 'other-window', 'fullScreen'],
  ['right', 'reattached-same-window', 'overFullScreen'],
  ['right', 'reattached-other-window', 'fullScreen'],
  ['right', 'missing-window', 'fullScreen'],
  ['right', 'invalid-window', 'fullScreen'],
  ['right', 'unattached-rail', 'fullScreen'],
  ['right', 'fresh-owner', 'fullScreen'],
  ['right', 'different-frame', 'fullScreen'],
  ['right', 'nested-sensor', 'fullScreen'],
];

test.each(cases)(
  '%s reader opens with the correct parent structure after %s',
  async (side, change, expected) => {
    const controller = createNavigationController('medical');
    const startClassification = jest.fn();
    const stage = (
      <ClassificationPagedStage
        documents={['One large synthetic rendered line']}
        testID="stage"
        actionTitle="시작"
        actionLabel="분류 시작"
        onAction={startClassification}
      />
    );
    const tree = (route = 'original') => (
      <SafeAreaProvider>
        <NavigationGeometryProvider>
          <NavigationViewport
            key={route}
            childHandlesSafeArea
            actionBar={
              <NavigationActionBar
                controller={controller}
                rootTabs={{ activeTab: 'records', onSelect: jest.fn() }}
              />
            }
          >
            {change === 'nested-sensor' ? (
              <NavigationGeometryProvider>{stage}</NavigationGeometryProvider>
            ) : (
              stage
            )}
          </NavigationViewport>
        </NavigationGeometryProvider>
      </SafeAreaProvider>
    );
    const rendered = await render(tree());
    const sensors = () =>
      screen.getAllByTestId(sensorID, { includeHiddenElements: true });
    const parentSensor = sensors().at(-1)!;
    const measure = (nativeEvent: object) =>
      fireEvent(parentSensor, 'geometryChange', { nativeEvent });
    const ordinary = side === 'ordinary';
    const geometry = {
      windowObservationID: change === 'legacy' ? undefined : firstWindow,
      windowBounds: {
        x: 0,
        y: 0,
        width: ordinary ? 390 : 1000,
        height: ordinary ? 844 : 600,
      },
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      hasHinge: !ordinary,
      reservedRegionsSupported: true,
      reservedRegions: [],
      ...(ordinary
        ? {}
        : {
            navigationSide: side,
            navigationWidth: 48,
            attachedRailReceipt:
              change === 'unattached-rail' ? undefined : attachedRail,
            navigationFrame: {
              x: side === 'left' ? 12 : 940,
              y: 90,
              width: 48,
              height: 440,
            },
          }),
    };
    await measure(geometry);
    if (!ordinary)
      expect(screen.getByTestId(sideRail)).toHaveProp('layoutMode', side);

    if (
      change === 'settled-detached' ||
      change === 'settled-detached-tokenless'
    ) {
      await measure({ windowDetached: firstWindow });
      if (change === 'settled-detached-tokenless')
        await measure({ ...geometry, windowObservationID: undefined });
      expect(screen.getByTestId(sideRail)).toHaveProp('layoutMode', side);
    } else if (change !== 'settled' && change !== 'legacy') {
      const unresolved = {
        ...geometry,
        windowBounds:
          change === 'different-frame'
            ? { ...geometry.windowBounds, width: 1100 }
            : geometry.windowBounds,
        windowObservationID:
          change === 'other-window' || change === 'reattached-other-window'
            ? anotherWindow
            : change === 'missing-window'
              ? undefined
              : change === 'invalid-window'
                ? 'not-an-id'
                : firstWindow,
        hingeObservationPending: true,
        navigationSide: undefined,
        navigationWidth: undefined,
        navigationFrame: undefined,
        attachedRailReceipt: undefined,
      };
      if (
        change === 'reattached-same-window' ||
        change === 'reattached-other-window'
      ) {
        await measure({ windowDetached: firstWindow });
      }
      await measure(unresolved);
      if (change !== 'different-frame')
        expect(screen.getByTestId(sideRail)).toHaveProp('layoutMode', side);
      if (change === 'nested-sensor') {
        expect(sensors()).toHaveLength(2);
        await fireEvent(sensors()[0]!, 'geometryChange', {
          nativeEvent: unresolved,
        });
      }
      if (change === 'late-foreign-detach')
        await measure({ windowDetached: anotherWindow });
      if (change === 'detached') {
        await measure({ windowDetached: firstWindow });
        expect(screen.getByTestId(sideRail)).toHaveProp('layoutMode', side);
      }
      if (change === 'fresh-owner')
        await rendered.rerender(tree('replacement'));
    }

    await fireEvent(screen.getByTestId('stage'), 'layout', {
      nativeEvent: { layout: { width: 272, height: 110 } },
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
          lines: [{ text: 'One large synthetic rendered line', height: 100 }],
        },
      },
    );
    expect(screen.getByTestId(open)).toHaveProp(
      'accessibilityLabel',
      '전체 화면으로 내용 보기',
    );
    await fireEvent.press(screen.getByTestId(open));
    const initialStyle = screen.getByTestId(modal).props.presentationStyle;
    if (change === 'settled' && !ordinary) {
      await measure({ windowDetached: firstWindow });
      expect(screen.getByTestId(modal)).toHaveProp(
        'presentationStyle',
        initialStyle,
      );
    }
    await measure(geometry);
    const reader = screen.getByTestId(modal);
    const recoveredStyle = reader.props.presentationStyle;
    if (expected === 'overFullScreen')
      await fireEvent(
        within(reader).getByTestId(sensorID, { includeHiddenElements: true }),
        'geometryChange',
        { nativeEvent: { ...geometry, windowObservationID: firstWindow } },
      );
    expect(startClassification).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('classification-close-reader'));
    expect(startClassification).not.toHaveBeenCalled();
    expect(screen.queryByTestId(modal)).toBeNull();
    await rendered.unmount();
    expect([initialStyle, recoveredStyle]).toEqual([expected, expected]);
  },
);
