import { NativeModules } from 'react-native';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationRetentionBridge } from '../conversationRetentionBridge';
import { createAiFeatureServices } from '../featureServices';
import { consent } from '../featureServiceFixtures';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { isPeriodSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import { createConversationLocalAccess } from '../conversationLocalAccess';
import { createConversationSessionStorage } from '../conversationSessionStorage';
import { sharedAncestryProfileFixture } from '../testSupport/sharedAncestryProfileFixture';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { registerConversationReadOperation } from '../conversationReadOperation';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';

/** Real SQLite tool lineage adds the path absent from the prior text-only fixture. */
test.each(['one', 'same-six', 'distinct-six'] as const)(
  'shipping tool aliases reach retention capture: %s',
  async variant => {
    const f = await sharedAncestryProfileFixture(1, false);
    const data = await f.input.loadLocalData();
    data.readHealthContext = createLocalEvidenceData(
      f.database,
    ).readHealthContext!;
    registerConversationReadOperation(data, async (scoped, registry) =>
      createSummaryArtifactDiscovery({
        database: f.database,
        storage: createSymptomSummaryStorage(f.database),
        data: scoped,
        registry,
      }),
    );
    const artifact = (await f.storage.read('turn-0'))!;
    const summary = (await createSymptomSummaryStorage(f.database).read(
      'summary-0',
    ))!;
    const source = summary.sources.find(isPeriodSummarySource)!;
    const original = source.scope.window;
    const count = variant === 'one' ? 1 : 6;
    for (let index = 0; index < count; index++) {
      const window =
        variant === 'distinct-six'
          ? {
              ...original,
              toExclusive: new Date(Date.UTC(2026, 9, index + 2)).toISOString(),
            }
          : original;
      const item = registerHealthContextEvidence({
        registry: f.input.registry,
        read: data.readHealthContext!,
        report: await data.readHealthContext!(window, [source.scope.topic]),
        scope: { ...source.scope, window },
      });
      const captured = await captureConversationToolSources(
        {
          version: 1,
          operationRunId: 'synthetic-run',
          callId: `call-${index}`,
          toolName: 'health',
          order: index + 1,
          status: 'completed',
          inputSummary: { sourceKind: item.sourceKind },
          resultSummary: { referenceCount: 1 },
          sources: [item],
        },
        f.input.registry,
      );
      await f.storage.appendToolEvent({
        sessionId: 'session',
        messageId: artifact.id,
        createdAt: artifact.createdAt,
        sessionVersion: (await f.storage.activeSessionVersion('session'))!,
        ...captured,
      });
    }
    // Match the shipping localData composition rather than injecting one raw store.
    const nativeTransaction = f.database.transaction.bind(f.database);
    let queue = Promise.resolve();
    f.database.transaction = work => {
      const next = queue.then(() => nativeTransaction(work));
      queue = next.catch(() => undefined);
      return next;
    };
    Object.assign(
      data,
      createConversationLocalAccess(f.database, () => data, {
        storage: async () =>
          jest.requireActual('../../../storage/conversationArtifactStorage'),
        notifications: async () =>
          jest.requireActual(
            '../../../replyNotifications/replyNotificationStorage',
          ),
        discovery: async () =>
          jest.requireActual('../conversationArtifactDiscovery'),
      }),
    );
    const open = createConversationSessionStorage(f.input.loadLocalData);
    await open();
    // Invalidate the bounded global report cache without changing this source window.
    await f.repository.put('health_observation', {
      ...f.inside,
      id: 'future-profile',
      effectiveAt: '2027-01-01T00:00:00Z',
      ingestedAt: '2027-01-01T00:00:00Z',
      recordedAt: '2027-01-01T00:00:00Z',
    });
    // Observe the real registry created by the service, without replacing any
    // reader/discovery or transferring capabilities in the test.
    const registries = new Set<LocalEvidenceReferenceRegistry>();
    const add = LocalEvidenceReferenceRegistry.prototype.add;
    const spy = jest
      .spyOn(LocalEvidenceReferenceRegistry.prototype, 'add')
      .mockImplementation(function (
        this: LocalEvidenceReferenceRegistry,
        ...args
      ) {
        registries.add(this);
        return add.apply(this, args);
      });
    const previousDiagnostic = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    const services = createAiFeatureServices(consent, {
      loadLocalData: async () => data,
    });
    const options = services.conversationSessionOptions();
    const transaction = f.database.transaction.bind(f.database);
    const queries = new Map<string, number>();
    f.database.transaction = work =>
      transaction(async tx => {
        const execute = tx.execute.bind(tx);
        tx.execute = async (...args) => {
          if (/WITH days\(/.test(args[0])) {
            const key = JSON.stringify(args);
            queries.set(key, (queries.get(key) ?? 0) + 1);
          }
          return execute(...args);
        };
        await work(tx);
      });
    try {
      const page = await options.restoreSessionPage!(
        'session',
        new AbortController().signal,
      );
      expect(page.turns).toHaveLength(1);
      expect(page.turns[0]!.answer).toBe(artifact.answer);
      expect(page.turns[0]!.toolEvents).toHaveLength(count);
      const registry = [...registries].at(-1);
      expect(registry).toBeDefined();
      const aliases = page.turns[0]!.toolEvents!.map(event =>
        registry!.resolveToolReference(event.sources[0]!)!,
      );
      expect(aliases.every(Boolean)).toBe(true);
      // Cold calculation state, but no contributor or source revision changes.
      await f.repository.put('health_observation', {
        ...f.inside,
        id: 'outside-capture',
        effectiveAt: '2028-01-01T00:00:00Z',
        ingestedAt: '2028-01-01T00:00:00Z',
        recordedAt: '2028-01-01T00:00:00Z',
      });
      const save = jest.fn(async () => {});
      const failure = jest.fn();
      const bridge = createConversationRetentionBridge({
        registry: registry!,
        question: 'Synthetic question',
        providerId: 'synthetic',
        modelId: 'synthetic',
        signal: new AbortController().signal,
        observer: { onRetentionCandidate: save, onRetentionFailure: failure },
      });
      bridge.onValidatedEvidence(aliases);
      queries.clear();
      report.mockClear();
      const result = await bridge.finish({
        status: 'answer',
        answer: 'Synthetic answer',
        citations: aliases,
      });
      expect(result.retained).toBe(true);
      expect(save).toHaveBeenCalledTimes(1);
      expect(failure).not.toHaveBeenCalled();
      const diagnosticCounts: Record<string, number> = {};
      for (const [, stage, outcome] of report.mock.calls) {
        if (outcome === 'completed' && stage.startsWith('report_sql_'))
          diagnosticCounts[stage] = (diagnosticCounts[stage] ?? 0) + 1;
      }
      console.info(
        'SYNTHETIC_TOOL_RETENTION',
        JSON.stringify({
          variant,
          uniqueQueries: queries.size,
          exactRepeatCounts: [...queries.values()],
          diagnosticCounts,
        }),
      );
      const repeats = [...queries.values()];
      const storedReads = [...queries]
        .filter(([args]) => args.includes('health_quantity_day_totals'))
        .map(([, calls]) => calls);
      // Publication must still fail after a real contributor deletion, even when
      // the exact alias was successfully retained immediately beforehand.
      await f.repository.delete('health_observation', f.inside.id);
      const rejected = await bridge.finish({
        status: 'answer',
        answer: 'Synthetic answer',
        citations: aliases,
      });
      expect(rejected.retained).toBe(false);
      expect(save).toHaveBeenCalledTimes(1);
      expect(failure).toHaveBeenCalledTimes(1);
      // Each outer fence keeps its raw quantity and overlap reads. Only the
      // live reader checks stored days once per distinct window, in its
      // quantity and in its overlap statement, so the total number of reads
      // is unchanged.
      const windows = variant === 'distinct-six' ? count : 1;
      const fences = (2 * count) / windows;
      expect(storedReads).toEqual(Array(2 * windows).fill(1));
      expect(repeats).toEqual([
        ...Array.from({ length: windows }, () => [fences, fences]).flat(),
        ...Array(2 * windows).fill(1),
      ]);
    } finally {
      spy.mockRestore();
      NativeModules.OrotProviderDiagnostics = previousDiagnostic;
      f.database.transaction = transaction;
      f.close();
    }
  },
);
