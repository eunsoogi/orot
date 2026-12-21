import { fireEvent, render, screen } from '@testing-library/react-native';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { QuestionCard } from '../QuestionCard';
import { createQuestionCardStyles } from '../questionCardStyles';
import { createInlineVisitReview } from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';

function expectHeadingOrder(expected: readonly string[]) {
  const heading = screen.getByTestId('visit-question-heading-0');
  const rendered = JSON.stringify(screen.toJSON());
  const positions = expected.map(id => {
    expect(heading).toContainElement(screen.getByTestId(id));
    const position = rendered.indexOf(`"testID":"${id}"`);
    expect(position).toBeGreaterThan(-1);
    return position;
  });
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}

/** Component contracts prove unified card layout, touch targets and edit controls. */
test('renders full-width unified candidate cards without side columns while preserving touch targets and edit controls', async () => {
  let sequence = 0;
  const state = createInlineVisitReview(
    'synthetic-spacing',
    [],
    questions,
    [],
    () => `synthetic-${++sequence}`,
  );
  await render(
    <InlineVisitQuestionCard
      state={state}
      onChange={jest.fn()}
      onSave={jest.fn()}
      onOpenSource={jest.fn()}
      theme={theme}
      isSaving={false}
    />,
  );
  expect(screen.getByTestId('inline-visit-review')).toHaveStyle({ gap: 8 });
  expect(screen.queryByTestId('question-number-0')).toBeNull();
  expect(
    screen.queryByTestId('overview-visit-question-bullet', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(screen.getByTestId('next-visit-question-preview-0')).toHaveTextContent(
    questions[0]!.questionText,
  );
  expect(screen.getByTestId('visit-rationale-preview-0')).toHaveTextContent(
    questions[0]!.rationale,
  );
  expect(screen.getByTestId('next-visit-question-0')).toHaveStyle({
    width: '100%',
    padding: 16,
  });
  expect(screen.getByTestId('next-visit-question-details-0')).toHaveStyle({
    minWidth: 44,
    minHeight: 44,
  });
  expect(
    screen.getByTestId('inline-visit-check-badge-0', {
      includeHiddenElements: true,
    }),
  ).toHaveStyle({
    minWidth: 44,
    minHeight: 44,
  });
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
  expect(screen.getByTestId('next-visit-question-text-0')).toHaveStyle({
    minHeight: 44,
    fontSize: 16,
  });
  expect(screen.getByTestId('next-visit-question-text-0').props.multiline).toBe(
    true,
  );
  expect(screen.getByTestId('next-visit-question-text-0').props.value).toBe(
    questions[0]!.questionText,
  );
  expect(
    screen.getByTestId('next-visit-question-rationale-0').props.scrollEnabled,
  ).toBe(false);
  expect(
    screen.getByTestId('next-visit-question-text-0').props.scrollEnabled,
  ).toBe(false);
});

test('keeps the standalone question card padding unchanged', async () => {
  await render(
    <QuestionCard
      question={questions[0]!}
      index={0}
      count={1}
      editable
      disabled={false}
      theme={theme}
      onUpdate={jest.fn()}
      onMove={jest.fn()}
      onRemove={jest.fn()}
      onOpenSource={jest.fn()}
    />,
  );
  expect(screen.getByTestId('next-visit-question-0')).toHaveStyle({
    paddingHorizontal: 12,
    paddingVertical: 12,
  });
});

test('keeps long editable questions untruncated without a nested scroll owner', async () => {
  const wording = '합성 긴 질문의 전체 문장을 화면에서 확인해요. '.repeat(50);
  await render(
    <QuestionCard
      question={{ ...questions[0]!, questionText: wording }}
      index={0}
      count={1}
      editable
      disabled={false}
      theme={theme}
      onUpdate={jest.fn()}
      onMove={jest.fn()}
      onRemove={jest.fn()}
      onOpenSource={jest.fn()}
    />,
  );
  const input = screen.getByTestId('next-visit-question-text-0');
  expect(input.props.value).toBe(wording);
  expect(input.props.multiline).toBe(true);
  expect(input.props.scrollEnabled).toBe(false);
  expect(input.props.numberOfLines).toBeUndefined();
  expect(createQuestionCardStyles(theme).questionInput).not.toHaveProperty(
    'height',
  );
  expect(createQuestionCardStyles(theme).questionInput).not.toHaveProperty(
    'maxHeight',
  );
});

test('restored read-only questions keep the badge and wrapping text without invented actions', async () => {
  const wording = '복원된 합성 질문 전체를 확인해요. '.repeat(25);
  await render(
    <QuestionCard
      question={{ ...questions[0]!, questionText: wording }}
      index={0}
      count={1}
      compact
      readOnlyArchive
      editable={false}
      disabled={false}
      theme={theme}
      onUpdate={jest.fn()}
      onMove={jest.fn()}
      onRemove={jest.fn()}
      onOpenSource={jest.fn()}
    />,
  );
  const expected = ['question-number-0', 'next-visit-saved-question-text-0'];
  expectHeadingOrder(expected);
  expect(screen.getByTestId(expected[1]!).props.numberOfLines).toBeUndefined();
  expect(screen.queryByTestId('inline-visit-select-0')).toBeNull();
  expect(screen.queryByTestId('next-visit-question-details-0')).toBeNull();
});
