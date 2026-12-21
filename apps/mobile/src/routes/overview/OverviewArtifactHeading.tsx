import { useContext } from 'react';
import { OverviewReportDetailContext } from './OverviewReportNavigation';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { generatedMaterialDate } from '../../generatedReports/generatedMaterialDate';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import type {
  OverviewArtifactIntent,
  OverviewArtifactWidgetProps,
} from './OverviewArtifactWidget';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';

const identities = {
  'visit-questions': ['overview.artifact.visitTitle', 'checklist'],
  'daily-report': ['overview.artifact.dailyTitle', 'calendar'],
  possibilities: [
    'overview.artifact.possibilityTitle',
    'doc.text.magnifyingglass',
  ],
} as const;

export function overviewArtifactDate(props: OverviewArtifactWidgetProps) {
  if (props.state.status !== 'settled') return undefined;
  return props.intent === 'daily-report'
    ? props.state.artifact.reportDate
    : undefined;
}

/** Artifact owners share title and icon even when their protected bodies differ. */
export function OverviewArtifactHeading({
  intent,
  reportDate,
}: {
  readonly intent: OverviewArtifactIntent;
  readonly reportDate?: string;
}) {
  const date = generatedMaterialDate(reportDate);
  if (useContext(OverviewReportDetailContext))
    return date ? (
      <AppText style={styles.caption}>
        {t('overview.analysis.savedReportDate', { date })}
      </AppText>
    ) : null;
  const [title, symbol] = identities[intent];
  return (
    <OverviewWidgetHeading
      heading
      title={t(title)}
      symbol={symbol}
      badge={date}
      testID={`overview-artifact-${intent}-heading`}
    />
  );
}
