import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  deleteMemory,
  launch,
  listed,
  tablesWithText,
} from './deletedMemoryText';
import { endings, textAfterLaunch, textAtEnd } from './endedRequestText';
import { findingsByContent } from './findingsByContent';
import type { SavedMemoryFiles, StoredContent } from './savedMemoryFile';

const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

/** The person deletes the memory that stayed in the list without its source. */
export async function deleteListedMemory(database: SqlDatabase) {
  expect(await listed(database)).toContain('memory');
  expect(await deleteMemory(database)).toBe(true);
}
const textAfterDeletion = async (database: SqlDatabase) => {
  await deleteListedMemory(database);
  return tablesWithText(database);
};

export const runs = async (database: SqlDatabase) =>
  (
    await database.execute(
      "SELECT 1 FROM conversation_requests WHERE status = 'active'",
    )
  ).rows.length > 0;

/** What the files of one deletion hold: `killed` right after it, `run` once the
 * flow is over, and `listed` before the person deleted a memory whose source
 * went during the flow. */
export interface FilesOfDeletion {
  whenKilled: StoredContent;
  whenListed?: StoredContent;
  atTheEnd: StoredContent;
}

/** The position that ran, and the last one that it can stand for. */
export interface Positions {
  first: number;
  last: number;
}

/** Looks for text in the files of each deletion of a sweep, after every end of
 * the request and after a new start. Many deletions leave equal files, and each
 * check runs once for equal ones. */
export function checksAfterDeletion({ file, open }: SavedMemoryFiles) {
  const once = findingsByContent();
  const newStart = (name: string, content: StoredContent) =>
    once('new start', content, () => open(name, textAfterLaunch));

  /** The person deletes the memory only now, in the files without its source. */
  const deletedLater = async (
    positions: Positions,
    whenKilled: StoredContent,
    whenListed: StoredContent,
  ) => {
    const left: string[] = [];
    // One end for each position, because every end follows many of them. A
    // position that stands for others also takes theirs.
    const names = Object.keys(endings);
    const taken = new Set<string>();
    for (let position = positions.first; position <= positions.last; position++)
      taken.add(names[position % names.length]!);
    for (const ending of taken) {
      const check = `${ending}, then deleted`;
      left.push(
        ...(await once(check, whenListed, async () => {
          copyFileSync(file('listed'), file('ended'));
          const text = await open('ended', async database => {
            if (await runs(database)) await textAtEnd(database, ending);
            return textAfterDeletion(database);
          });
          return text.map(table => `${check}: ${table}`);
        })),
      );
    }
    for (const [name, content] of [
      ['killed', whenKilled],
      ['listed', whenListed],
    ] as const)
      left.push(
        ...(await once('new start, then deleted', content, () =>
          open(name, async database => {
            await launch(database);
            // The conversation ends what the killed app left running.
            await createConversationArtifactStorage(
              database,
            ).interruptRecoveredRequests();
            return textAfterDeletion(database);
          }),
        )),
      );
    return left;
  };

  return async (
    positions: Positions,
    outcome: string,
    { whenKilled, whenListed, atTheEnd }: FilesOfDeletion,
  ) => {
    const left: string[] = [];
    if (whenListed) {
      left.push(...(await deletedLater(positions, whenKilled, whenListed)));
      // The checks below start from the deletion, not from the lost source.
      copyFileSync(file('run'), file('killed'));
      whenKilled = atTheEnd;
    }
    if (whenKilled.withText.length)
      left.push(...(await newStart('killed', whenKilled)));
    if (atTheEnd.withText.length) {
      // A paused request already stopped. Only a new start would empty it.
      if (outcome === 'paused') left.push('paused');
      else
        for (const ending of Object.keys(endings))
          left.push(
            ...(await once(ending, atTheEnd, async () => {
              copyFileSync(file('run'), file('ended'));
              const text = await open('ended', database =>
                textAtEnd(database, ending),
              );
              return text.map(table => `${ending}: ${table}`);
            })),
          );
      left.push(...(await newStart('run', atTheEnd)));
    }
    return left;
  };
}
