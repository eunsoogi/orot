import {
  isAutoLocalConversationMemoryId,
  isLocalConversationMemoryId,
} from '@orot/storage';
import { appDataReads } from '../../conversationTools/appDataReads';
import type {
  AgentSavedMemory,
  GeneratedReportSavedMemory,
  SavedMemory,
} from '../unifiedSavedMemories';
import type { savedMemoryWords } from './savedMemoryWords';

type LinkedReport = NonNullable<GeneratedReportSavedMemory['reportKind']>;
export type SavedMemoryWord = keyof typeof savedMemoryWords;
/** A new kind in the list's own types does not compile until it has a row in
 * `savedMemoryKinds`; a new kind of stored ID fails `savedMemoryKind`. */
export type SavedMemoryKind =
  | `memory ${AgentSavedMemory['kind']}`
  | 'memory unavailable'
  | `history ${'typed' | 'confirmed' | 'local statement' | 'automatic note'}`
  | `link ${LinkedReport | 'daily_report' | 'answer'}`;

const { memory, personal, generated, conversation } = appDataReads;

/** The items of each kind, and every lookup tool that returns their words
 * today. An empty list says that no model lookup returns them. */
export const savedMemoryKinds: Record<
  SavedMemoryKind,
  Partial<Record<SavedMemoryWord, readonly string[]>>
> = {
  'memory preference': { statement: [memory, conversation] },
  'memory task_context': { routineAndStatement: [memory, conversation] },
  'memory reviewed_interaction': { reviewedQuestions: [memory, personal] },
  'memory unavailable': { unavailable: [] },
  'history typed': { typedHistory: [memory, personal] },
  'history confirmed': { confirmedHistory: [memory, personal] },
  'history local statement': { rememberedStatement: [memory] },
  'history automatic note': {
    replyPreference: [memory, conversation],
    routine: [memory, conversation],
  },
  'link daily_report': { dailyReport: [generated] },
  'link health_summary': { healthSummary: [generated] },
  'link health_summary_section': { healthSummarySection: [generated] },
  'link disease_possibilities': { possibilities: [generated] },
  'link conversation_disease_possibilities': {
    conversationPossibilities: [conversation],
  },
  // A search finds the turn, not the questions. Those reach a model from the
  // card on screen or as an attachment.
  'link visit_questions': { visitQuestions: [] },
  'link answer': { typedAnswer: [conversation], callAnswer: [] },
};

/** What the Memory text calls the items that a tool returns. No entry means
 * that the text does not tell the person about them. */
export function nameInMemoryText(
  kind: SavedMemoryKind,
  tool: string,
): string | undefined {
  if (tool === personal) return '과거 건강 기록';
  if (tool === generated) return '저장된 보고서';
  if (tool === conversation) return '이전 대화';
  if (tool !== memory) return undefined;
  switch (kind) {
    case 'history typed':
    case 'history confirmed':
      return '과거 건강 기록';
    case 'memory preference':
    case 'memory task_context':
      return "'사용자가 직접 말한 내용'으로 표시된 기억";
    case 'memory reviewed_interaction':
      return '검토한 진료 질문';
    // The note is the row the person sees for a sentence saved from
    // conversation, with or without a question before the save.
    case 'history automatic note':
    case 'history local statement':
      return '대화에서 저장한 메모';
    default:
      return undefined;
  }
}

function historyKind(id: string): SavedMemoryKind {
  if (isAutoLocalConversationMemoryId(id)) return 'history automatic note';
  if (isLocalConversationMemoryId(id)) return 'history local statement';
  if (id.startsWith('conversation-history:')) return 'history confirmed';
  if (id.startsWith('manual-history-')) return 'history typed';
  throw new Error('A new kind of saved history needs a classification.');
}

/** The kind of one listed row, from the row alone. */
export function savedMemoryKind(row: SavedMemory): SavedMemoryKind {
  if (!('sourceKind' in row))
    return row.unavailableReason ? 'memory unavailable' : `memory ${row.kind}`;
  switch (row.sourceKind) {
    case 'manual_history':
      return historyKind(row.record.id);
    case 'saved_generated_report':
      return `link ${row.reportKind ?? 'daily_report'}`;
    case 'saved_conversation_answer':
      return 'link answer';
    default:
      throw new Error(
        `Unclassified row: ${JSON.stringify(row satisfies never)}`,
      );
  }
}

export const classifiedSavedMemoryWords = (
  Object.entries(savedMemoryKinds) as [
    SavedMemoryKind,
    Record<SavedMemoryWord, readonly string[]>,
  ][]
).flatMap(([kind, items]) =>
  (Object.entries(items) as [SavedMemoryWord, readonly string[]][]).map(
    ([word, tools]) => ({ kind, word, tools: [...tools].sort() }),
  ),
);
