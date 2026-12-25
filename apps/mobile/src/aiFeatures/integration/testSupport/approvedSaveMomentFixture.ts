import { providerSuccess } from '@orot/model-runtime';
import {
  generatedSaveDeclarations,
  type GeneratedSaveToolId,
} from '../../../conversationTools/generatedSaveDeclarations';
import { retainedHistoryTurns } from '../../../ragConversation/conversationHistoryPayload';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { captureGeneratedBookmarks } from '../../../ragConversation/semanticReportBookmarkSender';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { departingApp } from '../../../ragConversation/testSupport/departingApp';
import { requestInDepartingApp } from '../../../ragConversation/testSupport/requestInDepartingApp';
import {
  displayedOriginal,
  storedSaveOriginal,
} from '../../../storage/testSupport/storedSaveOriginals';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { apple, localData } from './featureServiceFixtures';

export type SaveMoment = 'in-write' | 'after-commit';
export type SaveInterruption = 'leave' | 'lock' | 'stop' | 'expire';

const insertTablePattern = /INSERT(?:\s+OR\s+\w+)?\s+INTO\s+saved_/i;

/** Runs one or more approved generated-save turns while injecting a departure,
 * lock, stop, or expiry at the exact write or post-commit moment. */
export async function runApprovedGeneratedSaveMoment(input: {
  readonly tool: GeneratedSaveToolId;
  readonly providerId: string;
  readonly app: ReturnType<typeof departingApp>;
  readonly moment: SaveMoment;
  readonly interruption: SaveInterruption;
  readonly repeat?: boolean;
  readonly onHeld?: (c: {
    retireOwner: () => void;
    changeModel: () => void;
  }) => void;
}) {
  const { tool, providerId, app, moment, interruption } = input;
  const original = await storedSaveOriginal(tool);
  const { storage, session, database } = original;
  const st = {
    armed: true,
    triggered: 0,
    writesWhileAway: 0,
    modelCallsWhileAway: 0,
    denyNextBegin: false,
    ownerAlive: true,
    modelAlive: true,
    modelCalled: false,
  };
  let activeController: AbortController | undefined;
  const origBegin = app.execution.begin.bind(app.execution);
  app.execution.begin = async id => (st.denyNextBegin ? false : origBegin(id));
  const watchers = new Set<(reason?: 'app-left') => void>();
  const drop = (field: 'ownerAlive' | 'modelAlive') => {
    st[field] = false;
    watchers.forEach(l => l(undefined));
  };
  const trigger = () => {
    if (!st.armed) return;
    st.armed = false;
    st.triggered += 1;
    if (interruption === 'stop') return activeController?.abort();
    if (interruption === 'expire') st.denyNextBegin = true;
    if (interruption === 'lock') app.lock();
    else app.leave();
    if (interruption !== 'expire')
      input.onHeld?.({
        retireOwner: () => drop('ownerAlive'),
        changeModel: () => drop('modelAlive'),
      });
    Promise.resolve().then(() => app.comeBack());
  };
  const origTx = original.connection.transaction.bind(original.connection);
  original.connection.transaction = (async (
    work: Parameters<typeof origTx>[0],
  ) => {
    let wrote = false;
    const result = await origTx(async tx =>
      work({
        ...tx,
        commit() {
          if (st.modelCalled && app.execution.currentPhase?.() !== 'active')
            st.writesWhileAway += 1;
          return tx.commit();
        },
        async execute(sql: string, params?: Parameters<typeof tx.execute>[1]) {
          const res = await tx.execute(sql, params);
          if (st.armed && st.modelCalled && insertTablePattern.test(sql)) {
            wrote = true;
            if (moment === 'in-write') trigger();
          }
          return res;
        },
      }),
    );
    if (wrote && st.armed && moment === 'after-commit') trigger();
    return result;
  }) as typeof origTx;
  try {
    const view = displayedOriginal(original);
    const targetArg = generatedSaveDeclarations.find(d => d.name === tool)!
      .parameters.properties.target.enum[0];
    const model = { providerId, modelId: apple.modelId };
    const onDevice = providerId === apple.provider.id;
    const consent = { authorize: async () => 'authorized' as const };
    const registry = new LocalEvidenceReferenceRegistry();
    const provider = {
      ...apple.provider,
      id: providerId,
      capabilities: {
        ...apple.provider.capabilities,
        streaming: false,
        toolCalling: true,
      },
      generate: async () => {
        st.modelCalled = true;
        if (app.execution.currentPhase?.() !== 'active')
          st.modelCallsWhileAway += 1;
        return providerSuccess({
          text: 'Untrusted provider prose.',
          finishReason: 'tool_calls' as const,
          toolCalls: [
            { id: 'save-call', name: tool, arguments: { target: targetArg } },
          ],
        });
      },
    };
    const privacyBoundary = onDevice
      ? ('on-device' as const)
      : ('selected-context-remote' as const);
    const selectedAi = async () => ({
      status: 'ready' as const,
      selection: model,
      option: {
        ...apple,
        provider,
        contextWindowTokens: undefined,
        privacyBoundary,
      },
      provider,
      modelId: apple.modelId,
      recipient: 'Synthetic service',
      remoteProcessing: !onDevice,
    });
    const loadLocalData = async () => ({
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    });
    let runCounter = 0;
    const { sendRagMessage } = createConversationSummaryIntegration({
      consent,
      dependencies: {},
      loadData: loadLocalData,
      selectedAi,
      registry,
      loadSavedVisitQuestions: jest.fn(),
      sendRagMessage: createRagConversationService({
        selectedAi,
        consent,
        queryConsent: consent,
        externalEvidence: { search: jest.fn() },
        registry,
        loadLocalData,
        createOperationRunId: () => `synthetic-moment-save-${++runCounter}`,
        ragRunner: runRagConversationTurn,
      }),
    });

    const runOnce = async (index: number) => {
      const id = `current-request-${index}`;
      const question = 'Could you keep the preceding one for next time?';
      await storage.startRequest({
        id,
        question,
        createdAt: '2035-02-01T00:00:00.000Z',
        sessionId: session.id,
        sessionVersion: session.version,
      });
      const held = await requestInDepartingApp(app, database, question);
      const localAbort = new AbortController();
      activeController = localAbort;
      const forwardAbort = () => localAbort.abort();
      held.signal.addEventListener('abort', forwardAbort, { once: true });
      const sameOwner = () => st.ownerAlive && st.modelAlive;
      const active = () => app.execution.currentPhase?.() === 'active';
      const base: RagConversationObserver = {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: session,
        retentionRequestId: id,
        retainedHistory: retainedHistoryTurns(original.messages, ''),
        expectedConversationModel: { ...model, isCurrent: () => st.modelAlive },
        templateProposalOwner: {
          ...model,
          current: () => active() && !localAbort.signal.aborted && sameOwner(),
          sameOwner: () => !localAbort.signal.aborted && sameOwner(),
          ownerOnly: sameOwner,
          execution: app.execution,
          recheck: async () =>
            active() &&
            (await app.execution.protectedDataAvailable()) === true &&
            sameOwner(),
          watch: l => {
            watchers.add(l);
            const off = app.execution.subscribe(e => {
              if (
                e.kind === 'phase' ||
                (e.kind === 'protectedData' && !e.available)
              )
                l('app-left');
            });
            return () => {
              watchers.delete(l);
              off();
            };
          },
        },
        confirmHistorySave: async () => true,
        ...held.observer,
      };
      const capture = captureGeneratedBookmarks(view.store, 1, undefined);
      try {
        return await sendRagMessage(
          question,
          [],
          localAbort.signal,
          capture?.bind(base, localAbort.signal) ?? base,
        );
      } finally {
        capture?.close();
        held.signal.removeEventListener('abort', forwardAbort);
        await held.settle();
      }
    };

    return {
      first: await runOnce(0),
      second: input.repeat ? await runOnce(1) : undefined,
      triggered: st.triggered,
      writesWhileAway: st.writesWhileAway,
      modelCallsWhileAway: st.modelCallsWhileAway,
      saved: await original.saved(),
    };
  } finally {
    original.close();
  }
}
