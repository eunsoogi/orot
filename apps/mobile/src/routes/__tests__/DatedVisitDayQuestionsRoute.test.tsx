import { AppState } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { savedOverviewQuestions } from '../../../test-helpers/overviewFixtures';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  appointment,
  fixture,
} from '../overview/testSupport/visitDayQuestionsFixture';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
beforeEach(() => {
  AppState.currentState = 'active';
});

const scheduledStart = Date.parse(appointment.effectiveAt);

test('reads the labeled visit in saved order and refreshes after a source deletion', async () => {
  const f = fixture();
  f.runtime.visitDayExpectedStarts.set('route', scheduledStart);
  f.runtime.list.mockResolvedValue([
    { ...appointment, id: 'other' },
    appointment,
  ]);
  f.load.mockResolvedValue(
    savedOverviewQuestions('visit', [
      'Synthetic question',
      'Second saved question',
    ]),
  );
  await render(f.view());
  const questions = await screen.findAllByTestId(/^visit-day-question-/);
  expect(questions).toHaveLength(2);
  expect(questions[0]).toHaveTextContent('Synthetic question');
  expect(questions[1]).toHaveTextContent('Second saved question');
  expect(f.load).toHaveBeenCalledTimes(1);
  expect(f.load).toHaveBeenCalledWith('visit');
  f.load.mockResolvedValue(savedOverviewQuestions('visit'));
  await act(() => notifyLocalSourceDeleted());
  expect(screen.queryByText('Synthetic question')).toBeNull();
  expect(
    await screen.findByText(/이 진료에 저장한 질문이 아직 없어요/),
  ).toBeTruthy();
});

test.each(['removed', 'rescheduled'] as const)(
  'never reads another visit after the dated target was %s',
  async change => {
    const f = fixture();
    f.runtime.visitDayExpectedStarts.set('route', scheduledStart);
    const otherVisit = { ...appointment, id: 'other' };
    f.runtime.list.mockResolvedValue(
      change === 'removed'
        ? [otherVisit]
        : [
            otherVisit,
            {
              ...appointment,
              status: 'rescheduled',
              effectiveAt: '2035-06-09T00:00:00Z',
            },
          ],
    );
    await render(f.view());
    expect(await screen.findByTestId('visit-day-questions-retry')).toBeTruthy();
    expect(f.load).not.toHaveBeenCalled();
  },
);
