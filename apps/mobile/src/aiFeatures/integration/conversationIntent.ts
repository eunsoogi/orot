import type { FeatureScreenRoute } from './aiFeatureNavigation';
import type { DailyReportContextRequest } from '@orot/domain';
import type { DailyReportIdentity } from '@orot/domain';
import { t } from '../../i18n';

/** Entry intent stays separate from editable text for downstream conversation tools. */
export type ConversationIntent =
  | 'daily-report'
  | 'conversation'
  | 'possibilities'
  | 'visit-questions'
  | 'medical-literature';

type DailyReportTarget = Readonly<{
  identity: DailyReportIdentity;
  runId: string;
  revision: number;
}>;

/** The saved detail passes only the displayed head, not its content, to the turn. */
export type DailyReportRegeneration = Pick<
  DailyReportTarget,
  'runId' | 'revision'
> & { readonly context: { readonly identity: DailyReportIdentity } };

/** Retains the exact Home target; consumers must revalidate it rather than choose another visit. */
export interface ConversationEntryContext {
  readonly intent: ConversationIntent;
  readonly entryKey: string;
  readonly appointmentId?: string;
  /** Direct Overview action, not inferred from the user’s words. */
  readonly directOverviewVisitRequest?: true;
  readonly directOverviewPossibilityRequest?: true;
  /** Bound to one explicit composer send; never inferred from restored intent. */
  readonly typedPossibilityReport?: true;
  readonly reportRequest?: DailyReportIdentity;
  /** Ephemeral indicator from a direct user tap, never restored or scheduled. */
  readonly directDailyReportRequest?: true;
  /** Exact saved head belonging only to a live, explicit regenerate dispatch. */
  readonly regenerateDailyReport?: DailyReportTarget;
  /** A route-local artifact identity; it does not authorize report content transfer. */
  readonly dailyReport?: DailyReportTarget;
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
  possibilities: t('conversationIntent.possibilities'),
  'visit-questions': t('conversationIntent.visitQuestions'),
  'medical-literature': t('conversationIntent.medicalLiterature'),
};

/** The direct Overview producer and its bounded execution compare the same stock request.
 * This text does not identify or authorize the owner on its own. */
export function directOverviewVisitRequestText(question: string): string {
  return (
    question +
    '\nPrepare questions directly from relevant available records for this appointment. Do not require a user-stated concern. When useful supported topics exist, return cited suggestions instead of asking for a goal.'
  );
}

/** Legacy links keep their meaning while using the same conversation surface.
 * Health Record Summary was removed, so its legacy route opens an ordinary
 * conversation and never prepares a request that creates a new summary. */
export function conversationIntentForRoute(
  route: FeatureScreenRoute,
): ConversationIntent | null {
  switch (route) {
    case 'entry':
    case 'conversation-follow-up':
    case 'health-summary':
      return 'conversation';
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
