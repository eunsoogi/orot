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
import { currentModelOwner } from '../testSupport/currentModelOwner';
import { apple, localData } from '../testSupport/featureServiceFixtures';
import { prepareConversationMutation } from '../prepareConversationMutation';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { standingAuthoredRoutineGraphFixture } from '../testSupport/standingAuthoredRoutineGraphFixture';

const note = '저는 배경 음악을 모으는 프로젝트를 진행해요.';
const toolId = 'remember-current-user-statement';
const baseSource = {
  requestId: 'synthetic-current-note',
  sessionId: 'synthetic-consumed-daily',
  sessionVersion: 0,
  createdAt: '2026-11-26T00:00:01.000Z',
};
const emptyTask = {
  taskType: 'synthetic-daily-followup-note',
  taskVersion: '1',
  systemPrompt: 'Nominate an exact directly authored note.',
  resultSchema: { type: 'object' },
  createMessages: ({ request }: { request: string }) => [
    { role: 'user' as const, content: request },
  ],
  validateResult: () => ({ status: 'invalid' as const, reason: 'No receipt.' }),
};

const emptyHistory = {
  messages: [],
  reports: [],
  references: [],
  sources: [],
  priorTurns: [],
  omitted: false,
  excludedQuestions: [],
};
const modes =
  'saved,mixed,mixed-preference,mixed-active-report,mixed-retained-source,mixed-revoked,mixed-opted-out,mixed-remote,mixed-unsafe,mixed-withdrawn,mixed-decline-keep,mixed-decline-leave,mixed-routine-only,opted-out,revoked,active-report,retained-source,remote-selection'.split(
    ',',
  );

const customQuestions: Record<string, string> = {
  'mixed-decline-keep':
    '저는 매일 책을 읽어요. 저는 수채화를 좋아하지만 이 내용은 보관하고 싶지 않아요.',
  'mixed-decline-leave':
    '저는 매일 책을 읽어요. 저는 수채화를 좋아하지만 이 내용은 남기고 싶지 않아요.',
  'mixed-preference': `${note} 앞으로 짧은 답변을 선호해요.`,
  'mixed-unsafe': '저는 매일 책을 읽어요. 저는 병원에서 치료를 받아요.',
  'mixed-withdrawn': `저는 매일 책을 읽어요. ${note} 저장하지 마세요.`,
};
const questionFor = (mode: string) =>
  customQuestions[mode] ??
  (mode.startsWith('mixed') ? `저는 매일 책을 읽어요. ${note}` : note);

test.each(modes)(
  'a current authored note after the Daily shortcut keeps the local consent boundary: %s',
  async mode => {
    const question = questionFor(mode);
    const source = { ...baseSource, question };
    const revoked = mode === 'revoked' || mode === 'mixed-revoked';
    // Where the selected model runs does not change what is saved.
    const saves =
      /^(?:saved|mixed(?:-preference|-remote)?|remote-selection)$/u.test(mode);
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
        ...(mode.endsWith('retained-source') && {
          dailyReport: {
            identity: reportRequest,
            runId: 'synthetic-bound-report',
            revision: 1,
          },
        }),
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
            { id: 'nominate', name: toolId, arguments: { statement: note } },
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
      const write = jest.fn(
        async (
          input: Parameters<typeof saveConversationHealthHistory>[1],
          signal: AbortSignal,
        ) => {
          if (revoked) await standing.revoke();
          return saveConversationHealthHistory(f.database, input, signal);
        },
      );
      const nativeOwner = currentModelOwner(selection);
      const registry = new LocalEvidenceReferenceRegistry();
      const signal = new AbortController().signal;
      const baseExecution = executionOptions({
        selected,
        operationRunId: 'synthetic-local-memory-run',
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
          ...localData([]).data,
          saveConversationHistory: write,
          confirmAuthoredMemoryTerminal: (input, s) =>
            confirmAuthoredMemoryTerminal(f.database, input, s),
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
        history: emptyHistory,
      });
      const actions =
        'actions' in mutation.execution ? mutation.execution.actions : [];
      const standingAction = actions.find(
        a => a.id === toolId && a.version === '2',
      );
      const notes = createManualHistoryRepository(f.database);
      const { rows: receiptRows } = await f.database.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='conversation_history_receipts'",
      );
      if (!saves && !revoked) {
        expect(standingAction).toBeUndefined();
        expect(generate).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        expect(await notes.list()).toEqual([]);
        expect(await notes.listEvidence()).toEqual([]);
        expect(receiptRows).toHaveLength(0);
        return;
      }
      expect(standingAction?.completion).toBe('host_terminal');
      if (mode === 'mixed' || mode === 'mixed-preference') {
        for (const bad of [
          question.replace(note, '').trim(),
          question,
          note.slice(3),
        ])
          expect(
            standingAction?.parseInput({ statement: bad }),
          ).toBeUndefined();
      }
      const result = await runMultiAgentWorkflow<GroundedRagAnswer>(
        {
          ...baseExecution,
          request: question,
          task: emptyTask,
          initialEvidence: { items: [], coverage: [], conflicts: [] },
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
      expect(result.status === 'result').toBe(saves);
      expect(mutation.memorySaved() === 'saved').toBe(saves);
      expect((await notes.list()).map(n => n.details)).toEqual(
        saves ? [note] : [],
      );
      if (saves)
        expect(result).toMatchObject({
          checkpoint: { terminal: true, committedAction: true },
        });
      mutation.disposeAnswerMemory();
    } finally {
      sessions.dispose();
      f.close();
    }
  },
);
