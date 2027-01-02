import type { SqlDatabase } from '@orot/storage';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { aliasProtectedReadEpoch } from '../protectedReadEpoch';
import {
  checksAfterDeletion,
  deleteListedMemory,
  runs,
  type FilesOfDeletion,
} from './checksAfterDeletion';
import {
  comparableCalls,
  noteCalls,
  reachOf,
  type CallsOfFlow,
} from './callsOfFlow';
import { comparesCalls, fullSweep, sweepPositions } from './deletionPositions';
import {
  contents,
  deleteMemory,
  secret,
  states,
  withdraw,
  type State,
} from './deletedMemoryText';
import { placesHoldingText } from './endedRequestText';
import {
  committedContent,
  withSavedMemory,
  type SavedMemoryFiles,
  type StoredContent,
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

/** An answer goes on with what it read, so its ledger of model calls may still
 * name the text while it runs. `left` shows that the ledger ends with it. */
const ledgerOfRunningAnswer =
  /conversation_(?:operation_journal|steering_bindings)\b/;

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
 * the memory list, and no product check is skipped. `left` lists the calls after
 * which text stayed on the device: at the statement that recorded any end of the
 * request, right after the deletion when it paused, or once the app was killed
 * during or after the flow and opened its database again. `written` lists the text that a
 * flow wrote after the deletion, outside the ledger of its own model calls.
 * `outcomes` are the ends of the flows. `meanwhile` runs right after the
 * deletion, while the request still runs, and returns what it found.
 * With `sourceOnly` the source of the memory goes at that call instead. The
 * memory stays listed, and the person deletes it once the flow is over: before
 * and after the request ends, and after a new start.
 * Many deletions leave equal files, and a check of a file after the deletion runs
 * once for equal ones. A k that is shown to be equal to one that ran is skipped,
 * see `sweepPositions`. `deletions` counts it, because it is covered, and `ran`
 * does not. A deletion that ran and did not happen is in `left`. */
export const textLeftByDeletionAt = (
  state: State,
  flow: Flow,
  options: Options = {},
) => withSavedMemory(state, files => sweep(files, state, flow, options));

async function sweep(
  saved: SavedMemoryFiles,
  state: State,
  flow: Flow,
  {
    typed = 'after the deletion',
    afterwards = true,
    meanwhile = async () => [],
    sourceOnly = false,
  }: Options,
) {
  const { file, open } = saved;
  const check = checksAfterDeletion(saved);
  const comparable = comparesCalls()
    ? comparableCalls(
        await open('seed', async (_guarded, connection) =>
          contents(connection),
        ),
      )
    : () => 'not compared';
  let without: CallsOfFlow | undefined;
  const run = async (position: number) => {
    let outcome = '';
    copyFileSync(file('seed'), file('run'));
    let calls = 0;
    const { noted, watch, settled } = noteCalls(comparable);
    let deleted = false;
    const written: string[] = [];
    const left: string[] = [];
    let whenKilled: StoredContent | undefined;
    let files: FilesOfDeletion | undefined;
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
        whenKilled = await committedContent(connection, () =>
          copyFileSync(file('run'), file('killed')),
        );
        places = placesHoldingText(whenKilled.rows);
        if (await runs(guarded)) left.push(...(await meanwhile(guarded)));
      };
      const note = (sql: string, parameters?: readonly unknown[]) => {
        if (
          deleted &&
          !own &&
          !ledgerOfRunningAnswer.test(sql) &&
          JSON.stringify(parameters ?? '').includes(secret)
        )
          written.push(sql.replace(/\s+/g, ' ').slice(0, 60));
      };
      const before = async () => {
        if (own) return undefined;
        calls += 1;
        const call = calls;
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
        return call;
      };
      const database = watch(guarded, before, note);
      aliasProtectedReadEpoch(guarded, database);
      outcome = await flow(database, value => {
        type = value;
      });
      // The answer can end while the deletion before its last call still runs.
      await settled();
      if (position > calls) await remove();
      if (!whenKilled) return;
      const atTheEnd = await committedContent(connection);
      for (const place of placesHoldingText(atTheEnd.rows))
        if (!places.includes(place) && !ledgerOfRunningAnswer.test(place))
          written.push(place);
      files = { whenKilled, atTheEnd };
      if (sourceOnly) {
        copyFileSync(file('run'), file('listed'));
        await deleteListedMemory(guarded);
        files = {
          whenKilled,
          whenListed: atTheEnd,
          atTheEnd: await committedContent(connection),
        };
      }
    });
    if (calls > mostCalls) throw new Error('The flow does not end.');
    without ??= noted;
    const reach =
      position && comparesCalls()
        ? reachOf(position, noted, without)
        : position;
    const last = fullSweep() ? position : reach;
    if (files)
      left.push(...(await check({ first: position, last }, outcome, files)));
    if (position && !deleted) left.push('was not deleted');
    const behaviour = JSON.stringify([noted, outcome, left, written]);
    return { behaviour, calls, deleted, outcome, reach, left, written };
  };
  const { calls, outcome } = await run(0);
  const last = calls + Number(afterwards);
  const { results, skipped, covered, unlike } = await sweepPositions(last, run);
  const ran = [...results].sort(([one], [other]) => one - other);
  return {
    outcome,
    ran: ran.length,
    skipped: skipped.size,
    deletions: covered.filter(({ deleted }) => deleted).length,
    left: [
      ...ran.flatMap(([position, { left }]) =>
        left.map(where => `${position} ${where}`),
      ),
      ...unlike,
    ],
    written: ran.flatMap(([position, { written }]) =>
      written.map(what => `${position}: ${what}`),
    ),
    outcomes: [...new Set(ran.map(([, result]) => result.outcome))],
  };
}
