import { parseConversationVisitQuestionReference } from '../ragConversation/conversationVisitQuestionReference';
import type { CarriedTurn } from '../storage/carriedSummaryTurns';

/** Which report a turn carries. A Daily Summary turn is not one of them: its
 * report is read from the saved day, without meal and nutrition wording. */
export function carriedTurnReportKind(
  turn: Pick<
    CarriedTurn,
    | 'dailyReport'
    | 'entryIntent'
    | 'possibilityConversationOnly'
    | 'healthPattern'
    | 'visitQuestions'
  >,
) {
  if (turn.dailyReport) return;
  if (turn.entryIntent === 'possibilities' && !turn.possibilityConversationOnly)
    return 'disease_possibility' as const;
  const pattern = turn.healthPattern as { status?: unknown } | null | undefined;
  if (
    pattern?.status === 'ready' ||
    pattern?.status === 'no-meaningful-difference'
  )
    return 'health_pattern' as const;
  return parseConversationVisitQuestionReference(turn.visitQuestions)
    ?.candidates.length
    ? ('visit_questions' as const)
    : undefined;
}
