import { StyleSheet, View } from 'react-native';
import { render, screen, within } from '@testing-library/react-native';
import { contrastRatio } from '../../../test-support/contrastRatio';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { appRadii } from '../../layout/appRadii';
import { EvidenceCaveats } from '../EvidenceCaveats';
import { VisitQuestionCandidateCard } from '../VisitQuestionCandidateCard';
import { questions } from '../testSupport/fixtures';

test.each([
  ['light', false],
  ['dark', true],
] as const)(
  'keeps the %s candidate readable and its unchecked circle distinct',
  async (_mode, isDark) => {
    const theme = createNextVisitQuestionsTheme(isDark);
    const onToggleSelection = jest.fn();
    const problem = '다시 확인할 질문';
    const props = {
      question: questions[0]!,
      problems: [problem],
      index: 0,
      count: 1,
      disabled: false,
      theme,
      onToggleSelection,
      onUpdate: jest.fn(),
      onMove: jest.fn(),
      onRemove: jest.fn(),
      onOpenSource: jest.fn(),
    };
    function Candidate({ selected }: { selected: boolean }) {
      return (
        <View>
          <VisitQuestionCandidateCard {...props} selected={selected} />
          <EvidenceCaveats caveats={['conflicting_records']} theme={theme} />
        </View>
      );
    }
    const view = await render(<Candidate selected={false} />);
    const card = () => screen.getByTestId('next-visit-question-0');
    const circle = () =>
      screen.getByTestId('inline-visit-check-circle-0', {
        includeHiddenElements: true,
      });
    const background = () =>
      StyleSheet.flatten(card().props.style).backgroundColor;
    const checkStyle = StyleSheet.flatten(circle().props.style);
    expect(
      contrastRatio(checkStyle.borderColor, checkStyle.backgroundColor),
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio(checkStyle.borderColor, background()),
    ).toBeGreaterThanOrEqual(3);
    expect(checkStyle).toMatchObject({
      width: 24,
      height: 24,
      borderWidth: 1.5,
      borderRadius: appRadii.full,
    });

    for (const selected of [false, true]) {
      await view.rerender(<Candidate selected={selected} />);
      const body = screen.getByRole('checkbox', { name: '질문 1 저장 선택' });
      expect(body.props.accessibilityState).toMatchObject({
        checked: selected,
        selected,
      });
      const question = screen.getByTestId('next-visit-question-preview-0');
      const rationale = screen.getByTestId('visit-rationale-preview-0');
      const edit = within(
        screen.getByRole('button', { name: '질문 1 세부 수정' }),
      ).getByText('수정');
      for (const text of [
        question,
        rationale,
        edit,
        screen.getByText(problem),
      ]) {
        const color = StyleSheet.flatten(text.props.style).color;
        expect(contrastRatio(color, background())).toBeGreaterThanOrEqual(4.5);
      }
      // The main text tone gives the rationale additional contrast without
      // narrowing its layout or changing the question's bold hierarchy.
      expect(StyleSheet.flatten(rationale.props.style).color).toBe(
        theme.colors.text,
      );
      expect(rationale.props.allowFontScaling).not.toBe(false);
      expect(rationale.props.numberOfLines).toBeUndefined();
    }
    expect(StyleSheet.flatten(circle().props.style)).toMatchObject({
      backgroundColor: theme.colors.accent,
      borderColor: theme.colors.accent,
      width: 24,
      height: 24,
    });
    expect(
      contrastRatio(theme.colors.onAccent, theme.colors.accent),
    ).toBeGreaterThanOrEqual(3);

    const caveatBackground = StyleSheet.flatten(
      screen.getByTestId('next-visit-caveats').props.style,
    ).backgroundColor;
    const caveatColor = StyleSheet.flatten(
      screen.getByTestId('next-visit-caveat-conflicting_records').props.style,
    ).color;
    expect(contrastRatio(caveatColor, caveatBackground)).toBeGreaterThanOrEqual(
      4.5,
    );
  },
);
