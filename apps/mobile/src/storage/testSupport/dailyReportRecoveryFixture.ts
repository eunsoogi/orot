import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { HealthObservationSchema } from '@orot/domain';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createDailyReportStorage } from '../dailyReportStorage';

/** Synthetic validated candidate, never a provider response or user record. */
export async function dailyReportRecoveryFixture(
  database: SqlDatabase,
  localDate = '2035-01-01',
) {
  await prepareBorrowedDatabase(database);
  const calendar = createDailyReportCalendarWindow({
    localDate,
    timeZone: 'UTC',
    requestedAt: `${localDate}T12:00:00Z`,
  });
  if (calendar.status !== 'ready')
    throw new Error('Invalid synthetic calendar');
  await createDailyReportStorage(database).lookup(calendar.context.identity);
  const observedAt = `${localDate}T01:00:00Z`;
  const observation =
    localDate === '2035-01-01'
      ? reportObservation
      : HealthObservationSchema.parse({
          ...reportObservation,
          id: `synthetic-report-source-${localDate}`,
          effectiveAt: observedAt,
          recordedAt: observedAt,
          ingestedAt: observedAt,
        });
  await createRecordRepository(database).put('health_observation', observation);
  const revision = fingerprint(observation);
  const context = createDailyReportContext(
    calendar.context,
    {
      revision: 'synthetic-snapshot',
      ...(await readHealthContextGeneration(database)),
      records: [
        {
          source: 'manual',
          recordId: observation.id,
          revision,
          occurrence: { startInclusive: observation.effectiveAt! },
          ingestedAt: observation.ingestedAt,
        },
      ],
      coverage: [],
    },
    { providerId: 'local', modelId: 'fixture' },
  );
  const candidate = {
    runId: 'synthetic-recovery-run',
    context,
    result: {
      status: 'completed',
      report: {
        schemaVersion: 1,
        identity: context.identity,
        generatedAt: `${localDate}T12:01:00Z`,
        observations: [
          {
            text: 'Synthetic report',
            sourceReferences: [{ source: 'manual', recordId: observation.id }],
          },
        ],
        supportedContext: [],
        coverage: [],
        followUpQuestions: [],
      },
    },
    lineage: [
      {
        source: 'manual',
        recordId: observation.id,
        kind: 'health_observation' as const,
        localId: observation.id,
        revision,
      },
    ],
    mode: { kind: 'initial' as const },
  };
  const identity = {
    key: context.identity.key,
    providerId: 'local',
    modelId: 'fixture',
    authorizationRevision: 'synthetic-local-owner-v1',
  };
  const witness = {
    identity,
    isCurrent: () => true,
    subscribeInvalidation: (_listener: () => void) => () => {},
  };
  return { candidate, witness };
}
