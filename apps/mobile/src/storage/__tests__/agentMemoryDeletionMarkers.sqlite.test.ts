import { writeAgentMemoryDeletionMarkers } from '../agentMemoryDeletionMarkers';
import { fixture } from '../testSupport/agentMemoryCascadeFixture';

const memoryMarkers = "marker_table = 'agent_memory_removed_sources'";
const descendantKinds = ['transcript_family', 'transcript_segment'] as const;

test('records multi-kind deletion fences with bounded bridge calls and no write context left behind', async () => {
  const f = await fixture();
  try {
    const ids = Array.from(
      { length: 16 },
      (_, i) => `synthetic-descendant-${i}`,
    );
    let calls = 0;
    await f.database.transaction(async sql => {
      const changed = await writeAgentMemoryDeletionMarkers(
        {
          execute(query, parameters) {
            calls += 1;
            return sql.execute(query, parameters);
          },
        },
        new Set(ids),
        new Map(ids.map(id => [id, descendantKinds])),
      );
      expect(changed).toBe(true);
    });
    const markers = await f.database.execute(
      `SELECT source_id, kind FROM typed_deletion_markers WHERE ${memoryMarkers}`,
    );
    expect(markers.rows).toHaveLength(ids.length * descendantKinds.length);
    expect(markers.rows).toEqual(
      expect.arrayContaining(
        ids.flatMap(source_id =>
          descendantKinds.map(kind => ({ source_id, kind })),
        ),
      ),
    );
    expect(
      (
        await f.database.execute(
          `SELECT source_id FROM typed_deletion_write_context WHERE ${memoryMarkers}`,
        )
      ).rows,
    ).toEqual([]);
    expect(await f.storage.listRemovedSourceIds()).toHaveLength(ids.length);
    // This counts driver invocations, not native elapsed time.
    expect(calls).toBe(ids.length * 5);
  } finally {
    f.close();
  }
});

test('keeps legacy fences global and replays typed growth exactly once without touching unrelated markers', async () => {
  const f = await fixture();
  try {
    await f.database.execute(
      'INSERT INTO agent_memory_removed_sources (source_id) VALUES (?), (?)',
      ['synthetic-legacy', 'synthetic-neighbor'],
    );
    const write = async (id: string, kinds: readonly string[]) => {
      let changed = false;
      await f.database.transaction(async sql => {
        changed = await writeAgentMemoryDeletionMarkers(
          sql,
          new Set([id]),
          new Map([[id, kinds]]),
        );
      });
      return changed;
    };
    expect(await write('synthetic-legacy', descendantKinds)).toBe(true);
    expect(await write('synthetic-typed', ['transcript_family'])).toBe(true);
    await f.database.execute('CREATE TABLE synthetic_fence_events (id TEXT)');
    await f.database.execute(
      'CREATE TRIGGER synthetic_fence_observation AFTER INSERT ON agent_memory_removed_sources BEGIN INSERT INTO synthetic_fence_events VALUES (NEW.source_id); END',
    );
    expect(await write('synthetic-typed', descendantKinds)).toBe(true);
    expect(await write('synthetic-typed', descendantKinds)).toBe(false);
    expect(
      (await f.database.execute('SELECT id FROM synthetic_fence_events')).rows,
    ).toEqual([{ id: 'synthetic-typed' }]);
    expect(
      (
        await f.database.execute(
          `SELECT source_id, kind FROM typed_deletion_markers WHERE ${memoryMarkers} ORDER BY source_id, kind`,
        )
      ).rows,
    ).toEqual([
      { source_id: 'synthetic-legacy', kind: '*' },
      { source_id: 'synthetic-typed', kind: 'transcript_family' },
      { source_id: 'synthetic-typed', kind: 'transcript_segment' },
    ]);
  } finally {
    f.close();
  }
});
