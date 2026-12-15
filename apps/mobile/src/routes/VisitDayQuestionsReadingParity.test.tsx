import { render, screen, within } from '@testing-library/react-native';
import { appointment } from '../agent/visitQuestions/testSupport/persistenceFixtures';
import type { RestoredSavedVisitQuestions } from '../aiFeatures/integration/savedVisitQuestionTypes';
import { VisitDayQuestionsContent } from './VisitDayQuestionsContent';

jest.mock('../ragConversation/ManualVisitRecords', () => ({
  ManualVisitRecords: () => null,
}));

test.each(['standalone', 'overview'] as const)(
  'saved Visit %s uses the same read-only question rows without changing date groups',
  async presentation => {
    const currentId = 'synthetic-current';
    const earlierId = 'synthetic-earlier';
    const saved: RestoredSavedVisitQuestions = {
      appointmentId: appointment.id,
      questions: [currentId, earlierId].map((id, position) => ({
        identity: { id, expectedRevision: 'saved' },
        questionText: id,
        rationale: `합성 이유 ${position + 1}`,
        priority: 'routine',
        position,
        citations: [],
      })),
      savedAppointmentDates: new Map([
        [currentId, appointment.effectiveAt],
        [earlierId, '2001-02-03T12:00:00.000Z'],
      ]),
      caveats: [],
      restorationNotice: '',
    };
    await render(
      <VisitDayQuestionsContent
        appointment={appointment}
        saved={saved}
        presentation={presentation}
      />,
    );
    for (const [group, id, rationale] of [
      ['current', currentId, '합성 이유 1'],
      ['historical', earlierId, '합성 이유 2'],
    ] as const) {
      const section = within(
        screen.getByTestId(`visit-day-${group}-questions`),
      );
      const card = within(section.getByTestId('next-visit-question-0'));
      expect(card.getByTestId(`visit-day-question-${id}`)).toHaveTextContent(
        id,
      );
      expect(card.getByTestId('visit-rationale-preview-0')).toHaveTextContent(
        rationale,
      );
      expect(card.queryByRole('button')).toBeNull();
    }
  },
);
