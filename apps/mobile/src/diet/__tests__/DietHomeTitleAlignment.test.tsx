import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, View } from 'react-native';
import { FloatingSettingsInsetContext } from '../../layout/floatingSettingsInset';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';
import { RecordsHeading } from '../../routes/RecordsRouteEntries';
import { recordsRouteStyles } from '../../routes/recordsRouteStyles';
import { DietHomeHeader } from '../DietHomeHeader';
import { dietHomeStyles } from '../dietHomeStyles';
import type { NavigationRouteAction } from '../../navigation/useNavigationPrimaryAction';

const noop = () => {};
const selectionActions: readonly NavigationRouteAction[] = [
  {
    id: 'cancel',
    testID: 'selection-cancel',
    label: '취소',
    accessibilityLabel: '취소',
    onPress: noop,
  },
  ...[
    ['delete', '삭제'],
    ['export', '내보내기'],
  ].map(([id, label]) => ({
    id,
    testID: 'selection-' + id,
    label,
    accessibilityLabel: label,
    onPress: noop,
  })),
];

function headings(mode: 'normal' | 'selection' | 'duo') {
  return (
    <>
      <View style={recordsRouteStyles.page} testID="records-heading-page">
        <RecordsHeading />
      </View>
      <View style={dietHomeStyles.container} testID="diet-heading-page">
        <DietHomeHeader
          busy={false}
          canExport
          onAdd={noop}
          onExport={noop}
          showsAdd={mode === 'normal'}
          showsExport={mode === 'normal'}
          selectionActions={mode === 'selection' ? selectionActions : undefined}
        />
      </View>
    </>
  );
}

test.each([
  ['narrow', 320, 'normal'],
  ['wide', 870, 'normal'],
  ['duo', 870, 'duo'],
] as const)(
  '%s uses the Records title origin at default and accessible sizes',
  async (_, width, mode) => {
    const os = jest.replaceProperty(Platform, 'OS', 'ios');
    const dimensions = jest.spyOn(
      require('react-native'),
      'useWindowDimensions',
    );
    const size = (fontScale: number) =>
      dimensions.mockReturnValue({ width, height: 680, scale: 3, fontScale });
    const style = (id: string) =>
      StyleSheet.flatten(screen.getByTestId(id).props.style);
    try {
      size(1);
      const mounted = await render(headings(mode));
      for (const state of [
        mode,
        mode === 'duo' ? 'duo' : 'selection',
        mode,
      ] as const) {
        await mounted.rerender(headings(state));
        expectSharedPageHeading(screen.getByTestId('diet-title'), '식단');
        const title = style('diet-title');
        const row = style('diet-home-title-row');
        const dietTop = style('diet-heading-page').paddingTop;
        const recordsTop = style('records-heading-page').paddingTop;
        expect(title.lineHeight).toBe(style('records-title').lineHeight);
        // The mounted styles determine the relative Yoga origin for a single
        // line. UI compositing and native glyph metrics are outside this test.
        const centeredOffset =
          row.justifyContent === 'center'
            ? Math.max(0, (row.minHeight - title.lineHeight) / 2)
            : 0;
        expect(dietTop + centeredOffset).toBe(recordsTop);
        expect(row.minHeight).toBe(44);
        for (const id of [
          'diet-add',
          'diet-export-select',
          'selection-cancel',
        ]) {
          const target = screen.queryByTestId(id);
          if (target)
            expect(StyleSheet.flatten(target.props.style)).toMatchObject({
              width: 44,
              height: 44,
            });
        }
        expect(Boolean(screen.queryByTestId('diet-add'))).toBe(
          state === 'normal',
        );
      }

      size(2.35);
      await mounted.rerender(headings(mode));
      expect(style('diet-home-title-row').justifyContent).toBe('flex-start');
      expect(style('diet-home-title-row')).not.toHaveProperty('height');
      expect(style('diet-title').lineHeight).toBe(
        style('records-title').lineHeight,
      );
      expect(screen.getByTestId('diet-title')).not.toHaveProp('numberOfLines');
      expect(screen.getByTestId('diet-title')).not.toHaveProp(
        'maxFontSizeMultiplier',
      );
    } finally {
      dimensions.mockRestore();
      os.restore();
    }
  },
);

test.each([
  [375, 335, true],
  [402, 362, true],
  [440, 400, false],
  [620, 350, true],
] as const)(
  'uses the measured %i point window/%i point heading lane at AX XXXL (stack=%s)',
  async (width, lane, stack) => {
    const os = jest.replaceProperty(Platform, 'OS', 'ios');
    const dimensions = jest.spyOn(
      require('react-native'),
      'useWindowDimensions',
    );
    dimensions.mockReturnValue({
      width,
      height: 874,
      scale: 3,
      fontScale: 3.571,
    });
    const row = () => screen.getByTestId('diet-home-title-row');
    const actions = () => screen.getByTestId('diet-home-title-actions');
    const style = (id: string) =>
      StyleSheet.flatten(screen.getByTestId(id).props.style);
    try {
      const mounted = await render(headings('normal'));
      await fireEvent(row(), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: lane, height: 44 } },
      });
      const aligned = style('diet-home-title-row');
      for (const mode of ['normal', 'selection', 'normal'] as const) {
        await mounted.rerender(headings(mode));
        expectSharedPageHeading(screen.getByTestId('diet-title'), '식단');
        expect(style('diet-home-title-row')).toEqual(aligned);
        expect(style('diet-heading-page').paddingTop).toBe(
          style('records-heading-page').paddingTop,
        );
        expect(style('diet-title').lineHeight).toBe(
          style('records-title').lineHeight,
        );
        expect(screen.getByTestId('diet-title')).not.toHaveProp(
          'numberOfLines',
        );
        expect(screen.getByTestId('diet-title')).not.toHaveProp(
          'maxFontSizeMultiplier',
        );
        expect(aligned.paddingEnd).toBe(stack ? undefined : 156);
        expect(StyleSheet.flatten(actions().props.style).position).toBe(
          stack ? undefined : 'absolute',
        );
        for (const id of mode === 'selection'
          ? ['selection-cancel', 'selection-delete', 'selection-export']
          : ['diet-add', 'diet-export-select']) {
          expect(style(id)).toMatchObject({ width: 44, height: 44 });
        }
      }
      await mounted.rerender(headings('duo'));
      expect(style('diet-home-title-row').paddingEnd).toBeUndefined();
      expect(style('diet-home-title-row').gap).toBeUndefined();
      expect(screen.queryByTestId('diet-add')).toBeNull();
    } finally {
      dimensions.mockRestore();
      os.restore();
    }
  },
);

test.each([
  [320, 2.143, 72, true],
  [320, 2.143, 168, true],
  [390, 2.143, 72, true],
  [402, 2.643, 72, true],
  [440, 2.143, 72, false],
] as const)(
  'keeps the same Diet action band at width %i, font scale %f, Gear inset %i',
  async (width, fontScale, inset, stacked) => {
    const dimensions = jest.spyOn(
      require('react-native'),
      'useWindowDimensions',
    );
    dimensions.mockReturnValue({ width, height: 852, scale: 3, fontScale });
    const route = (mode: 'normal' | 'selection') => (
      <FloatingSettingsInsetContext.Provider value={{ inset, clearBelow: 60 }}>
        {headings(mode)}
      </FloatingSettingsInsetContext.Provider>
    );
    const style = (id: string) =>
      StyleSheet.flatten(screen.getByTestId(id).props.style);
    try {
      const mounted = await render(route('normal'));
      await fireEvent(screen.getByTestId('diet-home-title-row'), 'layout', {
        nativeEvent: {
          layout: { x: 0, y: 0, width: width - 40, height: 44 },
        },
      });
      const row = style('diet-home-title-row');
      for (const mode of ['normal', 'selection', 'normal'] as const) {
        await mounted.rerender(route(mode));
        expectSharedPageHeading(screen.getByTestId('diet-title'), '식단');
        expect(style('diet-home-title-row')).toEqual(row);
        const actionBand = style('diet-home-title-actions');
        expect(actionBand.position).toBe(stacked ? undefined : 'absolute');
        if (inset === 168) {
          expect(row.paddingEnd).toBeUndefined();
          expect(actionBand.minHeight).toBe(44);
        }
        const ids =
          mode === 'normal'
            ? ['diet-add', 'diet-export-select']
            : ['selection-cancel', 'selection-delete', 'selection-export'];
        for (const id of ids)
          expect(style(id)).toMatchObject({ height: 44, width: 44 });
        expect(screen.queryByTestId('selection-cancel') !== null).toBe(
          mode === 'selection',
        );
      }
    } finally {
      dimensions.mockRestore();
    }
  },
);
