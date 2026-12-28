import { screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appFontSizes } from '../../layout/appTypography';

type Node = ReturnType<typeof screen.getByTestId>;

/** The five values below calories, in the order they are drawn and spoken. */
const secondRowKeys = [
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
  'sodiumMg',
] as const;
export const nutritionLabels = [
  '열량',
  '탄수화물',
  '단백질',
  '지방',
  '당류',
  '나트륨',
];

const hostChildren = (node: Node) =>
  node.children.filter((child): child is Node => typeof child !== 'string');
const descendants = (node: Node): Node[] =>
  hostChildren(node).flatMap(child => [child, ...descendants(child)]);

/** Checks one place that draws nutrition: calories alone, then the five others
 * in a wrapping row. Yoga does not run on the host, so the wrapping rules are
 * checked instead of measured frames. */
export function expectNutritionRows(prefix: string, edited = false) {
  const cell = (key: string) => screen.getByTestId(`${prefix}-${key}`);
  const first = cell('energyKcal').parent!;
  const second = cell('carbohydrateG').parent!;
  const ids = (row: Node) => hostChildren(row).map(node => node.props.testID);
  expect(ids(first)).toEqual([`${prefix}-energyKcal`]);
  expect(ids(second)).toEqual(secondRowKeys.map(key => `${prefix}-${key}`));
  expect(first.parent).toBe(second.parent);
  expect(hostChildren(first.parent!)).toEqual([first, second]);

  expect(second).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap' });
  for (let node: Node | null = first; node; node = node.parent)
    expect(node.props.horizontal).not.toBe(true);

  for (const key of ['energyKcal', ...secondRowKeys]) {
    for (const node of [cell(key), ...descendants(cell(key))]) {
      const style = StyleSheet.flatten(node.props.style) ?? {};
      expect(style).not.toHaveProperty('height');
      expect(style).not.toHaveProperty('maxHeight');
      if (node.type !== 'Text') continue;
      for (const limit of [
        'numberOfLines',
        'ellipsizeMode',
        'adjustsFontSizeToFit',
        'maxFontSizeMultiplier',
      ])
        expect(node.props[limit]).toBeUndefined();
      expect(node.props.allowFontScaling).not.toBe(false);
    }
  }
  const spokenOrder = within(first.parent!)
    .getAllByText(/^(열량|탄수화물|단백질|지방|당류|나트륨)( \(.+\))?$/)
    .map(node => String(node.children[0]).split(' ')[0]);
  expect(spokenOrder).toEqual(nutritionLabels);
  if (edited) return;
  for (const key of secondRowKeys) {
    const [label, value, unit] = descendants(cell(key)).filter(
      node => node.type === 'Text',
    );
    expect(label).toHaveStyle({ fontSize: appFontSizes.subhead });
    expect(value).toHaveStyle({ fontSize: appFontSizes.title3 });
    expect(unit).toHaveStyle({ fontSize: appFontSizes.subhead });
  }
}
