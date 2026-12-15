import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
import {
  MealCardMenuPills,
  mealCardMenuAccessibilityLabel,
} from '../MealCardMenuPills';
import { manualMenuItem } from '../mealEdits';

jest.mock('../../layout/AppSymbol', () => {
  const { View: SymbolView } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    AppSymbol: ({ name, size }: { name: string; size: number }) => (
      <SymbolView testID={name} style={{ width: size, height: size }} />
    ),
  };
});

test('uses the same text and insets for manual and AI menu pills without removing sparkles', async () => {
  const manual = manualMenuItem('합성 수프');
  const ai = { ...manual, name: '합성 샐러드', nameSource: 'ai' as const };
  await render(
    <View style={{ width: 160 }}>
      <MealCardMenuPills items={[manual, ai]} />
    </View>,
  );
  const manualPill = screen.getByTestId('diet-card-menu');
  const aiPill = screen.getByTestId('diet-card-menu-ai');
  const { backgroundColor: normalColor, ...normalMetrics } = StyleSheet.flatten(
    manualPill.props.style,
  );
  const { backgroundColor: aiColor, ...aiMetrics } = StyleSheet.flatten(
    aiPill.props.style,
  );
  expect(aiMetrics).toEqual(normalMetrics);
  expect(normalColor).toBe(appColors.background);
  expect(aiColor).toBe(appColors.purpleSoft);
  for (const [pill, name] of [
    [manualPill, manual.name],
    [aiPill, ai.name],
  ] as const) {
    const text = within(pill).getByText(name, { exact: false });
    expect(text).toHaveStyle(appTypography.subhead);
    expect(text.props.allowFontScaling).not.toBe(false);
    expect(text.props.numberOfLines).toBeUndefined();
  }
  const sparkles = within(aiPill).getByTestId('sparkles', {
    includeHiddenElements: true,
  });
  expect(sparkles).toHaveStyle({ width: 13, height: 13 });
  expect(
    within(aiPill).getByTestId('diet-card-menu-ai-badge', {
      includeHiddenElements: true,
    }).props.style,
  ).toBeUndefined();
  expect(mealCardMenuAccessibilityLabel(ai)).toMatch(/AI가 찾은 메뉴/);
});
