import '../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { NextVisitQuestionsProbe } from '../e2e/nextVisitQuestionsProbe';
import { retainedVisitObservationEnabled } from '../e2e/retainedVisitObservation';

test('the retained observation screen requires its explicit launch flag', () => {
  expect(retainedVisitObservationEnabled({})).toBe(false);
  expect(
    retainedVisitObservationEnabled({
      OROT_TEST_RETAINED_VISIT_OBSERVATION: 'NO',
    }),
  ).toBe(false);
  expect(
    retainedVisitObservationEnabled({
      OROT_TEST_RETAINED_VISIT_OBSERVATION: 'YES',
    }),
  ).toBe(true);
});

test('the retained native probe opens the editor, completes generation and saves the reviewed draft', async () => {
  await render(<NextVisitQuestionsProbe />);
  await fireEvent.press(screen.getByTestId('next-visit-probe-close-tools'));
  await fireEvent.press(await screen.findByTestId('next-visit-generate'));
  await fireEvent.press(screen.getByTestId('next-visit-probe-tools'));
  await fireEvent.press(
    await screen.findByTestId('next-visit-probe-complete-generation'),
  );
  const input = await screen.findByTestId('next-visit-question-text-2');
  await fireEvent.changeText(input, '수정한 질문?');
  await fireEvent.press(screen.getByTestId('next-visit-review-save'));
  await waitFor(() => expect(screen.getByText('수정한 질문?')).toBeTruthy());
  expect(screen.getByTestId('next-visit-save-message')).toBeTruthy();
});

test('the probe keeps one tools control and one tools modal while both routes stay mounted', async () => {
  await render(<NextVisitQuestionsProbe />);
  // The native stack keeps the covered home route mounted, so hidden elements count too.
  const mounted = (id: string) =>
    screen.queryAllByTestId(id, { includeHiddenElements: true });
  expect(mounted('next-visit-probe-home')).toHaveLength(1);
  expect(mounted('next-visit-probe-tools')).toHaveLength(1);
  // A second modal presented at the same time never reports its dismissal and can cover the screen.
  expect(mounted('next-visit-probe-close-tools')).toHaveLength(1);
  await fireEvent.press(screen.getByTestId('next-visit-probe-close-tools'));
  expect(mounted('next-visit-probe-close-tools')).toHaveLength(0);
  expect(mounted('next-visit-probe-tools')).toHaveLength(1);
});
