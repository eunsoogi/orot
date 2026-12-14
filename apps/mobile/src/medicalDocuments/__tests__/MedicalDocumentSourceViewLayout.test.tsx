import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import {
  Dimensions,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { t } from '../../i18n';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { medicalDocumentNativeBridge } from '../medicalDocumentNativeBridge';
import { MedicalDocumentSourceView } from '../MedicalDocumentSourceView';
import type { StoredMedicalDocumentPhoto } from '../medicalDocumentNativeBridge';
import type { SavedMedicalDocument } from '../medicalDocumentImportService';
import {
  savedSourceDocument,
  sourceDetailCompactGeometry,
  sourceDetailDuoGeometry,
  sourceDetailNarrowSplitGeometry,
} from '../testSupport/medicalDocumentSourceViewFixtures';

jest.mock('../../navigation/NavigationGlassSurface', () => {
  const actual = jest.requireActual<
    typeof import('../../navigation/NavigationGlassSurface')
  >('../../navigation/NavigationGlassSurface');
  const { NavigationGlassFallbackSurface } = jest.requireActual<
    typeof import('../../navigation/NavigationGlassFallbackSurface')
  >('../../navigation/NavigationGlassFallbackSurface');
  return {
    ...actual,
    // The UIKit stub has no bounds; measure the real fallback button instead.
    NavigationGlassSurface: (
      props: Parameters<typeof actual.NavigationGlassSurface>[0],
    ) =>
      props.testID === 'medical-document-photo-fullscreen-close-surface' ? (
        <NavigationGlassFallbackSurface {...props} />
      ) : (
        <actual.NavigationGlassSurface {...props} />
      ),
  };
});

const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const measurableView = View as unknown as {
  prototype: {
    measureInWindow(callback: (...frame: number[]) => void): void;
  };
};
const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const savedPhotoDocument: SavedMedicalDocument = {
  ...savedSourceDocument(),
  title: 'Synthetic saved photo.png',
  contentHash: 'sha256:synthetic-saved-photo',
};
const syntheticPhoto: StoredMedicalDocumentPhoto = {
  sourceId: savedPhotoDocument.id,
  mimeType: 'image/png',
  base64Data: 'c3ludGhldGlj',
};
const viewport = (width: number, fontScale = 1) => ({
  ...originalWindow,
  width,
  height: 900,
  scale: 1,
  fontScale,
});

function ParentViewport({ children }: { readonly children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  return (
    <View style={{ width, height }} testID="source-detail-test-viewport">
      {children}
    </View>
  );
}

async function renderMeasuredSource(
  document: SavedMedicalDocument = savedSourceDocument(),
) {
  await render(
    <SafeAreaInsetsContext.Provider value={noInsets}>
      <NavigationGeometryProvider>
        <ParentViewport>
          <MedicalDocumentSourceView document={document} onBack={jest.fn()} />
        </ParentViewport>
      </NavigationGeometryProvider>
    </SafeAreaInsetsContext.Provider>,
  );
}

beforeEach(() => {
  Dimensions.set({ window: viewport(1000), screen: viewport(1000) });
  jest
    .spyOn(measurableView.prototype, 'measureInWindow')
    .mockImplementation(function (
      this: { readonly props: { readonly testID?: string } },
      callback,
    ) {
      if (this.props.testID === 'medical-document-source-detail-layout-host') {
        const parent = Dimensions.get('window');
        callback(0, 0, parent.width, parent.height);
      }
    });
});

afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

test('uses measured Duo regions and preserves the detail while narrow and large-text layouts collapse', async () => {
  await renderMeasuredSource();
  const layout = () =>
    screen.getByTestId('medical-document-source-detail-layout');
  const direction = () =>
    StyleSheet.flatten(layout().props.style)?.flexDirection;
  const panelWidth = (side: 'primary' | 'secondary') =>
    StyleSheet.flatten(
      screen.getByTestId('medical-document-source-detail-layout-' + side).props
        .style,
    )?.width as number;

  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor'),
    'geometryChange',
    { nativeEvent: sourceDetailDuoGeometry },
  );
  expect(direction()).toBe('column');
  const rootStyle = StyleSheet.flatten(layout().props.style);
  const primaryEnd =
    Number(rootStyle?.marginStart ?? 0) + panelWidth('primary');
  expect(primaryEnd).toBeLessThanOrEqual(450);
  expect(
    screen.queryByTestId('medical-document-source-detail-layout-secondary'),
  ).toBeNull();
  expect(
    screen.getByTestId('medical-document-source-text-0'),
  ).toHaveTextContent('Synthetic saved page text');

  await act(async () => {
    Dimensions.set({
      window: viewport(1000, 1.5),
      screen: viewport(1000, 1.5),
    });
  });
  expect(direction()).toBe('column');
  expect(
    screen.getByTestId('medical-document-source-text-0'),
  ).toHaveTextContent('Synthetic saved page text');

  await act(async () => {
    Dimensions.set({ window: viewport(620), screen: viewport(620) });
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      { nativeEvent: sourceDetailNarrowSplitGeometry },
    );
  });
  expect(direction()).toBe('column');
  expect(panelWidth('primary')).toBeLessThanOrEqual(280);
  expect(
    screen.getByTestId('medical-document-source-text-1'),
  ).toHaveTextContent('Synthetic range text');

  await act(async () => {
    Dimensions.set({ window: viewport(320), screen: viewport(320) });
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      { nativeEvent: sourceDetailCompactGeometry },
    );
  });
  expect(direction()).toBe('column');
  expect(panelWidth('primary')).toBeLessThanOrEqual(320);
  await fireEvent.press(screen.getByTestId('medical-document-source-back'));
});

test('keeps saved-photo inspection and accessible controls in measured narrow layouts', async () => {
  jest
    .spyOn(medicalDocumentNativeBridge, 'loadOriginalPhoto')
    .mockResolvedValue(syntheticPhoto);
  await renderMeasuredSource(savedPhotoDocument);

  const panelWidth = () =>
    StyleSheet.flatten(
      screen.getByTestId('medical-document-source-detail-layout-primary').props
        .style,
    )?.width as number;
  const viewer = () =>
    screen.getByTestId('medical-document-source-original-photo');

  await screen.findByTestId('medical-document-photo-open-fullscreen');
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor'),
    'geometryChange',
    { nativeEvent: sourceDetailDuoGeometry },
  );
  expect(panelWidth()).toBeLessThanOrEqual(450);
  expect(viewer()).toBeTruthy();
  await act(async () => {
    Dimensions.set({ window: viewport(620), screen: viewport(620) });
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      { nativeEvent: sourceDetailNarrowSplitGeometry },
    );
  });
  expect(panelWidth()).toBeLessThanOrEqual(280);
  expect(viewer()).toBeTruthy();
  await act(async () => {
    Dimensions.set({ window: viewport(320), screen: viewport(320) });
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      { nativeEvent: sourceDetailCompactGeometry },
    );
  });
  expect(panelWidth()).toBeLessThanOrEqual(320);
  expect(viewer()).toBeTruthy();
  await fireEvent(
    screen.getByTestId('medical-document-source-original-image-loading'),
    'load',
  );
  const photo = screen.getByTestId('medical-document-photo-open-fullscreen');
  expect(photo).toHaveStyle({ width: '100%' });
  await fireEvent.press(photo);
  const close = screen.getByRole('button', {
    name: t('medicalDocument.source.original.closeFullScreen'),
  });
  const style = close.props.style;
  const { width, height, minWidth, minHeight } =
    StyleSheet.flatten(
      typeof style === 'function' ? style({ pressed: false }) : style,
    ) ?? {};
  for (const axis of [
    [width, minWidth],
    [height, minHeight],
  ]) {
    expect(
      Math.max(...axis.filter(value => typeof value === 'number')),
    ).toBeGreaterThanOrEqual(44);
  }
  await fireEvent.press(close);
  expect(
    screen.getByTestId('medical-document-source-original-image'),
  ).toBeTruthy();
});
