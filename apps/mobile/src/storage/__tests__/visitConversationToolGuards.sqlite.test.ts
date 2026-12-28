import {
  appendVisitToolEventFixture,
  setupVisitConversationFixture,
} from '../../aiFeatures/integration/testSupport/visitConversationParityFixture';
import { setupConversationToolGuards } from '../conversationToolGuards';
import { RetainedSourceInvalidError } from '../../aiFeatures/integration/retainedSourceError';

type Fixture = Awaited<ReturnType<typeof setupVisitConversationFixture>>;

const mealId = 'lunch-1';
const photoReplyId = (fx: Fixture) =>
  fx.photoItem.sourceId.replace('conversation_photo:', '').split('#')[0]!;

async function countToolRows(fx: Fixture, callId: string) {
  const [events, deps] = await Promise.all([
    fx.f.archive.execute(
      'SELECT COUNT(*) AS count FROM conversation_tool_events WHERE call_id = ?',
      [callId],
    ),
    fx.f.archive.execute(
      'SELECT COUNT(*) AS count FROM conversation_tool_dependencies WHERE call_id = ?',
      [callId],
    ),
  ]);
  return [
    Number(events.rows[0]?.count ?? 0),
    Number(deps.rows[0]?.count ?? 0),
  ] as const;
}

async function writeTypedMarker(
  fx: Fixture,
  table: 'source_deletion_tombstones' | 'agent_memory_removed_sources',
  sourceId: string,
  kind: 'meal_record' | 'conversation_photo',
) {
  await fx.f.archive.execute(
    'INSERT INTO typed_deletion_write_context (marker_table, source_id) VALUES (?, ?)',
    [table, sourceId],
  );
  await fx.f.archive.execute(
    'INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES (?, ?, ?)',
    [table, sourceId, kind],
  );
  await fx.f.archive.execute(`INSERT INTO ${table} (source_id) VALUES (?)`, [
    sourceId,
  ]);
}

const mutations: readonly (readonly [
  string,
  'meal' | 'photo',
  string,
  'meal' | 'photo' | 'session',
])[] = [
  [
    'meal menu update',
    'meal',
    `UPDATE meal_entries SET payload_json = json_set(payload_json, '$.menuNames[0]', '라면') WHERE id = ?`,
    'meal',
  ],
  [
    'meal soft delete',
    'meal',
    `UPDATE meal_entries SET deleted_at = '2026-10-08T00:00:00Z' WHERE id = ?`,
    'meal',
  ],
  [
    'meal physical delete',
    'meal',
    'DELETE FROM meal_entries WHERE id = ?',
    'meal',
  ],
  [
    'photo reply delete',
    'photo',
    'DELETE FROM conversation_direct_photo_replies WHERE id = ?',
    'photo',
  ],
  [
    'photo reply update',
    'photo',
    'UPDATE conversation_direct_photo_replies SET photo_count = 0 WHERE id = ?',
    'photo',
  ],
  [
    'photo deleted artifact',
    'photo',
    'INSERT INTO conversation_deleted_artifacts (id) VALUES (?)',
    'photo',
  ],
  [
    'photo invalid parent',
    'photo',
    'INSERT INTO conversation_invalid_parents (id) VALUES (?)',
    'photo',
  ],
  [
    'photo session hidden',
    'photo',
    'UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = ?',
    'session',
  ],
  [
    'photo session removed',
    'photo',
    'INSERT INTO conversation_artifact_removed_sessions (id) VALUES (?)',
    'session',
  ],
];

describe('Visit conversation tool-event guards, upgrade migration, and tombstone write fences', () => {
  test.each(mutations)(
    'cleans up tool events and dependencies on %s',
    async (_label, kind, sql, target) => {
      const fx = await setupVisitConversationFixture(1, 'tool-guard-session');
      try {
        await appendVisitToolEventFixture(
          kind,
          fx,
          'tool-guard-session',
          `call-${kind}`,
        );
        expect(await countToolRows(fx, `call-${kind}`)).toEqual([1, 2]);
        const id =
          target === 'meal'
            ? mealId
            : target === 'photo'
              ? photoReplyId(fx)
              : String(
                  (
                    await fx.f.archive.execute(
                      'SELECT session_id FROM conversation_direct_photo_replies WHERE id = ?',
                      [photoReplyId(fx)],
                    )
                  ).rows[0]!.session_id,
                );
        await fx.f.archive.execute(sql, [id]);
        expect(await countToolRows(fx, `call-${kind}`)).toEqual([0, 0]);
      } finally {
        fx.f.close();
      }
    },
  );

  test('replaces legacy tombstone trigger on upgraded DB so typed tombstones retire visit tool events', async () => {
    const fx = await setupVisitConversationFixture(1, 'upgrade-tool-session');
    try {
      await fx.f.archive.transaction(async tx => {
        await tx.execute('DROP TRIGGER tool_marker_source_deletion_tombstones');
        await tx.execute(
          `CREATE TRIGGER tool_marker_source_deletion_tombstones AFTER INSERT ON source_deletion_tombstones BEGIN
           DELETE FROM conversation_tool_events WHERE EXISTS (
             SELECT 1 FROM conversation_tool_dependencies d WHERE d.record_id = NEW.source_id AND d.record_kind = 'legacy_only'
           ); END`,
        );
        await setupConversationToolGuards(tx);
        const before = (await tx.execute('PRAGMA schema_version')).rows[0]
          ?.schema_version;
        await setupConversationToolGuards(tx);
        expect(
          (await tx.execute('PRAGMA schema_version')).rows[0]?.schema_version,
        ).toBe(before);
      });
      await appendVisitToolEventFixture(
        'meal',
        fx,
        'upgrade-tool-session',
        'call-up-meal',
      );
      await appendVisitToolEventFixture(
        'photo',
        fx,
        'upgrade-tool-session',
        'call-up-photo',
      );
      await writeTypedMarker(
        fx,
        'source_deletion_tombstones',
        mealId,
        'meal_record',
      );
      await writeTypedMarker(
        fx,
        'source_deletion_tombstones',
        photoReplyId(fx),
        'conversation_photo',
      );
      expect(await countToolRows(fx, 'call-up-meal')).toEqual([0, 0]);
      expect(await countToolRows(fx, 'call-up-photo')).toEqual([0, 0]);
    } finally {
      fx.f.close();
    }
  });

  test.each([
    ['source_deletion_tombstones', 'meal'],
    ['source_deletion_tombstones', 'photo'],
    ['agent_memory_removed_sources', 'meal'],
    ['agent_memory_removed_sources', 'photo'],
  ] as const)(
    'appendToolEvent rejects %s-marked %s visit tool sources',
    async (table, kind) => {
      const fx = await setupVisitConversationFixture(1, 'fence-tool-session');
      try {
        await writeTypedMarker(
          fx,
          table,
          kind === 'meal' ? mealId : photoReplyId(fx),
          kind === 'meal' ? 'meal_record' : 'conversation_photo',
        );
        await expect(
          appendVisitToolEventFixture(
            kind,
            fx,
            'fence-tool-session',
            'call-fenced',
          ),
        ).rejects.toThrow(RetainedSourceInvalidError);
      } finally {
        fx.f.close();
      }
    },
  );
});
