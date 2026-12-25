import type { SqlDatabase } from '@orot/storage';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { aliasProtectedReadEpoch } from '../protectedReadEpoch';
import {
  deleteMemory,
  launch,
  listed,
  secret,
  states,
  tablesHoldingText,
  tablesWithText,
  withdraw,
  type State,
} from './deletedMemoryText';
import {
  endings,
  placesHoldingText,
  textAfterLaunch,
  textAtEnd,
} from './endedRequestText';
import {
  committedRows,
  withSavedMemory,
  type SavedMemoryFiles,
} from './savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

/** Runs a product flow on `database` and returns how it ended. `typeLater`
 * receives how the person adds an instruction. */
export type Flow = (
  database: SqlDatabase,
  typeLater: (type: () => Promise<boolean | undefined>) => void,
) => Promise<string>;

/** The source of the memory goes, as in the cascade of a deleted recording. */
export const removeSourceOf = (database: SqlDatabase, state: State) =>
  new SqlCipherAgentMemoryStorage(database).markSourceRemoved(states[state].id);

/** The person deletes the memory that stayed in the list without its source. */
async function deleteListedMemory(database: SqlDatabase) {
  expect(await listed(database)).toContain('memory');
  expect(await deleteMemory(database)).toBe(true);
}
const textAfterDeletion = async (database: SqlDatabase) => {
  await deleteListedMemory(database);
  return tablesWithText(database);
};

const runs = async (database: SqlDatabase) =>
  (
    await database.execute(
      "SELECT 1 FROM conversation_requests WHERE status = 'active'",
    )
  ).rows.length > 0;

/** A flow that repeats without end fails here instead of filling the disk. */
const mostCalls = 1000;

interface Options {
  typed?: 'after the deletion' | 'as soon as possible';
  afterwards?: boolean;
  meanwhile?: (database: SqlDatabase) => Promise<string[]>;
  sourceOnly?: boolean;
}

/** Delete the memory right before the k-th database call of a flow, for every
 * k, and with `afterwards` once after its last call. The deletion is the one of
 * the memory list, and no product check is skipped. `left` lists the calls after which text stayed on the device: at the
 * statement that recorded any end of the request, right after the deletion when
 * it paused, or once the app was killed during or after the flow and opened its
 * database again. `written` lists the text that a flow wrote after the deletion.
 * `outcomes` are the ends of the flows. `meanwhile` runs right after the
 * deletion, while the request still runs, and returns what it found.
 * With `sourceOnly` the source of the memory goes at that call instead. The
 * memory stays listed, and the person deletes it once the flow is over: before
 * and after the request ends, and after a new start. */
export const textLeftByDeletionAt = (
  state: State,
  flow: Flow,
  options: Options = {},
) => withSavedMemory(state, files => sweep(files, state, flow, options));

async function sweep(
  { file, open }: SavedMemoryFiles,
  state: State,
  flow: Flow,
  {
    typed = 'after the deletion',
    afterwards = true,
    meanwhile = async () => [],
    sourceOnly = false,
  }: Options,
) {
  const run = async (position: number) => {
    let outcome = '';
    copyFileSync(file('seed'), file('run'));
    let calls = 0;
    let deleted = false;
    const written: string[] = [];
    const left: string[] = [];
    /** The tables with text in the files `killed` and `run`. */
    let whenKilled: string[] = [];
    let atTheEnd: string[] = [];
    await open('run', async (guarded, connection) => {
      let type: (() => Promise<boolean | undefined>) | undefined;
      let done = false;
      let own = false;
      let places: string[] = [];
      const remove = async () => {
        // A withdrawn memory is no evidence any more, so both come at once.
        if (sourceOnly) {
          await removeSourceOf(guarded, state);
          deleted = true;
        } else {
          await withdraw(guarded, state);
          deleted = (await deleteMemory(guarded)) === true;
        }
        if (!deleted) return;
        const rows = await committedRows(connection, () =>
          copyFileSync(file('run'), file('killed')),
        );
        whenKilled = tablesHoldingText(rows);
        places = placesHoldingText(rows);
        if (await runs(guarded)) left.push(...(await meanwhile(guarded)));
      };
      const note = (sql: string, parameters?: readonly unknown[]) => {
        if (
          deleted &&
          !own &&
          JSON.stringify(parameters ?? '').includes(secret)
        )
          written.push(`${position}: ${sql.replace(/\s+/g, ' ').slice(0, 60)}`);
      };
      const before = async () => {
        if (own) return;
        calls += 1;
        if (calls > mostCalls) throw new Error('The flow does not end.');
        own = true;
        try {
          if (calls === position) {
            await remove();
          }
          if (!done && (deleted || typed === 'as soon as possible'))
            done = (await type?.()) === true;
        } finally {
          own = false;
        }
      };
      const database: SqlDatabase = {
        ...guarded,
        execute: async (sql, parameters) => {
          await before();
          note(sql, parameters);
          return guarded.execute(sql, parameters);
        },
        transaction: async work => {
          await before();
          return guarded.transaction(tx =>
            work({
              ...tx,
              execute: (sql, parameters) => {
                note(sql, parameters);
                return tx.execute(sql, parameters);
              },
            }),
          );
        },
      };
      aliasProtectedReadEpoch(guarded, database);
      outcome = await flow(database, value => {
        type = value;
      });
      if (position > calls) await remove();
      if (!deleted) return;
      const rows = await committedRows(connection);
      for (const place of placesHoldingText(rows))
        if (!places.includes(place)) written.push(`${position}: ${place}`);
      atTheEnd = tablesHoldingText(rows);
      if (sourceOnly) {
        copyFileSync(file('run'), file('listed'));
        await deleteListedMemory(guarded);
        atTheEnd = tablesHoldingText(await committedRows(connection));
      }
    });
    if (calls > mostCalls) throw new Error('The flow does not end.');
    if (deleted && sourceOnly) {
      // One end for each position, because every end follows many of them.
      const names = Object.keys(endings);
      const ending = names[position % names.length]!;
      copyFileSync(file('listed'), file('ended'));
      const text = await open('ended', async database => {
        if (await runs(database)) await textAtEnd(database, ending);
        return textAfterDeletion(database);
      });
      left.push(...text.map(table => `${ending}, then deleted: ${table}`));
      for (const name of ['killed', 'listed'])
        left.push(
          ...(await open(name, async database => {
            await launch(database);
            // The conversation ends what the killed app left running.
            await createConversationArtifactStorage(
              database,
            ).interruptRecoveredRequests();
            return textAfterDeletion(database);
          })),
        );
      // The checks below start from the deletion, not from the lost source.
      copyFileSync(file('run'), file('killed'));
      whenKilled = atTheEnd;
    }
    if (deleted) {
      if (whenKilled.length)
        left.push(...(await open('killed', textAfterLaunch)));
      if (atTheEnd.length) {
        // A paused request already stopped. Only a new start would empty it.
        if (outcome === 'paused') left.push('paused');
        else
          for (const ending of Object.keys(endings)) {
            copyFileSync(file('run'), file('ended'));
            const text = await open('ended', database =>
              textAtEnd(database, ending),
            );
            left.push(...text.map(table => `${ending}: ${table}`));
          }
        left.push(...(await open('run', textAfterLaunch)));
      }
    }
    return { calls, deleted, outcome, left, written };
  };
  const { calls, outcome } = await run(0);
  const left: string[] = [];
  const written: string[] = [];
  const outcomes = new Set<string>();
  let deletions = 0;
  for (let position = 1; position <= calls + Number(afterwards); position++) {
    const result = await run(position);
    if (result.deleted) deletions += 1;
    left.push(...result.left.map(where => `${position} ${where}`));
    written.push(...result.written);
    outcomes.add(result.outcome);
  }
  return { outcome, deletions, left, written, outcomes: [...outcomes] };
}
