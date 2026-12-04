import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { ensureHealthContextGeneration } from '../src/healthEvidence/healthContext/generation';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import { createConversationArtifactStorage } from '../src/storage/conversationArtifactStorage';
import { seedOverviewHealth } from './overviewFixture';
import { seedRecordsReading } from './recordsReadingFixture';
import { fingerprint } from '../src/aiFeatures/integration/evidenceUtils';
import { answer } from '../src/ragConversation/testSupport/structuredPossibilityReportFixture';
import { seedRoutesDailyReport } from './routesDailyReportFixture';
import { seedPopulatedOverviewVisitWorkout } from './populatedOverviewVisitWorkoutFixture';

export const populatedOverviewModel = {
  providerId: 'synthetic',
  modelId: 'synthetic',
};

/** Persist the same synthetic data through SQLCipher on iOS and SQLite on the host. */
export async function seedPopulatedOverview(
  database: SqlDatabase,
  now: Date,
  localDate: string,
  timeZone: string,
  workout?: {
    id: string;
    startDate: string;
    endDate: string;
    sourceIdentifier: string;
  },
) {
  await ensureHealthContextGeneration(database);
  const records = createRecordRepository(database);
  await seedOverviewHealth(records, now);
  await seedRecordsReading(database);
  const dailySource = await records.get(
    'health_observation',
    'reading-observation',
  );
  if (!dailySource) throw new Error('Synthetic daily source missing.');
  // Use an observation inside the daily fixture's calendar window.
  const dailySourceTime = new Date(now.getTime() - 1000).toISOString();
  const dayRecord = {
    ...dailySource,
    id: 'synthetic-upgrade-daily-source',
    concept: 'body_mass',
    value: { kind: 'quantity' as const, amount: 68, unit: 'kg' },
    effectiveAt: dailySourceTime,
    recordedAt: dailySourceTime,
    ingestedAt: dailySourceTime,
  };
  await records.put('health_observation', dayRecord);
  await seedRoutesDailyReport(
    database,
    dayRecord,
    'synthetic-upgrade-daily',
    'Synthetic daily observation.',
    { localDate, timeZone, requestedAt: now.toISOString() },
  );
  await saveOverviewWidgetSelection(
    records,
    ['sleep', 'heartRate', 'health-summary', 'possibilities'],
    () => now.toISOString(),
  );
  await seedPopulatedOverviewVisitWorkout(records, now, workout);
  const archive = createConversationArtifactStorage(database);
  const lease = await archive.continuousSession(
    populatedOverviewModel,
    'unused-upgrade-session',
    '2026-10-06T00:00:00.000Z',
    new AbortController().signal,
  );
  if (lease.id !== 'reading-session')
    throw new Error('Synthetic saved-summary session was not adopted.');
  const revision = fingerprint(dailySource);
  const reference = {
    sourceKind: 'personal_record' as const,
    sourceId: dailySource.id,
    evidenceId: dailySource.id,
    sourceRevision: revision,
    evidenceRevision: revision,
    reviewState: 'unreviewed' as const,
    locator: null,
    effectiveTime: null,
  };
  const lines = Object.values(answer);
  const content = lines.join('\n');
  let offset = 0;
  const ranges = lines.map(line => {
    const range = [offset, offset + line.length] as const;
    offset += line.length + 1;
    return range;
  });
  const request = {
    id: 'upgrade-possibility',
    sessionId: lease.id,
    sessionVersion: lease.version,
    createdAt: now.toISOString(),
    question: 'Synthetic possibility question',
  };
  await archive.startRequest(request);
  await archive.append({
    id: request.id,
    sessionId: request.sessionId,
    createdAt: request.createdAt,
    question: request.question,
    ...populatedOverviewModel,
    status: 'complete',
    answer: content,
    entryIntent: 'possibilities',
    sources: [
      {
        reference,
        records: [{ kind: 'health_observation', id: dailySource.id, revision }],
      },
    ],
    citations: [reference],
    possibilityOriginal: {
      version: 1,
      revision: fingerprint([1, content, ranges]),
      ranges,
    },
  });
}
