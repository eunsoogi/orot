import type { EvidenceReference } from '@orot/agent-runtime';
import type { ConversationAttachedFile } from '../conversationAttachedFile';
import type {
  ConversationSession,
  ConversationSnapshot,
} from '../conversationSessionTypes';
import {
  attachLocalFileCitation,
  moveLocalFileCitation,
} from '../ephemeralLocalFileCitations';

export const metadata = (): ConversationAttachedFile => ({
  name: 'Synthetic note.txt',
  mediaType: 'text/plain',
  cited: true,
});

/** File metadata whose text is in memory, as after a live answer. */
export function liveFile() {
  const attachedFile = metadata();
  const outcome = {};
  const contentHash = 'sha256:synthetic';
  attachLocalFileCitation({
    outcome,
    references: [{} as EvidenceReference],
    registry: {
      resolve: () =>
        ({
          sourceKind: 'personal_record',
          sourceId: 'file',
          evidenceId: 'file',
          sourceRevision: contentHash,
          evidenceRevision: contentHash,
          reviewState: 'unreviewed',
          effectiveTime: null,
          locator: { kind: 'attached-local-document' },
        }) as never,
    },
    file: {
      sourceId: 'file',
      contentHash,
      mediaType: 'text/plain',
      sections: [{ text: 'Synthetic text.' }],
      citationProtection: async () => true,
      route: { current: () => true, subscribe: () => () => {} },
    } as never,
  });
  moveLocalFileCitation(outcome, { role: 'assistant', attachedFile });
  return attachedFile;
}
export const answer = (
  attachedFile: ConversationAttachedFile,
  toolMessageId = 'saved-turn',
) => ({
  id: 2,
  role: 'assistant' as const,
  content: 'Synthetic answer.',
  toolMessageId,
  attachedFile,
});
export const savedRow = (id = 'saved-turn') => ({
  questionId: -1,
  answerId: -2,
  row: {
    kind: 'answer' as const,
    id,
    createdAt: '2035-01-01T00:00:00.000Z',
    question: 'Synthetic question?',
    answer: 'Synthetic answer.',
    attachedFile: metadata(),
  },
});
export const withSessions = (
  activeId: number,
  ...sessions: ConversationSession[]
): ConversationSnapshot => ({ activeId, sessions, deleted: null });
export const read = {
  restoring: false,
  restoreFailed: false,
  historyHasMore: false,
} as const;
