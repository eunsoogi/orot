import { VisitQuestionCreateSchema } from '@orot/domain';
import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { createDailyReportSourceResolver } from '../../aiFeatures/integration/dailyReportSources';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createDailyReportStorage } from '../dailyReportStorage';
import type { DailyReportLookup } from '../dailyReportStorageTypes';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';

type Saved = Extract<DailyReportLookup, { status: 'saved' }>;
type Resolver = Parameters<typeof createDailyReportSourceResolver>[0];

/** A synthetic reviewed visit question that cites this saved daily report,
 * as the generated-summary source the product stores. */
export function visitQuestionCiting(saved: Saved) {
  return VisitQuestionCreateSchema.parse({
    id: 'synthetic-visit-question',
    effectiveAt: '2035-01-02T12:00:00Z',
    ingestedAt: '2035-01-01T12:01:00Z',
    recordedAt: '2035-01-01T12:01:00Z',
    provenance: {
      origin: 'derived',
      sourceRecordIds: ['synthetic-appointment'],
    },
    reviewState: {
      status: 'reviewed',
      reviewerId: 'local-user',
      reviewedAt: '2035-01-01T12:01:00Z',
    },
    appointmentId: 'synthetic-appointment',
    questionText: 'Synthetic Calendar-derived question',
    rationale: 'Synthetic derived text',
    priority: 'routine',
    position: 1,
    evidenceSpanIds: [],
    generatedArtifactSources: [
      {
        kind: 'generated_summary',
        type: 'daily_report',
        id: saved.runId,
        revision: fingerprint({
          runId: saved.runId,
          revision: saved.revision,
          context: saved.context,
          report: saved.report,
          lineage: saved.lineage,
        }),
      },
    ],
  });
}

/** Open what the saved report is cited by and cites, as the app does: the
 * saved visit question's Daily Report citation through the evidence
 * registry, and the Daily Report's own original sources through the source
 * resolver. Returns both statuses. `beforePath` runs before each of the two
 * openings, so a test can set the Calendar state each one starts from. */
export async function openSavedCalendarSources(
  database: SqlDatabase,
  records: RecordRepository,
  saved: Saved,
  beforePath: () => void = () => {},
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const reports = createDailyReportStorage(database);
  const data = Object.assign(localData([]).data, {
    repository: createLocalHealthEvidenceRepository(database),
    isCurrentDatabase: () => true,
    summaryArtifactDiscovery: async (owner: LocalEvidenceReferenceRegistry) =>
      createSummaryArtifactDiscovery({
        database,
        storage: createSymptomSummaryStorage(database),
        data,
        registry: owner,
      }),
  });
  const signal = new AbortController().signal;
  beforePath();
  const visit = await loadSavedVisitQuestionState({
    appointmentId: 'synthetic-appointment',
    records,
    sourceReader: data.repository,
    registry,
    data,
  });
  const citation =
    visit.status === 'ready'
      ? visit.questions[0]?.generatedArtifactContext?.[0]
      : undefined;
  const cited = citation && (await registry.readSource(citation, signal));
  const resolve = createDailyReportSourceResolver({
    data: async () => data,
    registry,
    // The resolver only looks the saved report up.
    report: { lookup: reports.lookup } as unknown as Resolver['report'],
  });
  beforePath();
  const own = await resolve(
    saved.context.identity,
    saved.runId,
    saved.revision,
    signal,
    'presentation',
  );
  return [cited?.status ?? 'missing', own.status];
}
