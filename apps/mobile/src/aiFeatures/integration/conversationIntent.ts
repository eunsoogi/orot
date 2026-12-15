import type { FeatureScreenRoute } from './aiFeatureNavigation';
import type { DailyReportContextRequest } from '@orot/domain';
import type { DailyReportIdentity } from '@orot/domain';
import { t } from '../../i18n';

/** Entry intent stays separate from editable text for downstream conversation tools. */
export type ConversationIntent =
  | 'daily-report'
  | 'conversation'
  | 'health-summary'
  | 'possibilities'
  | 'visit-questions'
  | 'medical-literature';

/** Retains the exact Home target; consumers must revalidate it rather than choose another visit. */
export interface ConversationEntryContext {
  readonly intent: ConversationIntent;
  readonly entryKey: string;
  readonly appointmentId?: string;
  /** Direct Overview action, not inferred from the user’s words. */
  readonly directOverviewVisitRequest?: true;
  /** Bound to one explicit composer send; never inferred from restored intent. */
  readonly typedPossibilityReport?: true;
  readonly reportRequest?: DailyReportIdentity;
  /** Ephemeral indicator from a direct user tap, never restored or scheduled. */
  readonly directDailyReportRequest?: true;
  /** A route-local artifact identity; it does not authorize report content transfer. */
  readonly dailyReport?: {
    readonly identity: DailyReportIdentity;
    readonly runId: string;
    readonly revision: number;
  };
}

/** Explicit daily-report requests stay typed and separate from ordinary conversation text. */
export interface DailyReportConversationIntent {
  readonly kind: 'daily-report';
  readonly entryKey: string;
  readonly request: DailyReportContextRequest;
}

export const conversationIntentRequests: Record<ConversationIntent, string> = {
  conversation: '',
  'daily-report': t('dailyReport.title'),
  'health-summary': t('conversationIntent.healthSummary'),
  possibilities: t('conversationIntent.possibilities'),
  'visit-questions': t('conversationIntent.visitQuestions'),
  'medical-literature': t('conversationIntent.medicalLiterature'),
};

/** Legacy links keep their meaning while using the same conversation surface. */
export function conversationIntentForRoute(
  route: FeatureScreenRoute,
): ConversationIntent | null {
  switch (route) {
    case 'entry':
    case 'conversation-follow-up':
      return 'conversation';
    case 'health-summary':
      return 'health-summary';
    case 'disease-hypotheses':
      return 'possibilities';
    case 'visit-questions':
      return 'visit-questions';
    case 'external-evidence':
      return 'medical-literature';
    default:
      return null;
  }
}
