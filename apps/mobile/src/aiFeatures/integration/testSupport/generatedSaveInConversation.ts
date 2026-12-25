import type { GeneratedSaveToolId } from '../../../conversationTools/generatedSaveDeclarations';
import { retainedHistoryTurns } from '../../../ragConversation/conversationHistoryPayload';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { semanticReportBookmarkSender } from '../../../ragConversation/semanticReportBookmarkSender';
import type { departingApp } from '../../../ragConversation/testSupport/departingApp';
import { setupConversationActiveModel } from '../../../storage/continuousConversationStorage';
import {
  interruptSavedWrite,
  type SaveMoment,
} from '../../../storage/testSupport/savedWriteMoment';
import { storedSaveOriginal } from '../../../storage/testSupport/storedSaveOriginals';
import { conversationSavedHistoryDisplayOption } from '../conversationSavedHistoryDisplayOption';
import { generatedSaveTurn } from './generatedSaveTurn';

const requestId = 'synthetic-save-request';

export type SaveEnd = 'leave' | 'lock' | 'stop' | 'expire' | 'none';

/** One approved save of a stored original in the app's own conversation store,
 * with its real request, leases and stored request row. The person leaves, locks
 * or stops, or iOS refuses more time after a departure and ends the request. */
export async function generatedSaveInConversation(input: {
  readonly tool: GeneratedSaveToolId;
  readonly providerId: string;
  readonly app: ReturnType<typeof departingApp>;
  readonly moment: SaveMoment;
  readonly end: SaveEnd;
  /** The original was just made here, or it is reopened from the history. */
  readonly shown: 'live' | 'archived';
  /** Right after the write, another model becomes the one in use, or an error
   * arrives instead of the answer that the entry is stored. */
  readonly alsoAfterCommit?: 'other-model' | 'error';
}) {
  const { app, tool, moment, end } = input;
  let asked = false;
  let ended = 0;
  let failure = input.alsoAfterCommit === 'error';
  const original = await storedSaveOriginal(tool, () => {
    if (!ended || !failure) return;
    failure = false;
    throw new Error('Synthetic error after the commit.');
  });
  let refuseTime = false;
  let finish = () => {};
  const begin = app.execution.begin.bind(app.execution);
  app.execution.begin = async id => (refuseTime ? false : begin(id));
  interruptSavedWrite(original.connection, {
    statement: /INSERT(?:\s+OR\s+\w+)?\s+INTO\s+saved_/i,
    moment,
    armed: () => asked,
    interrupt() {
      ended += 1;
      finish();
      if (input.alsoAfterCommit === 'other-model')
        return original.connection
          .execute('UPDATE conversation_active_model SET model_id=?', ['other'])
          .then(() => {});
    },
  });
  const turn = generatedSaveTurn({
    ...input,
    storage: original.storage,
    onAsk() {
      asked = true;
    },
  });
  // The app's own pointer to the conversation in use, read by its owner check.
  await original.database.transaction(async tx => {
    await setupConversationActiveModel(tx);
    await tx.execute(
      `INSERT OR REPLACE INTO conversation_active_model
         (singleton, provider_id, model_id, session_id, generation, created_at)
       SELECT 1, ?, ?, ?, generation, ? FROM conversation_artifact_generation`,
      [
        turn.model.providerId,
        turn.model.modelId,
        original.session.id,
        '2035-01-31T00:00:00.000Z',
      ],
    );
  });
  const sessions = createConversationSessions({
    continuousSession: async () => ({
      ...original.session,
      updatedAt: '2035-01-31T00:00:00.000Z',
      model: turn.model,
    }),
    execution: app.execution,
    captureTemplateSelection: ({ requestId: id }) => ({
      current: () => true,
      sameChoice: () => true,
      recheckOwner: (signal, afterWrite) =>
        original.storage.validateWarmLease(
          turn.model,
          original.session,
          signal,
          id,
          afterWrite,
        ),
    }),
    retention: createConversationSessionRetention({
      openStorage: async () => original.storage,
      createId: () => requestId,
      now: () => '2035-02-01T00:00:00.000Z',
    }),
    readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
      async () => original.storage,
    ),
    restoreSession: async () => [],
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
  });
  const live = input.shown === 'live';
  /** The same store, where a live original is still shown as it was made. */
  const store = {
    ...sessions,
    getSnapshot() {
      const snapshot = sessions.getSnapshot();
      return {
        ...snapshot,
        sessions: snapshot.sessions.map(session =>
          live
            ? {
                ...session,
                savedHistoryDisplay: [],
                messages: [...original.messages, ...session.messages],
              }
            : session,
        ),
      };
    },
  };
  try {
    sessions.setRootConversationVisible(true);
    await sessions.synchronizeModel();
    const id = sessions.getSnapshot().activeId;
    finish = () => {
      if (end === 'none') return;
      if (end === 'stop') return sessions.cancel(id);
      refuseTime = end === 'expire';
      app.held().then(() => app.comeBack());
      if (end === 'lock') app.lock();
      else app.leave();
    };
    sessions.setDraft(id, 'Could you keep the preceding one for next time?');
    const bound = semanticReportBookmarkSender(
      store,
      id,
      undefined,
      turn.sendRagMessage,
    );
    await sessions.send(
      id,
      sessions.bindSender((question, history, signal, observer) =>
        bound.send(question, history, signal, {
          ...observer,
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          confirmHistorySave: async () => true,
          ...(live && {
            retainedHistory: retainedHistoryTurns(original.messages, ''),
            archivedAnswerMemoryTarget: undefined,
          }),
        }),
      ),
    );
    bound.close();
    const session = sessions.getSnapshot().sessions.find(s => s.id === id)!;
    const { rows } = await original.database.execute(
      'SELECT status FROM conversation_requests WHERE id=?',
      [requestId],
    );
    return {
      ended,
      requestRow: rows[0]?.status,
      saved: await original.saved(),
      busy: session.busy,
      error: session.error,
      last: session.messages.at(-1),
    };
  } finally {
    sessions.dispose();
    original.close();
  }
}
