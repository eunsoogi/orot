import {
  isUnavailableLiteratureCoverage,
  type EvidenceCoverage,
} from '@orot/agent-runtime';
import { t } from '../i18n';
import { appendConversationAppNotice } from './conversationA2UIAppNotices';
import type { RagConversationOutcome } from './outcome';

type Answer = Extract<RagConversationOutcome, { status: 'answer' }>;

/** Exact At a Glance view gaps name the card by its own screen title, so the
 * notice matches what the user sees; any other overview view is a metric. */
const glance = (title: string) => `${t('overview.title')} ${title}`;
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

function sourceName(coverage: EvidenceCoverage): string {
  for (const gap of coverage.gaps) {
    if (Object.prototype.hasOwnProperty.call(viewNames, gap))
      return viewNames[gap]!();
    if (gap.startsWith('overview_'))
      return glance(t('ragConversation.unreadSource.overviewMetric'));
  }
  // A failed local read names only its closed source kind; it never guesses a
  // specific record and never shows adapter text.
  return t(sourceNames[coverage.sourceKind]);
}

/** Names, in the app language, the local sources this run could not read.
 * The runtime validated each local marker or explicit literature failure
 * before admitting it. Model prose cannot add or hide a missing source. */
export function unreadSourceNames(
  coverage: readonly EvidenceCoverage[],
): readonly string[] {
  return [
    ...new Set(
      coverage
        .filter(
          entry =>
            entry.unavailable === true ||
            isUnavailableLiteratureCoverage(entry),
        )
        .map(sourceName),
    ),
  ];
}

/** Shows an app-owned notice beside an accepted answer whenever a source was
 * unreadable, so the gap stays visible even if the model never mentions it. */
export function withUnreadSourceNotice<T extends RagConversationOutcome>(
  outcome: T,
  coverage: readonly EvidenceCoverage[],
): T | Answer {
  if (outcome.status !== 'answer') return outcome;
  const names = unreadSourceNames(coverage);
  return names.length
    ? appendConversationAppNotice(
        outcome as Answer,
        t('ragConversation.unreadSource.notice', { sources: names.join(', ') }),
      )
    : outcome;
}
