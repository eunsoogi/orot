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
}: {
  readonly intent: OverviewArtifactIntent;
}) {
  const [title, symbol] = identities[intent];
  return (
    <OverviewWidgetHeading
      heading
      title={t(title)}
      symbol={symbol}
      testID={`overview-artifact-${intent}-heading`}
    />
  );
}
