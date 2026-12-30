import type { EvidenceCoverage } from '@orot/agent-runtime';
import { t } from '../i18n';

/** Exact At a Glance view gaps name the card by its own screen title, so the
 * notice matches what the user sees; any other overview view is a metric. */
const glance = (title: string) => `${t('overview.title')} ${title}`;
const glanceMetric = () =>
  glance(t('ragConversation.unreadSource.overviewMetric'));
const viewNames: Readonly<Record<string, () => string>> = {
  prepared_visit_questions_unavailable: () =>
    glance(t('overview.artifact.visitTitle')),
  overview_health_summary_unavailable: () =>
    glance(t('ragConversation.conversation.healthSummary.title')),
  overview_possibility_unavailable: () =>
    glance(t('overview.artifact.possibilityTitle')),
  overview_daily_report_unavailable: () =>
    glance(t('overview.artifact.dailyTitle')),
  next_appointment_unavailable: () => t('nextVisit.appointment.heading'),
};
const sourceNames = {
  personal_record: 'ragConversation.unreadSource.personalRecord',
  reviewed_memory: 'ragConversation.unreadSource.reviewedMemory',
  generated_artifact: 'ragConversation.unreadSource.generatedArtifact',
  external_medical: 'ragConversation.unreadSource.externalMedical',
} as const;

export function unreadSourceTitle(coverage: EvidenceCoverage): string {
  for (const gap of coverage.gaps) {
    if (Object.prototype.hasOwnProperty.call(viewNames, gap))
      return viewNames[gap]!();
    if (gap.startsWith('overview_')) return glanceMetric();
  }
  // A failed local read names only its closed source kind; it never guesses a
  // specific record and never shows adapter text.
  return t(sourceNames[coverage.sourceKind]);
}

/** Every title that `unreadSourceTitle` can return. */
export const unreadSourceTitles = (): readonly string[] => [
  ...Object.values(viewNames).map(name => name()),
  glanceMetric(),
  ...Object.values(sourceNames).map(key => t(key)),
];
