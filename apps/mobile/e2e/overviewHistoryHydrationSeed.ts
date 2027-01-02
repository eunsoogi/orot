import {
  createDailyReportIdentity,
  HealthObservationSchema,
} from '@orot/domain';
import {
  STORAGE_TABLES,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { createConversationArtifactStorage } from '../src/storage/conversationArtifactStorage';
import { createDailyReportStorage } from '../src/storage/dailyReportStorage';
import { seedRoutesDailyReport } from './routesDailyReportFixture';

const providerId = 'synthetic-history';
const modelId = 'synthetic-history-local';
export const historyFixtureReportId = 'synthetic-history-late-report';
const day = '2035-01-01T01:00:00.000Z';
export const lastReply = 'Synthetic history retained last reply';
export const lateReportText = 'Synthetic late report line';
const report = Array.from(
  { length: 9 },
  (_, index) =>
    `${lateReportText} ${index + 1} describes the generated fixture only.`,
).join(' ');
export const historyFixtureModel = { providerId, modelId };
export type HistoryFixtureVariant = 'empty' | 'short' | 'long';
/** Seed only the isolated encrypted fixture, using existing owned write APIs. */
export async function seedOverviewHistoryHydration(
  db: SqlDatabase,
  records: RecordRepository,
  variant: HistoryFixtureVariant,
) {
  const artifacts = createConversationArtifactStorage(db);
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  const reports = createDailyReportStorage(db);
  // An old fixture or any real archive is a setup error; never overwrite it.
  await artifacts.currentGeneration();
  const tables = new Set(
    (
      await db.execute("SELECT name FROM sqlite_master WHERE type='table'")
    ).rows.map(row => row.name),
  );
  for (const table of [
    ...Object.values(STORAGE_TABLES).map(value => value.table),
    'conversation_artifact_sessions',
    'conversation_artifacts',
    'conversation_task_cards',
    'symptom_summary_runs',
  ]) {
    if (
      tables.has(table) &&
      (await db.execute(`SELECT 1 FROM ${table} LIMIT 1`)).rows.length
    )
      throw new Error('History fixture requires a clean protected store');
  }
  if ((await reports.lookup(identity)).status !== 'missing')
    throw new Error('History fixture report already exists');
  const lease = await seedHistoryTurns(db, variant);
  if (variant !== 'long') return;
  const record = HealthObservationSchema.parse({
    id: 'synthetic-history-local-observation',
    effectiveAt: day,
    recordedAt: day,
    ingestedAt: day,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount: 72, unit: 'count/min' },
  });
  await records.put('health_observation', record);
  await seedRoutesDailyReport(db, record, historyFixtureReportId, report);
  const saved = await reports.lookup(identity);
  if (saved.status !== 'saved' || saved.runId !== historyFixtureReportId)
    throw new Error('History fixture exact report not saved');
  await artifacts.writeTaskCard({
    sessionId: lease.id,
    sessionVersion: lease.version,
    id: 'synthetic-history-rich-task',
    createdAt: '2035-01-01T03:00:00.000Z',
    expectedRevision: null,
    task: {
      kind: 'daily_report',
      identity,
      report: {
        identity,
        runId: historyFixtureReportId,
        revision: saved.revision,
      },
    },
  });
  // The presentation hold is bound to this exact successfully saved revision.
  return { identity, runId: saved.runId, revision: saved.revision };
}

export type HistoryHydrationTarget = Awaited<
  ReturnType<typeof seedOverviewHistoryHydration>
>;

/** Fix the persisted input size before mounting the stock Overview route. */
async function seedHistoryTurns(
  db: SqlDatabase,
  variant: HistoryFixtureVariant,
) {
  const artifacts = createConversationArtifactStorage(db);
  const lease = await artifacts.continuousSession(
    historyFixtureModel,
    'synthetic-history-owned-session',
    day,
    new AbortController().signal,
  );
  const count = variant === 'empty' ? 0 : variant === 'short' ? 1 : 9;
  for (let n = 0; n < count; n++) {
    const row = {
      id: 'synthetic-history-turn-' + n,
      sessionId: lease.id,
      sessionVersion: lease.version,
      question: `Synthetic history archived prompt ${n + 1}`,
      createdAt: new Date(Date.parse(day) + n * 1000).toISOString(),
    };
    await artifacts.startRequest(row);
    await artifacts.append({
      ...row,
      ...historyFixtureModel,
      answer:
        n === count - 1
          ? lastReply
          : `Synthetic history archived reply ${n + 1} for viewport placement.`,
      status: 'complete',
      sources: [],
      citations: [],
    });
  }
  return lease;
}
