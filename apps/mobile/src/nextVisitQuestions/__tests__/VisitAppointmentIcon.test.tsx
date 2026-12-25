import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { VisitAppointmentCard } from '../VisitContextCards';
import {
  createInlineVisitReview,
  inlineReviewToggle,
} from '../inlineVisitReview';
import { appointment, questions, theme } from '../testSupport/fixtures';

jest.mock('../../layout/AppSymbol', () => {
  const { View: SymbolHost } = jest.requireActual('react-native');
  return {
    AppSymbol: ({ name }: { name: string }) => (
      <SymbolHost testID={`legacy-symbol-${name}`} />
    ),
  };
});

test.each([
  ['compact', 320],
  ['Duo', 620],
] as const)(
  'omits appointment decoration in the %s inline result and saves the selected question',
  async (_layout, width) => {
    const onSave = jest.fn(async () => undefined);
    await render(
      <View style={{ width }}>
        <InlineVisitQuestionCard
          state={inlineReviewToggle(
            createInlineVisitReview(
              'fixture-turn',
              [],
              [questions[0]!],
              [],
              () => 'fixture-question',
            ),
            'fixture-question',
          )}
          onChange={jest.fn()}
          onSave={onSave}
          onOpenSource={jest.fn()}
          theme={theme}
          isSaving={false}
        />
      </View>,
    );
    expect(
      screen.queryByTestId('next-visit-appointment-icon', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    expect(screen.queryByText(appointment.clinicLabel!)).toBeNull();
    await fireEvent.press(screen.getByTestId('inline-visit-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        questions: [{ ...questions[0]!, identity: { id: 'fixture-question' } }],
      }),
    );
  },
);

test('uses the same single leading calendar on the standalone card', async () => {
  await render(
    <VisitAppointmentCard appointment={appointment} theme={theme} />,
  );
  const slot = screen.getByTestId('next-visit-appointment-icon', {
    includeHiddenElements: true,
  });
  expect(
    within(slot).getByTestId('next-visit-appointment-calendar', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  expect(
    screen.getAllByTestId('next-visit-appointment-calendar', {
      includeHiddenElements: true,
    }),
  ).toHaveLength(1);
});
