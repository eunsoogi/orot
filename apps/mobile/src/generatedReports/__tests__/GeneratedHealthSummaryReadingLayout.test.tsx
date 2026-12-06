import { render } from '@testing-library/react-native';
import { GeneratedReportContent } from '../GeneratedReportContent';

/** A saved Health Record Summary uses its reading layout; a saved Disease
 * Possibility analysis shown through the same sections keeps the shared look. */
test('only a saved Health Record Summary uses the summary reading layout', async () => {
  const hypothesis = {
    title: 'Synthetic section',
    summary: 'Synthetic section body',
    uncertainty: '',
    missingData: [],
    supportingEvidence: [],
    contraryEvidence: [],
  };
  const ui = await render(
    <GeneratedReportContent
      detail={{
        paragraphs: [],
        analysis: {
          presentation: 'symptom_summary',
          hypotheses: [hypothesis, { ...hypothesis, title: 'Second' }],
        },
      }}
    />,
  );
  expect(ui.getAllByTestId('report-a2ui-reading-section')).toHaveLength(2);
  expect(ui.getByTestId('conversation-a2ui-card')).not.toHaveStyle({
    padding: 12,
  });

  await ui.rerender(
    <GeneratedReportContent
      detail={{
        paragraphs: [],
        analysis: {
          hypotheses: [hypothesis, { ...hypothesis, title: 'Second' }],
        },
      }}
    />,
  );
  expect(ui.queryAllByTestId('report-a2ui-reading-section')).toHaveLength(0);
  expect(ui.getByTestId('conversation-a2ui-card')).toHaveStyle({
    padding: 12,
  });
});
