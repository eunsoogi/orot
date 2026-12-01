import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createAgentMemory } from '@orot/agent-memory';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';
import { savedAgentMemoryDeletion } from '../savedAgentMemoryDeletion';
import { processStatementMemoryJobs } from '../userStatementMemoryProcessing';
import { conversationStatementMemory } from '../userStatementMemory';

const turn: ConversationArtifact = {
  id: 'authored-synthetic',
  sessionId: 'authored-session',
  createdAt: '2026-11-01T10:00:00.000Z',
  providerId: 'synthetic',
  modelId: 'synthetic',
  status: 'complete',
  question: '저는 짧은 설명을 선호합니다',
  answer: 'Synthetic',
  sources: [],
};
const embedder = {
  embed: async (texts: string[]) => texts.map(() => new Float32Array([1, 0])),
};
const remember = (db: ReturnType<typeof openSqliteTestDatabase>['database']) =>
  createAgentMemory({ storage: new SqlCipherAgentMemoryStorage(db), embedder });

it.each(['upgrade archived app', 'fresh app, lazy archive'] as const)(
  'retires only the authored projection with %s',
  async startup => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-authored-memory-'));
    const path = join(dir, 'owned.sqlite');
    let connection = openSqliteTestDatabase(path);
    try {
      const db = connection.database;
      await db.execute('PRAGMA foreign_keys = OFF');
      await runMigrations(db);
      const registry = createRecordRepository(db);
      if (startup === 'fresh app, lazy archive')
        await completeCanonicalLocalStorageSetup(db, registry, () => true);
      const original = createConversationArtifactStorage(db);
      const generation = await original.currentGeneration();
      await original.createSession(turn.sessionId, generation);
      await original.append(turn);

      // Exercise upgrade from an older primary whose existing user-statement
      // trigger still writes to the global source retirement channel.
      const obsoleteEngine = await remember(db);
      await processStatementMemoryJobs(db, obsoleteEngine);
      await obsoleteEngine.close();
      if (startup === 'upgrade archived app')
        await completeCanonicalLocalStorageSetup(db, registry, () => true);
      const loaded = await readSavedLocalMemoryDatabase(db, () => true);
      expect(loaded).toHaveLength(1);
      const selected = loaded[0]!;
      const exact = savedAgentMemoryDeletion(selected);
      expect(exact).toBeDefined();

      const healthSource = {
        id: selected.id,
        sourceKind: 'user_note' as const,
        effectiveAt: turn.createdAt,
        recordedAt: turn.createdAt,
        ingestedAt: turn.createdAt,
        provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' as const },
      };
      await registry.put('source_record', healthSource);
      const active = await remember(db);
      const other = await active.remember({
        text: 'An unrelated memory linked to the same-literal health source',
        memoryKey: 'different-reviewed-source',
        kind: 'preference',
        provenance: {
          sourceIds: [healthSource.id],
          sourceReferences: [{ id: healthSource.id, kind: 'source_record' }],
          reviewState: 'human_reviewed',
        },
      });
      const afterUpgrade = (await db.execute('PRAGMA schema_version')).rows;
      await db.transaction(async tx => {
        const { installAuthoredMemoryRetirement } =
          require('../../storage/authoredMemoryRetirementSchema') as typeof import('../../storage/authoredMemoryRetirementSchema');
        await installAuthoredMemoryRetirement(tx);
      });
      expect((await db.execute('PRAGMA schema_version')).rows).toEqual(
        afterUpgrade,
      );

      // React/native focus can go true → false → true, but its captured generation cannot.
      let owner = 1;
      const originallyOwned = owner;
      owner++;
      await expect(exact?.(() => owner === originallyOwned)).rejects.toThrow(
        'owner retired',
      );
      expect(await original.read(turn.id)).toEqual(turn);
      // A different durable Memory revision cannot inherit the selected action.
      const before = (
        await db.execute(
          'SELECT record_json FROM agent_memory_records WHERE id=?',
          [selected.id],
        )
      ).rows[0]?.record_json;
      if (typeof before !== 'string')
        throw Error('Expected synthetic Memory bytes');
      await db.execute(
        "UPDATE agent_memory_records SET record_json=json_set(record_json,'$.reinforcements',42) WHERE id=?",
        [selected.id],
      );
      expect(await exact?.(() => true)).toBe(false);
      // A queued worker may still own an embedding. A lock after staging must
      // roll back both the typed retirement and the exact queued-job removal.
      await db.execute(
        "INSERT INTO user_statement_memory_jobs (source_kind, source_id) VALUES ('conversation_user_statement', ?)",
        [turn.id],
      );
      const job = () =>
        db.execute(
          'SELECT source_id FROM user_statement_memory_jobs WHERE source_id=?',
          [turn.id],
        );
      let polls = 0;
      const justEdited = (
        await readSavedLocalMemoryDatabase(db, () => true)
      ).find(row => row.id === selected.id)!;
      await expect(
        savedAgentMemoryDeletion(justEdited)?.(() => ++polls < 3),
      ).rejects.toThrow('owner retired');
      expect((await job()).rows).toHaveLength(1);
      expect(
        (
          await db.execute(
            'SELECT source_id FROM authored_memory_retirement_v1 WHERE source_id=?',
            [turn.id],
          )
        ).rows,
      ).toEqual([]);
      const currentRows = await readSavedLocalMemoryDatabase(db, () => true);
      const current = currentRows.find(row => row.id === selected.id)!;
      expect(await savedAgentMemoryDeletion(current)?.(() => true)).toBe(true);
      expect((await job()).rows).toEqual([]);
      expect(await original.read(turn.id)).toEqual(turn);
      expect(await registry.get('source_record', healthSource.id)).toEqual(
        healthSource,
      );
      expect(
        (
          await db.execute(
            'SELECT source_id FROM agent_memory_removed_sources WHERE source_id=?',
            [selected.id],
          )
        ).rows,
      ).toEqual([]);
      expect(
        (await active.recall('after deletion')).map(row => row.id),
      ).toEqual([other]);
      await active.close();
      connection.close();

      connection = openSqliteTestDatabase(path);
      const reopened = connection.database;
      await reopened.execute('PRAGMA foreign_keys = OFF');
      const surviving = createConversationArtifactStorage(reopened);
      expect(await surviving.read(turn.id)).toEqual(turn);
      expect(
        await createRecordRepository(reopened).get(
          'source_record',
          healthSource.id,
        ),
      ).toEqual(healthSource);
      const reopenedEngine = await remember(reopened);
      // A held or repeated local embedding gets a different generated row ID;
      // the immutable source-specific fence must still deny it.
      await expect(
        reopenedEngine.remember(conversationStatementMemory(turn)!),
      ).rejects.toThrow('source is retired');
      const newer = {
        ...turn,
        id: 'another-authored-synthetic',
        createdAt: '2026-11-02T10:00:00.000Z',
      };
      await surviving.append(newer);
      expect(
        await processStatementMemoryJobs(reopened, reopenedEngine),
      ).toEqual({
        failed: 0,
      });
      const results = await readSavedLocalMemoryDatabase(reopened, () => true);
      expect(results.map(row => row.memoryKey)).toEqual(
        expect.arrayContaining([
          'different-reviewed-source',
          'conversation-statement:' + newer.id,
        ]),
      );
      expect(results.filter(row => row.id === selected.id)).toEqual([]);
      expect(results).toHaveLength(2);
      await reopenedEngine.close();
      // All-local deletion of the canonical original also removes its small
      // suppression metadata; it is not a second retained copy of the source.
      await createRecordRepository(reopened).deleteAllLocalData();
      expect(
        (
          await reopened.execute(
            'SELECT source_id FROM authored_memory_retirement_v1',
          )
        ).rows,
      ).toEqual([]);
    } finally {
      connection.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
