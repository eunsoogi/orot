import type { EvidenceCoverage } from '@orot/agent-runtime';
import { isUnavailableReadCoverage } from '@orot/agent-runtime';
import { t } from '../i18n';
import { appendConversationAppNotice } from './conversationA2UIAppNotices';
import type { RagConversationOutcome } from './outcome';

type Answer = Extract<RagConversationOutcome, { status: 'answer' }>;

/** Exact At a Glance view gaps; any other overview view is a health metric. */
const viewNames = {
  prepared_visit_questions_unavailable:
    'ragConversation.unreadSource.preparedVisit',
  overview_health_summary_unavailable:
    'ragConversation.unreadSource.healthSummary',
  overview_possibility_unavailable: 'ragConversation.unreadSource.possibility',
  overview_daily_report_unavailable: 'ragConversation.unreadSource.dailyReport',
  next_appointment_unavailable: 'ragConversation.unreadSource.nextAppointment',
} as const;
const sourceNames = {
  personal_record: 'ragConversation.unreadSource.personalRecord',
  reviewed_memory: 'ragConversation.unreadSource.reviewedMemory',
  generated_artifact: 'ragConversation.unreadSource.generatedArtifact',
  external_medical: 'ragConversation.unreadSource.externalMedical',
} as const;

function sourceName(coverage: EvidenceCoverage): string {
  for (const gap of coverage.gaps) {
    if (Object.prototype.hasOwnProperty.call(viewNames, gap))
      return t(viewNames[gap as keyof typeof viewNames]);
    if (gap.startsWith('overview_'))
      return t('ragConversation.unreadSource.overviewMetric');
  }
  // A failed local read names only its closed source kind, never adapter text.
  return t(sourceNames[coverage.sourceKind]);
}

/** Names, in the app language, the local sources this run could not read.
 * The runtime marker decides this; the model's prose cannot add or hide one. */
export function unreadSourceNames(
  coverage: readonly EvidenceCoverage[],
): readonly string[] {
  return [
    ...new Set(coverage.filter(isUnavailableReadCoverage).map(sourceName)),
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
