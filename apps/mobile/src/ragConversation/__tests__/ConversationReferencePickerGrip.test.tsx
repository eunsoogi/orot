import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import {
  dividedGeometry,
  openGeometry,
} from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { ConversationRecordingPicker } from '../ConversationRecordingPicker';
import { GeneratedMaterialPickerSurface } from '../GeneratedMaterialPickerSurface';

const recordingWindow = 'conversation-recording-picker';
const materialWindow = 'conversation-materials-window';

const pickers = [
  {
    window: recordingWindow,
    dock: 'conversation-recording-actions',
    close: 'conversation-recording-close',
    render: (close: () => void) => (
      <ConversationRecordingPicker
        attachment={{
          enabled: true,
          selected: null,
          selectedName: undefined,
          open: true,
          page: {
            rows: [],
            failed: false,
            more: false,
            loading: false,
            unsupported: false,
          },
          openPicker: jest.fn(),
          close,
          clear: jest.fn(),
          more: jest.fn(),
          pick: jest.fn(),
          dispatch: jest.fn(),
        }}
      />
    ),
  },
  {
    window: materialWindow,
    dock: 'conversation-materials-dock',
    close: 'conversation-materials-close',
    render: (close: () => void) => (
      <GeneratedMaterialPickerSurface close={close}>
        <View testID="fixture-material-picker-content" />
      </GeneratedMaterialPickerSurface>
    ),
  },
];

test.each(pickers)(
  'anchors the $window grip separately from the current action padding',
  async fixture => {
    const close = jest.fn();
    await render(fixture.render(close));
    const modal = await screen.findByTestId(fixture.window + '-sheet');
    const pick = within(modal);
    const hidden = { includeHiddenElements: true };
    const assertGrip = () => {
      const body = pick.getByTestId(fixture.window + '-body', hidden);
      const anchor = within(body).getByTestId(
        fixture.window + '-grabber-anchor',
        hidden,
      );
      const grip = within(anchor).getByTestId(
        fixture.window + '-grabber',
        hidden,
      );
      expect(anchor).toHaveStyle({
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
      });
      expect(anchor).toHaveProp('pointerEvents', 'none');
      expect(grip).toHaveStyle({ alignSelf: 'center' });
      expect(grip).toHaveProp('accessibilityElementsHidden', true);
      expect(
        pick.getAllByTestId(fixture.window + '-grabber', hidden),
      ).toHaveLength(1);
      expect(pick.getAllByTestId(fixture.close)).toHaveLength(1);
      return grip;
    };
    expect(modal).toHaveProp('presentationStyle', 'pageSheet');
    expect(modal).toHaveProp('allowSwipeDismissal', true);
    const initial = assertGrip();
    expect(pick.getByTestId(fixture.dock)).toHaveProp('layoutMode', 'bottom');
    expect(pick.queryByTestId(fixture.dock + '-top-lane')).toBeNull();

    for (const [side, geometry] of [
      ['right', openGeometry],
      ['left', leftSplitGeometry],
    ] as const) {
      const { width, height } = geometry.windowBounds;
      await fireEvent(
        pick.getByTestId('navigation-window-geometry-sensor', hidden),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            viewportBounds: { x: 0, y: 110, width, height: height - 110 },
            navigationSide: side,
            navigationFrame: {
              x: side === 'left' ? 0 : width - 18 - 48,
              y: 64,
              width: 48,
              height: height - 128,
            },
          },
        },
      );
      expect(pick.getByTestId(fixture.dock)).toHaveProp('layoutMode', side);
      expect(pick.queryByTestId(fixture.dock + '-top-lane')).toBeNull();
      expect(assertGrip()).toBe(initial);
    }

    const compact = {
      ...dividedGeometry,
      hasHinge: false,
      reservedRegions: [],
      windowBounds: { x: 0, y: 0, width: 393, height: 852 },
    };
    await fireEvent(
      pick.getByTestId('navigation-window-geometry-sensor', hidden),
      'geometryChange',
      { nativeEvent: compact },
    );
    expect(pick.getByTestId(fixture.dock)).toHaveProp('layoutMode', 'bottom');
    expect(pick.queryByTestId(fixture.dock + '-top-lane')).toBeNull();
    expect(assertGrip()).toBe(initial);
    expect(close).not.toHaveBeenCalled();

    await fireEvent(modal, 'requestClose');
    await fireEvent(pick.getByTestId(fixture.window), 'accessibilityEscape');
    expect(close).toHaveBeenCalledTimes(1);
  },
);
