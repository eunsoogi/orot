import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createManualHistoryRepository } from '@orot/storage';
import { Alert } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { captureConversationToolSources } from '../../aiFeatures/integration/captureConversationToolSources';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  rememberingModel,
  type SaveCall,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { entryIntentSender } from '../entryIntentSender';
import { ordinaryMemoryEnrollmentFixture } from './ordinaryMemoryPlanFixture';

const at = '2026-11-26T00:00:00.000Z';
/** Far above any answer here, so only a repeating graph can reach it. */
const checkpointLimit = 60;

/** One answer of the real session, service, journal and encrypted-store schema.
 * The model, the permission answers and the OS phase are synthetic. The person
 * leaves the app at the chosen decision and answers nothing after that. */
export async function leaveAtDecision(input: {
  readonly remoteProcessing: boolean;
  readonly question: string;
  readonly calls: readonly SaveCall[];
  /** `model`: the request after every call was made. A cloud model asks for permission there; an
   * on-device model does not, so the app is left while it still makes the last call.
   * `save`: the save dialog with this ordinal; earlier dialogs are accepted. */
  readonly leaveAt: 'model' | { readonly save: number };
}) {
  const f = await healthContextFixture(
    undefined,
    ':memory:',
    undefined,
    0,
    undefined,
    openSqliteTestDatabase,
  );
  const storage = createConversationArtifactStorage(f.database);
  const notes = createManualHistoryRepository(f.database);
  type Listener = Parameters<ConversationExecutionAdapter['subscribe']>[0];
  const listeners = new Set<Listener>();
  let phase: 'active' | 'background' = 'active';
  const calls: SaveCall[] = [];
  let made = 0;
  let decisionsAfterLeaving = 0;
  let left = () => {};
  const leaving = new Promise<void>(resolve => {
    left = resolve;
  });
  const checkpoints = async () =>
    Number(
      (
        await f.database.execute(
          'SELECT COUNT(*) AS saved FROM langgraph_checkpoints',
        )
      ).rows[0]!.saved,
    );
  /** The app switch arrives while the question is open, as on the device. */
  const leave = () => {
    phase = 'background';
    for (const listener of [...listeners]) listener({ kind: 'phase' });
    left();
  };
  const model = rememberingModel({
    providerId: input.remoteProcessing
      ? 'chatgpt-plan:owner:synthetic'
      : APPLE_PROVIDER_ID,
    calls,
    data: { manualHistory: notes },
    database: f.database,
    storage,
    async authorize() {
      if (phase === 'background') {
        decisionsAfterLeaving += 1;
        return new Promise(() => {});
      }
      if (input.leaveAt !== 'model' || made < input.calls.length)
        return 'authorized';
      leave();
      return new Promise(() => {});
    },
    onCall: ordinal => {
      made = ordinal;
      if (
        !input.remoteProcessing &&
        input.leaveAt === 'model' &&
        made === input.calls.length
      )
        leave();
    },
  });
  let dialogs = 0;
  const alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons) => {
      if (phase === 'background') decisionsAfterLeaving += 1;
      dialogs += 1;
      if (input.leaveAt !== 'model' && dialogs === input.leaveAt.save) leave();
      else if (phase === 'active') buttons?.[1]?.onPress?.();
    });
  const { capture } = await ordinaryMemoryEnrollmentFixture(
    f.database,
    'nominated',
  );
  const lease = await storage.continuousSession(
    model.model,
    'synthetic-waiting-session',
    at,
    new AbortController().signal,
  );
  let sequence = 0;
  const sessions = createConversationSessions({
    continuousSession: async () => ({ ...lease, model: model.model }),
    execution: {
      bridgeAvailable: true,
      currentPhase: () => phase,
      begin: async () => true,
      end: () => {},
      isActive: async () => true,
      protectedDataAvailable: async () => true,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    captureTemplateSelection: ({ requestId }) => ({
      current: () => true,
      recheckOwner: signal =>
        storage.validateWarmLease(model.model, lease, signal, requestId),
    }),
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `synthetic-turn-${++sequence}`,
      now: () => at,
      captureToolSources: (event, sessionId) =>
        captureConversationToolSources(
          event,
          model.registry,
          storage,
          sessionId,
        ),
    }),
    restoreSession: async () => [],
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
    ordinaryMemory: { capture, save: async () => false },
  });
  sessions.setRootConversationVisible(true);
  await sessions.synchronizeModel();
  const id = sessions.getSnapshot().activeId;
  const session = () =>
    sessions.getSnapshot().sessions.find(row => row.id === id)!;
  const send = (words: string) => {
    sessions.setDraft(id, words);
    return sessions.send(
      id,
      entryIntentSender(sessions, id, model.sendRagMessage, 'composer'),
    );
  };
  const close = () => {
    sessions.dispose();
    alert.mockRestore();
    f.close();
  };
  try {
    // A completed answer comes first: it can be saved, and it prepares the checkpoint tables.
    await send('라일락 프로젝트 이야기를 해요.');
    calls.push(...input.calls);
    const before = await checkpoints();
    // An interactive answer has no step limit, so the database refuses a repeating graph here.
    await f.database.execute(`CREATE TEMP TRIGGER refuse_repeating_graph
      BEFORE INSERT ON main.langgraph_checkpoints
      WHEN (SELECT COUNT(*) FROM main.langgraph_checkpoints) >= ${before + checkpointLimit}
      BEGIN SELECT RAISE(ABORT, 'The workflow kept repeating a step.'); END`);
    const pending = send(input.question);
    await Promise.race([
      leaving,
      pending.then(() => {
        throw new Error(
          `The answer never waited for this decision: ${JSON.stringify({
            steps: model.steps,
            offered: model.offered,
            error: session().error,
            last: session().messages.at(-1)?.content,
          })}`,
        );
      }),
    ]);
    const shown = session().messages.map(message => message.content);
    const requests = model.steps.filter(step => step === 'model').length;
    return {
      session,
      shown,
      pending,
      /** Every checkpoint of this answer, before and after the app was left. */
      checkpoints: async () => (await checkpoints()) - before,
      decisionsAfterLeaving: () => decisionsAfterLeaving,
      requestsAfterLeaving: () =>
        model.steps.filter(step => step === 'model').length - requests,
      savedNotes: async () => (await notes.list()).map(note => note.details),
      savedAnswers: () => storage.listSavedConversationAnswers(),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
