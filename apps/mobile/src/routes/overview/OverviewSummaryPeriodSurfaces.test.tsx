// The look-up period is removed only from At a Glance. Surfaces outside it
// keep the line, and the Daily Summary keeps its own target date, which is not
// a look-up period. Synthetic data only.
import { render, screen } from '@testing-library/react-native';
import { HealthSummaryCard } from '../../ragConversation/HealthSummaryCard';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import { formatDateTime } from '../../i18n';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';

test('the look-up period stays on summary surfaces outside At a Glance', async () => {
  const result: HealthSummaryResult = {
    reference: {
      summaryId: 'synthetic',
      window: {
        fromInclusive: '2026-10-01',
        toExclusive: '2026-10-02',
        timeZone: 'UTC',
      },
    },
    analysis: { hypotheses: [] },
  };
  // Conversation and the saved archive reader both keep their period line.
  for (const presentation of ['conversation', 'reader'] as const) {
    const view = await render(
      <HealthSummaryCard
        result={result}
        presentation={presentation}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    expect(screen.getByTestId('health-summary-period')).toHaveTextContent(
      '2026-10-01 이상 · 2026-10-02 미만 (UTC)',
    );
    await view.unmount();
  }
});

test.each(['2026-10-03T18:30:00Z', '2026-10-02'])(
  'the Daily Summary only labels the saved generation instant: %s',
  async reportDate => {
    const view = await render(
      <OverviewArtifactWidget
        intent="daily-report"
        state={{
          status: 'settled',
          artifact: {
            report: {
              title: '합성 일일 요약',
              sections: [{ title: '합성 섹션', content: '합성 본문' }],
            },
            reportDate,
          },
        }}
        onCreate={jest.fn()}
      />,
    );
    const heading = screen.getByTestId(
      'overview-artifact-daily-report-heading',
    );
    const generationInstant = formatDateTime(new Date('2026-10-03T18:30:00Z'));
    if (reportDate.includes('T')) {
      expect(heading).toHaveTextContent(generationInstant, { exact: false });
    } else {
      expect(heading).toHaveTextContent('일일 요약');
      expect(heading).not.toHaveTextContent('10/2', { exact: false });
    }
    expect(screen.queryByTestId('health-summary-period')).toBeNull();
    await view.unmount();
  },
);
