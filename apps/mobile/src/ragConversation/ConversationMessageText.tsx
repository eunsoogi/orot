import { SavedHealthPatternMessage } from './SavedHealthPatternMessage';
import { ArchivedRichTextSurface } from './ArchivedRichTextSurface';
import { isProtectedArchivedA2UILayout } from './archivedRichTextDisplayBinding';
import { ArchivedPairedDetailsSurface } from './ArchivedPairedDetailsSurface';
import { archivedPairedDetailsFor } from './archivedPairedDetailsBinding';
import { SavedPossibilityNarrative } from './SavedPossibilityNarrative';
import { savedPossibilityNarrativeParts } from './savedPossibilityNarrativeParts';
import { ConversationReportText } from './ConversationReportText';
import { evidenceSourceCount } from './evidenceSourceCount';
import { useSavedCountVisibility } from './dailyReportSectionDisplay';
import { withDailyReportSectionDisplay } from './dailyReportSectionLayout';
import {
  hasConversationReportTitle,
  parseConversationReport,
} from './conversationReportTemplate';
import { conversationA2UIAppNotices } from './conversationA2UIAppNotices';
import { ConversationA2UISurface } from './ConversationA2UISurface';
import type { ConversationA2UINode } from './conversationA2UI';
import { memo, useLayoutEffect } from 'react';
import { reportConversationA2UIReactCommit } from './conversationA2UIFinalDiagnostic';
import { AppText } from '../layout/AppText';
import { AiResponseText } from '../layout/AiResponseText';
import { AssistantMarkdown } from './AssistantMarkdown';
import type { DisplayMessage } from './conversationDisplayMessage';
import { parseAssistantMarkdown } from './conversationMarkdown';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalClaimPassage } from './localEvidenceClaims';
import { conversationPassageSources } from './conversationPassageSources';
import { ConversationPassageText } from './ConversationPassageText';
import { styles } from './ConversationScreen.styles';

type AssistantTextFormat = 'prose' | 'report-capable';

/** Choose formatting by completed content, not by where the timeline found it.
 * Photo answers share Markdown rendering without becoming actionable reports. */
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
  return message.directPhotoReply ? 'prose' : 'report-capable';
}

/** Unmapped answers keep their existing prose memo boundary. Mapped answers
 * also receive the current row's citations and opener so React cannot retain
 * a stale source action. */
export const ConversationMessageText = memo(
  function RenderConversationMessageText({
    content,
    passageEvidence,
    verifiedA2UI,
    user,
    testID,
    assistantFormat,
    staticText = false,
    savedPossibilityNarrative,
    selectable = true,
    onLinkError,
    evidenceOf,
  }: {
    readonly content: string;
    readonly passageEvidence?: {
      readonly passages: readonly LocalClaimPassage[];
      readonly citations: readonly EvidenceReference[];
      readonly open: (reference: EvidenceReference) => void;
    };
    readonly verifiedA2UI?: ConversationA2UINode;
    readonly user: boolean;
    readonly testID?: string;
    readonly assistantFormat?: AssistantTextFormat;
    readonly staticText?: boolean;
    readonly savedPossibilityNarrative?: true;
    readonly selectable?: boolean;
    readonly onLinkError?: () => void;
    /** The row's stored sources and Daily Summary revision, display-only. */
    readonly evidenceOf?: Pick<
      DisplayMessage,
      | 'citations'
      | 'savedCitations'
      | 'savedCitationSourceCount'
      | 'dailyReportSections'
      | 'healthPattern'
    >;
  }) {
    const allowReport = !user && assistantFormat === 'report-capable';
    const parsed = allowReport ? parseConversationReport(content) : undefined;
    const display = parsed ? evidenceOf?.dailyReportSections : undefined;
    const showCount = useSavedCountVisibility(Boolean(display));
    const report =
      parsed && withDailyReportSectionDisplay(parsed, display, showCount);
    const parts =
      !report && allowReport && savedPossibilityNarrative
        ? savedPossibilityNarrativeParts(content)
        : undefined;
    const notices =
      verifiedA2UI && conversationA2UIAppNotices(verifiedA2UI, content);
    const root = notices ? verifiedA2UI : undefined;
    const committedRoot =
      !report && !parts && !staticText && !user ? root : undefined;
    useLayoutEffect(() => {
      if (committedRoot) reportConversationA2UIReactCommit();
    }, [committedRoot]);
    const sources =
      assistantFormat && !root && !parts && passageEvidence
        ? conversationPassageSources(
            report
              ? report.sections.map(section => section.content)
              : [content],
            passageEvidence.passages,
            passageEvidence.citations,
          )
        : undefined;
    const passageActions =
      sources?.size && passageEvidence
        ? { sources, open: passageEvidence.open }
        : undefined;
    if (allowReport && staticText && evidenceOf?.healthPattern)
      return (
        <SavedHealthPatternMessage
          result={evidenceOf.healthPattern}
          testID={testID}
        />
      );
    if (report)
      return (
        <ConversationReportText
          report={report}
          passageActions={passageActions}
          testID={testID}
          selectable={selectable}
          evidenceCount={citationCount(evidenceOf)}
        />
      );
    if (parts)
      return (
        <SavedPossibilityNarrative
          parts={parts}
          testID={testID}
          selectable={selectable}
        />
      );
    // Explicit reports and retained narratives above keep their native design.
    // The surrounding bubble still owns any verified sources and copy menu.
    if (root && isProtectedArchivedA2UILayout(root))
      return <ArchivedRichTextSurface root={root} testID={testID} />;
    if (root && archivedPairedDetailsFor(root))
      return <ArchivedPairedDetailsSurface root={root} testID={testID} />;
    if (root)
      return (
        <>
          <ConversationA2UISurface root={root} testID={testID} />
          {notices?.map(notice => (
            <AppText
              key={notice}
              selectable={selectable}
              style={styles.messageText}
            >
              {notice}
            </AppText>
          ))}
        </>
      );
    // During a draft the existing text host keeps appending; only a complete
    // ordinary answer (live or restored) can replace raw syntax with formatting.
    const markdown =
      !user &&
      assistantFormat &&
      (!allowReport || !hasConversationReportTitle(content))
        ? parseAssistantMarkdown(content, Boolean(passageActions))
        : undefined;
    if (passageActions && !markdown)
      return (
        <ConversationPassageText
          content={content}
          actions={passageActions}
          selectable={selectable}
          testID={testID}
        />
      );
    if (markdown)
      return (
        <AssistantMarkdown
          blocks={markdown}
          passageActions={passageActions}
          testID={testID}
          selectable={selectable}
          onLinkError={onLinkError}
        />
      );
    const Text = user || staticText ? AppText : AiResponseText;
    return (
      <Text
        selectable={selectable}
        style={[styles.messageText, user && styles.userText]}
        testID={testID}
      >
        {content}
      </Text>
    );
  },
);

/** Count distinct stored sources by stable identity, never by tool alias.
 * The count fixed when the answer was saved wins on every path; unsaved
 * live references and older archives fall back to their own distinct count. */
function citationCount(
  message:
    | Pick<
        DisplayMessage,
        'citations' | 'savedCitations' | 'savedCitationSourceCount'
      >
    | undefined,
) {
  const count =
    message?.savedCitationSourceCount ??
    (message?.citations?.length
      ? evidenceSourceCount(message.citations)
      : new Set(message?.savedCitations?.map(item => item.ordinal)).size);
  return count || undefined;
}
