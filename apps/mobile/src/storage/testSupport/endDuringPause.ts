import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { aliasProtectedReadEpoch } from '../protectedReadEpoch';
import { answerFromMemory } from './answerFromMemory';
import { removeSourceOf } from './lateMemoryWrites';
import {
  deleteMemory,
  secret,
  tablesWithText,
  withdraw,
  type State,
} from './deletedMemoryText';

type Interrupt = Parameters<
  ReturnType<typeof createConversationArtifactStorage>['interruptRequest']
>;

/** What can end a request while its pause is being saved. */
export const ends = {
  failed: ['interrupted', 'provider-failed'],
  'timed out': ['interrupted', 'expired'],
  'phone locked': ['interrupted', 'protected-data'],
  'execution time lost': ['interrupted', 'lease-check-failed'],
  'decision needed in the background': ['interrupted', 'decision-required'],
  stopped: ['interrupted', 'user-stopped'],
  cancelled: ['cancelled', undefined],
} satisfies Record<string, [Interrupt[3], Interrupt[4]]>;
export type End = keyof typeof ends;

/** Run a request that reads the memory and pauses. Before its database call
 * `deleteAt` the person deletes the memory, and before `endAt` the request ends
 * as the conversation ends it. Before `sourceGoneAt` the source of the memory
 * goes, and the memory stays listed. A deletion that did not come up runs last. */
export async function endDuringPause(
  database: SqlDatabase,
  {
    state,
    snapshot,
    end = 'failed',
    sourceGoneAt = 0,
    deleteAt = 0,
    endAt = 0,
  }: {
    state: State;
    snapshot: boolean;
    end?: End;
    sourceGoneAt?: number;
    deleteAt?: number;
    endAt?: number;
  },
) {
  const controller = new AbortController();
  /** Calls with the text in the journal, and those between the saved boundary
   * and the recorded pause. */
  const holding: number[] = [];
  const saving: number[] = [];
  const left: string[] = [];
  let calls = 0;
  let own = false;
  let deleted = false;
  let ended = false;
  const look = async () => {
    if (deleted && ended) left.push(...(await tablesWithText(database)));
  };
  // The answer does not wait for every check that it starts, so the deletion can
  // still run when the answer has ended.
  let removal: Promise<void> | undefined;
  const remove = () =>
    (removal ??= (async () => {
      await withdraw(database, state);
      deleted = (await deleteMemory(database)) === true;
      await look();
    })());
  const stop = async () => {
    controller.abort();
    const [status, reason] = ends[end];
    await createConversationArtifactStorage(database).interruptRequest(
      'request',
      'session',
      0,
      status,
      reason,
    );
    ended = true;
    await look();
  };
  const before = async () => {
    if (own) return;
    own = true;
    try {
      calls += 1;
      if (!deleteAt && !endAt) {
        const { rows } = await database.execute(
          `SELECT EXISTS (SELECT 1 FROM conversation_operation_journal
              WHERE request_id = request.id AND input LIKE '%${secret}%') AS holds,
            EXISTS (SELECT 1 FROM conversation_workflow_resumes
              WHERE request_id = request.id AND boundary IS NOT NULL) AS saved
          FROM conversation_requests request WHERE id = 'request' AND status = 'active'`,
        );
        if (rows[0]?.holds === 1) holding.push(calls);
        if (rows[0]?.saved === 1) saving.push(calls);
      }
      if (calls === sourceGoneAt) await removeSourceOf(database, state);
      if (calls === deleteAt) await remove();
      if (calls === endAt) await stop();
    } finally {
      own = false;
    }
  };
  const watched: SqlDatabase = {
    ...database,
    execute: async (sql, parameters) => {
      await before();
      return database.execute(sql, parameters);
    },
    transaction: async work => {
      await before();
      return database.transaction(work);
    },
  };
  aliasProtectedReadEpoch(database, watched);
  const outcome = await answerFromMemory('pause', {
    snapshot,
    signal: controller.signal,
  })(watched, () => {});
  if (deleteAt) await remove();
  await look();
  return { outcome, holding, saving, left, raced: deleted && ended };
}
