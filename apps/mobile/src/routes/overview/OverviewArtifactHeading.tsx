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
  'health-summary': [
    'ragConversation.conversation.healthSummary.title',
    'heart.text.square',
  ],
} as const;

export function overviewArtifactDate(props: OverviewArtifactWidgetProps) {
  if (props.state.status !== 'settled') return undefined;
  if (props.intent === 'daily-report') return props.state.artifact.reportDate;
  if (props.intent !== 'health-summary') return undefined;
  const summary = props.state.artifact.summary.result.analysis.savedSummary;
  return summary?.status === 'saved' ? summary.createdAt : undefined;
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
