import '../../../test-support/mocks/deviceKeychain';
import { removalTouchesPeriod } from '../../ragConversation/healthPeriodDeletionScope';
import { readClosedToModelUse } from '../closedToModelUse';
import { appendConversationPeriod } from '../conversationPeriodCutoff';
import {
  EMPTY_MEASUREMENTS_TOPIC,
  MEASUREMENT_TOPIC_PREFIX,
} from '../measurementPeriodTopic';
import { appendResearchInputs } from '../researchArtifactInputs';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { completeSavedMemorySources } from '../savedMemorySourceSetup';
import {
  commitStandaloneSummaryBody,
  setupStandaloneSummaryBodyReceipts,
} from '../standaloneSummaryBodyReceipts';
import {
  appendSummaryPeriod,
  setupSummaryPeriods,
} from '../symptomSummaryPeriods';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import {
  liveMeasurementPeriodSource,
  makeMeasurementObservation as obs,
  measurementAt as at,
  measurementPeriodWindow as periodWindow,
} from '../testSupport/measurementPeriodFixture';
import {
  appendVisitQuestionPeriod,
  setupVisitQuestionPeriods,
} from '../visitQuestionPeriods';
import { createVoiceDeliveryStorage } from '../voiceCallDeliveries';

const periodTables = [
  'conversation_artifact_periods',
  'conversation_voice_delivery_periods',
  'research_artifact_periods',
  'saved_memory_periods',
  'symptom_summary_periods',
  'visit_question_periods',
] as const;

test('all six period tables have (topic, from_key, to_key) indexes and persist per-kind topics', async () => {
  const f = await setup();
  try {
    const research = createResearchArtifactStorage(f.db);
    await research.currentGeneration();
    await f.db.transaction(async tx => {
      await setupSummaryPeriods(tx);
      await setupVisitQuestionPeriods(tx);
      await completeSavedMemorySources(tx);
    });
    const { rows: indexes } = await f.db.execute(
      `SELECT tbl_name FROM sqlite_master WHERE type = 'index'
        AND tbl_name IN (${periodTables.map(t => `'${t}'`).join(',')})
        AND sql LIKE '%(topic, from_key, to_key)%'`,
    );
    expect(indexes.map(row => row.tbl_name).sort()).toEqual([...periodTables]);

    const massSource = await liveMeasurementPeriodSource(f, ['body_mass']);
    await f.db.transaction(async tx => {
      await appendConversationPeriod(
        tx,
        'conv-1',
        massSource.scope,
        'conversation_artifact_periods',
        massSource.measurementKinds,
      );
      await tx.execute(
        "INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES ('sum-1', ?, 'm', '{}')",
        [at],
      );
      await appendSummaryPeriod(tx, 'sum-1', massSource);
      const vqSource = {
        scope: massSource.scope,
        revision: massSource.revision,
        deletionGeneration: massSource.deletionGeneration,
        measurementKinds: ['body_mass'],
      };
      await tx.execute(
        "INSERT INTO visit_questions (id, effective_at, recorded_at, ingested_at, payload_json) VALUES ('vq-1', ?, ?, ?, ?)",
        [at, at, at, JSON.stringify({ healthContextSources: [vqSource] })],
      );
      await appendVisitQuestionPeriod(tx, 'vq-1', vqSource);
      await tx.execute(
        'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
        [
          'mem-1',
          JSON.stringify({
            meta: { provenance: { sourceIds: ['vq-1'], sourceReferences: [] } },
          }),
        ],
      );
    });
    await createVoiceDeliveryStorage(f.db, async () => {}).recordVoiceDelivery({
      markerId: 'call-1',
      key: 'k1',
      fromOrder: 0,
      sources: [massSource],
    });
    await f.db.transaction(async tx => {
      await appendResearchInputs(tx, f.db, 1, [massSource]);
    });
    for (const table of periodTables) {
      const { rows } = await f.db.execute(`SELECT topic FROM ${table}`);
      expect(rows).toEqual([{ topic: `${MEASUREMENT_TOPIC_PREFIX}body_mass` }]);
    }
  } finally {
    f.close();
  }
});

test('empty measurements marker and legacy measurements row behave per decisions 2 and 3', async () => {
  const f = await setup();
  try {
    await f.db.execute('DELETE FROM health_observations');
    const rhr = obs('rhr-1', 'resting_heart_rate', 60, 'count/min');
    await f.repository.put('health_observation', rhr);
    const emptySource = await liveMeasurementPeriodSource(f, []);
    const legacySource = await liveMeasurementPeriodSource(f, undefined);
    await f.save('empty-turn', {
      sources: [emptySource],
      citations: [emptySource.reference],
    });
    await f.save('legacy-turn', {
      sources: [legacySource],
      citations: [legacySource.reference],
    });
    const { rows: stored } = await f.db.execute(
      'SELECT artifact_id, topic FROM conversation_artifact_periods ORDER BY artifact_id',
    );
    expect(stored).toEqual([
      { artifact_id: 'empty-turn', topic: EMPTY_MEASUREMENTS_TOPIC },
      { artifact_id: 'legacy-turn', topic: 'measurements' },
    ]);
    await f.repository.put('health_observation', {
      ...rhr,
      value: { kind: 'quantity', amount: 65, unit: 'count/min' },
    });
    expect([
      ...(await readClosedToModelUse(f.db, ['empty-turn', 'legacy-turn'])),
    ]).toEqual(['legacy-turn']);
  } finally {
    f.close();
  }
});

test('standalone_summary_body_receipts marks revision on used kind and retires on new measurement insert', async () => {
  const f = await setup();
  try {
    await f.db.execute('DELETE FROM health_observations');
    const mass = obs('mass-1', 'body_mass', 65, 'kg');
    await f.repository.put('health_observation', mass);
    const source = await liveMeasurementPeriodSource(f, ['body_mass']);
    await f.db.transaction(async tx => {
      await setupSummaryPeriods(tx);
      await setupStandaloneSummaryBodyReceipts(tx);
      await tx.execute(
        "INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES ('sum-standalone', ?, 'm', '{}')",
        [at],
      );
      await appendSummaryPeriod(tx, 'sum-standalone', source);
      await commitStandaloneSummaryBody(tx, {
        id: 'sum-standalone',
        createdAt: at,
        modelName: 'm',
        modelId: 'm',
        providerId: 'p',
        inputLineage: 'complete',
        analysis: { presentation: 'symptom_summary', hypotheses: [] },
        sources: [source],
      });
    });
    await f.repository.put('health_observation', {
      ...mass,
      value: { kind: 'quantity', amount: 66, unit: 'kg' },
    });
    const afterEdit = await f.db.execute(
      "SELECT source_revision FROM standalone_summary_body_receipts WHERE summary_id = 'sum-standalone'",
    );
    expect(afterEdit.rows[0]?.source_revision).toBe(1);
    await f.repository.put(
      'health_observation',
      obs('hr-new', 'heart_rate', 74, 'count/min'),
    );
    const afterInsert = await f.db.execute(
      "SELECT source_revision FROM standalone_summary_body_receipts WHERE summary_id = 'sum-standalone'",
    );
    expect(afterInsert.rows[0]?.source_revision).toBe(0);
  } finally {
    f.close();
  }
});

test('in-memory healthPeriodDeletionScope matches per-kind, empty, and workout overlap rules', () => {
  const rhr = {
    kind: 'health_observation' as const,
    observationKind: 'measurement',
    concept: 'resting_heart_rate',
    numeric: true,
    effectiveAt: at,
  };
  const workout = {
    kind: 'health_observation' as const,
    observationKind: 'measurement',
    concept: 'workout_duration',
    numeric: true,
    effectiveAt: at,
    endedAt: '2026-10-03T12:30:00.000Z',
  };
  expect(removalTouchesPeriod(rhr, 'measurement:body_mass', periodWindow)).toBe(
    false,
  );
  expect(
    removalTouchesPeriod(rhr, 'measurement:resting_heart_rate', periodWindow),
  ).toBe(true);
  expect(
    removalTouchesPeriod(rhr, EMPTY_MEASUREMENTS_TOPIC, periodWindow),
  ).toBe(false);
  expect(removalTouchesPeriod(rhr, 'measurements', periodWindow)).toBe(true);
  expect(
    removalTouchesPeriod(workout, 'measurement:body_mass', periodWindow),
  ).toBe(false);
  expect(
    removalTouchesPeriod(workout, 'measurement:heart_rate', periodWindow),
  ).toBe(true);
  expect(removalTouchesPeriod(workout, 'measurements', periodWindow)).toBe(
    true,
  );
});
