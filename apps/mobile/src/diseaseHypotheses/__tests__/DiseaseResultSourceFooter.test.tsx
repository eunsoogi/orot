import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { DiseaseHypothesesScreenOutput } from '../DiseaseHypothesesScreenOutput';
import { getDiseaseHypothesisCopy } from '../copy';
import { hypothesis, reference } from '../testSupport/taskTestSupport';

test('a historical result keeps each clinical source group outside its card and opens the exact reference', async () => {
  const contrary = { ...reference, evidenceId: 'synthetic-contrary' };
  const open = jest.fn();
  const copy = getDiseaseHypothesisCopy();
  await render(
    <DiseaseHypothesesScreenOutput
      state={{
        status: 'result',
        value: { hypotheses: [hypothesis({ contraryEvidence: [contrary] })] },
      }}
      onOpenSource={open}
      preview=""
      lastOperation="assessment"
      hasSharedCancel
      onCancel={jest.fn()}
    />,
  );
  const card = screen.getByTestId('disease-hypotheses-result-card');
  await waitFor(() =>
    expect(within(card).getByText(/검토할 수 있어요/)).toBeVisible(),
  );
  expect(within(card).queryByTestId('rag-conversation-sources')).toBeNull();
  expect(within(card).queryByText(copy.supporting)).toBeNull();
  expect(screen.getByText(copy.supporting)).toBeVisible();
  expect(screen.getByText(copy.contrary)).toBeVisible();
  const rows = screen.getAllByTestId('rag-conversation-sources');
  expect(rows).toHaveLength(2);
  await fireEvent.press(within(rows[0]!).getByRole('button'));
  await fireEvent.press(within(rows[1]!).getByRole('button'));
  expect(open.mock.calls).toEqual([[reference], [contrary]]);
});
