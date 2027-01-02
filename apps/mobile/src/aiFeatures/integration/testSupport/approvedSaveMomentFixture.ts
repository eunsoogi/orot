import type { GeneratedSaveToolId } from '../../../conversationTools/generatedSaveDeclarations';
import { retainedHistoryTurns } from '../../../ragConversation/conversationHistoryPayload';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { captureGeneratedBookmarks } from '../../../ragConversation/semanticReportBookmarkSender';
import { proposalOwnerScope } from '../../../ragConversation/conversationTemplateOwner';
import type { departingApp } from '../../../ragConversation/testSupport/departingApp';
import { requestInDepartingApp } from '../../../ragConversation/testSupport/requestInDepartingApp';
import {
  interruptSavedWrite,
  type SaveMoment,
} from '../../../storage/testSupport/savedWriteMoment';
import {
  displayedOriginal,
  storedSaveOriginal,
} from '../../../storage/testSupport/storedSaveOriginals';
import { generatedSaveTurn } from './generatedSaveTurn';

export type { SaveMoment };
export type SaveInterruption = 'leave' | 'lock' | 'stop' | 'expire';

/** Runs one or more generated-save turns while injecting a departure,
 * lock, stop, or expiry at the exact write or post-commit moment. */
export async function runApprovedGeneratedSaveMoment(input: {
  readonly tool: GeneratedSaveToolId;
  readonly providerId: string;
  readonly app: ReturnType<typeof departingApp>;
  /** `asked`: the model was asked and nothing is written yet. */
  readonly moment: SaveMoment | 'asked';
  readonly interruption: SaveInterruption;
  readonly repeat?: boolean;
  readonly onHeld?: (c: {
    retireOwner: () => void;
    changeModel: () => void;
    /** The conversation no longer shows the original. */
    changeShown: () => void;
    attachPhoto: () => void;
  }) => void;
}) {
  const { tool, providerId, app, moment, interruption } = input;
  const original = await storedSaveOriginal(tool);
  const { storage, session, database } = original;
  const st = {
    triggered: 0,
    writesWhileAway: 0,
    modelCallsWhileAway: 0,
    denyNextBegin: false,
    ownerAlive: true,
    modelAlive: true,
    modelCalled: false,
  };
  const view = displayedOriginal(original);
  let activeController: AbortController | undefined;
  const origBegin = app.execution.begin.bind(app.execution);
  app.execution.begin = async id => (st.denyNextBegin ? false : origBegin(id));
  const watchers = new Set<(reason?: 'app-left') => void>();
  const drop = (field: 'ownerAlive' | 'modelAlive') => {
    st[field] = false;
    watchers.forEach(l => l(undefined));
  };
  let away = false;
  const comeBack = () => {
    away = false;
    app.comeBack();
  };
  const trigger = () => {
    st.triggered += 1;
    if (interruption === 'stop') return activeController?.abort();
    if (interruption === 'expire') st.denyNextBegin = true;
    // The person returns only once the save really waits for them.
    app.held().then(comeBack);
    away = true;
    if (interruption === 'lock') app.lock();
    else app.leave();
    if (interruption !== 'expire')
      input.onHeld?.({
        retireOwner: () => drop('ownerAlive'),
        changeModel: () => drop('modelAlive'),
        changeShown: () => view.show([]),
        attachPhoto: view.attachPhoto,
      });
  };
  interruptSavedWrite(original.connection, {
    statement: /INSERT(?:\s+OR\s+\w+)?\s+INTO\s+saved_/i,
    moment: moment === 'asked' ? 'in-write' : moment,
    armed: () => st.modelCalled && moment !== 'asked',
    interrupt: trigger,
    onCommit() {
      if (st.modelCalled && away) st.writesWhileAway += 1;
    },
  });
  try {
    const { model, sendRagMessage } = generatedSaveTurn({
      tool,
      providerId,
      storage,
      onAsk() {
        st.modelCalled = true;
        if (away) st.modelCallsWhileAway += 1;
        if (moment === 'asked' && !st.triggered) trigger();
      },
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
      const owner = proposalOwnerScope({
        execution: app.execution,
        signal: localAbort.signal,
        ownerAlive: sameOwner,
        proof: { recheckOwner: async () => sameOwner() },
      });
      const base: RagConversationObserver = {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: session,
        retentionRequestId: id,
        retainedHistory: retainedHistoryTurns(original.messages, ''),
        expectedConversationModel: { ...model, isCurrent: () => st.modelAlive },
        templateProposalOwner: {
          ...model,
          ...owner,
          watch: l => {
            watchers.add(l);
            const off = owner.watch(l);
            return () => {
              watchers.delete(l);
              off();
            };
          },
        },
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
        // Nothing waited, so the request ended while the person was away.
        if (away) comeBack();
        capture?.close();
        held.signal.removeEventListener('abort', forwardAbort);
        await held.settle();
      }
    };

    const first = await runOnce(0);
    const savedBeforeRepeat = await original.saved();
    return {
      first,
      savedBeforeRepeat,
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
