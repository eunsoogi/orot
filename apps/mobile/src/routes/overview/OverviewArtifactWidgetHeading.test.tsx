import { render, screen, within } from '@testing-library/react-native';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { appColors } from '../../layout/appColors';
import { overviewMetricStyles } from './overviewMetricStyles';

test.each([
  ['visit-questions', '진료 질문', 'checklist'],
  ['daily-report', '일일 요약', 'calendar'],
  ['possibilities', '질병 가능성', 'doc.text.magnifyingglass'],
  ['health-summary', '건강 기록 요약', 'heart.text.square'],
] as const)(
  'uses the chart title geometry for %s',
  async (intent, title, symbol) => {
    await render(
      <OverviewArtifactWidget
        intent={intent}
        state={{ status: 'empty' }}
        onCreate={jest.fn()}
      />,
    );
    const row = screen.getByTestId(`overview-artifact-${intent}-heading`);
    expect(row).toHaveStyle(overviewMetricStyles.metricHeading);
    expect(within(row).getByRole('header', { name: title })).toHaveStyle(
      overviewMetricStyles.widgetTitle,
    );
    const icon = within(row).getByTestId(
      `overview-artifact-${intent}-heading-icon`,
    );
    expect(icon).toHaveStyle(overviewMetricStyles.metricIcon);
    expect(icon.children[0]).toHaveProp('symbolName', symbol);
    expect(icon.children[0]).toHaveProp('tintColor', appColors.secondary);
  },
);
