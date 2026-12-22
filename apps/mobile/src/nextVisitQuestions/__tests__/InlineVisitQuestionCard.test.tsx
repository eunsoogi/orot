import { useState } from 'react';
import { citationButtonLabel } from '../documentCitation';
import { t } from '../../i18n';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { createInlineVisitReview } from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';

test('selects and edits a candidate without dropping the saved question', async () => {
  const onSave = jest.fn(async () => undefined);
  function Example() {
    const [state, setState] = useState(() =>
      createInlineVisitReview(
        'session-a:turn-a',
        [questions[0]!],
        [questions[1]!],
        [],
        () => 'new-question',
      ),
    );
    return (
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={onSave}
        onOpenSource={() => undefined}
        theme={theme}
        isSaving={false}
      />
    );
  }
  await render(<Example />);
  await fireEvent.press(screen.getByTestId('inline-visit-select-1'));
  await fireEvent.press(screen.getByTestId('next-visit-question-details-1'));
  await fireEvent.changeText(
    screen.getByTestId('next-visit-question-text-1'),
    '수정한 질문을 확인할까요?',
  );
  await fireEvent.press(screen.getByTestId('inline-visit-save'));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      questions: [
        expect.objectContaining({ identity: questions[0]!.identity }),
        expect.objectContaining({
          identity: { id: 'new-question' },
          questionText: '수정한 질문을 확인할까요?',
        }),
      ],
      expectedSavedQuestions: [{ id: 'fixture-1', revision: 'revision-1' }],
    }),
  );
});

test('does not save or claim success when no question is selected', async () => {
  const onSave = jest.fn(async () => undefined);
  function Example() {
    const [state, setState] = useState(() =>
      createInlineVisitReview(
        'session-a:turn-a',
        [],
        [questions[0]!],
        [],
        () => 'new-question',
      ),
    );
    return (
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={onSave}
        onOpenSource={() => undefined}
        theme={theme}
        isSaving={false}
      />
    );
  }
  await render(<Example />);
  expect(
    screen.getByTestId('inline-visit-save').props.accessibilityState.disabled,
  ).toBe(true);
  await fireEvent.press(screen.getByTestId('inline-visit-save'));
  expect(onSave).not.toHaveBeenCalled();
});

test('uses one save checkbox per question and keeps importance a separate edit action', async () => {
  const onSave = jest.fn(async () => undefined);
  function Example() {
    const [state, setState] = useState(() =>
      createInlineVisitReview(
        'selection-owner',
        [],
        [{ ...questions[0]!, priority: 'important' }],
        [],
        () => 'candidate',
      ),
    );
    return (
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={onSave}
        onOpenSource={() => undefined}
        theme={theme}
        isSaving={false}
      />
    );
  }
  await render(<Example />);
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(
    screen.getByRole('checkbox', { name: '질문 1 저장 선택' }),
  ).not.toBeChecked();
  expect(screen.getByTestId('inline-visit-save')).toBeDisabled();
  expect(screen.getByText('선택한 질문 저장')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(
    screen.getByTestId('next-visit-question-priority-0').props
      .accessibilityState.selected,
  ).toBe(true);
  await fireEvent.press(screen.getByTestId('next-visit-question-priority-0'));
  expect(screen.getByTestId('inline-visit-select-0')).not.toBeChecked();
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  expect(screen.getByText('선택한 질문 저장 (1)')).toBeTruthy();
  expect(screen.getByTestId('inline-visit-save')).not.toBeDisabled();
  await fireEvent.press(screen.getByTestId('inline-visit-save'));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      questions: [expect.objectContaining({ priority: 'routine' })],
    }),
  );
});

test('locks selection and edits during save while keeping source controls available afterward', async () => {
  const onChange = jest.fn();
  const onOpenSource = jest.fn();
  const state = createInlineVisitReview(
    'saving-owner',
    [questions[0]!],
    [],
    [],
  );
  const props = {
    state,
    onChange,
    onSave: jest.fn(async () => undefined),
    onOpenSource,
    theme,
  };
  const view = await render(<InlineVisitQuestionCard {...props} isSaving />);
  expect(screen.getByTestId('inline-visit-select-0')).toBeDisabled();
  expect(screen.getByTestId('next-visit-question-details-0')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  expect(onChange).not.toHaveBeenCalled();
  const source = () => screen.getByTestId('next-visit-source-0-0');
  expect(source()).toBeDisabled();
  await fireEvent.press(source());
  expect(onOpenSource).not.toHaveBeenCalled();
  await view.rerender(<InlineVisitQuestionCard {...props} isSaving={false} />);
  expect(screen.getByTestId('inline-visit-select-0')).toBeChecked();
  expect(source()).toBeEnabled();
  expect(
    within(screen.getByTestId('next-visit-question-0')).getByTestId(
      'next-visit-source-0-0',
    ),
  ).toBeEnabled();
  await fireEvent.press(source());
  expect(onOpenSource).toHaveBeenCalledWith(questions[0]!.citations[0]);
});

test('omits the inline heading and generation details while keeping save failures visible', async () => {
  const state = createInlineVisitReview(
    'details-owner',
    [],
    [questions[0]!],
    ['public_search_not_retained'],
    () => 'candidate',
  );
  await render(
    <InlineVisitQuestionCard
      state={state}
      onChange={jest.fn()}
      onSave={jest.fn()}
      onOpenSource={jest.fn()}
      theme={theme}
      isSaving={false}
      saveMessage="저장 실패"
    />,
  );
  expect(screen.queryByText('새 질문')).toBeNull();
  expect(screen.queryByText('질문 1')).toBeNull();
  expect(screen.getByText(questions[0]!.questionText)).toBeTruthy();
  expect(screen.queryByTestId('next-visit-caveats')).toBeNull();
  expect(
    screen.queryByTestId('next-visit-caveat-public_search_not_retained'),
  ).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('저장 실패');
  expect(screen.queryByText('진료에서 물어볼 질문')).toBeNull();
  expect(screen.queryByText('질문 생성 정보')).toBeNull();
});

test('shows two citations and shared overflow inside the unified Overview candidate card', async () => {
  const question = questions[0]!;
  const citations = [0, 1, 2].map(index => ({
    ...question.citations[0]!,
    sourceId: `synthetic-visit-source-${index}`,
    evidenceId: `synthetic-visit-evidence-${index}`,
  }));
  const state = createInlineVisitReview(
    'overview-evidence',
    [{ ...question, citations }],
    [],
    [],
  );
  const onOpenSource = jest.fn();
  await render(
    <InlineVisitQuestionCard
      state={state}
      presentation="overview-widget"
      theme={theme}
      isSaving={false}
      onChange={jest.fn()}
      onSave={jest.fn(async () => undefined)}
      onOpenSource={onOpenSource}
    />,
  );
  const group = within(screen.getByTestId('next-visit-sources-0'));
  expect(
    group.getByRole('button', { name: citationButtonLabel(citations, 0) }),
  ).toBeEnabled();
  expect(group.getByTestId('next-visit-source-0-0')).toBeEnabled();
  expect(group.getByTestId('next-visit-source-0-1')).toBeEnabled();
  expect(group.queryByTestId('next-visit-source-0-2')).toBeNull();
  await fireEvent.press(
    group.getByRole('button', {
      name: t('ragConversation.conversation.moreEvidence', { count: 1 }),
    }),
  );
  await fireEvent.press(group.getByTestId('next-visit-source-0-2'));
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  expect(onOpenSource).toHaveBeenCalledWith(citations[2]);
});
