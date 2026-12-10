import { useContext } from 'react';
import { OverviewReportDetailContext } from './OverviewReportNavigation';
import { t } from '../../i18n';
import type { OverviewArtifactIntent } from './OverviewArtifactWidget';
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

/** Artifact owners share title and icon even when their protected bodies differ. */
export function OverviewArtifactHeading({
  intent,
  reportDate,
}: {
  readonly intent: OverviewArtifactIntent;
  readonly reportDate?: string;
}) {
  if (useContext(OverviewReportDetailContext)) return null;
  const [title, symbol] = identities[intent];
  // This is already a calendar day in the report's zone; do not convert it to an instant.
  const [, month, day] = reportDate?.split('-') ?? [];
  return (
    <OverviewWidgetHeading
      heading
      title={t(title)}
      symbol={symbol}
      badge={month && day ? `${Number(month)}/${Number(day)}` : undefined}
      testID={`overview-artifact-${intent}-heading`}
    />
  );
}
