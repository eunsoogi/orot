import type { EvidenceReference } from '@orot/agent-runtime';
import type { ConversationAttachedFile } from '../conversationAttachedFile';
import { createEmptyConversation } from '../conversationEmptySession';
import { createConversationLoadedFiles } from '../conversationLoadedFiles';
import type {
  ConversationSession,
  ConversationSnapshot,
} from '../conversationSessionTypes';
import {
  attachLocalFileCitation,
  moveLocalFileCitation,
  opensLocalFileText,
} from '../ephemeralLocalFileCitations';

const metadata = (): ConversationAttachedFile => ({
  name: 'Synthetic note.txt',
  mediaType: 'text/plain',
  cited: true,
});

/** File metadata whose text is in memory, as after a live answer. */
function liveFile() {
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
const answer = (attachedFile: ConversationAttachedFile) => ({
  id: 2,
  role: 'assistant' as const,
  content: 'Synthetic answer.',
  toolMessageId: 'saved-turn',
  attachedFile,
});
const savedRow = () => ({
  questionId: -1,
  answerId: -2,
  row: {
    kind: 'answer' as const,
    id: 'saved-turn',
    createdAt: '2035-01-01T00:00:00.000Z',
    question: 'Synthetic question?',
    answer: 'Synthetic answer.',
    attachedFile: metadata(),
  },
});
const withSessions = (
  activeId: number,
  ...sessions: ConversationSession[]
): ConversationSnapshot => ({ activeId, sessions, deleted: null });
const read = {
  restoring: false,
  restoreFailed: false,
  historyHasMore: false,
} as const;

/** One conversation with a live file answer, then its rows are cleared. */
function cleared() {
  const files = createConversationLoadedFiles();
  const shown = {
    ...createEmptyConversation(1),
    messages: [answer(liveFile())],
  };
  files.keep(withSessions(1, shown));
  const empty = files.update(withSessions(1, shown), 1, { messages: [] });
  return { files, shown, empty };
}
const fileOf = (snapshot: ConversationSnapshot) => {
  const session = snapshot.sessions.find(item => item.id === 1)!;
  const row = session.savedHistoryDisplay?.[0]?.row;
  return row?.kind === 'answer'
    ? row.attachedFile!
    : session.messages[0]!.attachedFile!;
};

test.each([
  ['saved rows', () => ({ savedHistoryDisplay: [savedRow()] })],
  ['canonical messages', () => ({ messages: [answer(metadata())] })],
])('%s that are read again open the text in memory', (_label, rows) => {
  const { files, empty } = cleared();
  const next = files.update(empty, 1, { ...read, ...rows() });
  expect(opensLocalFileText(fileOf(next))).toBe(true);
  expect(fileOf(next)).toEqual(metadata());
});

test('leaving the conversation drops the text', () => {
  const { files, empty } = cleared();
  const other = createEmptyConversation(2);
  files.keep(withSessions(2, ...empty.sessions, other));
  const back = files.keep(withSessions(1, ...empty.sessions, other));
  const next = files.update(back, 1, {
    ...read,
    savedHistoryDisplay: [savedRow()],
  });
  expect(opensLocalFileText(fileOf(next))).toBe(false);
});

test.each([true, false])(
  'a deleted conversation keeps the text only while Undo is offered: %s',
  undo => {
    const { files, shown, empty } = cleared();
    const other = createEmptyConversation(2);
    const hidden = { ...withSessions(2, other) };
    files.keep({
      ...hidden,
      deleted: { session: { ...shown, messages: [] }, index: 0 },
    });
    if (!undo) files.keep(hidden);
    const back = files.keep(withSessions(1, ...empty.sessions, other));
    const next = files.update(back, 1, {
      ...read,
      savedHistoryDisplay: [savedRow()],
    });
    expect(opensLocalFileText(fileOf(next))).toBe(undo);
  },
);

test('a saved turn that is gone after a complete read drops its text', () => {
  const { files, empty } = cleared();
  const gone = files.update(empty, 1, { ...read, savedHistoryDisplay: [] });
  const next = files.update(gone, 1, {
    ...read,
    savedHistoryDisplay: [savedRow()],
  });
  expect(opensLocalFileText(fileOf(next))).toBe(false);
});

test('a first page that is not the whole conversation keeps the text', () => {
  const { files, empty } = cleared();
  const partial = files.update(empty, 1, {
    ...read,
    historyHasMore: true,
    savedHistoryDisplay: [],
  });
  const next = files.update(partial, 1, {
    historyLoading: false,
    savedHistoryDisplay: [savedRow()],
  });
  expect(opensLocalFileText(fileOf(next))).toBe(true);
});
