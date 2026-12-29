import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { NextVisitQuestionsScreen } from '../NextVisitQuestionsScreen';
import { createInlineVisitReview } from '../inlineVisitReview';
import { reviewedChoice } from '../../storage/visitQuestionCopies';
import {
  appointment,
  makeProps,
  questions,
  theme,
} from '../testSupport/fixtures';

afterEach(() => jest.restoreAllMocks());

test('inline removal confirms saved question deletion once and a cancelled confirmation does not save', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const save = jest.fn(async () => {});
  function Card() {
    const [state, setState] = useState(() =>
      createInlineVisitReview('visit', questions.slice(0, 2), [], []),
    );
    return (
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={save}
        onOpenSource={() => {}}
        theme={theme}
        isSaving={false}
      />
    );
  }
  await render(<Card />);
  const submit = () => fireEvent.press(screen.getByTestId('inline-visit-save'));
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  await submit();
  expect(alert.mock.calls[0]?.[1]).toContain('공식 답변과 이력은 남아요');
  const cancelled = alert.mock.calls[0]?.[2];
  await act(async () => {
    cancelled?.find(button => button.style === 'cancel')?.onPress?.();
    cancelled?.find(button => button.style === 'destructive')?.onPress?.();
  });
  expect(save).not.toHaveBeenCalled();

  await submit();
  await submit();
  expect(alert).toHaveBeenCalledTimes(2);
  const confirm = alert.mock.calls[1]?.[2]?.find(
    button => button.style === 'destructive',
  );
  await act(async () => {
    confirm?.onPress?.();
    confirm?.onPress?.();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      questions: [questions[1]],
    }),
  );
});

test('standalone review saves a wording edit without confirming removal', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const save = jest.fn(async (_visit, edited, caveats) => ({
    questions: edited,
    caveats,
    memoryStatus: 'saved' as const,
  }));
  const props = makeProps({
    savedQuestions: {
      status: 'ready',
      appointmentId: appointment.id,
      questions,
      caveats: [],
    },
    onSaveReviewedQuestions: save,
  });
  await render(<NextVisitQuestionsScreen {...props} />);
  await fireEvent.press(screen.getByTestId('next-visit-saved-edit'));
  await fireEvent.changeText(
    screen.getByTestId('next-visit-question-text-0'),
    '수정한 합성 질문?',
  );
  await fireEvent.press(screen.getByTestId('next-visit-review-save'));
  expect(alert).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledTimes(1);
});

test('standalone review confirms only the deletion for the current saved draft', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const save = jest.fn(async (_visit, reviewed, caveats) => ({
    questions: reviewed,
    caveats,
    memoryStatus: 'saved' as const,
  }));
  const props = makeProps({
    savedQuestions: {
      status: 'ready',
      appointmentId: appointment.id,
      questions,
      caveats: [],
    },
    onSaveReviewedQuestions: save,
  });
  await render(<NextVisitQuestionsScreen {...props} />);
  await fireEvent.press(screen.getByTestId('next-visit-saved-edit'));
  await fireEvent.press(screen.getByTestId('next-visit-question-details-0'));
  await fireEvent.press(screen.getByTestId('next-visit-question-remove-0'));
  const submit = () =>
    fireEvent.press(screen.getByTestId('next-visit-review-save'));
  await submit();
  await act(async () => {
    alert.mock.calls[0]?.[2]
      ?.find(button => button.style === 'cancel')
      ?.onPress?.();
  });
  expect(save).not.toHaveBeenCalled();
  await submit();
  const confirm = alert.mock.calls[1]?.[2]?.find(
    button => button.style === 'destructive',
  );
  expect(confirm?.text).toBe('삭제하고 저장');
  expect(save).not.toHaveBeenCalled();
  await act(async () => {
    confirm?.onPress?.();
    confirm?.onPress?.();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]?.[1]).toEqual(questions.slice(1));
});

test('inline removal does not show skipped alert when onSave returns false', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const save = jest.fn(async selection => {
    const choice = reviewedChoice(selection.expectedSavedQuestions);
    if (choice) choice.skipped = 2;
    return false;
  });
  function Card() {
    const [state, setState] = useState(() =>
      createInlineVisitReview('visit', questions.slice(0, 2), [], []),
    );
    return (
      <InlineVisitQuestionCard
        state={state}
        onChange={setState}
        onSave={save}
        onOpenSource={() => {}}
        theme={theme}
        isSaving={false}
      />
    );
  }
  await render(<Card />);
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  await fireEvent.press(screen.getByTestId('inline-visit-save'));
  expect(alert).toHaveBeenCalledTimes(1);
  const confirm = alert.mock.calls[0]?.[2]?.find(
    button => button.style === 'destructive',
  );
  await act(async () => {
    confirm?.onPress?.();
  });
  expect(save).toHaveBeenCalledTimes(1);
  // No second skipped-answer alert when onSave reported a non-committed failure.
  expect(alert).toHaveBeenCalledTimes(1);
});
