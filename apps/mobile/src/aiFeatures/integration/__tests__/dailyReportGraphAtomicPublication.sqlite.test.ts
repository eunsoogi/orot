import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportSnapshotRefresh } from '../dailyReportSnapshotRefresh';
import { prepareDailyReportFacts } from '../dailyReportPreparedFacts';
import { prepareDailyReportGraphFacts } from '../dailyReportGraphFacts';
import { runDailyReportTask } from '../dailyReportTaskRun';
import {
  dailyReportPublicationContext,
  dailyReportResult,
} from '../dailyReportResult';
import {
  dailyReportRemoteFacts,
  remapDailyReportSelection,
} from '../dailyReportRecipientFacts';
import { persistDailyReportCandidate } from '../dailyReportCandidatePersistence';
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';
import {
  interleaveDailyReportSave,
  outside,
  readAtomicReportPersistence,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { prepareDailyGraphAtomicSources } from '../testSupport/dailyGraphAtomicSourcesFixture';

test.each(['equivalent', 'revoked', 'edited source'] as const)(
  'shared Daily writer retains exact approval through atomic publication (%s)',
  async scenario => {
    const connection = openSqliteTestDatabase(':memory:');
    const request = reportRequest();
    const { auth, live, switchSelection } = dailyReportAtomicSaveConsent(
      false,
      true,
    );
    const consent = { authorize: auth, ...live };
    let commits = 0;
    const interleaved = interleaveDailyReportSave(connection.database, {
      afterProof: async () => {},
      beforeWrite: () => {},
      didWrite: () => {
        if (scenario === 'revoked') switchSelection();
      },
      didCommit: () => {
        commits++;
      },
    });
    try {
      const { window, model, generate } = await prepareDailyGraphAtomicSources(
        connection.database,
        scenario === 'edited source',
      );
      let postWriterProofs = 0;
      const selected = selectedReportProvider(model, true);
      const storage = createDailyReportStorage(interleaved.database);
      await storage.lookup(window.context.identity);
      const input = {
        data: createLocalEvidenceData(interleaved.database),
        storage,
        consent,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'graph-daily-synthetic',
        deadlineContext: { stage: 'workflow' as const, timedOut: false },
        stageRecovery: jest.fn(),
      };
      const snapshot = await readDailyReportSnapshot(
        connection.database,
        window.context,
        {},
      );
      const refresh = createDailyReportSnapshotRefresh(
        interleaved.database,
        snapshot,
        window.context,
        {},
      );
      const prepared = await prepareDailyReportFacts(
        { input, request, calendar: window, external: undefined },
        snapshot,
        selected,
      );
      const remote = dailyReportRemoteFacts(prepared, snapshot);
      expect(prepared.baselineFacts).toHaveLength(1);
      const baseline = remote.indexes.indexOf(
        prepared.facts.indexOf(prepared.baselineFacts[0]!),
      );
      expect(baseline).toBe(1);
      const initial = prepared.sourceSnapshot;
      const graph = prepareDailyReportGraphFacts({
        snapshot,
        prepared,
        facts: prepared.providerFacts,
        selected,
        current: () => true,
        reproveAdmittedSources: async signal => {
          if (generate.mock.calls.length > 0) postWriterProofs++;
          return refresh(signal);
        },
      });
      if (!graph) throw new Error('Missing checked source.');
      const seed = graph.evidence;
      expect(graph.indexes).toEqual(remote.indexes);
      const publish = jest.fn(async (result, authority) => {
        expect(authority.isCurrent()).toBe(true);
        const baselineSource = seed.facts[baseline]!.evidenceIds[0]!;
        expect(seed.sourcesByAlias.get(baselineSource)).toEqual(
          initial.records.filter(row => row.source === 'health_observation'),
        );
        expect(postWriterProofs).toBeGreaterThan(0);
        expect(result.citations).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ evidenceId: baselineSource }),
          ]),
        );
        const latest = await refresh.inspectAfterDispatch(authority.signal);
        if (latest.status !== 'equivalent')
          throw new Error('Missing equivalent proof.');
        const context = dailyReportPublicationContext(
          prepared,
          latest.snapshot,
          { providerId: selected.provider.id, modelId: selected.modelId },
          window.context,
        );
        const report = dailyReportResult(
          {
            status: 'selected',
            selection: {
              status: 'selected',
              ...remapDailyReportSelection(result.value, remote.indexes),
            },
            snapshot,
            prepared,
            refresh,
            proven: latest.snapshot,
            currentOwner: () => true,
          },
          context,
          window.context,
          input.now(),
        );
        // Drift occurs after post-provider reproof, before the real atomic save.
        interleaved.returned();
        await createRecordRepository(connection.database).put(
          'health_observation',
          outside('outside-graph'),
        );
        const saved = await persistDailyReportCandidate(
          input,
          {
            context,
            result: { status: 'completed', report },
            runId: input.createRunId(),
            mode: { kind: 'initial' },
            lineage: snapshot.lineage,
          },
          window.context,
          authority.signal,
          {
            selected,
            refresh,
            dispatchWitness: authority,
            current: () => true,
          },
        );
        expect(saved.status).toBe(
          scenario === 'equivalent' ? 'saved' : 'failed',
        );
        if (saved.status === 'failed') expect(saved.code).toBe('cancelled');
        return saved.status === 'failed'
          ? ('consent_required' as const)
          : ('published' as const);
      });
      const result = await runDailyReportTask({
        selected,
        runId: input.createRunId(),
        signal: request.signal,
        reportContext: {
          localDate: '2035-01-01',
          timeZone: 'UTC',
          generationCutoff: window.context.generationCutoff,
        },
        current: () => true,
        evidence: seed,
        allowAnalysis: () => true,
        tools: [],
        consent,
        publishValidatedResult: publish,
      });
      expect(result?.status).toBe(
        scenario === 'equivalent'
          ? 'result'
          : scenario === 'edited source'
            ? 'stale_evidence'
            : 'consent_required',
      );
      expect(generate).toHaveBeenCalledTimes(1);
      expect(auth).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledTimes(
        scenario === 'edited source' ? 0 : 1,
      );
      const persisted = await readAtomicReportPersistence(
        connection.database,
        input.createRunId(),
      );
      expect(persisted.heads).toHaveLength(scenario === 'equivalent' ? 1 : 0);
      expect(persisted.row).toHaveLength(scenario === 'equivalent' ? 1 : 0);
      expect(interleaved.observations()).toMatchObject({
        saveAttempts: scenario === 'edited source' ? 0 : 2,
        writes: scenario === 'edited source' ? 0 : 1,
      });
      expect(commits).toBe(scenario === 'equivalent' ? 1 : 0);
      const revisions = await connection.database.execute(
        'SELECT run_id FROM daily_report_revisions',
      );
      expect(revisions.rows).toHaveLength(scenario === 'equivalent' ? 1 : 0);
      const sources = await connection.database.execute(
        'SELECT record_id FROM symptom_summary_sources WHERE summary_id = ?',
        [input.createRunId()],
      );
      expect(sources.rows).toHaveLength(scenario === 'equivalent' ? 4 : 0);
      expect(input.stageRecovery).not.toHaveBeenCalled();
      if (scenario === 'equivalent') {
        const reopened = await createDailyReportStorage(
          connection.database,
        ).lookup(window.context.identity);
        expect(reopened).toMatchObject({
          status: 'saved',
          runId: input.createRunId(),
          context: {
            sourceSnapshot: {
              mutationGeneration: initial.mutationGeneration + 1,
            },
          },
        });
      }
    } finally {
      connection.close();
    }
  },
);
