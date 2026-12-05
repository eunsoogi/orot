import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  Appearance,
  AppState,
  Dimensions,
  StyleSheet,
  View,
} from 'react-native';
import { appColors } from '../../layout/appColors';
import { medicalDocumentNativeBridge } from '../../medicalDocuments/medicalDocumentNativeBridge';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { appRouteIsScrollable } from '../../navigation/appContentLayoutPolicy';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { MedicalDocumentDestination } from '../MedicalDocumentDestination';
import { recentRouteProps } from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../ragConversation/conversationExecutionNative');

const phase = AppState.currentState;
const window = Dimensions.get('window');
const screenDimensions = Dimensions.get('screen');
const names = [
  'Synthetic one.jpeg',
  'Synthetic two.pdf',
  'Synthetic three.heic',
  'Synthetic four.txt',
];
const documents: MedicalDocumentSourceRecord[] = names.map((title, index) => ({
  id: `synthetic-${index}`,
  sourceKind: 'medical_document',
  title,
  ingestedAt: '2035-01-01T00:00:00Z',
  contentHash: 'sha256:' + 'a'.repeat(64),
  provenance: { origin: 'imported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
}));

afterEach(() => {
  AppState.currentState = phase;
  Dimensions.set({ window, screen: screenDimensions });
  jest.restoreAllMocks();
});

test.each([
  ['small', 320, 320, 44, 2, 'dark'],
  ['compact', 390, 390, 49, 3, 'light'],
  ['duo', 690, 608, 51, 3, 'dark'],
  ['expanded', 990, 912, 36, 4, 'light'],
] as const)(
  'uses square cells and full passive material on %s',
  async (_mode, width, usable, safeTop, columns, scheme) => {
    AppState.currentState = 'active';
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue(scheme);
    const dimensions = { ...window, width, scale: 2, fontScale: 1 };
    Dimensions.set({ window: dimensions, screen: dimensions });
    const readOriginal = jest.spyOn(
      medicalDocumentNativeBridge,
      'loadOriginalPhoto',
    );
    type Listener = Parameters<
      NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
    >[0];
    const listeners = new Set<Listener>();
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      protectedDataAvailable: async () => true,
      currentPhase: () => 'active',
      subscribe(fn) {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
      begin: jest.fn(),
      end: jest.fn(),
      isActive: jest.fn(),
    });
    const open = jest.fn();
    const service = {
      ...recentRouteProps().documentImportService!,
      listDocuments: jest.fn(async () => documents),
    };
    const full = { x: 0, y: 0, width, height: 811 };
    // The title reaches up through the top inset only once its measured
    // window position proves it sits at the content top.
    jest
      .spyOn(
        (View as unknown as { prototype: { measureInWindow: () => void } })
          .prototype,
        'measureInWindow',
      )
      .mockImplementation(function (
        this: { props?: { testID?: string } },
        callback: (x: number, y: number, w: number, h: number) => void,
      ) {
        if (this.props?.testID === 'medical-document-library-header')
          callback(0, safeTop, usable, 66);
      } as never);
    await render(
      <NavigationContentFrameContext.Provider
        value={{
          windowFrame: full,
          viewportFrame: full,
          availableContentFrame: {
            x: 0,
            y: safeTop,
            width: usable,
            height: 811 - safeTop,
          },
          reservedRegions: [],
          side: width === usable ? 'bottom' : 'right',
          navigationFrame: null,
        }}
      >
        <MedicalDocumentDestination
          catalog
          active
          service={service}
          openDocument={open}
          onBack={async () => true}
        />
      </NavigationContentFrameContext.Provider>,
    );
    const grid = await screen.findByTestId('medical-document-catalog-grid');
    const header = screen.getByTestId('medical-document-library-header');
    const scroll = screen.getByTestId('medical-document-library-scroll');
    const headerHeight = 66;
    await fireEvent(header, 'layout', {
      nativeEvent: {
        layout: { x: 0, y: 0, width: usable, height: headerHeight },
      },
    });
    await fireEvent(grid, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: usable, height: 300 } },
    });
    const material = () =>
      screen.getByTestId('medical-document-header-material-frame', {
        includeHiddenElements: true,
      });
    const materialFrame = material();
    const frameStyle = {
      top: -safeTop,
      start: 0,
      end: usable - width,
      bottom: -52,
    };
    expect(materialFrame).toHaveStyle(frameStyle);
    expect(materialFrame).not.toHaveStyle({ opacity: 0 });
    expect(materialFrame).toHaveProp('pointerEvents', 'none');
    const backdrop = () =>
      within(material()).getByTestId('medical-document-header-material', {
        includeHiddenElements: true,
      });
    const gradient = backdrop();
    expect(gradient).toHaveProp('taperedMaterialHeight', headerHeight + 52);
    expect(gradient).toHaveProp('solidTaperBottomInset', 40);
    // The extra material reaches into the tiles without moving the grid.
    expect(header.parent).toBe(scroll.parent);
    expect(scroll.props.contentContainerStyle).toMatchObject({
      paddingTop: headerHeight + 12,
    });
    const title = within(header).getByRole('header', {
      name: '가져온 의료 문서',
    });
    expect(title).toBeVisible();
    expect(title).toHaveStyle({ fontSize: 34, fontWeight: '700' });
    expect(title.parent).toHaveStyle({ paddingHorizontal: 20, paddingTop: 24 });
    expect(title.parent).toHaveProp('pointerEvents', 'none');
    expect(within(scroll).queryByRole('header')).toBeNull();
    expect(grid).toHaveStyle({
      gap: StyleSheet.hairlineWidth,
      flexWrap: 'wrap',
    });
    const expectedSide =
      Math.floor(
        ((usable - StyleSheet.hairlineWidth * (columns - 1)) / columns) * 2,
      ) / 2;
    for (const [index, name] of names.entries()) {
      const tile = within(grid).getByTestId(`medical-document-source-${index}`);
      expect(tile).toHaveStyle({
        width: expectedSide,
        height: expectedSide,
        backgroundColor: appColors.surface,
      });
      expect(tile.props.accessibilityLabel).toContain(name);
      expect(tile.children[0]).toHaveProp(
        'symbolName',
        index % 2 === 0 ? 'photo' : 'doc.text',
      );
    }
    expect(readOriginal).not.toHaveBeenCalled();
    await fireEvent(scroll, 'contentSizeChange', usable, 378);
    await fireEvent.scroll(scroll, {
      nativeEvent: { contentOffset: { x: 0, y: 100 } },
    });
    expect(screen.getByTestId('medical-document-library-header')).toBe(header);
    expect(material()).toBe(materialFrame);
    expect(material()).toHaveStyle(frameStyle);
    expect(backdrop()).toBe(gradient);
    expect(material()).not.toHaveStyle({ opacity: 0 });
    await fireEvent.scroll(scroll, {
      nativeEvent: { contentOffset: { x: 0, y: 0 } },
    });
    expect(material()).toBe(materialFrame);
    expect(material()).toHaveStyle(frameStyle);
    expect(material()).not.toHaveStyle({ opacity: 0 });
    expect(backdrop()).toBe(gradient);
    await fireEvent.press(
      within(grid).getByTestId('medical-document-source-2'),
    );
    expect(open.mock.calls).toEqual([['synthetic-2']]);
  },
);

test('the catalog owns its only scroller and does not change the separate detail scroll policy', () => {
  expect(
    appRouteIsScrollable(
      { key: 'catalog', name: 'medical-documents' },
      'records',
    ),
  ).toBe(false);
  expect(
    appRouteIsScrollable(
      { key: 'detail', name: 'medical-document-detail' },
      'records',
    ),
  ).toBe(true);
});
