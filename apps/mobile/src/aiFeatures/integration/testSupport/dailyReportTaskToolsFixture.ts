import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { prepareDailyReportFacts } from '../dailyReportPreparedFacts';
import { prepareDailyReportGraphFacts } from '../dailyReportGraphFacts';
import { bindDailyReportTaskTools } from '../dailyReportTaskTools';
import { runDailyReportTask } from '../dailyReportTaskRun';
import { dailyReportAtomicSaveConsent } from './dailyReportAtomicSaveConsent';
import {
  prepareReportDatabase,
  reportRequest,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';
import { dailySymptomReadFixture } from './dailySymptomReadFixture';
import { createDailyReportSnapshotRefresh } from '../dailyReportSnapshotRefresh';
import { seedOutsideNumericProbe } from './dailyNumericAdmissionFixture';

/** The production Daily reads of one synthetic day, and a run over them. */
export async function dailyReportTaskToolsFixture(
  database: SqlDatabase,
  remote = true,
  withOutside = false,
) {
  await prepareReportDatabase(database);
  if (withOutside) await seedOutsideNumericProbe(database);
  await createRecordRepository(database).put(
    'symptom_entry',
    dailySymptomReadFixture,
  );
  const calendar = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: '2035-01-01T12:00:00Z',
  });
  if (calendar.status !== 'ready') throw new Error('Missing synthetic day');
  const { context: day } = calendar;
  const snapshot = await readDailyReportSnapshot(database, day, {});
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false, toolCalling: true },
  });
  const { auth, live, selectionWitness, switchSelection } =
    dailyReportAtomicSaveConsent(false, remote);
  const selected = {
    ...selectedReportProvider(provider, remote),
    ...(!remote ? { onDeviceSelectionWitness: selectionWitness } : {}),
  };
  const data = createLocalEvidenceData(database);
  const request = reportRequest();
  const consent = { authorize: auth, ...live };
  const input = {
    data,
    storage: createDailyReportStorage(database),
    consent,
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => 'daily-common-tool-test',
    deadlineContext: { stage: 'workflow' as const, timedOut: false },
  };
  const prepared = await prepareDailyReportFacts(
    { input, request, calendar, external: undefined },
    snapshot,
    selected,
  );
  const refresh = createDailyReportSnapshotRefresh(database, snapshot, day, {});
  const graph = prepareDailyReportGraphFacts({
    snapshot,
    prepared,
    facts: prepared.providerFacts,
    selected,
    current: () => true,
    reproveAdmittedSources: refresh,
  });
  if (!graph) throw new Error('Missing checked graph seed');
  const ordinals = new Map(graph.indexes.map((from, to) => [from, to]));
  const tools = bindDailyReportTaskTools({
    selected,
    snapshot,
    factSourceIndexes: prepared.factSourceIndexes,
    ordinals,
    day,
    data,
    current: () => true,
    reprove: refresh,
    seed: graph.evidence,
  });
  const run = (offered = tools) =>
    runDailyReportTask({
      selected,
      runId: input.createRunId(),
      signal: request.signal,
      reportContext: {
        localDate: '2035-01-01',
        timeZone: 'UTC',
        generationCutoff: day.generationCutoff,
      },
      current: () => true,
      evidence: graph.evidence,
      tools: offered,
      consent,
    });
  return { provider, tools, graph, request, auth, switchSelection, run };
}
