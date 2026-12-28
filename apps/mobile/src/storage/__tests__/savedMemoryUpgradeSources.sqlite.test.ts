import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { unusableAgentMemoryIds } from '../savedMemorySourceState';
import { launch } from '../testSupport/deletedMemoryText';
import { asBefore } from '../testSupport/earlierMemoryBuild';
import { starts } from '../testSupport/freshStarts';
import {
  at,
  insertMemory,
  memoryOver,
} from '../testSupport/memoriesOverSources';

test('an upgrade withdraws the memories whose source AI could not use any more', () =>
  starts(
    async db => {
      await launch(db);
      await asBefore(db);
      const repository = createRecordRepository(db);
      const history = createManualHistoryRepository(db);
      const note = {
        ...{ kind: 'note' as const, title: 'Synthetic', details: 'Synthetic' },
        effectiveDate: { status: 'unknown' as const },
      };
      const [kept, replaced] = [
        await history.create(note),
        await history.create(note),
      ];
      const next = await history.correct(replaced.id, {
        ...note,
        details: 'Corrected',
      });
      const symptom = (id: string) =>
        db.execute(
          'INSERT INTO symptom_entries (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
          [
            ...[id, at, at, at],
            JSON.stringify({
              ...{ id, effectiveAt: at, recordedAt: at, ingestedAt: at },
              provenance: {
                origin: 'imported',
                source: { system: 'healthkit' },
                sourceRecordIds: [`sample-${id}`],
              },
            }),
          ],
        );
      await symptom('symptom');
      await symptom('deleted-symptom');
      await db.execute(
        "INSERT INTO legacy_symptom_deleted (id) VALUES ('deleted-symptom')",
      );
      await repository.put('health_observation', {
        ...healthObservation('derived', 'heart_rate', at),
        provenance: { origin: 'derived', sourceRecordIds: ['deleted-record'] },
      } as never);
      await repository.put('health_observation', {
        ...healthObservation(
          'healthkit:restingHeartRate:sample',
          'resting_heart_rate',
          at,
        ),
        provenance: {
          origin: 'imported',
          source: { system: 'healthkit' },
          sourceRecordIds: ['sample-kept-from-ai'],
        },
      } as never);
      for (const [id, deletedAt] of [
        ['meal', null],
        ['deleted-meal', at],
      ])
        await db.execute(
          "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json, deleted_at) VALUES (?, ?, '2026-10-01', ?, '{}', ?)",
          [id!, at, at, deletedAt!],
        );
      for (const [id, hidden] of [
        ['shown', 0],
        ['hidden', 1],
      ] as const) {
        await db.execute(
          'INSERT INTO conversation_artifact_sessions (id, generation, hidden) VALUES (?, 0, ?)',
          [id, hidden],
        );
        await db.execute(
          "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, ?, ?, 'Synthetic')",
          [`photo-reply:${id}`, id, at],
        );
      }
      for (const [id, source, kind] of [
        ['kept-note', kept.id, 'manual_history'],
        ['next-note', next.id, 'manual_history'],
        ['replaced-note', replaced.id, 'manual_history'],
        ['symptom-row', 'symptom', 'symptom_entry'],
        ['symptom-sample', 'sample-symptom', 'symptom_entry'],
        ['deleted-symptom-row', 'deleted-symptom', 'symptom_entry'],
        ['deleted-symptom-sample', 'sample-deleted-symptom', 'symptom_entry'],
        ['derived-only', 'deleted-record', 'source_record'],
        ['kept-from-ai', 'sample-kept-from-ai', 'health_observation'],
        ['meal', 'meal', 'meal_record'],
        ['deleted-meal', 'deleted-meal', 'meal_record'],
        ['missing-meal', 'missing', 'meal_record'],
        ['photo', 'photo-reply:shown#1', 'conversation_photo'],
        ['hidden-photo', 'photo-reply:hidden#1', 'conversation_photo'],
        ['missing-photo', 'photo-reply:missing#1', 'conversation_photo'],
      ] as const)
        await insertMemory(db, memoryOver(id, [{ id: source, kind }]));
    },
    async db => {
      await launch(db);
      const unusable = [...(await unusableAgentMemoryIds(db))].sort();
      expect(unusable).toEqual([
        ...['deleted-meal', 'deleted-symptom-row', 'deleted-symptom-sample'],
        ...['derived-only', 'hidden-photo', 'kept-from-ai', 'missing-meal'],
        ...['missing-photo', 'replaced-note'],
      ]);
    },
  ));
