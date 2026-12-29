import type { SavedPeriodSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { appendConversationPeriod } from '../conversationPeriodCutoff';
import { setupPeriodRecordMarks } from '../periodRecordMarks';
import { appendResearchInputs } from '../researchArtifactInputs';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { completeSavedMemorySources } from '../savedMemorySourceSetup';
import {
  appendSummaryPeriod,
  setupSummaryPeriods,
} from '../symptomSummaryPeriods';
import {
  appendVisitQuestionPeriod,
  setupVisitQuestionPeriods,
} from '../visitQuestionPeriods';
import { createVoiceDeliveryStorage } from '../voiceCallDeliveries';
import type { setup } from './conversationHistoryDisplayFixture';
import { measurementAt as at } from './measurementPeriodFixture';

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Install the period tables of all six kinds of saved results. */
export async function setupPeriodOwners(f: Fixture) {
  await createResearchArtifactStorage(f.db).currentGeneration();
  await f.db.transaction(async tx => {
    await setupSummaryPeriods(tx);
    await setupVisitQuestionPeriods(tx);
    // The app opens with this table, so its marks are normally there already.
    await setupPeriodRecordMarks(tx, 'visit_question');
    await completeSavedMemorySources(tx);
  });
}

/** Save one synthetic result of each kind that cites this period. */
export async function savePeriodInEveryOwner(
  f: Fixture,
  source: SavedPeriodSummarySource,
) {
  const { scope, revision, deletionGeneration, measurementKinds } = source;
  const visitSource = {
    scope,
    revision,
    deletionGeneration,
    measurementKinds,
  } as Parameters<typeof appendVisitQuestionPeriod>[2];
  await f.db.transaction(async tx => {
    await appendConversationPeriod(
      tx,
      'conv-1',
      scope,
      'conversation_artifact_periods',
      measurementKinds,
    );
    await tx.execute(
      "INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES ('sum-1', ?, 'm', '{}')",
      [at],
    );
    await appendSummaryPeriod(tx, 'sum-1', source);
    await tx.execute(
      "INSERT INTO visit_questions (id, effective_at, recorded_at, ingested_at, payload_json) VALUES ('vq-1', ?, ?, ?, ?)",
      [at, at, at, JSON.stringify({ healthContextSources: [visitSource] })],
    );
    await appendVisitQuestionPeriod(tx, 'vq-1', visitSource);
    await tx.execute(
      'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
      [
        'mem-1',
        JSON.stringify({
          meta: { provenance: { sourceIds: ['vq-1'], sourceReferences: [] } },
        }),
      ],
    );
    await appendResearchInputs(tx, f.db, 1, [source]);
  });
  await createVoiceDeliveryStorage(f.db, async () => {}).recordVoiceDelivery({
    markerId: 'call-1',
    key: 'k1',
    fromOrder: 0,
    sources: [source],
  });
}

/** The kinds of saved results that are closed to models. */
export async function closedPeriodOwners(f: Pick<Fixture, 'db'>) {
  const { rows } = await f.db.execute(
    `SELECT report_kind FROM saved_period_record_marks
      WHERE closed = 1 AND report_kind NOT GLOB 'deleted:*' ORDER BY report_kind`,
  );
  return rows.map(row => row.report_kind);
}
