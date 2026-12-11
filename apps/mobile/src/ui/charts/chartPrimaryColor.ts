import type { ResolvedAppColors } from '../../layout/appColors';
import type { ChartData, ChartMetric } from './types';

const token: Record<ChartMetric, 'purple' | 'pink' | 'primaryText' | 'green'> =
  {
    sleep: 'purple',
    heartRate: 'pink',
    bodyMass: 'primaryText',
    steps: 'green',
    workouts: 'green',
    bloodPressure: 'primaryText',
  };

/** Keep Records colours stable while applying the approved Overview chart colours. */
export function chartPrimaryColor(
  data: ChartData,
  palette: ResolvedAppColors,
  scheme: 'light' | 'dark',
) {
  if (data.presentation === 'overview-health-trend') {
    if (data.metric === 'steps') return palette.primaryText;
    if (data.metric === 'bodyMass') {
      // eslint-disable-next-line orot-design/no-raw-color-literals -- Teal body-mass series approved for Overview only.
      return scheme === 'dark' ? '#8ed9cb' : '#117970';
    }
  }
  return palette[token[data.metric]];
}
