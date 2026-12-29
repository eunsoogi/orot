import '../../../test-support/mocks/deviceKeychain';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { createDirectPhotoReplyWriter } from '../conversationDirectPhotoReplies';
import { photoCitationArchive } from '../directPhotoCitationArchive';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { completeSavedMemorySources } from '../savedMemorySourceSetup';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import {
  liveMeasurementPeriodSource,
  makeMeasurementObservation as obs,
  measurementAt as at,
} from '../testSupport/measurementPeriodFixture';

const periodTables = [
  'conversation_artifact_periods',
  'conversation_voice_delivery_periods',
  'research_artifact_periods',
  'saved_memory_periods',
  'symptom_summary_periods',
  'visit_question_periods',
] as const;

test.each(['edited', 'deleted'] as const)(
  'legacy visit question without measurementKinds populates saved_memory_periods and closes memory when measurement is %s',
  async change => {
    const f = await setup();
    try {
      await f.db.execute('DELETE FROM health_observations');
      const mass = obs('mass-legacy', 'body_mass', 65, 'kg');
      await f.repository.put('health_observation', mass);
      const legacy = await liveMeasurementPeriodSource(f, undefined);
      await f.db.transaction(async tx => {
        await completeSavedMemorySources(tx);
        await tx.execute(
          "INSERT INTO visit_questions (id, effective_at, recorded_at, ingested_at, payload_json) VALUES ('vq-legacy', ?, ?, ?, ?)",
          [
            at,
            at,
            at,
            JSON.stringify({
              healthContextSources: [
                {
                  scope: legacy.scope,
                  revision: legacy.revision,
                  deletionGeneration: legacy.deletionGeneration,
                },
              ],
            }),
          ],
        );
        await tx.execute(
          'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
          [
            'mem-legacy',
            JSON.stringify({
              meta: {
                provenance: {
                  sourceIds: ['vq-legacy'],
                  sourceReferences: [],
                },
              },
            }),
          ],
        );
      });
      const { rows: periods } = await f.db.execute(
        "SELECT memory_id, topic FROM saved_memory_periods WHERE memory_id = 'mem-legacy'",
      );
      expect(periods).toEqual([
        { memory_id: 'mem-legacy', topic: 'measurements' },
      ]);
      if (change === 'edited') {
        await f.repository.put('health_observation', {
          ...mass,
          value: { kind: 'quantity', amount: 68, unit: 'kg' },
        });
      } else {
        await f.repository.delete('health_observation', mass.id);
      }
      const { rows: marks } = await f.db.execute(
        "SELECT report_kind, report_id, closed FROM saved_period_record_marks WHERE report_id = 'mem-legacy' AND closed = 1",
      );
      expect(marks.length).toBeGreaterThan(0);
    } finally {
      f.close();
    }
  },
);

test('direct photo replies accept captured measurements period sources with measurementKinds and reject extra keys', async () => {
  const f = await setup();
  try {
    await f.db.execute('DELETE FROM health_observations');
    await f.repository.put(
      'health_observation',
      obs('mass-photo', 'body_mass', 65, 'kg'),
    );
    const source = await liveMeasurementPeriodSource(f, ['body_mass']);
    const id = 'photo-reply:0123456789abcdef0123456789abcdef';
    const raw = JSON.stringify([source]);
    expect(photoCitationArchive(id, 'selected', at, raw)).toBeDefined();
    expect(
      photoCitationArchive(
        id,
        'selected',
        at,
        JSON.stringify([{ ...source, unexpected: true }]),
      ),
    ).toBeUndefined();
    const write = createDirectPhotoReplyWriter(f.db, async () => {});
    await expect(
      write(
        'selected',
        0,
        {
          id,
          createdAt: at,
          text: '체중 기록을 확인했습니다.',
          sources: [source],
        },
        () => true,
      ),
    ).resolves.toBeUndefined();
    const { rows } = await f.db.execute(
      'SELECT tool_sources FROM conversation_direct_photo_replies WHERE id = ?',
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(
      photoCitationArchive(id, 'selected', at, rows[0]!.tool_sources),
    ).toBeDefined();
  } finally {
    f.close();
  }
});

test('completeCanonicalLocalStorageSetup installs all six (topic, from_key, to_key) indexes on upgraded databases', async () => {
  const f = await setup();
  try {
    // Prepare an already-initialized research catalog (including research_period_policy)
    // and drop the new index to simulate opening a pre-change database on upgrade.
    await createResearchArtifactStorage(f.db).currentGeneration();
    await f.db.execute('DROP INDEX IF EXISTS research_artifact_periods_scope');
    const before = await f.db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'research_artifact_periods_scope'",
    );
    expect(before.rows).toEqual([]);

    await completeCanonicalLocalStorageSetup(f.db, f.repository, () => true);

    const { rows: indexes } = await f.db.execute(
      `SELECT tbl_name FROM sqlite_master WHERE type = 'index'
        AND tbl_name IN (${periodTables.map(t => `'${t}'`).join(',')})
        AND sql LIKE '%(topic, from_key, to_key)%'`,
    );
    expect(indexes.map(row => row.tbl_name).sort()).toEqual([...periodTables]);
  } finally {
    f.close();
  }
});
