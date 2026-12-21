import { render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportGridCard } from './OverviewReportGridCard';

test('owned possibility aligns status and CTA with its neighboring Daily Summary', async () => {
  await render(
    <>
      <OverviewReportGridCard testID="possibility-card" width="100%">
        <OverviewPossibilityArtifact
          artifact={{ state: 'empty', canCreate: true, create: jest.fn() }}
        />
      </OverviewReportGridCard>
      <OverviewReportGridCard testID="daily-card" width="100%">
        <OverviewArtifactWidget
          intent="daily-report"
          state={{ status: 'empty' }}
          onCreate={jest.fn()}
        />
      </OverviewReportGridCard>
    </>,
  );
  const possibility = screen.getByTestId('overview-possibility-artifact');
  const daily = screen.getByTestId('overview-artifact-daily-report');
  expect(possibility).toHaveStyle({ gap: 12, minWidth: 0 });
  expect(daily).toHaveStyle({ gap: 12, minWidth: 0 });
  const possibilityCaption = screen.getByText(/아직 저장된 질병 가능성/);
  const dailyCaption = screen.getByText(t('overview.widget.daily.empty'));
  expect(possibilityCaption.props.style).toEqual(dailyCaption.props.style);
});
