import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, I18nManager, StyleSheet, View } from 'react-native';
import { FloatingSettingsInsetContext } from '../../layout/floatingSettingsInset';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import type { NavigationGeometryRect } from '../../navigation/navigationGeometry';
import { DietHomeHeader } from '../DietHomeHeader';

const none = () => {};
const selectionActions = ['cancel', 'delete', 'export'].map(id => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: 'diet-selection-' + id,
  onPress: none,
}));
const firstMask = { x: 212, y: 47, width: 103, height: 80 };
const secondMask = { x: 180, y: 180, width: 70, height: 35 };
const frame = { x: 0, y: 47, width: 320, height: 771 };
const measurements = (id: string) =>
  StyleSheet.flatten(screen.getByTestId(id).props.style);
const geometry = (width: number, height: number) => ({
  nativeEvent: { layout: { x: 0, y: 0, width, height } },
});

function dietRoute(
  masks: NavigationGeometryRect[],
  selected: boolean,
  onAdd = none,
  onExport = none,
  canOpenMenu = () => true,
) {
  return (
    <NavigationContentFrameContext.Provider
      value={{
        windowFrame: { ...frame, y: 0, height: 852 },
        viewportFrame: frame,
        availableContentFrame: frame,
        navigationFrame: null,
        side: 'bottom',
        reservedRegions: masks.map((rect: NavigationGeometryRect, index) => ({
          id: 'test-occlusion-' + index,
          kind: 'occlusion',
          frame: rect,
          isActive: true,
          margins: { top: 0, right: 0, bottom: 0, left: 0 },
        })),
      }}
    >
      <FloatingSettingsInsetContext.Provider
        value={{ inset: 168, clearBelow: 88 }}
      >
        <View style={pageHeadingStyles.inset} testID="diet-page">
          <DietHomeHeader
            busy={false}
            canExport
            canOpenMenu={canOpenMenu}
            showsAdd={!selected}
            showsExport={!selected}
            selectionActions={selected ? selectionActions : undefined}
            onAdd={onAdd}
            onExport={onExport}
          />
        </View>
      </FloatingSettingsInsetContext.Provider>
    </NavigationContentFrameContext.Provider>
  );
}

test.each<{
  masks: NavigationGeometryRect[];
  actionTop: number;
  titleHeight?: number;
  rtl?: boolean;
  overlay?: boolean;
  leading?: boolean;
  bandSize?: readonly [width: number, height: number];
}>([
  { masks: [firstMask], actionTop: 149 },
  {
    masks: [{ x: 132, y: 149, width: 55, height: 669 }],
    actionTop: 149,
    bandSize: [96, 96],
  },
  { masks: [firstMask, secondMask], actionTop: 223 },
  { masks: [firstMask, { ...secondMask, y: 193, height: 1 }], actionTop: 149 },
  { masks: [firstMask, { ...secondMask, y: 192, height: 1 }], actionTop: 201 },
  {
    masks: [firstMask, { x: 22, y: 182, width: 70, height: 631 }],
    actionTop: 149,
  },
  {
    masks: [firstMask, { x: 215, y: 182, width: 84, height: 631 }],
    actionTop: 149,
    rtl: true,
  },
  {
    masks: [firstMask, { x: 170, y: 182, width: 130, height: 631 }],
    actionTop: 149,
    leading: true,
  },
  {
    masks: [firstMask, { x: 0, y: 210, width: 320, height: 603 }],
    actionTop: 135,
    titleHeight: 120,
    overlay: true,
  },
])(
  'fits the mounted compact three-control band outside the measured masks',
  async ({
    masks,
    actionTop,
    titleHeight = 70,
    rtl = false,
    overlay,
    leading,
    bandSize = [148, 44],
  }) => {
    const direction = jest.replaceProperty(I18nManager, 'isRTL', rtl);
    try {
      const route = (selected: boolean) => dietRoute(masks, selected);
      const mounted = await render(route(false));
      await fireEvent(
        screen.getByTestId('diet-home-title-row'),
        'layout',
        geometry(280, 90),
      );
      await fireEvent(
        screen.getByTestId('diet-home-title-content'),
        'layout',
        geometry(280, titleHeight),
      );
      for (const selected of [false, true, false]) {
        await mounted.rerender(route(selected));
        const page = measurements('diet-page');
        const title = measurements('diet-home-title-row');
        const band = measurements('diet-home-title-actions');
        const y =
          frame.y +
          page.paddingTop +
          (overlay
            ? band.top
            : titleHeight + title.gap + (band.marginTop ?? 0));
        expect(y).toBe(actionTop);
        expect(title.paddingEnd).toBeUndefined();
        expect(band.position).toBe(overlay ? 'absolute' : undefined);
        expect(band.alignSelf).toBe(leading ? 'flex-start' : 'flex-end');
        expect([band.width, band.minHeight]).toEqual(bandSize);
        expect(y + band.minHeight).toBeLessThanOrEqual(frame.y + frame.height);
        for (const target of selected
          ? selectionActions.map(action => action.testID)
          : ['diet-add', 'diet-export-select']) {
          expect(measurements(target)).toMatchObject({ height: 44, width: 44 });
        }
      }
    } finally {
      direction.restore();
    }
  },
);

test.each([false, true])(
  'keeps a guarded compact actions menu with title-only access=%s',
  async titleOnly => {
    const masks = titleOnly
      ? [{ x: 0, y: 127, width: 320, height: 691 }]
      : [
          { x: 65, y: 160, width: 255, height: 658 },
          { x: 0, y: 210, width: 65, height: 608 },
        ];
    const show = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    const dismiss = jest
      .spyOn(ActionSheetIOS, 'dismissActionSheet')
      .mockImplementation(() => {});
    const exportMeal = jest.fn();
    const onAdd = jest.fn();
    let current = true;
    const route = (selected = false) =>
      dietRoute(
        [firstMask, ...masks],
        selected,
        onAdd,
        exportMeal,
        () => current,
      );
    const more = 'navigation-page-action-overflow';
    const open = async () => {
      if (titleOnly) {
        const title = screen.getByRole('header', { name: '식단' });
        expect(title).toHaveProp('accessibilityLabel', '식단');
        expect(title).toHaveProp('accessibilityActions', [
          { name: 'activate', label: '화면 동작 더 보기' },
        ]);
        expect(screen.queryByTestId(more)).toBeNull();
        await fireEvent(title, 'accessibilityAction', {
          nativeEvent: { actionName: 'activate' },
        });
      } else {
        expect(measurements(more)).toMatchObject({ width: 44, height: 44 });
        await fireEvent.press(screen.getByTestId(more));
      }
    };
    try {
      const mounted = await render(route());
      await fireEvent(
        screen.getByTestId('diet-home-title-row'),
        'layout',
        geometry(280, 90),
      );
      await fireEvent(
        screen.getByTestId('diet-home-title-content'),
        'layout',
        geometry(280, 70),
      );
      expect(screen.queryByTestId('diet-add')).toBeNull();
      await open();
      const stale = show.mock.calls.at(-1)?.[1];
      expect(stale).toBeDefined();
      await mounted.rerender(route(true));
      expect(dismiss).toHaveBeenCalled();
      await act(() => stale?.(0));
      expect(exportMeal).not.toHaveBeenCalled();
      await mounted.rerender(route());
      await open();
      const [options, pick] = show.mock.calls.at(-1)!;
      expect(options.options).toHaveLength(3);
      await act(() => pick(1));
      expect(onAdd).toHaveBeenCalledTimes(1);
      const staleOpen = titleOnly
        ? screen.getByRole('header', { name: '식단' }).props
            .onAccessibilityAction
        : screen.getByTestId(more).props.onPress;
      current = false;
      const calls = show.mock.calls.length;
      const press = () =>
        staleOpen({ nativeEvent: { actionName: 'activate' } });
      await act(press);
      expect(show).toHaveBeenCalledTimes(calls);
      await mounted.unmount();
      await act(press);
      expect(show).toHaveBeenCalledTimes(calls);
    } finally {
      show.mockRestore();
      dismiss.mockRestore();
    }
  },
);
