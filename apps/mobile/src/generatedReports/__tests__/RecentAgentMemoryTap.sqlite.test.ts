import { createRecordRepository, runMigrations } from '@orot/storage';
import { NativeModules } from 'react-native';
import { installRecentAgentMemoryTapSchema } from '../../storage/recentAgentMemoryTapSchema';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import { catalogRowOwner } from '../catalogRowOwner';
import { readProtectedRecentMaterialPage } from '../certifiedRecentMaterialPage';
import {
  recentAgentMemoryDetailProof,
  reopenCertifiedRecentAgentMemory,
} from '../recentMemoryTap';

const at = Date.parse('2026-11-24T01:00:00.000Z');
const sample = (text: string) => ({
  id: 'synthetic-agent-memory',
  text,
  vector: new Float32Array([1]),
  tags: [],
  entities: [],
  importance: 0.5,
  createdAt: at,
  reinforcements: 0,
  meta: {
    memoryKey: 'synthetic-agent-memory',
    kind: 'preference',
    provenance: { sourceIds: [], reviewState: 'user_confirmed' },
  },
});
const generation = '00000000-0000-4000-8000-000000000001';

test.each([
  'unchanged',
  'unrelated-write',
  'change-and-revert',
  'delete-recreate',
  'soft-hide',
  'native-denial',
  'generation-change',
  'owner-loss',
  'wrong-rewrite-trigger',
  'wrong-schema-before-list',
  'rewrite-trigger-schema-ABA',
  'missing-sequence',
  'write-during-final-native-confirmation',
  'unsupported',
] as const)('keeps exact Agent Memory tap scope: %s', async mode => {
  const prior = NativeModules.ConversationExecutionModule;
  const f = openInterleavableRecentSourceDatabase();
  const database = guardedNativeDatabase(f.database);
  const memory = new SqlCipherAgentMemoryStorage(database);
  const grant = jest.fn(async (): Promise<unknown> => generation);
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: grant,
  };
  let owner = true;
  let tab = 1;
  try {
    await runMigrations(database);
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    await memory.append(sample('Synthetic first body'));
    if (mode === 'wrong-schema-before-list') {
      await database.execute('DROP TRIGGER agent_memory_recent_tap_rewrite');
      await database.execute(
        'CREATE TRIGGER agent_memory_recent_tap_rewrite AFTER UPDATE OF id, record_json ON agent_memory_records BEGIN SELECT 1; END',
      );
      const previous = await database.execute(
        "SELECT sql FROM sqlite_master WHERE name='agent_memory_recent_tap_rewrite'",
      );
      await database.transaction(installRecentAgentMemoryTapSchema);
      expect(
        await database.execute(
          "SELECT sql FROM sqlite_master WHERE name='agent_memory_recent_tap_rewrite'",
        ),
      ).toEqual(previous);
    }
    let page = await readProtectedRecentMaterialPage(
      { database, isCurrent: () => owner },
      undefined,
      { signal: new AbortController().signal, isCurrent: () => tab === 1 },
    );
    while (page.kind === 'pending') page = await page.advance();
    const row = page.rows.find(candidate => candidate.id === sample('').id)!;
    expect(row).toBeDefined();
    expect(JSON.stringify(row)).not.toContain('Synthetic first body');
    tab = 3;
    expect(page.witness.isCurrent()).toBe(false);
    if (mode === 'unrelated-write')
      await database.execute(
        "INSERT INTO agent_memory_removed_sources(source_id) VALUES('synthetic-unrelated')",
      );
    if (mode === 'wrong-rewrite-trigger') {
      await database.execute('DROP TRIGGER agent_memory_recent_tap_rewrite');
      await database.execute(
        'CREATE TRIGGER agent_memory_recent_tap_rewrite AFTER UPDATE OF id, record_json ON agent_memory_records BEGIN SELECT 1; END',
      );
      await memory.append(
        sample('Synthetic replaced without sequence advance'),
      );
    }
    if (mode === 'rewrite-trigger-schema-ABA') {
      const original = await database.execute(
        "SELECT sql FROM sqlite_master WHERE name='agent_memory_recent_tap_rewrite'",
      );
      await database.execute('DROP TRIGGER agent_memory_recent_tap_rewrite');
      await memory.append(sample('Synthetic replaced between schema states'));
      await database.execute(String(original.rows[0]?.sql));
    }
    if (mode === 'missing-sequence')
      await database.execute('DELETE FROM agent_memory_recent_tap_sequence_v1');

    if (mode === 'change-and-revert') {
      await memory.append(sample('Synthetic updated body'));
      await memory.append(sample('Synthetic first body'));
    }
    if (mode === 'delete-recreate') {
      await database.execute('DELETE FROM agent_memory_records WHERE id = ?', [
        row.id,
      ]);
      await memory.append(sample('Synthetic first body'));
    }
    if (mode === 'soft-hide')
      await database.execute(
        'INSERT OR IGNORE INTO agent_memory_removed_sources(source_id) VALUES (?)',
        [row.id],
      );
    if (mode === 'native-denial') grant.mockResolvedValue(null);
    if (mode === 'generation-change')
      grant
        .mockResolvedValueOnce(generation)
        .mockResolvedValue('00000000-0000-4000-8000-000000000002');
    if (mode === 'owner-loss') owner = false;
    if (mode === 'unsupported')
      NativeModules.ConversationExecutionModule = undefined;
    if (mode === 'write-during-final-native-confirmation')
      grant
        .mockResolvedValueOnce(generation)
        .mockImplementationOnce(async () => {
          await memory.append(
            sample('Synthetic changed during final confirmation'),
          );
          return generation;
        });
    const select = jest.fn();
    const pending = reopenCertifiedRecentAgentMemory(
      row,
      () => tab === 3,
      select,
    );
    if (mode === 'unsupported' || mode === 'wrong-schema-before-list') {
      expect(pending).toBeUndefined();
      expect(select).not.toHaveBeenCalled();
      return;
    }
    expect(pending).toBeDefined();
    await pending;
    if (mode !== 'unchanged' && mode !== 'unrelated-write') {
      expect(select).not.toHaveBeenCalled();
      return;
    }
    expect(select).toHaveBeenCalledTimes(1);
    const selectedOwner = catalogRowOwner(select.mock.calls[0]?.[0]);
    const proof = recentAgentMemoryDetailProof(selectedOwner);
    expect(await proof?.(() => true)).toBe(true);
    await memory.append(sample('Synthetic changed after tap'));
    expect(await proof?.(() => true)).toBe(false);
  } finally {
    NativeModules.ConversationExecutionModule = prior;
    f.close();
  }
});

test('canonical setup attests existing eligible v22 rows exactly once without changing their bytes', async () => {
  const f = openInterleavableRecentSourceDatabase();
  const database = guardedNativeDatabase(f.database);
  const repository = createRecordRepository(database);
  const memory = new SqlCipherAgentMemoryStorage(database);
  try {
    await runMigrations(database);
    await memory.append(sample('Synthetic reviewed prior install'));
    const rows = () =>
      database.execute(
        'SELECT id, record_json, recent_metadata_version FROM agent_memory_records',
      );
    const before = await rows();
    expect(before.rows).toEqual([
      expect.objectContaining({ recent_metadata_version: 1 }),
    ]);
    const noReceipt = await database.execute(
      "SELECT 1 FROM sqlite_master WHERE name='agent_memory_recent_tap_v1'",
    );
    expect(noReceipt.rows).toEqual([]);
    const setup = () =>
      completeCanonicalLocalStorageSetup(database, repository, () => true);
    await setup();
    const receipt = () =>
      database.execute(
        'SELECT id,CAST(stamp AS TEXT) AS stamp FROM agent_memory_recent_tap_v1',
      );
    const version = () => database.execute('PRAGMA user_version');
    const cookie = () => database.execute('PRAGMA schema_version');
    expect((await version()).rows).toEqual([{ user_version: 22 }]);
    expect(await rows()).toEqual(before);
    const stamp = await receipt();
    expect(stamp.rows).toEqual([{ id: sample('').id, stamp: '1' }]);
    const installed = await cookie();
    await database.transaction(installRecentAgentMemoryTapSchema);
    expect(await cookie()).toEqual(installed);
    expect(await receipt()).toEqual(stamp);
    await memory.append(sample('Synthetic body after upgrade'));
    expect(await receipt()).not.toEqual(stamp);
  } finally {
    f.close();
  }
});
