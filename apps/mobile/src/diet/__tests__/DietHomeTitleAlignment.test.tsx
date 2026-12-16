import '../../../test-support/mocks/safeArea';
import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, View } from 'react-native';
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
