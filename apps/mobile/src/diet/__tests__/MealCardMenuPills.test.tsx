import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
import {
  MealCardMenuPills,
  MealCardPill,
  mealCardMenuAccessibilityLabel,
} from '../MealCardMenuPills';
import { partyLabel } from '../dietFormat';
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

test.each([
  { width: 160, count: 1 },
  { width: 392, count: 4 },
])(
  'gives party size the same pill dimensions at $width pt',
  async ({ width, count }) => {
    const party = partyLabel(count)!;
    const manual = manualMenuItem('합성 재료가 여러 가지 들어간 긴 이름의 수프');
    const ai = { ...manual, name: '합성 샐러드', nameSource: 'ai' as const };
    await render(
      <View style={{ width, flexDirection: 'row', flexWrap: 'wrap' }}>
        <MealCardPill kind="party">{party}</MealCardPill>
        <MealCardMenuPills items={[manual, ai]} />
      </View>,
    );
    const partyPill = screen.getByTestId('diet-card-party');
    const { backgroundColor, ...partyMetrics } = StyleSheet.flatten(
      partyPill.props.style,
    );
    const partyText = within(partyPill).getByText(party);
    const { color, ...partyTextMetrics } = StyleSheet.flatten(
      partyText.props.style,
    );
    expect(backgroundColor).toBe(appColors.primarySoft);
    expect(color).toBe(appColors.primaryText);
    expect(partyText.props.allowFontScaling).not.toBe(false);
    expect(partyText.props.numberOfLines).toBeUndefined();
    for (const [id, name] of [
      ['diet-card-menu', manual.name],
      ['diet-card-menu-ai', ai.name],
    ] as const) {
      const pill = screen.getByTestId(id);
      const { backgroundColor: _backgroundColor, ...metrics } =
        StyleSheet.flatten(pill.props.style);
      const text = within(pill).getByText(name, { exact: false });
      const { color: _color, ...textMetrics } = StyleSheet.flatten(
        text.props.style,
      );
      expect(metrics).toEqual(partyMetrics);
      expect(textMetrics).toEqual(partyTextMetrics);
    }
  },
);
