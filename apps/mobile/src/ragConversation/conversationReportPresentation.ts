import type { DisplayMessage } from './conversationDisplayMessage';

export type PossibilityReportPresentation = {
  readonly savedPossibilityNarrative?: true;
  readonly possibilityConversationOnly?: true;
};

export function possibilityConversationOnlyField(value?: true) {
  return value === true ? { possibilityConversationOnly: true as const } : {};
}

/** A reply to a report request is prose from the start, also when its save
 * failed, so that saving it again does not draw it in another form. */
export function possibilityReplyField(outcome: {
  readonly possibilityConversationOnly?: true;
  readonly possibilityUnsavedReply?: true;
  readonly possibilityPartial?: true;
}) {
  return possibilityConversationOnlyField(
    outcome.possibilityConversationOnly ??
      outcome.possibilityUnsavedReply ??
      outcome.possibilityPartial,
  );
}

/** The app may retain a typed report request as ordinary dialogue. Require
 * the exact closed disposition; this never grants reopening/source access. */
export function isPossibilityConversationOnly(value: Record<string, unknown>) {
  return (
    value.possibilityConversationOnly === true &&
    value.entryIntent === 'possibilities' &&
    value.possibilityOriginal === undefined &&
    value.possibilityOverviewOriginal === undefined &&
    value.submittedInput === undefined
  );
}

/** A complete answer that At a Glance shows as a report, with or without a
 * receipt of its evidence. The live conversation and the saved row use this
 * same rule, so the screen shows the same report before and after a restart. */
export function isPossibilityReport(value: {
  readonly entryIntent?: string;
  readonly status?: string;
  readonly possibilityConversationOnly?: true;
  readonly submittedInput?: unknown;
  readonly dailyReport?: unknown;
  readonly healthSummary?: unknown;
  readonly visitQuestions?: unknown;
}) {
  return (
    value.entryIntent === 'possibilities' &&
    (value.status ?? 'complete') === 'complete' &&
    !value.possibilityConversationOnly &&
    !value.submittedInput &&
    !value.dailyReport &&
    !value.healthSummary &&
    !value.visitQuestions
  );
}

/** Preserve pre-receipt legacy prose without promoting a current typed reply. */
export function possibilityArchivePresentation(
  value: Record<string, unknown>,
  ownedCheckpoint: boolean,
): PossibilityReportPresentation {
  if (value.status !== 'complete') return {};
  if (Object.hasOwn(value, 'possibilityConversationOnly'))
    return possibilityConversationOnlyField(
      ownedCheckpoint && isPossibilityConversationOnly(value)
        ? true
        : undefined,
    );
  return value.entryIntent === 'possibilities' &&
    !value.healthSummary &&
    !value.dailyReport &&
    !value.visitQuestions
    ? { savedPossibilityNarrative: true }
    : {};
}

export function possibilityReportPresentation(
  row: PossibilityReportPresentation,
  directPhoto?: boolean,
): PossibilityReportPresentation {
  if (directPhoto) return {};
  return row.possibilityConversationOnly === true
    ? possibilityConversationOnlyField(true)
    : row.savedPossibilityNarrative === true
      ? { savedPossibilityNarrative: true }
      : {};
}

export type AssistantTextFormat = 'prose' | 'report-capable';

/** Choose formatting by completed content, not by where the timeline found it.
 * Photos and app-confirmed dialogue remain ordinary Markdown, not actionable reports. */
export function conversationAssistantTextFormat(
  message: DisplayMessage,
): AssistantTextFormat | undefined {
  if (
    message.role === 'user' ||
    message.streaming ||
    message.incomplete ||
    message.historyUnavailable
  )
    return undefined;
  return message.directPhotoReply || message.possibilityConversationOnly
    ? 'prose'
    : 'report-capable';
}
