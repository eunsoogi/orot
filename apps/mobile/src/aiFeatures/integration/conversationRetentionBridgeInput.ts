import type { HistoricalDialogueParent } from '../../ragConversation/conversationRetention';
import type { ConversationEntryContext } from './conversationIntent';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
export type ConversationRetentionBridgeInput = {
  readonly observer?: RagConversationObserver;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly question: string;
  readonly submittedInput?: import('../../ragConversation/conversationSubmittedInput').ConversationSubmittedInput;
  readonly providerId: string;
  readonly modelId: string;
  readonly entryContext?: ConversationEntryContext;
  readonly priorDialogue?: readonly { question: string; answer: string }[];
  readonly historicalDialogueParents?: readonly HistoricalDialogueParent[];
  readonly priorUserReports?: readonly string[];
  readonly priorDialogueOmitted?: true;
  readonly currentHistory?: () => ReturnType<
    typeof import('./freshConversationDialogue').conversationRetentionHistoryOptions
  >;
  readonly signal: AbortSignal;
};
