import '../../../test-support/mocks/conversationExecution';
import { pairRows } from '../../../test-support/pairRows';
// Before the storage helpers, because it replaces the modules that they load.
import {
  openApp,
  phoneLock,
  restart,
  stopDeletion,
} from '../testSupport/stoppedSourceDeletion';
import { cleanup, render, screen } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { t } from '../../i18n';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { unusableAgentMemoryIds } from '../../storage/savedMemorySourceState';
import { readStoppedSourceDeletions } from '../../storage/stoppedSourceDeletions';
import { deleteMemory } from '../../storage/testSupport/deletedMemoryText';
import { asBefore } from '../../storage/testSupport/earlierMemoryBuild';
import {
  insertMemory,
  listedMemories,
  memoryOver,
  storedMemories,
} from '../../storage/testSupport/memoriesOverSources';
import { SavedMemorySwipeRow } from '../SavedMemorySwipeRow';
import {
  column,
  deletionRecords,
  kinds,
  rowsOf,
} from '../testSupport/syntheticSources';

beforeEach(() => {
  phoneLock();
});

const stops = ['step 2 fails', 'closed between the steps'] as const;
const builds = ['this build', 'an earlier build'] as const;
const cases = pairRows(
  kinds,
  stops.flatMap(stop => builds.map(build => [stop, build] as const)),
).map(([kind, row]) => [kind, ...row] as const);

/** Memories over the source that is deleted, over the one that stays, over
 * both, over the first memory, and one that the person deletes. */
async function saveMemories(db: SqlDatabase, id: string, kept: string) {
  const source = (value: string) => ({ id: value, kind: 'source_record' });
  for (const memory of [
    memoryOver('over', [source(id)]),
    memoryOver('both', [source(kept), source(id)]),
    memoryOver('above', [{ id: 'over', kind: 'reviewed_memory' }]),
    memoryOver('other', [source(kept)]),
    memoryOver('forgotten', [source(kept)]),
  ])
    await insertMemory(db, memory);
  await deleteMemory(db, 'forgotten');
}

const closed = ['above', 'both', 'over'];

/** The stored rows, what AI can read, and what the memory list says. */
async function memoriesOf(db: SqlDatabase) {
  // First, because a read of the list writes down what it finds.
  const unusable = await unusableAgentMemoryIds(db);
  const readable = await new SqlCipherAgentMemoryStorage(db).listRecords();
  const rows = await listedMemories(db);
  const notReused: string[] = [];
  for (const row of rows) {
    await render(
      <SavedMemorySwipeRow
        row={row}
        enabled
        disabled={false}
        revealed={false}
        onReveal={() => {}}
        divider={false}
        onDelete={() => {}}
      />,
    );
    expect(
      screen.getByText(`Synthetic memory ${row.id} second line`),
    ).toBeTruthy();
    if (screen.queryByText(t('savedMemory.notReused'), { exact: false }))
      notReused.push(row.id);
    await cleanup();
  }
  return {
    unusable: closed.filter(id => unusable.has(id)),
    readable: readable.map(row => row.id),
    listed: rows.map(row => row.id).sort(),
    notReused: notReused.sort(),
  };
}

const expected = {
  unusable: closed,
  readable: ['other'],
  listed: [...closed, 'other'].sort(),
  notReused: closed,
};

test.each(cases)(
  'the memories over a %s stay listed and closed to AI while its deletion is finished (%s in %s)',
  (kind, stop, build) =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(
        f,
        kind,
        stop,
        'list',
        async (...ids) => {
          await saveMemories(f.database, ...ids);
          if (build === 'this build') return;
          // Its triggers watch the saved answers.
          await createConversationArtifactStorage(
            f.database,
          ).currentGeneration();
          await asBefore(f.database);
        },
      );
      const opened = await restart(filename);
      const { database } = opened;
      const before = await storedMemories(database);

      // The first step names the source by its kind only. No mark that a memory
      // or the upgrade writes adds one or takes it away.
      const kindsOf = (source: string) =>
        column(
          database,
          `SELECT kind FROM typed_deletion_markers WHERE marker_table = 'agent_memory_removed_sources' AND source_id = '${source}'`,
        );
      expect(await kindsOf(id)).toEqual(['source_record']);
      expect(await kindsOf(kept)).toEqual([]);
      expect(
        (await readStoppedSourceDeletions(database)).map(item => item.id),
      ).toEqual([id]);
      expect(await memoriesOf(database)).toEqual(expected);
      expect(await kindsOf(id)).toEqual(['source_record']);

      const broken = openApp({
        database,
        files,
        kind,
        inStep2: () => {
          throw new Error('Synthetic step 2 failure');
        },
      });
      await broken.start();
      expect(await rowsOf(database, id)).toEqual(['source', 'text']);
      expect(await kindsOf(id)).toEqual(['source_record']);
      expect(await memoriesOf(database)).toEqual(expected);

      await openApp({ database, files, kind }).start();
      expect(await rowsOf(database, id)).toEqual([]);
      expect(await rowsOf(database, kept)).toEqual(['source', 'text']);
      expect(await deletionRecords(database)).toEqual([id]);
      expect(await memoriesOf(database)).toEqual(expected);
      expect(await storedMemories(database)).toEqual(before);
      opened.close();

      // The next start neither removes them nor gives them back to AI.
      const again = await restart(filename);
      await openApp({ database: again.database, files, kind }).start();
      expect(await readStoppedSourceDeletions(again.database)).toEqual([]);
      expect(await memoriesOf(again.database)).toEqual(expected);
      expect(await storedMemories(again.database)).toEqual(before);
      again.close();
    }),
);
