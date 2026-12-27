import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { conversationAuthoredMemoryAction } from '../conversationAuthoredMemoryAction';
import type { AiFeatureLocalData } from '../localData';

test.each([
  [
    '저는 라일락 프로젝트의 표지를 수채화로 만들어요. 이 내용을 기억해 줘.',
    '저는 라일락 프로젝트의 표지를 수채화로 만들어요.',
  ],
  [
    'I collect illustrated maps of imaginary cities. Please remember this.',
    'I collect illustrated maps of imaginary cities.',
  ],
])(
  'stores only the approved authored statement: %s',
  async (question, expectedStatement) => {
    await withMigratedConnection(
      createHealthEvidenceTestDatabase(),
      async f => {
        await f.database.execute(
          'CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, version INTEGER, hidden INTEGER)',
        );
        await f.database.execute(
          'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY, session_id TEXT, session_version INTEGER, question TEXT, status TEXT)',
        );
        await f.database.execute(
          "INSERT INTO conversation_artifact_sessions VALUES ('session', 4, 0)",
        );
        await f.database.execute(
          "INSERT INTO conversation_requests VALUES ('request', 'session', 4, ?, 'active')",
          [question],
        );
        const confirmHistorySave = jest.fn(async () => true);
        const save = jest.fn(
          (
            input: Parameters<typeof saveConversationHealthHistory>[1],
            signal: AbortSignal,
          ) => saveConversationHealthHistory(f.database, input, signal),
        );
        const boundary = conversationAuthoredMemoryAction({
          data: {
            saveConversationHistory: save,
            confirmAuthoredMemoryTerminal: (
              input: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
              signal: AbortSignal,
            ) => confirmAuthoredMemoryTerminal(f.database, input, signal),
          } as unknown as AiFeatureLocalData,
          observer: {
            inputOrigin: 'composer',
            retentionSession: { id: 'session', version: 4 },
            retentionRequestId: 'request',
            confirmHistorySave,
          },
          question,
          terminal: {
            runId: 'approval-run',
            owner: {
              providerId: 'synthetic-tools',
              modelId: 'synthetic',
              current: () => true,
              recheck: async () => true,
              watch: () => () => {},
            },
          },
        });
        const [tool] = boundary.actions;
        const proposal = { statement: expectedStatement };
        const signal = new AbortController().signal;
        const operation = {
          operationRunId: 'approval-run',
          operationKey: 'tool-1',
        };
        expect(tool?.parseInput(proposal)).toEqual(proposal);
        expect(await tool?.authorize(proposal, signal, operation)).toBe(true);
        const run = { input: proposal, signal, ...operation };
        await tool?.execute(run);
        await boundary.confirmTerminal?.({
          ...run,
          toolId: tool!.id,
          toolVersion: tool!.version,
        });
        expect(confirmHistorySave).toHaveBeenCalledWith(
          expectedStatement,
          signal,
        );
        expect(boundary.receipt()).toBe('saved');
        const notes = createManualHistoryRepository(f.database);
        const [entry] = await notes.list();
        expect(entry?.details).toBe(expectedStatement);
        expect(await notes.listEvidence()).toHaveLength(0);
      },
    );
  },
);
