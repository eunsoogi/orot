import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createAiFeatureServices } from '../featureServices';
import { fingerprint } from '../evidenceUtils';
import {
  apple,
  consent,
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';

test('retains and reopens a conversation referencing a summary, then closes both to new use when the source is deleted', async () => {
  await withReopenableDatabase(async connection => {
    const history = createManualHistoryRepository(connection.database);
    const entry = await history.create({
      kind: 'note',
      title: 'Synthetic',
      details: 'Synthetic history',
      effectiveDate: { status: 'unknown' },
    });
    const evidence = await history.getEvidence(entry.id);
    const summary = createSymptomSummaryStorage(connection.database);
    await summary.append({
      id: 'summary',
      createdAt: '2026-10-05T00:00:00Z',
      modelName: 'Synthetic',
      modelId: 'model',
      providerId: 'provider',
      inputLineage: 'complete',
      analysis: {
        presentation: 'symptom_summary',
        hypotheses: [
          {
            title: 'Summary',
            summary: 'Synthetic prior interpretation',
            uncertainty: '',
            missingData: [],
            supportingEvidence: [reference],
            contraryEvidence: [],
          },
        ],
      },
      sources: [
        {
          reference,
          records: [
            {
              kind: 'manual_history',
              id: entry.id,
              revision: fingerprint(evidence),
            },
          ],
        },
      ],
    });
    const storage = createConversationArtifactStorage(connection.database);
    const data = Object.assign(localData([]).data, {
      manualHistory: history,
      summaryArtifactDiscovery: async (
        registry: LocalEvidenceReferenceRegistry,
      ) =>
        createSummaryArtifactDiscovery({
          database: connection.database,
          storage: summary,
          data,
          registry,
        }),
      conversationArtifactDiscovery: async (
        registry: LocalEvidenceReferenceRegistry,
      ) =>
        createConversationArtifactDiscovery({
          database: connection.database,
          storage,
          data,
          registry,
        }),
    });
    const runner = jest.fn(
      async (options: Parameters<typeof runRagConversationTurn>[0]) => {
        if (options.question === 'Explain the difference in general.') {
          // No historical prose, source claims or fake continuation success.
          options.onValidatedEvidence?.([]);
          return {
            status: 'answer' as const,
            answer: 'A general explanation without record claims.',
            citations: [],
          };
        }
        const tool = options.workflow.tools.find(
          item => item.id === 'local-generated-artifacts',
        )!;
        const result = await tool.search({
          operationRunId: options.workflow.execution.operationRunId,
          operationKey: 'search',
          input: { query: 'Synthetic' },
          allowedScope: { sourceKinds: ['generated_artifact'] },
          resultLimit: 1,
          maxPayloadBytes: 20000,
          signal: new AbortController().signal,
        });
        if ('status' in result || !result.items[0])
          throw new Error('Summary missing');
        const citation = referenceOnly(result.items[0]);
        options.onValidatedEvidence?.([citation]);
        return {
          status: 'answer' as const,
          answer: 'Historical summary',
          citations: [citation],
        };
      },
    ) as unknown as typeof runRagConversationTurn;
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => apple,
      },
      loadLocalData: async () => data,
      ragRunner: runner,
    });
    let sequence = 0;
    let failFirstWrite = true;
    const retention = createConversationSessionRetention({
      openStorage: async () => ({
        ...storage,
        async append(...args) {
          if (failFirstWrite) {
            failFirstWrite = false;
            throw new Error('Synthetic write failure');
          }
          return storage.append(...args);
        },
      }),
      createId: () => `id-${++sequence}`,
      now: () => '2026-10-05T00:00:00.000Z',
    });
    const sessions = createConversationSessions({ retention });
    sessions.setDraft(1, 'Find previous summary');
    await sessions.send(1, services.sendRagMessage);
    expect(await storage.read('id-2')).toBeNull();
    await sessions.retrySave(1);
    expect(
      sessions
        .getSnapshot()
        .sessions[0]?.messages.find(message => message.role === 'assistant')
        ?.retainedTurnId,
    ).toBe('id-2');
    expect((await storage.read('id-2'))?.answer).toContain(
      'Historical summary',
    );
    expect((await storage.read('id-2'))?.answer).toContain(
      '공개 웹검색을 사용할 수 없어',
    );
    const reopened = await createConversationArtifactDiscovery({
      database: connection.database,
      storage,
      data,
      registry: new LocalEvidenceReferenceRegistry(),
    }).read('id-2');
    expect(reopened?.sources[0]?.sourceKind).toBe('generated_artifact');
    sessions.setDraft(1, 'Could this have changed?');
    await sessions.send(1, services.sendRagMessage);
    expect(
      jest.mocked(runner).mock.calls[1]?.[0].validatedPriorTurns?.[0]?.question,
    ).toContain('Find previous');
    const followup = await storage.read('id-3');
    expect(followup?.priorDialogue?.[0]?.question).toContain('Find previous');
    expect(followup?.sources).toHaveLength(1);
    await history.delete(entry.id);
    // The saved summary stays for display, but no tool can find or read it.
    expect(await summary.read('summary')).toMatchObject({ id: 'summary' });
    const discovery = await data.summaryArtifactDiscovery(
      new LocalEvidenceReferenceRegistry(),
    );
    const { signal } = new AbortController();
    expect(await discovery.read('summary', signal)).toBeNull();
    expect(
      await discovery.search({ query: '', limit: 20, signal }),
    ).toMatchObject({ items: [] });
    expect(await storage.read('id-2')).toBeNull();
    expect(await storage.read('id-3')).toBeNull();
    const callsBeforeDeletedHistory = jest.mocked(runner).mock.calls.length;
    sessions.setDraft(1, 'Explain the difference in general.');
    await sessions.send(1, services.sendRagMessage);
    // Inspect the count as a scalar: printing the mock options would invoke the
    // lazy continuation store getters, which this synthetic runner never opens.
    const calls = jest.mocked(runner).mock.calls;
    expect(calls.length).toBe(callsBeforeDeletedHistory + 1);
    const outbound = calls[callsBeforeDeletedHistory]![0];
    expect(outbound.question).toBe('Explain the difference in general.');
    expect(outbound.validatedPriorTurns).toEqual([]);
    expect(outbound.dailyReportEvidence).toBeUndefined();
    expect(outbound.priorDialogueOmitted).toBe(true);
    expect(
      outbound.previousMessages.filter(message => message.role === 'user'),
    ).toEqual([]);
    const fresh = await storage.read('id-4');
    expect(fresh?.answer).toContain(
      'A general explanation without record claims.',
    );
    expect(fresh?.answer).not.toContain('Historical summary');
    expect(fresh?.priorDialogue).toBeUndefined();
    expect(fresh?.priorUserReports).toBeUndefined();
    expect(fresh?.sources).toEqual([]);
    expect(fresh?.citations).toEqual([]);
    expect(
      (
        await connection.database.execute(
          'SELECT id FROM conversation_artifacts WHERE id = ?',
          ['id-2'],
        )
      ).rows,
    ).toEqual([{ id: 'id-2' }]);
    sessions.dispose();
    connection.reopen();
    const reopenedStorage = createConversationArtifactStorage(
      connection.database,
    );
    expect(await reopenedStorage.read('id-2')).toBeNull();
    expect(await reopenedStorage.read('id-3')).toBeNull();
    expect(
      await createSymptomSummaryStorage(connection.database).read('summary'),
    ).toMatchObject({ id: 'summary' });
    expect((await reopenedStorage.read('id-4'))?.sources).toEqual([]);
  });
});
