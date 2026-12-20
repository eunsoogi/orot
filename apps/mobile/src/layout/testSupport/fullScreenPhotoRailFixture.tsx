import '../../../test-support/mocks/safeArea';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  BOTTOM_NAVIGATION_ROOT_LAYOUT,
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../../navigation/navigationRootLayout';
import { FullScreenPhotoViewer } from '../FullScreenPhotoViewer';

let mockViewport = { width: 320, height: 640, fontScale: 1, scale: 2 };

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockViewport,
}));

const key = 'synthetic-photo-viewer';
const liveRailReceipt = '788359e3-eaaa-44b6-adf2-343a921ea405';
const photoURI = 'file:///synthetic-admitted-photo.jpg';
const close = jest.fn();
const onError = jest.fn();

function present(
  layout: NavigationRootLayout = BOTTOM_NAVIGATION_ROOT_LAYOUT,
  remove?: () => void,
  uri = photoURI,
) {
  return (
    <NavigationRootLayoutContext.Provider value={layout}>
      <FullScreenPhotoViewer
        photoURI={uri}
        onClose={close}
        onError={onError}
        deletePhoto={
          remove ? { label: '이 사진 빼기', onPress: remove } : undefined
        }
        closeLabel="사진 닫기"
        imageLabel="합성 사진"
        testID={key}
      />
    </NavigationRootLayoutContext.Provider>
  );
}

const rail = (side: 'left' | 'right'): NavigationRootLayout => ({
  placement: 'right',
  reservedRightWidth: side === 'right' ? 72 : 0,
  reservedLeftWidth: side === 'left' ? 84 : 0,
  contentWidth: 700,
  railSide: side,
  railWidth: 48,
  railRightInset: 16,
  railTopInset: 40,
  railBottomInset: 20,
  windowHeight: 760,
  systemBottomInset: 20,
});
const geometryID = 'navigation-window-geometry-sensor';
function modalSensor() {
  return within(screen.getByTestId(key)).getByTestId(geometryID, {
    includeHiddenElements: true,
  });
}

function modalGeometry(side: 'left' | 'right' | 'compact') {
  return {
    windowObservationID: 'd9c660be-76b3-45e0-89bd-a5baa7d4cf23',
    windowBounds: {
      x: 0,
      y: 0,
      width: side === 'compact' ? 360 : 880,
      height: 760,
    },
    safeAreaInsets: {
      top: 34,
      right: 0,
      bottom: 16,
      left: side === 'left' ? 84 : 0,
    },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: side !== 'compact',
    ...(side === 'compact'
      ? {}
      : {
          navigationSide: side,
          attachedRailReceipt: liveRailReceipt,
          navigationFrame: {
            x: side === 'left' ? 16 : 816,
            y: 42,
            width: 48,
            height: 670,
          },
        }),
  };
}

async function observeModal(side: 'left' | 'right' | 'compact') {
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: modalGeometry(side),
  });
}

function expectCloseOutsideZoom(
  mode: 'left' | 'right' | 'bottom' | 'top',
  count = 1,
) {
  const stage = screen.getByTestId(key + '-stage');
  const dock = screen.getByTestId(key + '-controls');
  expect(within(stage).queryByRole('button')).toBeNull();
  expect(dock).toHaveStyle({ position: 'absolute' });
  if (mode === 'top') expect(dock).toHaveProp('pointerEvents', 'box-none');
  expect(StyleSheet.flatten(stage.props.style).flex).toBe(1);
  const button = within(dock).getByRole('button', { name: '사진 닫기' });
  expect(screen.getAllByRole('button')).toHaveLength(count);
  if (mode !== 'top')
    expect(screen.getByTestId(key + '-close-surface')).toHaveProp(
      'layoutMode',
      mode,
    );
  expect(screen.getByTestId(key + '-zoom')).toHaveProp('maximumZoomScale', 4);
  expect(screen.getByTestId(key + '-image')).toHaveProp('resizeMode', 'cover');
  expect(screen.getByTestId(key + '-image')).toHaveProp('source', {
    uri: photoURI,
  });
  return button;
}

beforeEach(() => {
  mockViewport = { width: 320, height: 640, fontScale: 1, scale: 2 };
  close.mockClear();
  onError.mockClear();
});

export const setPhotoRailViewport = (value: typeof mockViewport) => {
  mockViewport = value;
};
export {
  close,
  expectCloseOutsideZoom,
  key,
  modalGeometry,
  geometryID,
  liveRailReceipt,
  modalSensor,
  observeModal,
  onError,
  photoURI,
  present,
  rail,
};
