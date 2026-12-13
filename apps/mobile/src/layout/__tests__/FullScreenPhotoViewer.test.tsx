import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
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

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const key = 'synthetic-photo-viewer';
const photoURI = 'file:///synthetic-admitted-photo.jpg';
const close = jest.fn();
const onError = jest.fn();

function present(layout: NavigationRootLayout = BOTTOM_NAVIGATION_ROOT_LAYOUT) {
  return (
    <NavigationRootLayoutContext.Provider value={layout}>
      <FullScreenPhotoViewer
        photoURI={photoURI}
        onClose={close}
        onError={onError}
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

function expectCloseOutsideZoom(mode: 'left' | 'right' | 'bottom') {
  const stage = screen.getByTestId(key + '-stage');
  const dock = screen.getByTestId(key + '-controls');
  expect(within(stage).queryByRole('button')).toBeNull();
  expect(StyleSheet.flatten(dock.props.style).position).toBeUndefined();
  const button = within(dock).getByRole('button', { name: '사진 닫기' });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByTestId(key + '-close-surface')).toHaveProp(
    'layoutMode',
    mode,
  );
  expect(screen.getByTestId(key + '-zoom')).toHaveProp('maximumZoomScale', 4);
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

test('compact Close is accessible in a separate dock; image and system events keep their owners', async () => {
  await render(present());
  const button = expectCloseOutsideZoom('bottom');
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
  await fireEvent(screen.getByTestId(key), 'requestClose');
  expect(close).toHaveBeenCalledTimes(2);
  await fireEvent(screen.getByTestId(key + '-image'), 'error');
  expect(onError).toHaveBeenCalledTimes(1);
});

test.each(['left', 'right'] as const)(
  'wide uses the observed %s rail; shrinking keeps a reachable compact control',
  async side => {
    mockViewport = { width: 880, height: 760, fontScale: 2.8, scale: 2 };
    const view = await render(present(rail(side)));
    expectCloseOutsideZoom(side);
    expect(screen.getByTestId(key + '-controls')).toHaveStyle({
      width: side === 'left' ? 84 : 72,
    });
    expect(screen.getByTestId(key + '-close-surface')).toHaveProp(
      'railTopInset',
      40,
    );
    mockViewport = { width: 360, height: 640, fontScale: 2.8, scale: 2 };
    await view.rerender(present(rail(side)));
    await fireEvent.press(expectCloseOutsideZoom('bottom'));
    expect(close).toHaveBeenCalledTimes(1);
  },
);
