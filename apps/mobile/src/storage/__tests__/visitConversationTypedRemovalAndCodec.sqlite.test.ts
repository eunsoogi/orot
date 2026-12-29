import { createRetainedVisitTurnFixture } from '../../aiFeatures/integration/testSupport/visitConversationParityFixture';
import { decodeConversationArtifact } from '../conversationArtifactCodec';
import { readClosedToModelUse } from '../closedToModelUse';

describe('Visit conversation typed deletion triggers and codec payload safety', () => {
  test('typed_deletion_write_context with meal_record writes saved_report_source_edits for committed turns and deletes uncommitted turns', async () => {
    const fx = await createRetainedVisitTurnFixture('meal');
    try {
      await fx.f.archive.execute(
        `INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, ?, ?)`,
        [fx.turnId, 'visit-session', fx.turnId],
      );
      const uncommittedId = 'visit-turn-meal-uncommitted';
      await fx.storage.append({ ...fx.artifact, id: uncommittedId });

      // Staged typed removal (agent_memory_removed_sources) deletes uncommitted turn.
      await fx.f.archive.execute(
        `INSERT INTO typed_deletion_write_context (marker_table, source_id) VALUES ('agent_memory_removed_sources', ?)`,
        ['lunch-1'],
      );
      await fx.f.archive.execute(
        `INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES ('agent_memory_removed_sources', ?, 'meal_record')`,
        ['lunch-1'],
      );
      await fx.f.archive.execute(
        `INSERT INTO agent_memory_removed_sources (source_id) VALUES (?)`,
        ['lunch-1'],
      );
      const remainingUncommitted = await fx.f.archive.execute(
        'SELECT id FROM conversation_artifacts WHERE id = ?',
        [uncommittedId],
      );
      expect(remainingUncommitted.rows).toHaveLength(0);

      // Committed typed tombstone writes saved_report_source_edits receipt for committed turn.
      await fx.f.archive.execute(
        `INSERT INTO typed_deletion_write_context (marker_table, source_id) VALUES ('source_deletion_tombstones', ?)`,
        ['lunch-1'],
      );
      await fx.f.archive.execute(
        `INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES ('source_deletion_tombstones', ?, 'meal_record')`,
        ['lunch-1'],
      );
      await fx.f.archive.execute(
        `INSERT INTO source_deletion_tombstones (source_id) VALUES (?)`,
        ['lunch-1'],
      );
      const receipts = await fx.f.archive.execute(
        `SELECT report_id FROM saved_report_source_edits WHERE report_kind = 'generated_conversation' AND report_id = ?`,
        [fx.turnId],
      );
      expect(receipts.rows).toHaveLength(1);
      expect(
        (await readClosedToModelUse(fx.f.archive, [fx.turnId])).has(fx.turnId),
      ).toBe(true);
    } finally {
      fx.f.close();
    }
  });

  test('codec rejects raw JPEG bytes, POSIX paths, 120-char base64, and URI schemes in Visit meal and photo metadata', async () => {
    const photoFx = await createRetainedVisitTurnFixture('photo');
    const mealFx = await createRetainedVisitTurnFixture('meal');
    try {
      const badPhotoObservations = [
        '\xff\xd8\xff\xe0\x00\x10JFIF synthetic',
        '/var/mobile/Containers/Data/Application/photo.jpg',
        'A'.repeat(120),
      ];
      for (const bad of badPhotoObservations) {
        const mutated = JSON.parse(JSON.stringify(photoFx.artifact));
        mutated.sources[1].reference.locator.source.observation = bad;
        expect(decodeConversationArtifact(JSON.stringify(mutated))).toBeNull();
      }
      const badMealLabels = [
        'file:///var/mobile/Containers/meal.jpg',
        'data:image/jpeg;base64,/9j/4AAQ',
        '/private/var/mobile/meal.jpg',
      ];
      for (const bad of badMealLabels) {
        const mutated = JSON.parse(JSON.stringify(mealFx.artifact));
        mutated.sources[1].reference.locator.source.label = bad;
        expect(decodeConversationArtifact(JSON.stringify(mutated))).toBeNull();
      }
    } finally {
      photoFx.f.close();
      mealFx.f.close();
    }
  });
});
