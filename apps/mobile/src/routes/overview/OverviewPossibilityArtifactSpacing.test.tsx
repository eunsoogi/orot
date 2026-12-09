import { render, screen } from '@testing-library/react-native';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { OverviewReportGridCard } from './OverviewReportGridCard';

test('owned possibility aligns status and CTA with its neighboring health summary', async () => {
  await render(
    <>
      <OverviewReportGridCard testID="possibility-card" width="100%">
        <OverviewPossibilityArtifact
          artifact={{ state: 'empty', canCreate: true, create: jest.fn() }}
        />
      </OverviewReportGridCard>
      <OverviewReportGridCard testID="summary-card" width="100%">
        <OverviewArtifactWidget
          intent="health-summary"
          state={{ status: 'empty' }}
          onCreate={jest.fn()}
        />
      </OverviewReportGridCard>
    </>,
  );
  const possibility = screen.getByTestId('overview-possibility-artifact');
  const summary = screen.getByTestId('overview-artifact-health-summary');
  expect(possibility).toHaveStyle({ gap: 12, minWidth: 0 });
  expect(summary).toHaveStyle({ gap: 12, minWidth: 0 });
  const possibilityCaption = screen.getByText(/아직 저장된 질병 가능성/);
  const summaryCaption = screen.getByText(/건강 기록 요약이 없어요/);
  expect(possibilityCaption.props.style).toEqual(summaryCaption.props.style);
});
