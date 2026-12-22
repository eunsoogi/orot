import {
  interceptAuthoredMemoryCommit,
  standingAuthoredCommitAttempted,
  standingAuthoredRoutineGraphFixture,
  authoredTerminalGraphModes,
  standingMemoryUtterance,
} from '../testSupport/standingAuthoredRoutineGraphFixture';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { createManualHistoryRepository } from '@orot/storage';
import type { GroundedRagAnswer } from '../../../ragConversation/task';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { prepareConversationMutation } from '../prepareConversationMutation';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { executionOptions } from '../featureServiceExecution';
import {
  authoredPlanModel,
  syntheticAuthoredPlan,
} from '../testSupport/syntheticAuthoredPlan';
import type { AiFeatureLocalData } from '../localData';

const runId = 'synthetic-authored-terminal-run';
const sessionId = 'synthetic-authored-session';
const requestId = 'synthetic-authored-request';
const toolId = 'remember-current-user-statement';
const statement = 'The lilac project demo takes place each Friday.';
const request = `${statement} Please remember this.`;
const empty = { items: [], coverage: [], conflicts: [] };

test.each(authoredTerminalGraphModes)(
  'a remote tool-calling model uses a local-only terminal receipt: %s',
  async mode => {
    const f = await healthContextFixture();
    try {
      const standing = mode.startsWith('standing-');
      const authored = standing ? standingMemoryUtterance(mode) : statement;
      const prompt = standing ? authored : request;
      const storage = createConversationArtifactStorage(f.database);
      await storage.createSession(sessionId, await storage.currentGeneration());
      await storage.startRequest({
        id: requestId,
        sessionId,
        sessionVersion: 0,
        createdAt: '2026-11-25T00:00:00.000Z',
        question: prompt,
      });
      const standingTask = standing
        ? await standingAuthoredRoutineGraphFixture(f.database, mode, {
            requestId,
            sessionId,
            question: prompt,
            sessionVersion: 0,
            createdAt: '2026-11-25T00:00:00.000Z',
          })
        : undefined;
      let watching: (() => void) | undefined;
      let ownerCurrent = true;
      const retire = () => {
        ownerCurrent = false;
        watching?.();
        // Returning to the same model does not revive the earlier local approval.
        ownerCurrent = true;
      };
      const database = interceptAuthoredMemoryCommit(f.database, mode, retire);
      const approve = jest.fn(async () => {
        if (mode === 'owner-retired') retire();
        return mode !== 'denied';
      });
      const persist = jest.fn(
        (
          input: Parameters<typeof saveConversationHealthHistory>[1],
          signal: AbortSignal,
        ) =>
          (async () => {
            if (mode.endsWith('-revoked')) await standingTask?.revoke();
            if (mode === 'standing-note-source-deleted')
              await storage.deleteSession(sessionId);
            return saveConversationHealthHistory(database, input, signal);
          })(),
      );
      const confirm = jest.fn(
        (
          input: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
          signal: AbortSignal,
        ) => confirmAuthoredMemoryTerminal(f.database, input, signal),
      );
      const { provider: plan, requests } = syntheticAuthoredPlan(
        toolId,
        mode === 'wrong-text' ? 'A different invented sentence.' : authored,
      );
      const provider = mode.startsWith('another-model')
        ? { ...plan, id: 'synthetic-tools' }
        : plan;
      const providerId = provider.id;
      type Mutation = Parameters<typeof prepareConversationMutation>[1];
      const selected = {
        status: 'ready',
        selection: { providerId, modelId: authoredPlanModel },
        provider,
        modelId: authoredPlanModel,
        remoteProcessing: true,
        recipient: 'synthetic-local-fixture',
      } as Mutation['selected'];
      const registry = new LocalEvidenceReferenceRegistry();
      const consent = { authorize: async () => 'authorized' as const };
      const baseExecution = executionOptions({
        selected,
        operationRunId: runId,
        registry,
        consent,
        consentPurpose: 'record_conversation',
        tools: [],
      });
      const mutation = await prepareConversationMutation(
        new AbortController().signal,
        {
          baseExecution,
          photo: undefined,
          photoEvidence: undefined,
          selected,
          data: {
            saveConversationHistory: persist,
            confirmAuthoredMemoryTerminal: confirm,
          } as unknown as AiFeatureLocalData,
          registry,
          observer: {
            inputOrigin: 'composer',
            retentionSession: { id: sessionId, version: 0 },
            retentionRequestId: requestId,
            confirmHistorySave: approve,
            ...(standing
              ? {
                  hasStandingAuthoredNote:
                    standingTask?.observer?.hasStandingAuthoredNote,
                  authorizeStandingAuthoredMemory:
                    standingTask?.observer?.authorizeStandingAuthoredMemory ??
                    (async () => undefined),
                }
              : {}),
            templateProposalOwner: {
              providerId:
                mode === 'wrong-proof' ? 'chatgpt-plan:other' : providerId,
              modelId: authoredPlanModel,
              current: () => ownerCurrent,
              recheck: async () => ownerCurrent,
              watch: dispose => {
                watching = dispose;
                return () => {
                  watching = undefined;
                };
              },
            },
          },
          question: prompt,
          history: {
            messages: [],
            reports: [],
            references: [],
            sources: [],
            priorTurns: [],
            omitted: false,
            excludedQuestions: [],
          },
          remoteAnswerMemory: true,
        },
      );
      const actions =
        'actions' in mutation.execution ? mutation.execution.actions : [];
      if (mode === 'wrong-proof') {
        expect(actions.some(action => action.id === toolId)).toBe(false);
        expect(requests).toEqual([]);
        expect(persist).not.toHaveBeenCalled();
        return;
      }
      expect(actions.find(action => action.id === toolId)?.completion).toBe(
        'host_terminal',
      );
      const opening = jest.fn(() => 'No speculative receipt');
      const result = await runMultiAgentWorkflow<GroundedRagAnswer>({
        ...baseExecution,
        request: prompt,
        task: {
          taskType: 'synthetic-authored-terminal',
          taskVersion: '1',
          systemPrompt: 'Propose the authored memory tool.',
          resultSchema: { type: 'object' },
          createMessages: ({ request: user }) => [
            { role: 'user', content: user },
          ],
          validateResult: () => ({
            status: 'invalid',
            reason: 'No model receipt.',
          }),
          initialToolResponse: opening,
          reviewInitialToolResponse: true,
        },
        initialEvidence: empty,
        actions,
        confirmTerminalLocalAction:
          'confirmTerminalLocalAction' in mutation.execution
            ? mutation.execution.confirmTerminalLocalAction
            : undefined,
      });
      expect([requests.length, opening.mock.calls.length]).toEqual([1, 0]);
      expect(
        requests[0]?.messages.some(
          message =>
            'type' in message && message.type === 'function_call_output',
        ),
      ).toBe(false);
      for (const marker of [requestId, sessionId, 'local-conversation-memory:'])
        expect(JSON.stringify(requests[0])).not.toContain(marker);
      const notes = createManualHistoryRepository(f.database);
      if (standing) expect(approve).not.toHaveBeenCalled();
      if (mode === 'success' || mode.endsWith('-success')) {
        expect(result).toMatchObject({
          status: 'result',
          citations: [],
          checkpoint: { terminal: true, committedAction: true },
        });
        expect(mutation.memorySaved()).toBe('saved');
        if (!standing)
          expect(approve).toHaveBeenCalledWith(statement, expect.anything());
        expect(persist).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect((await notes.list()).map(note => note.details)).toEqual([
          authored,
        ]);
        expect(await notes.listEvidence()).toEqual([]);
      } else {
        expect(result.status).not.toBe('result');
        expect(await notes.list()).toEqual([]);
        expect(confirm).not.toHaveBeenCalled();
        expect(mutation.memorySaved()).not.toBe('saved');
        expect(persist).toHaveBeenCalledTimes(
          standingAuthoredCommitAttempted(mode) ? 1 : 0,
        );
      }
      mutation.disposeAnswerMemory();
    } finally {
      f.close();
    }
  },
);
