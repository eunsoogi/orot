import { createDailyReportIdentity } from '@orot/domain';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createManualHistoryRepository } from '@orot/storage';
import type { GroundedRagAnswer } from '../../../ragConversation/task';
import { declinesStatementRetention } from '../../../memory/userStatementMemory';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import { apple, localData } from '../testSupport/featureServiceFixtures';
import { prepareConversationMutation } from '../prepareConversationMutation';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { standingAuthoredRoutineGraphFixture } from '../testSupport/standingAuthoredRoutineGraphFixture';

const note = '저는 배경 음악을 모으는 프로젝트를 진행해요.';
const mixedQuestion = `저는 매일 책을 읽어요. ${note}`;
const toolId = 'remember-current-user-statement';
const runId = 'synthetic-parity-run';
const empty = { items: [], coverage: [], conflicts: [] };

test.each([
  'regular-chat',
  'consumed-daily-followup',
  'untargeted-possibilities-followup',
  'canned-shortcut-only',
] as const)(
  'mixed authored note saves identically in regular chat and eligible shortcut follow-ups: %s',
  async mode => {
    const question =
      mode === 'canned-shortcut-only'
        ? '오늘 건강 요약해 주세요.'
        : mixedQuestion;
    const source = {
      requestId: `synthetic-${mode}`,
      sessionId: 'synthetic-parity-session',
      sessionVersion: 0,
      question,
      createdAt: '2026-11-26T00:00:01.000Z',
    };
    const f = await healthContextFixture();
    try {
      const storage = createConversationArtifactStorage(f.database);
      await storage.createSession(
        source.sessionId,
        await storage.currentGeneration(),
      );
      await storage.startRequest({ ...source, id: source.requestId });
      const standing = await standingAuthoredRoutineGraphFixture(
        f.database,
        'standing-note-success',
        source,
      );
      const selection = {
        providerId: APPLE_PROVIDER_ID,
        modelId: apple.modelId,
      };
      const generate = jest.fn(async () =>
        providerSuccess({
          text: '',
          finishReason: 'tool_calls' as const,
          toolCalls: [
            {
              id: 'nominate',
              name: toolId,
              arguments: { statement: note },
            },
          ],
        }),
      );
      const selected = {
        status: 'ready' as const,
        selection,
        option: apple,
        provider: {
          ...apple.provider,
          generate,
          capabilities: { ...apple.provider.capabilities, toolCalling: true },
        },
        modelId: apple.modelId,
        recipient: 'Synthetic on-device',
        remoteProcessing: false,
      };
      const baseExecution = executionOptions({
        selected,
        operationRunId: runId,
        registry: new LocalEvidenceReferenceRegistry(),
        consent: { authorize: async () => 'authorized' as const },
        consentPurpose: 'record_conversation',
        tools: [],
      });
      const remoteMemory =
        mode === 'regular-chat'
          ? undefined
          : mode === 'consumed-daily-followup'
            ? {
                intent: 'conversation' as const,
                entryKey: 'synthetic-daily-shortcut',
                reportRequest: createDailyReportIdentity('2026-11-26', 'UTC'),
              }
            : mode === 'untargeted-possibilities-followup'
              ? {
                  intent: 'possibilities' as const,
                  entryKey: 'synthetic-possibilities',
                }
              : {
                  intent: 'health-summary' as const,
                  entryKey: 'synthetic-summary-shortcut',
                };
      const write = jest.fn(
        (
          input: Parameters<typeof saveConversationHealthHistory>[1],
          signal: AbortSignal,
        ) => saveConversationHealthHistory(f.database, input, signal),
      );
      const confirmHistorySave = jest.fn(async () => false);
      const signal = new AbortController().signal;
      const mutation = await prepareConversationMutation(signal, {
        baseExecution,
        photo: undefined,
        photoEvidence: undefined,
        selected,
        registry: new LocalEvidenceReferenceRegistry(),
        data: {
          ...localData([]).data,
          saveConversationHistory: write,
          confirmAuthoredMemoryTerminal: (input, currentSignal) =>
            confirmAuthoredMemoryTerminal(f.database, input, currentSignal),
        },
        question,
        observer: {
          ...standing.observer,
          inputOrigin:
            mode === 'canned-shortcut-only' ? 'shortcut' : 'composer',
          retentionSession: { id: source.sessionId, version: 0 },
          retentionRequestId: source.requestId,
          confirmHistorySave,
          expectedConversationModel: { ...selection, isCurrent: () => true },
          templateProposalOwner: {
            ...selection,
            current: () => true,
            recheck: async () => true,
            watch: () => () => {},
          },
        },
        remoteMemory,
        history: {
          messages: [],
          reports: [],
          references: [],
          sources: [],
          priorTurns: [],
          omitted: false,
          excludedQuestions: [],
        },
      });
      const actions =
        'actions' in mutation.execution ? mutation.execution.actions : [];
      const standingAction = actions.find(
        action => action.id === toolId && action.version === '2',
      );
      const notes = createManualHistoryRepository(f.database);
      if (mode === 'canned-shortcut-only') {
        expect(standingAction).toBeUndefined();
        expect(write).not.toHaveBeenCalled();
        expect(await notes.list()).toEqual([]);
        expect(await notes.listEvidence()).toEqual([]);
        return;
      }
      expect(standingAction?.completion).toBe('host_terminal');
      const result = await runMultiAgentWorkflow<GroundedRagAnswer>(
        {
          ...baseExecution,
          request: question,
          task: {
            taskType: 'synthetic-parity-note',
            taskVersion: '1',
            systemPrompt: 'Nominate an exact directly authored note.',
            resultSchema: { type: 'object' },
            createMessages: ({ request }) => [
              { role: 'user', content: request },
            ],
            validateResult: () => ({
              status: 'invalid',
              reason: 'No model receipt.',
            }),
          },
          initialEvidence: empty,
          actions,
          confirmTerminalLocalAction:
            'confirmTerminalLocalAction' in mutation.execution
              ? mutation.execution.confirmTerminalLocalAction
              : undefined,
        },
        { signal },
      );
      expect(result).toMatchObject({
        status: 'result',
        checkpoint: { terminal: true, committedAction: true },
      });
      expect(mutation.memorySaved()).toBe('saved');
      expect((await notes.list()).map(item => item.details)).toEqual([note]);
      expect(confirmHistorySave).not.toHaveBeenCalled();
      mutation.disposeAnswerMemory();
    } finally {
      f.close();
    }
  },
);

test('declinesStatementRetention rejects English opt-out phrases without blocking positive wishes', () => {
  expect(declinesStatementRetention("I don't want to keep this.")).toBe(true);
  expect(declinesStatementRetention('I do not want this saved.')).toBe(true);
  expect(
    declinesStatementRetention(
      '저는 매일 산책을 해요. 이 내용은 남기고 싶지 않아요.',
    ),
  ).toBe(true);
  expect(
    declinesStatementRetention('I want to keep a weekly woodworking journal.'),
  ).toBe(false);
});
