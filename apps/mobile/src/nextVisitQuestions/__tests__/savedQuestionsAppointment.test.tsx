import { fireEvent, render, screen } from '@testing-library/react-native';
import { savedVisitQuestionLoadFailure } from '../../aiFeatures/integration/savedVisitQuestionFailure';
import { NextVisitQuestionsScreen } from '../NextVisitQuestionsScreen';
import { appointment, makeProps } from '../testSupport/fixtures';

test('keeps saved-list errors scoped to the appointment that failed to load', async () => {
  const props = makeProps({
    savedQuestions: {
      status: 'error',
      appointmentId: appointment.id,
      questions: [],
      message: '합성 예약 A의 목록 조회 오류',
    },
  });
  const { rerender } = await render(<NextVisitQuestionsScreen {...props} />);
  expect(screen.getByTestId('next-visit-saved-error')).toBeTruthy();

  const nextAppointment = { ...appointment, id: 'synthetic-appointment-2' };
  // Keep the previous visit's failure while the next visit is still loading.
  await rerender(
    <NextVisitQuestionsScreen
      {...props}
      appointment={{ status: 'ready', appointment: nextAppointment }}
    />,
  );

  expect(screen.getByTestId('next-visit-saved-loading')).toBeTruthy();
  expect(screen.queryByTestId('next-visit-saved-error')).toBeNull();
  expect(screen.queryByTestId('next-visit-saved-retry')).toBeNull();

  const nextErrorMessage = '합성 예약 B의 목록 조회 오류';
  await rerender(
    <NextVisitQuestionsScreen
      {...props}
      appointment={{ status: 'ready', appointment: nextAppointment }}
      savedQuestions={{
        status: 'error',
        appointmentId: nextAppointment.id,
        questions: [],
        message: nextErrorMessage,
      }}
    />,
  );

  expect(screen.getByTestId('next-visit-saved-error')).toBeTruthy();
  expect(screen.getByText(nextErrorMessage)).toBeTruthy();
  expect(screen.getByTestId('next-visit-saved-retry')).toBeTruthy();
});

test('the saved list asks for an update instead of retrying an unsupported format', async () => {
  const retry = jest.fn();
  await render(
    <NextVisitQuestionsScreen
      {...makeProps({
        onRetrySavedQuestions: retry,
        savedQuestions: savedVisitQuestionLoadFailure(
          appointment.id,
          'unsupported_saved_question_format',
        ),
      })}
    />,
  );
  expect(screen.getByTestId('next-visit-saved-error')).toHaveTextContent(
    /오롯을 업데이트/,
  );
  expect(screen.queryByTestId('next-visit-saved-retry')).toBeNull();
  expect(retry).not.toHaveBeenCalled();
});

test('the saved list still invokes its retry callback for a transient read error', async () => {
  const retry = jest.fn();
  await render(
    <NextVisitQuestionsScreen
      {...makeProps({
        onRetrySavedQuestions: retry,
        savedQuestions: savedVisitQuestionLoadFailure(
          appointment.id,
          'storage_read_failed',
        ),
      })}
    />,
  );
  await fireEvent.press(screen.getByTestId('next-visit-saved-retry'));
  expect(retry).toHaveBeenCalledTimes(1);
});
