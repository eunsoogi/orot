import { render, screen } from '@testing-library/react-native';
import {
  OverviewMetricCard,
  OverviewMetricStatusCard,
} from '../routes/overview/OverviewMetricCard';
import { metricCardProjection } from '../routes/overview/testSupport/overviewMetricCardFixture';
import { appColors } from './appColors';
import { appRadii } from './appRadii';

test.each(['measured', 'settled'] as const)(
  '%s metric tiles keep the filled shell without its decorative stroke',
  async state => {
    await render(
      state === 'measured' ? (
        <OverviewMetricCard
          metric={metricCardProjection('restingHeartRate', 61)}
          width={320}
        />
      ) : (
        <OverviewMetricStatusCard
          metric="restingHeartRate"
          state="settled"
          message="합성 상태"
          width={320}
        />
      ),
    );
    expect(screen.getByTestId('overview-metric-restingHeartRate')).toHaveStyle({
      borderWidth: 0,
      backgroundColor: appColors.overviewWidgetSurface,
      borderRadius: appRadii.xl,
    });
    expect(
      screen.getByTestId('overview-metric-summary-restingHeartRate'),
    ).toBeVisible();
  },
);
