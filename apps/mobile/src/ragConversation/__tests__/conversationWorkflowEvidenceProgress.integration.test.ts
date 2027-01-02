import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createEuropePmcEvidenceSearchTool } from '@orot/agent-runtime';
import type {
  MultiAgentWorkflowOptions,
  EvidenceSearchTool,
  EuropePmcAdapterPublication,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
// Reuse runtime fixtures at execution time without changing that package's compiler configuration.
const { makeProvider, publication, scriptedOutputs, workflowOptions } =
  jest.requireActual<{
    publication: EuropePmcAdapterPublication;
    scriptedOutputs(): string[];
    makeProvider(outputs: string[]): {
      provider: LanguageModelProvider;
      generate: jest.Mock;
    };
    workflowOptions(
      provider: LanguageModelProvider,
      tool: EvidenceSearchTool,
    ): MultiAgentWorkflowOptions<unknown>;
  }>(
    '../../../../../packages/agent-runtime/__tests__/multiAgent-external-evidence-fixtures',
  );
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationWorkflowContinuationStore } from '../../storage/conversationWorkflowContinuationStore';
import { runContinuableConversationWorkflow } from '../conversationWorkflowContinuation';

/** Synthetic providers exercise the real SQLite authorization and graph boundaries. */
test.each([false, true])(
  'resumes the exact final writer after overlapping pages and unchanged evidence (optional gap=%s)',
  async optionalGap => {
    await withMigratedDatabase(async connection => {
      const requests = createConversationArtifactStorage(connection.database);
      await requests.createSession(
        'session',
        await requests.currentGeneration(),
      );
      let pause = () => {};
      let reads = 0;
      const more = {
        ...publication,
        recordId: '23456',
        originalUrl: 'https://europepmc.org/article/MED/23456',
      };
      const search = jest.fn(async () => {
        reads += 1;
        return {
          status: 'available' as const,
          publications: reads === 1 ? [publication] : [publication, more],
        };
      });
      const tool = createEuropePmcEvidenceSearchTool({
        service: { search },
        consent: { authorize: async () => 'authorized' },
      });
      const failedRead = jest.fn(async () => {
        throw new Error('Synthetic local read unavailable.');
      });
      const localTool: EvidenceSearchTool = {
        id: 'synthetic-local-read',
        sourceKind: 'personal_record',
        execution: 'local_read_only',
        description: 'Read synthetic local evidence.',
        inputSchema: tool.inputSchema,
        parseInput: input => tool.parseInput(input),
        search: failedRead,
      };
      // The last offered call repeats the same checked unchanged scope; no
      // extra physical read is needed before the final writer.
      const reportCalls = optionalGap ? 5 : 4;
      const finalId = 'model-' + (reportCalls + 1);
      const f = makeProvider([]);
      const wires: LanguageModelRequest[] = [];
      const provider: LanguageModelProvider = {
        ...f.provider,
        capabilities: { ...f.provider.capabilities, toolCalling: true },
        generate: async (request: LanguageModelRequest) => {
          wires.push(request);
          if (wires.length <= reportCalls)
            return providerSuccess({
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [
                {
                  id: 'read-' + wires.length,
                  name:
                    optionalGap && wires.length === 2 ? localTool.id : tool.id,
                  arguments: {
                    query:
                      'synthetic scope ' +
                      Math.min(wires.length, reportCalls - 1),
                  },
                },
              ],
            });
          return providerSuccess({
            text: scriptedOutputs()[2]!,
            finishReason: 'complete',
            toolCalls: [],
          });
        },
      };
      const original = workflowOptions(provider, tool);
      const options: MultiAgentWorkflowOptions<unknown> = {
        ...original,
        tools: optionalGap ? [...original.tools, localTool] : original.tools,
        task: { ...original.task, nativeEvidenceProgress: 'until_unchanged' },
        execution: {
          ...original.execution,
          allowedScope: {
            sourceKinds: optionalGap
              ? ['external_medical', 'personal_record']
              : ['external_medical'],
          },
          budget: {
            ...original.execution.budget,
            executionLimits: 'unbounded',
            timeoutMs: null,
          },
        },
      };
      await requests.startRequest({
        id: 'request',
        sessionId: 'session',
        sessionVersion: 0,
        question: options.request,
        createdAt: '2026-11-14T00:00:00.000Z',
      });
      const persisted = await createConversationWorkflowContinuationStore(
        connection.database,
        {
          requestId: 'request',
          sessionId: 'session',
          sessionVersion: 0,
        },
      );
      // Interrupt after the real final context was durably prepared. The
      // unchanged physical read is not terminal until its exact scope is reused.
      const initialize = persisted.initialize.bind(persisted);
      jest
        .spyOn(persisted, 'initialize')
        .mockImplementation(async (...args) => {
          await initialize(...args);
          const journal = persisted.operationJournal;
          if (!journal) throw new Error('Expected the real operation journal.');
          const loadOrCreate = journal.loadOrCreate.bind(journal);
          jest
            .spyOn(journal, 'loadOrCreate')
            .mockImplementation(async input => {
              const record = await loadOrCreate(input);
              if (input.operationId === finalId + ':context') pause();
              return record;
            });
        });
      const waitForContinue = jest.fn(async () => {
        expect(wires).toHaveLength(reportCalls);
        expect(search).toHaveBeenCalledTimes(3);
        // The protected port intentionally disallows reads while the owner
        // is interrupted. Assert the persisted contract via the test database.
        const rows = await connection.database.execute(
          "SELECT operation_id, status, json_extract(input, '$.finalizeAfterUnchangedRead') AS terminal FROM conversation_operation_journal WHERE request_id = ? AND operation_id IN (?, ?) ORDER BY operation_id",
          ['request', finalId + ':context', finalId + ':call-1'],
        );
        expect(rows.rows).toEqual([
          {
            operation_id: finalId + ':call-1',
            status: 'ready',
            terminal: null,
          },
          { operation_id: finalId + ':context', status: 'ready', terminal: 1 },
        ]);
        return true;
      });
      const result = await runContinuableConversationWorkflow(
        options,
        {},
        {
          persisted,
          bindPause: requestPause => {
            pause = requestPause;
          },
          waitForContinue,
        },
      );
      if (result.status !== 'result')
        throw new Error(
          'Expected completed report after resume: ' +
            ('reason' in result ? result.reason : result.status),
        );
      expect(waitForContinue).toHaveBeenCalledTimes(1);
      expect(wires).toHaveLength(reportCalls + 1);
      expect(failedRead).toHaveBeenCalledTimes(optionalGap ? 1 : 0);
      expect(search).toHaveBeenCalledTimes(3);
      expect(wires[reportCalls - 1]?.tools).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: tool.id })]),
      );
      expect(wires[reportCalls]?.tools ?? []).toEqual([]);
      expect(wires[reportCalls]?.messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'tool',
            toolCallId: 'read-' + reportCalls,
            result: expect.objectContaining({
              status: 'unchanged',
              reused: true,
            }),
          }),
        ]),
      );
      if (optionalGap)
        expect(JSON.stringify(wires[reportCalls]?.messages)).toContain(
          'unavailable',
        );
      expect(JSON.stringify(result.checkpoint)).not.toMatch(
        /lastCheckedNativeObservation|finalizeAfterUnchangedRead|synthetic scope/,
      );
      expect(
        result.checkpoint.evidenceReferences.map(ref => ref.evidenceId),
      ).toEqual(['MED:12345', 'MED:23456']);
    });
  },
);
