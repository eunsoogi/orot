import { View } from 'react-native';
import { t } from '../../i18n';
import { OverviewWidgetStatusLine } from './OverviewWidgetStatusLine';

export type OverviewMetricStatusState = 'loading' | 'settled' | 'error';

/** The metric adapter over the shared status line every At a Glance widget
 * shows. It never reserves chart height or an invisible value row, so an
 * empty card stays as compact as its one sentence. A failed read is
 * announced once by the section, so the card line stays quiet (§4.5). */
export function OverviewMetricStatus({
  metric,
  title,
  state,
  message,
}: {
  readonly metric: string;
  /** The card's metric name, read with the loading line. */
  readonly title?: string;
  readonly state: OverviewMetricStatusState;
  /** The settled or failed sentence; loading has one shared sentence. */
  readonly message: string;
}) {
  return (
    <View testID={`overview-metric-status-${metric}`}>
      <OverviewWidgetStatusLine
        loading={state === 'loading'}
        failed={state === 'error'}
        settledText={message}
        loadingText={t('overview.metricLoading')}
        errorText={state === 'error' ? message : t('chart.state.error')}
        announceError={false}
        accessibilityLabel={
          title
            ? t('overview.metricLoadingLabel', { metric: title })
            : undefined
        }
        testID={`overview-metric-status-${metric}-message`}
      />
    </View>
  );
}
