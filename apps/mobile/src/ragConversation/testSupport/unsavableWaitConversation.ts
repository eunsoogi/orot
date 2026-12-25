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
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { openLocalStorage } from '../../storage/secureDatabase';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { entryIntentSender } from '../entryIntentSender';
import { departingApp } from './departingApp';
import { ordinaryMemoryEnrollmentFixture } from './ordinaryMemoryPlanFixture';

const at = '2026-11-26T00:00:00.000Z';
/** What the person said in the completed answer before the one that waits. */
export const earlierStatement = '재작년에 무릎을 다쳤어요.';
/** Far above any answer here, so only a repeating graph can reach it. */
const checkpointLimit = 60;

/** Lets everything that can still run without the person or iOS run. */
const settle = async () => {
  for (let turn = 0; turn < 40; turn += 1)
    await new Promise<void>(resolve => {
      setImmediate(resolve);
    });
};

/** One answer of the real session, service, journal and encrypted-store schema.
 * The model, the permission answers and the OS phase are synthetic. The person
 * leaves the app at the chosen decision. */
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
  jest.mocked(openLocalStorage).mockResolvedValue(f.repository);
  const storage = createConversationArtifactStorage(f.database);
  const notes = createManualHistoryRepository(f.database);
  const calls: SaveCall[] = [];
  let made = 0;
  let asked = 0;
  let decide = () => {};
  const app = departingApp();
  const checkpoints = async () =>
    Number(
      (
        await f.database.execute(
          'SELECT COUNT(*) AS saved FROM langgraph_checkpoints',
        )
      ).rows[0]!.saved,
    );
  const model = rememberingModel({
    providerId: input.remoteProcessing
      ? 'chatgpt-plan:owner:synthetic'
      : APPLE_PROVIDER_ID,
    calls,
    data: { manualHistory: notes },
    database: f.database,
    storage,
    async authorize() {
      if (
        !input.remoteProcessing ||
        input.leaveAt !== 'model' ||
        !input.calls.length ||
        made < input.calls.length ||
        asked
      )
        return 'authorized';
      asked += 1;
      const answer = new Promise<'authorized'>(resolve => {
        decide = () => resolve('authorized');
      });
      app.leave();
      return answer;
    },
    onCall: ordinal => {
      made = ordinal;
      if (
        !input.remoteProcessing &&
        input.leaveAt === 'model' &&
        made === input.calls.length
      )
        app.leave();
    },
  });
  const alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons) => {
      asked += 1;
      decide = () => buttons?.[1]?.onPress?.();
      if (input.leaveAt !== 'model' && asked === input.leaveAt.save)
        app.leave();
      else decide();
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
    execution: app.execution,
    captureTemplateSelection: ({ requestId }) => ({
      current: () => true,
      sameChoice: () => true,
      recheckOwner: (signal, afterWrite) =>
        storage.validateWarmLease(
          model.model,
          lease,
          signal,
          requestId,
          afterWrite,
        ),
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
    ordinaryMemory: {
      capture,
      save: (captured, source, current) =>
        saveOrdinaryConversationMemoryNote(captured, source, true, current),
    },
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
    await send(earlierStatement);
    calls.push(...input.calls);
    const before = await checkpoints();
    // An interactive answer has no step limit, so the database refuses a repeating graph here.
    await f.database.execute(`CREATE TEMP TRIGGER refuse_repeating_graph
      BEFORE INSERT ON main.langgraph_checkpoints
      WHEN (SELECT COUNT(*) FROM main.langgraph_checkpoints) >= ${before + checkpointLimit}
      BEGIN SELECT RAISE(ABORT, 'The workflow kept repeating a step.'); END`);
    const pending = send(input.question);
    await Promise.race([
      app.left,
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
    const progress = async () => {
      await settle();
      return {
        checkpoints: (await checkpoints()) - before,
        requests: model.steps.filter(step => step === 'model').length,
        saves: model.steps.filter(step => step === 'save').length,
        asked,
        shown: session().messages.map(message => message.content),
        busy: session().busy,
        error: session().error,
      };
    };
    return {
      progress,
      pending,
      session,
      app,
      decide: () => decide(),
      stop: () => sessions.cancel(id),
      /** The next app start reads the same database after iOS ended the app. */
      async restart() {
        await storage.interruptRecoveredRequests();
        return (
          await f.database.execute(
            'SELECT status, interruption_reason AS reason FROM conversation_requests ORDER BY rowid DESC LIMIT 1',
          )
        ).rows[0];
      },
      savedNotes: async () => (await notes.list()).map(note => note.details),
      savedAnswers: async () =>
        (await storage.listSavedConversationAnswers()).length,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
