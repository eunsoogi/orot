import type { Fixture } from './savedResearchOverOneRecord';
import { conversationJoinedHistoryOption } from '../../aiFeatures/integration/conversationJoinedHistoryOption';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { closedAnswerData } from '../../aiFeatures/integration/testSupport/closedAnswerRoutes';
import { readCarriedTurn } from '../carriedSummaryTurns';
import { readClosedToModelUse } from '../closedToModelUse';
import { assertHistoricalDialogueParentsCurrent } from '../conversationHistoricalDialogue';
import { savedResultInUse } from '../savedResultInUse';
import { savedAt, withSavedReports } from './savedReportsOverOneRecord';
import {
  answerId as id,
  bookmarkVisitAnswer,
  named,
  opening,
  saveVisitAnswer,
  visitBookmarks,
  wordOf,
} from './visitAnswerWithFiveQuestions';

export type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
const lease = { id: 'selected', version: 0 };
const { signal } = new AbortController();
export const words = (...ids: string[]) => ids.map(wordOf);

const orRefused = async (read: () => Promise<unknown>) => {
  try {
    return await read();
  } catch {
    return 'refused';
  }
};

/** What Conversation, the joined reading and the bookmark show. */
export async function shown({ database: db, storage, tapFirstSource }: Opened) {
  const page = await conversationSavedHistoryDisplayOption(
    async () => storage as never,
  )('selected', 0, signal);
  const row = page.rows.find(item => item.id === id);
  const joined = await conversationJoinedHistoryOption(
    async () => storage as never,
  )(signal);
  const marker =
    row && 'archivedVisitBookmark' in row && row.archivedVisitBookmark;
  const bookmarks = visitBookmarks(db);
  const [inJoined] = joined.entries.flatMap(entry =>
    entry.kind === 'turn' && entry.row.id === id ? [entry.row] : [],
  );
  const position = page.rows.findIndex(item => item.id === id);
  return {
    position,
    conversation: row && {
      createdAt: row.createdAt,
      answer: 'answer' in row && row.answer,
      opening: 'initialResponse' in row ? row.initialResponse : undefined,
    },
    joined: inJoined && {
      createdAt: inJoined.createdAt,
      answer: 'answer' in inJoined && inJoined.answer,
      opening:
        'initialResponse' in inJoined ? inJoined.initialResponse : undefined,
    },
    questions: marker
      ? named(
          await bookmarks.readArchivedVisitBookmarkPreview({
            marker,
            lease,
            current: () => true,
          }),
        )
      : 'none',
    citation: await orRefused(
      async () => (await tapFirstSource(id))?.status ?? 'nothing',
    ),
    bookmarks: (await bookmarks.listSavedVisitQuestionReferences()).length,
    bookmark: named(
      await bookmarks.readSavedVisitQuestionReference(id, () => true),
    ),
  };
}

/** What a model or a new answer can use. */
export async function usable({ database: db, storage }: Opened) {
  const data = {
    ...closedAnswerData({ db, storage } as never),
    loadStaleArtifacts: async () => [],
  } as AiFeatureLocalData;
  const discovery = await data.conversationArtifactDiscovery!(
    new LocalEvidenceReferenceRegistry(),
  );
  const inUse = await savedResultInUse(db);
  return {
    history: (
      await storage.readProtectedPromptHistory('selected', 0, [id], signal)
    )?.length,
    'turn for the carried summary': named(await readCarriedTurn(db, id)),
    'tool read': named(
      await orRefused(() => discovery.readForModel(id, signal)),
    ),
    'tool search': (
      await discovery.search({ query: '', limit: 20, signal })
    ).items.some(item => item.id === id),
    'read that continues the conversation': named(
      (
        await discovery.readSession({
          sessionId: 'selected',
          ids: [id],
          signal,
        })
      ).items,
    ),
    'parent of a new answer': await orRefused(async () => {
      await db.transaction(tx =>
        assertHistoricalDialogueParentsCurrent(tx, 'selected', [
          { id, createdAt: savedAt },
        ]),
      );
      return 'accepted';
    }),
    'source of a new answer': (
      await db.execute(
        `SELECT 1 WHERE ${inUse('generated_conversation', '?')}`,
        [id],
      )
    ).rows.length,
    'closed to models': (await readClosedToModelUse(db, [id])).has(id),
  };
}

export const openTo = (left: readonly string[]) => ({
  history: 1,
  'turn for the carried summary': left,
  // The tool gives a model the answer and its source, not the questions.
  'tool read': expect.any(Array),
  'tool search': true,
  'read that continues the conversation': left,
  'parent of a new answer': 'accepted',
  'source of a new answer': 1,
  'closed to models': false,
});
/** The tool search and the read that continues a conversation never looked at
 * the mark of a rewritten answer, so they are left out here. */
export const closedToAll = {
  history: 0,
  'turn for the carried summary': [],
  'tool read': [],
  'parent of a new answer': 'refused',
  'source of a new answer': 0,
  'closed to models': true,
};
export const hidden = {
  position: -1,
  conversation: undefined,
  joined: undefined,
  questions: 'none',
  bookmark: [],
};

/** Saves the answer, which cites the record `record` as well, and its bookmark,
 * changes it, and reads it after a restart. */
export const afterRestart = (
  change: (f: Fixture) => Promise<unknown>,
  verify: (opened: Opened) => Promise<void>,
  cites = true,
) =>
  withSavedReports(async f => {
    await saveVisitAnswer(f, {
      records: cites ? [f.personal] : [],
      initialResponse: opening,
    });
    expect(await bookmarkVisitAnswer(f)).toBe(true);
    await change(f);
  }, verify);
