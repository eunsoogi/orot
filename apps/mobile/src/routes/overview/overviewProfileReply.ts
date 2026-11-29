import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { parseConversationReport } from '../../ragConversation/conversationReportTemplate';

/** Select only the active turn. Never replace a withdrawn reply with older or archived content. */
export function overviewProfileReply(
  messages: readonly DisplayMessage[],
  pending:
    | Pick<
        NonNullable<ConversationSession['pendingMessage']>,
        'initialResponse' | 'withholdHealthBody'
      >
    | null
    | undefined,
  canPaint: boolean,
) {
  if (!canPaint) return undefined;
  if (pending) {
    const opening = pending.initialResponse;
    return !pending.withholdHealthBody &&
      opening?.source !== 'receipt' &&
      opening?.text.trim()
      ? { kind: 'opening' as const, text: opening.text }
      : undefined;
  }
  const latest = messages[messages.length - 1];
  if (
    latest?.role !== 'assistant' ||
    latest.restoredHistory ||
    latest.savedHistoryDisplayOnly ||
    latest.previousDisplayOnly ||
    latest.historyUnavailable ||
    latest.localChoicePending
  )
    return undefined;
  const opening = latest.initialResponse;
  if (!latest.streaming && !latest.incomplete) {
    const report = parseConversationReport(latest.content);
    // Structured cards own their full report, edits, citations, and local preview.
    const text = report
      ? (report.introduction ?? report.title)
      : latest.visitQuestions || latest.healthSummary || latest.dailyReport
        ? ''
        : latest.content;
    if (text.trim()) return { kind: 'final' as const, text };
  }
  if (opening?.source !== 'receipt' && opening?.text.trim())
    return { kind: 'opening' as const, text: opening.text };
}
