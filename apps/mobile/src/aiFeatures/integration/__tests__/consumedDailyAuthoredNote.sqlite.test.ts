import { createDailyReportIdentity } from '@orot/domain';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createManualHistoryRepository } from '@orot/storage';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { GroundedRagAnswer } from '../../../ragConversation/task';
import {
  consumeConversationEntryForSession,
  conversationEntryForSession,
  setConversationEntryForSession,
} from '../../../ragConversation/useConversationEntryIntent';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import { apple, localData } from '../featureServiceFixtures';
import { prepareConversationMutation } from '../prepareConversationMutation';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { standingAuthoredRoutineGraphFixture } from '../testSupport/standingAuthoredRoutineGraphFixture';

const note = '저는 배경 음악을 모으는 프로젝트를 진행해요.';
const toolId = 'remember-current-user-statement';
const runId = 'synthetic-local-memory-run';
const baseSource = {
  requestId: 'synthetic-current-note',
  sessionId: 'synthetic-consumed-daily',
  sessionVersion: 0,
  createdAt: '2026-11-26T00:00:01.000Z',
};
const empty = { items: [], coverage: [], conflicts: [] };

test.each([
  'saved',
  'mixed',
  'mixed-preference',
  'mixed-active-report',
  'mixed-retained-source',
  'mixed-revoked',
  'mixed-opted-out',
  'mixed-remote',
  'mixed-unsafe',
  'mixed-withdrawn',
  'mixed-decline-keep',
  'mixed-decline-leave',
  'mixed-routine-only',
  'opted-out',
  'revoked',
  'active-report',
  'retained-source',
  'remote-selection',
] as const)(
  'a current authored note after the Daily shortcut keeps the local consent boundary: %s',
  async mode => {
    const refusal =
      mode === 'mixed-decline-keep'
        ? '보관하고'
        : mode === 'mixed-decline-leave'
          ? '남기고'
          : undefined;
    const question = refusal
      ? `저는 매일 책을 읽어요. 저는 수채화를 좋아하지만 이 내용은 ${refusal} 싶지 않아요.`
      : mode === 'mixed-preference'
        ? `${note} 앞으로 짧은 답변을 선호해요.`
        : mode === 'mixed-unsafe'
          ? '저는 매일 책을 읽어요. 저는 병원에서 치료를 받아요.'
          : mode === 'mixed-withdrawn'
            ? `저는 매일 책을 읽어요. ${note} 저장하지 마세요.`
            : mode.startsWith('mixed')
              ? `저는 매일 책을 읽어요. ${note}`
              : note;
    const source = { ...baseSource, question };
    const revoked = mode === 'revoked' || mode === 'mixed-revoked';
    const saves =
      mode === 'saved' || mode === 'mixed' || mode === 'mixed-preference';
    const f = await healthContextFixture();
    const sessions = createConversationSessions();
    try {
      const storage = createConversationArtifactStorage(f.database);
      await storage.createSession(
        source.sessionId,
        await storage.currentGeneration(),
      );
      await storage.startRequest({ ...source, id: source.requestId });
      const id = sessions.getSnapshot().activeId;
      const reportRequest = createDailyReportIdentity('2026-11-26', 'UTC');
      setConversationEntryForSession(sessions, id, {
        intent: 'daily-report',
        entryKey: 'synthetic-daily-shortcut',
        reportRequest,
        ...(mode.endsWith('retained-source')
          ? {
              dailyReport: {
                identity: reportRequest,
                runId: 'synthetic-bound-report',
                revision: 1,
              },
            }
          : {}),
      });
      if (!mode.endsWith('active-report'))
        consumeConversationEntryForSession(sessions, id);
      const standing = await standingAuthoredRoutineGraphFixture(
        f.database,
        mode === 'opted-out' || mode === 'mixed-opted-out'
          ? 'standing-note-opted-out'
          : mode === 'mixed-routine-only'
            ? 'standing-routine-success'
            : 'standing-note-success',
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
        remoteProcessing:
          mode === 'remote-selection' || mode === 'mixed-remote',
      };
      const info = localData([]).data;
      const write = jest.fn(
        async (
          input: Parameters<typeof saveConversationHealthHistory>[1],
          signal: AbortSignal,
        ) => {
          if (revoked) await standing.revoke();
          return saveConversationHealthHistory(f.database, input, signal);
        },
      );
      const nativeOwner = {
        ...selection,
        current: () => true,
        recheck: async () => true,
        watch: () => () => {},
      };
      const registry = new LocalEvidenceReferenceRegistry();
      const signal = new AbortController().signal;
      const baseExecution = executionOptions({
        selected,
        operationRunId: runId,
        registry,
        consent: { authorize: async () => 'authorized' as const },
        consentPurpose: 'record_conversation',
        tools: [],
      });
      const confirmHistorySave = jest.fn(async () => false);
      const mutation = await prepareConversationMutation(signal, {
        baseExecution,
        photo: undefined,
        photoEvidence: undefined,
        selected,
        registry,
        data: {
          ...info,
          saveConversationHistory: write,
          confirmAuthoredMemoryTerminal: (input, currentSignal) =>
            confirmAuthoredMemoryTerminal(f.database, input, currentSignal),
        },
        question,
        observer: {
          ...standing.observer,
          inputOrigin: 'composer',
          retentionSession: { id: source.sessionId, version: 0 },
          retentionRequestId: source.requestId,
          confirmHistorySave,
          expectedConversationModel: { ...selection, isCurrent: () => true },
          templateProposalOwner: nativeOwner,
        },
        remoteMemory: conversationEntryForSession(sessions, id),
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
      if (!saves && !revoked) {
        expect(standingAction).toBeUndefined();
        expect(generate).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        expect(await notes.list()).toEqual([]);
        expect(await notes.listEvidence()).toEqual([]);
        expect(
          (
            await f.database.execute(
              // This fresh database creates the receipt table only on a write.
              "SELECT name FROM sqlite_master WHERE type='table' AND name='conversation_history_receipts'",
            )
          ).rows,
        ).toHaveLength(0);
        return;
      }
      expect(standingAction?.completion).toBe('host_terminal');
      if (mode === 'mixed' || mode === 'mixed-preference') {
        const companion = question.replace(note, '').trim();
        expect(
          standingAction?.parseInput({ statement: companion }),
        ).toBeUndefined();
        expect(
          standingAction?.parseInput({ statement: question }),
        ).toBeUndefined();
        expect(
          standingAction?.parseInput({ statement: note.slice(3) }),
        ).toBeUndefined();
      }
      const result = await runMultiAgentWorkflow<GroundedRagAnswer>(
        {
          ...baseExecution,
          request: question,
          task: {
            taskType: 'synthetic-daily-followup-note',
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
      expect(write).toHaveBeenCalledTimes(1);
      expect(confirmHistorySave).not.toHaveBeenCalled();
      expect(generate).toHaveBeenCalledTimes(1);
      if (saves) {
        expect(result).toMatchObject({
          status: 'result',
          checkpoint: { terminal: true, committedAction: true },
        });
        expect(mutation.memorySaved()).toBe('saved');
        expect((await notes.list()).map(note => note.details)).toEqual([note]);
      } else {
        expect(result.status).not.toBe('result');
        expect(mutation.memorySaved()).not.toBe('saved');
        expect(await notes.list()).toEqual([]);
      }
      mutation.disposeAnswerMemory();
    } finally {
      sessions.dispose();
      f.close();
    }
  },
);
