import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { GeneratedReportContent } from '../../generatedReports/GeneratedReportContent';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';
import {
  flat,
  longParagraph,
  second,
  summary,
} from '../../ragConversation/testSupport/healthSummaryReadingFixtures';
import { OverviewSummaryArtifact } from './OverviewDocumentNotices';
import { OverviewReportDetailContext } from './OverviewReportNavigation';

test('dedicated saved Health Summary reuses Disease Possibility chrome without moving source authority', async () => {
  const onOpenSource = jest.fn();
  const template = possibilityReportTemplate();
  const fixture = (dedicated: boolean, failed = false) => (
    <OverviewReportDetailContext.Provider value={dedicated}>
      <View testID="probability-comparator">
        <GeneratedReportContent
          savedReader
          detail={{
            paragraphs: [],
            conversationPossibility: {
              title: template.title,
              sections: [
                {
                  title: template.sections[0],
                  content: 'Synthetic report body.',
                },
              ],
            },
          }}
        />
      </View>
      <OverviewSummaryArtifact
        testID="shared-reader-health-summary"
        summary={{
          result: summary(failed ? { savedSummary: { status: 'failed' } } : {}),
          onOpenSource,
          onLinkError: jest.fn(),
        }}
      />
    </OverviewReportDetailContext.Provider>
  );
  const ui = await render(fixture(true));
  const disease = within(
    screen.getByTestId('probability-comparator'),
  ).getByTestId('conversation-a2ui-card');
  const health = within(screen.getByTestId('health-summary-card'));
  const savedKey = health.getByTestId('conversation-a2ui-card');
  expect(flat(savedKey)).toEqual(flat(disease));
  expect(health.getByText(longParagraph).props.selectable).toBe(true);
  const citationID = 'shared-reader-health-summary-section-0-citation-1';
  expect(health.queryByTestId(citationID)).toBeNull();
  const sources = within(screen.getByTestId('rag-conversation-sources'));
  const citation = sources.getByTestId(citationID);
  expect(citation).toHaveProp('accessibilityRole', 'button');
  expect(onOpenSource).not.toHaveBeenCalled();
  await fireEvent.press(citation);
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  expect(onOpenSource).toHaveBeenCalledWith(second);

  await ui.rerender(fixture(false));
  expect(health.getByTestId('conversation-a2ui-card')).not.toHaveStyle({
    padding: 12,
  });
  expect(health.getAllByTestId('report-a2ui-reading-section')).toHaveLength(2);

  await ui.rerender(fixture(true, true));
  expect(health.queryByTestId('conversation-a2ui-card')).toBeNull();
  expect(health.getByText(longParagraph)).toBeVisible();
});
