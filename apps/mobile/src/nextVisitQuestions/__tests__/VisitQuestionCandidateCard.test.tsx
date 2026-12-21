import { useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { createNextVisitQuestionsTheme } from '../../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { appRadii } from '../../layout/appRadii';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { createInlineVisitReview } from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';

function CandidateHarness({
  initialSelectedCount = 0,
  themeOverride = theme,
  onSave = jest.fn(async () => undefined),
  onOpenSource = jest.fn(),
  containerWidth,
}: {
  readonly initialSelectedCount?: number;
  readonly themeOverride?: typeof theme;
  readonly onSave?: jest.Mock;
  readonly onOpenSource?: jest.Mock;
  readonly containerWidth?: number;
}) {
  const [state, setState] = useState(() => {
    let seq = 0;
    const saved = questions.slice(0, initialSelectedCount);
    const candidates = questions.slice(initialSelectedCount);
    return createInlineVisitReview(
      'candidate-card-owner',
      saved,
      candidates,
      [],
      () => `candidate-${++seq}`,
    );
  });
  return (
    <View style={containerWidth ? { width: containerWidth } : undefined}>
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={onSave}
        onOpenSource={onOpenSource}
        theme={themeOverride}
        isSaving={false}
      />
    </View>
  );
}

test('renders unified full-width candidate cards with independent evidence/edit actions and pill save CTA count', async () => {
  const onOpenSource = jest.fn();
  const onSave = jest.fn(async () => undefined);
  await render(
    <CandidateHarness onOpenSource={onOpenSource} onSave={onSave} />,
  );

  // Unified full-width card without side-column bullet or number badge.
  const card0 = screen.getByTestId('next-visit-question-0');
  expect(card0).toHaveStyle({ width: '100%' });
  expect(
    within(card0).queryByTestId('overview-visit-question-bullet', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(within(card0).queryByTestId('question-number-0')).toBeNull();

  // Question, rationale, evidence pill, edit action and check badge live inside one card.
  const preview = within(card0).getByTestId('next-visit-question-preview-0');
  const rationale = within(card0).getByTestId('visit-rationale-preview-0');
  expect(preview).toHaveTextContent(questions[0]!.questionText);
  expect(preview.props.allowFontScaling).not.toBe(false);
  expect(preview.props.numberOfLines).toBeUndefined();
  expect(rationale).toHaveTextContent(questions[0]!.rationale);
  expect(rationale.props.allowFontScaling).not.toBe(false);

  const footer = within(card0).getByTestId('visit-question-footer-0');
  const evidenceButton = within(footer).getByRole('button', {
    name: '근거 1개 보기',
  });
  const editButton = within(footer).getByRole('button', {
    name: '질문 1 세부 수정',
  });
  expect(editButton).toHaveTextContent('수정');
  expect(editButton.props.accessibilityState).toMatchObject({
    expanded: false,
    disabled: false,
  });

  // Save CTA is a full pill (capsule), disabled when 0 selected.
  const saveButton = screen.getByTestId('inline-visit-save');
  expect(saveButton).toHaveStyle({ borderRadius: appRadii.full });
  expect(saveButton).toBeDisabled();
  expect(screen.getByText('선택한 질문 저장')).toBeTruthy();

  // Tapping evidence opens the source without toggling selection.
  await fireEvent.press(evidenceButton);
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  expect(onOpenSource).toHaveBeenCalledWith(questions[0]!.citations[0]);
  expect(screen.getByTestId('inline-visit-select-0')).not.toBeChecked();
  expect(screen.getByTestId('inline-visit-save')).toBeDisabled();

  // Tapping "수정" opens shared PillTextInput editing without toggling selection.
  await fireEvent.press(editButton);
  expect(
    screen.getByTestId('next-visit-question-details-0').props.accessibilityState
      .expanded,
  ).toBe(true);
  expect(screen.getByTestId('next-visit-question-details-0')).toHaveTextContent(
    '완료',
  );
  expect(screen.getByTestId('next-visit-question-text-0-field')).toBeTruthy();
  expect(
    screen.getByTestId('next-visit-question-rationale-0-field'),
  ).toBeTruthy();
  expect(screen.getByTestId('inline-visit-select-0')).not.toBeChecked();

  // Close editor and toggle selection by tapping the card body.
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
  expect(screen.getByTestId('next-visit-question-details-0')).toHaveTextContent(
    '수정',
  );
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  expect(screen.getByTestId('inline-visit-select-0')).toBeChecked();
  expect(
    screen.getByTestId('inline-visit-select-0').props.accessibilityState
      .selected,
  ).toBe(true);
  expect(screen.getByText('선택한 질문 저장 (1)')).toBeTruthy();
  expect(screen.getByTestId('inline-visit-save')).toBeEnabled();

  // Select a second card and verify count updates to (2).
  await fireEvent.press(screen.getByTestId('inline-visit-select-1'));
  expect(screen.getByText('선택한 질문 저장 (2)')).toBeTruthy();

  // Tapping circular check badge toggles selection back off.
  await fireEvent.press(
    screen.getByTestId('inline-visit-check-badge-1', {
      includeHiddenElements: true,
    }),
  );
  expect(screen.getByTestId('inline-visit-select-1')).not.toBeChecked();
  expect(screen.getByText('선택한 질문 저장 (1)')).toBeTruthy();
});

test.each([
  ['light', false, 375],
  ['dark', true, 768],
] as const)(
  'applies %s theme selection feedback and supports %ipt width',
  async (_mode, isDark, width) => {
    const modeTheme = createNextVisitQuestionsTheme(isDark);
    await render(
      <CandidateHarness themeOverride={modeTheme} containerWidth={width} />,
    );
    const card = screen.getByTestId('next-visit-question-0');
    expect(StyleSheet.flatten(card.props.style)).toMatchObject({
      backgroundColor: modeTheme.colors.surface,
      borderColor: modeTheme.colors.border,
      width: '100%',
    });
    expect(
      StyleSheet.flatten(
        screen.getByTestId('inline-visit-check-circle-0', {
          includeHiddenElements: true,
        }).props.style,
      ),
    ).toMatchObject({
      borderRadius: appRadii.full,
      backgroundColor: modeTheme.colors.surface,
    });

    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
    expect(StyleSheet.flatten(card.props.style)).toMatchObject({
      backgroundColor: modeTheme.colors.accentSubtle,
      borderColor: modeTheme.colors.accent,
    });
    expect(
      StyleSheet.flatten(
        screen.getByTestId('inline-visit-check-circle-0', {
          includeHiddenElements: true,
        }).props.style,
      ),
    ).toMatchObject({
      backgroundColor: modeTheme.colors.accent,
      borderColor: modeTheme.colors.accent,
    });
    expect(
      StyleSheet.flatten(screen.getByTestId('inline-visit-save').props.style),
    ).toMatchObject({
      borderRadius: appRadii.full,
      backgroundColor: modeTheme.colors.accent,
    });
  },
);

test('preserves selection and edited draft across AppState inactive/background/active return', async () => {
  const listeners = new Set<
    (state: 'active' | 'inactive' | 'background') => void
  >();
  const spy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, handler) => {
      listeners.add(handler as never);
      return { remove: () => listeners.delete(handler as never) } as never;
    });
  const previous = AppState.currentState;
  try {
    await render(<CandidateHarness />);
    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
    await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
    await fireEvent.changeText(
      screen.getByTestId('next-visit-question-text-0'),
      '백그라운드 복귀 후에도 유지할 질문인가요?',
    );

    await act(async () => {
      AppState.currentState = 'inactive';
      listeners.forEach(fn => fn('inactive'));
      AppState.currentState = 'background';
      listeners.forEach(fn => fn('background'));
      AppState.currentState = 'active';
      listeners.forEach(fn => fn('active'));
    });

    expect(screen.getByTestId('inline-visit-select-0')).toBeChecked();
    expect(screen.getByTestId('next-visit-question-text-0')).toHaveDisplayValue(
      '백그라운드 복귀 후에도 유지할 질문인가요?',
    );
    expect(screen.getByText('선택한 질문 저장 (1)')).toBeTruthy();
  } finally {
    AppState.currentState = previous;
    spy.mockRestore();
  }
});
